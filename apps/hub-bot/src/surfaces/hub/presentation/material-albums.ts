import type { MeetupMaterialSource } from "../meetups/port.js";
import type { MeetupHeading } from "./screens/kit.js";
import type { MaterialsOrigin } from "./screens/materials-data.js";

export type AlbumPhoto = {
  fileId: string;
  uniqueId: string;
  caption?: string;
  messageId: number;
};

export type AlbumContext = {
  meetupId: string;
  origin: MaterialsOrigin;
};

export type MaterialAlbum = {
  meetup: MeetupHeading;
  meetupId: string;
  version: number;
  origin: MaterialsOrigin;
  telegramUserId: number;
  photos: readonly AlbumPhoto[];
  titles: readonly string[];
};

type Group = {
  phase: "collecting" | "ready" | "failed" | "confirmed" | "cancelled";
  photos: AlbumPhoto[];
  inflight: number;
  context?: AlbumContext;
  timer?: ReturnType<typeof setTimeout>;
  expiry: ReturnType<typeof setTimeout>;
  token?: string;
};

// Album updates have no end marker. Drafts are bounded and expire; command
// progress is never kept here. A late update invalidates an unpressed draft.
export function createMaterialAlbums() {
  const groups = new Map<string, Group>();
  const confirmations = new Map<
    string,
    { group: string; album: MaterialAlbum }
  >();
  const limit = 100;
  const lifetime = 5 * 60_000;
  function cancelTimer(group: Group): void {
    if (group.timer !== undefined) clearTimeout(group.timer);
    delete group.timer;
  }
  function fail(group: Group): void {
    cancelTimer(group);
    group.phase = "failed";
    group.photos = [];
    if (group.token !== undefined) confirmations.delete(group.token);
    delete group.token;
  }
  return {
    has(key: string): boolean {
      return groups.has(key);
    },
    contextOf(key: string): AlbumContext | undefined {
      return groups.get(key)?.context;
    },
    begin(
      key: string,
      context?: AlbumContext,
    ): "accepted" | "late" | "late-confirmed" | "ignored" | "full" {
      let group = groups.get(key);
      if (group === undefined) {
        if (groups.size >= limit) return "full";
        const expiry = setTimeout(() => {
          const expired = groups.get(key);
          if (expired !== undefined) {
            cancelTimer(expired);
            if (expired.token !== undefined)
              confirmations.delete(expired.token);
          }
          groups.delete(key);
        }, lifetime);
        expiry.unref();
        group = {
          phase: "collecting",
          photos: [],
          inflight: 0,
          ...(context === undefined ? {} : { context }),
          expiry,
        };
        groups.set(key, group);
      } else if (group.context === undefined && context !== undefined) {
        group.context = context;
      }
      if (group.phase === "ready") {
        fail(group);
        return "late";
      }
      if (group.phase === "confirmed") {
        fail(group);
        return "late-confirmed";
      }
      if (group.phase !== "collecting") return "ignored";
      cancelTimer(group);
      group.inflight += 1;
      return "accepted";
    },
    fail(key: string): void {
      const group = groups.get(key);
      if (group !== undefined) fail(group);
    },
    finish(
      key: string,
      photo: AlbumPhoto,
      ready: (photos: AlbumPhoto[]) => Promise<void>,
    ): boolean {
      const group = groups.get(key);
      if (group === undefined || group.phase !== "collecting") return false;
      group.inflight -= 1;
      if (group.photos.length >= 10) {
        fail(group);
        return false;
      }
      group.photos.push(photo);
      if (group.inflight === 0) {
        group.timer = setTimeout(() => {
          delete group.timer;
          group.phase = "ready";
          void ready(
            [...group.photos].sort((a, b) => a.messageId - b.messageId),
          );
        }, 2000);
      }
      return true;
    },
    put(key: string, token: string, album: MaterialAlbum): boolean {
      const group = groups.get(key);
      if (group === undefined || group.phase !== "ready") return false;
      group.token = token;
      confirmations.set(token, { group: key, album });
      return true;
    },
    peek(
      token: string,
      meetupId: string,
      telegramUserId: number,
    ): MaterialAlbum | undefined {
      const entry = confirmations.get(token);
      if (
        entry === undefined ||
        entry.album.meetupId !== meetupId ||
        entry.album.telegramUserId !== telegramUserId
      )
        return undefined;
      return entry.album;
    },
    updateTitles(
      token: string,
      nextToken: string,
      meetupId: string,
      telegramUserId: number,
      titles: readonly string[],
    ): MaterialAlbum | undefined {
      const entry = confirmations.get(token);
      if (
        entry === undefined ||
        entry.album.meetupId !== meetupId ||
        entry.album.telegramUserId !== telegramUserId
      )
        return undefined;
      const updated: MaterialAlbum = { ...entry.album, titles };
      confirmations.delete(token);
      confirmations.set(nextToken, { group: entry.group, album: updated });
      const group = groups.get(entry.group);
      if (group !== undefined) {
        group.token = nextToken;
      }
      return updated;
    },
    take(
      token: string,
      meetupId: string,
      telegramUserId: number,
    ): MaterialAlbum | undefined {
      const entry = confirmations.get(token);
      if (
        entry === undefined ||
        entry.album.meetupId !== meetupId ||
        entry.album.telegramUserId !== telegramUserId
      )
        return undefined;
      confirmations.delete(token);
      const group = groups.get(entry.group);
      if (group !== undefined) {
        group.phase = "confirmed";
        group.photos = [];
        delete group.token;
      }
      return entry.album;
    },
    discard(token: string, meetupId: string, telegramUserId: number): void {
      const entry = confirmations.get(token);
      if (
        entry === undefined ||
        entry.album.meetupId !== meetupId ||
        entry.album.telegramUserId !== telegramUserId
      )
        return;
      confirmations.delete(token);
      const group = groups.get(entry.group);
      if (group !== undefined) {
        group.phase = "cancelled";
        group.photos = [];
        delete group.token;
      }
    },
  };
}

export type PendingPhotoRename = {
  meetupId: string;
  version: number;
  origin: MaterialsOrigin;
  materialId: string;
  source: MeetupMaterialSource;
  title: string;
  telegramUserId: number;
};

/**
 * Ограниченный кеш черновиков правки названия одиночного фото до подтверждения
 * (PER-939): нужен для кнопки «Ввести заново» после неверного ввода, когда
 * исходное сообщение с фото уже осталось выше в чате.
 */
export function createPendingPhotoRenames() {
  const entries = new Map<
    string,
    { draft: PendingPhotoRename; expiry: ReturnType<typeof setTimeout> }
  >();
  const limit = 100;
  const lifetime = 5 * 60_000;
  return {
    put(token: string, draft: PendingPhotoRename): void {
      const existing = entries.get(token);
      if (existing !== undefined) clearTimeout(existing.expiry);
      if (!entries.has(token) && entries.size >= limit) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) {
          const entry = entries.get(oldest);
          if (entry !== undefined) clearTimeout(entry.expiry);
          entries.delete(oldest);
        }
      }
      const expiry = setTimeout(() => {
        entries.delete(token);
      }, lifetime);
      expiry.unref();
      entries.set(token, { draft, expiry });
    },
    peek(
      token: string,
      meetupId: string,
      telegramUserId: number,
    ): PendingPhotoRename | undefined {
      const entry = entries.get(token);
      if (
        entry === undefined ||
        entry.draft.meetupId !== meetupId ||
        entry.draft.telegramUserId !== telegramUserId
      )
        return undefined;
      return entry.draft;
    },
    delete(token: string): void {
      const existing = entries.get(token);
      if (existing !== undefined) clearTimeout(existing.expiry);
      entries.delete(token);
    },
  };
}
