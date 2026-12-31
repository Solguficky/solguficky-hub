import { fallbackInitials } from "./compute.js";
import {
  avatarDataUrlPattern,
  defaultTotalBudgetBytes,
  isPlainObject,
  isValidAvatarDataUrl,
  maxAvatarBytes,
  maxSnapshotBytes,
  serializeSnapshot,
} from "./snapshot.js";
import type { SnapshotV1 } from "./types.js";

export type TelegramChat = {
  first_name?: string;
  last_name?: string;
  username?: string;
};

export type TelegramPhotoSize = {
  file_id: string;
  width?: number;
  height?: number;
  file_size?: number;
};

export type TelegramFetcher = {
  getChat(userId: string): Promise<TelegramChat | null>;
  getUserProfilePhotos(
    userId: string,
  ): Promise<{ photos: TelegramPhotoSize[][] } | null>;
  getFile(fileId: string): Promise<{ file_path?: string } | null>;
  downloadFile(filePath: string): Promise<Uint8Array | null>;
};

export type AvatarCompressor = (
  bytes: Uint8Array,
  mime: string,
  maxBytes: number,
) => Promise<{ bytes: Uint8Array; mime: string } | null>;

export type ResolvedName = {
  display_name: string;
  initials: string;
};

export type EnrichmentOptions = {
  fetcher?: TelegramFetcher;
  overrides?: Readonly<Record<string, string>>;
};

export type AvatarFetchOptions = {
  fetcher?: TelegramFetcher;
  maxBytes?: number;
  compress?: AvatarCompressor;
};

export class SnapshotTooLargeError extends Error {
  constructor(bytes: number, limit: number) {
    super(
      `снимок Rewind занимает ${bytes} байт — не меньше лимита ${limit} (1 MiB)`,
    );
    this.name = "SnapshotTooLargeError";
  }
}

export function sanitizeDisplayName(raw: string): string | null {
  const withoutHandles = raw
    .split(/\s+/)
    .map((part) => part.trim())
    .filter((part) => part !== "" && !part.startsWith("@"))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
  if (withoutHandles === "" || withoutHandles.includes("@")) return null;
  return withoutHandles;
}

export function initialsOf(displayName: string): string {
  const words = displayName
    .split(/\s+/)
    .map((word) => word.trim())
    .filter((word) => word !== "");
  if (words.length === 0) return "";
  const first = Array.from(words[0]!);
  if (words.length >= 2) {
    return `${first[0] ?? ""}${Array.from(words[1]!)[0] ?? ""}`.toUpperCase();
  }
  return (first[0] ?? "").toUpperCase();
}

export function deterministicInitials(
  displayName: string | null,
  identityId: string,
): string {
  if (displayName !== null) {
    const initials = initialsOf(displayName);
    if (initials !== "") return initials;
  }
  return fallbackInitials(identityId);
}

function telegramNumericId(value: string): number | string {
  if (/^\d{1,16}$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) return parsed;
  }
  return value;
}

export function createTelegramBotApiFetcher(
  token: string,
  fetchImpl: typeof fetch = fetch,
): TelegramFetcher {
  const apiBase = `https://api.telegram.org/bot${token}`;
  const call = async <T>(
    method: string,
    payload: Record<string, unknown>,
  ): Promise<T | null> => {
    try {
      const response = await fetchImpl(`${apiBase}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!response.ok) return null;
      const body: unknown = await response.json();
      if (!isPlainObject(body) || body["ok"] !== true) return null;
      return body["result"] as T;
    } catch {
      return null;
    }
  };
  return {
    async getChat(userId: string): Promise<TelegramChat | null> {
      const result = await call<TelegramChat>("getChat", {
        chat_id: telegramNumericId(userId),
      });
      return result;
    },
    async getUserProfilePhotos(
      userId: string,
    ): Promise<{ photos: TelegramPhotoSize[][] } | null> {
      return call<{ photos: TelegramPhotoSize[][] }>("getUserProfilePhotos", {
        user_id: telegramNumericId(userId),
        limit: 1,
      });
    },
    async getFile(fileId: string): Promise<{ file_path?: string } | null> {
      return call<{ file_path?: string }>("getFile", { file_id: fileId });
    },
    async downloadFile(filePath: string): Promise<Uint8Array | null> {
      try {
        const response = await fetchImpl(
          `https://api.telegram.org/file/bot${token}/${filePath}`,
        );
        if (!response.ok) return null;
        const buffer = await response.arrayBuffer();
        return new Uint8Array(buffer);
      } catch {
        return null;
      }
    },
  };
}

function nameFromChat(chat: TelegramChat | null): string | null {
  if (chat === null) return null;
  const parts = [chat.first_name, chat.last_name]
    .filter((part): part is string => typeof part === "string" && part !== "")
    .join(" ");
  if (parts.trim() === "") return null;
  return sanitizeDisplayName(parts);
}

export async function resolveDisplayNames(
  identities: readonly {
    identity_id: string;
    telegram_user_id: string;
  }[],
  options: EnrichmentOptions = {},
): Promise<Map<string, ResolvedName>> {
  const overrides = options.overrides ?? {};
  const result = new Map<string, ResolvedName>();
  for (const identity of identities) {
    const identityId = identity.identity_id;
    const override = overrides[identityId];
    let displayName: string | null = null;
    if (override !== undefined) {
      displayName = sanitizeDisplayName(override);
    }
    if (displayName === null && options.fetcher !== undefined) {
      try {
        displayName = nameFromChat(
          await options.fetcher.getChat(identity.telegram_user_id),
        );
      } catch {
        displayName = null;
      }
    }
    const fallback = fallbackInitials(identityId);
    const finalName = displayName ?? fallback;
    result.set(identityId, {
      display_name: finalName,
      initials: deterministicInitials(displayName, identityId),
    });
  }
  return result;
}

export function detectImageMime(bytes: Uint8Array): string | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "image/png";
  }
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  return null;
}

export function avatarDataUrl(
  bytes: Uint8Array,
  mime: string,
  maxBytes: number,
): string | null {
  if (mime !== "image/webp" && mime !== "image/jpeg" && mime !== "image/png") {
    return null;
  }
  const dataUrl = `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
  if (Buffer.byteLength(dataUrl, "utf8") > maxBytes) return null;
  if (Buffer.byteLength(dataUrl, "utf8") > maxAvatarBytes) return null;
  if (!avatarDataUrlPattern.test(dataUrl) || !isValidAvatarDataUrl(dataUrl)) {
    return null;
  }
  return dataUrl;
}

export function orderedPhotoSizes(
  photos: TelegramPhotoSize[][],
): TelegramPhotoSize[] {
  const firstSet = photos[0];
  if (firstSet === undefined || firstSet.length === 0) return [];
  return [...firstSet].sort((a, b) => {
    const areaA = (a.width ?? 0) * (a.height ?? 0);
    const areaB = (b.width ?? 0) * (b.height ?? 0);
    if (areaB !== areaA) return areaB - areaA;
    if ((b.file_size ?? 0) !== (a.file_size ?? 0)) {
      return (b.file_size ?? 0) - (a.file_size ?? 0);
    }
    return a.file_id.localeCompare(b.file_id);
  });
}

export async function fetchCompanionAvatars(
  identities: readonly { identity_id: string; telegram_user_id: string }[],
  options: AvatarFetchOptions = {},
): Promise<Map<string, string | null>> {
  const result = new Map<string, string | null>();
  const fetcher = options.fetcher;
  if (fetcher === undefined) {
    for (const identity of identities) {
      result.set(identity.identity_id, null);
    }
    return result;
  }
  const maxBytes = options.maxBytes ?? maxAvatarBytes;
  for (const identity of identities) {
    let dataUrl: string | null = null;
    try {
      const photos = await fetcher.getUserProfilePhotos(
        identity.telegram_user_id,
      );
      const sizes =
        photos === null ? [] : orderedPhotoSizes(photos.photos ?? []);
      for (const size of sizes) {
        if (
          options.compress === undefined &&
          typeof size.file_size === "number"
        ) {
          const base64Bytes = 4 * Math.ceil(size.file_size / 3);
          // Минимальная длина префикса data URL — 22 байта; если даже она
          // выводит строку за лимит, этот размер заведомо не подходит.
          if (base64Bytes + 22 > maxBytes) continue;
        }
        const file = await fetcher.getFile(size.file_id);
        const filePath = file?.file_path;
        if (typeof filePath !== "string" || filePath === "") continue;
        const bytes = await fetcher.downloadFile(filePath);
        if (bytes === null) continue;
        let mime = detectImageMime(bytes);
        if (mime === null) continue;
        let finalBytes = bytes;
        let candidate = avatarDataUrl(finalBytes, mime, maxBytes);
        if (candidate === null && options.compress !== undefined) {
          const compressed = await options.compress(finalBytes, mime, maxBytes);
          if (compressed !== null) {
            finalBytes = compressed.bytes;
            mime = compressed.mime;
            candidate = avatarDataUrl(finalBytes, mime, maxBytes);
          }
        }
        if (candidate !== null) {
          dataUrl = candidate;
          break;
        }
      }
    } catch {
      dataUrl = null;
    }
    result.set(identity.identity_id, dataUrl);
  }
  return result;
}

export type BudgetEvictionResult = {
  evicted: number;
  bytes: number;
};

/**
 * Вытесняет аватары из снимка, пока его UTF-8 размер не станет строго меньше
 * бюджета (по умолчанию 1 000 000 байт из конфига) и жёсткого лимита 1 MiB.
 * Порядок детерминирован: сначала самые тяжёлые аватары, при равенстве —
 * обратный порядок identity_id и позиции companion.
 */
export function enforceSnapshotBudget(
  snapshot: SnapshotV1,
  budgetBytes: number = defaultTotalBudgetBytes,
): BudgetEvictionResult {
  const limit = Math.min(budgetBytes, maxSnapshotBytes);
  type Slot = {
    identityId: string;
    index: number;
    bytes: number;
    set: (value: null) => void;
  };
  const slots: Slot[] = [];
  for (const identityId of Object.keys(
    snapshot.personal_by_identity_id,
  ).sort()) {
    const personal = snapshot.personal_by_identity_id[identityId];
    if (personal === undefined) continue;
    personal.companions.forEach((companion, index) => {
      if (companion.avatar_data_url !== null) {
        slots.push({
          identityId,
          index,
          bytes: Buffer.byteLength(companion.avatar_data_url, "utf8"),
          set: () => {
            companion.avatar_data_url = null;
          },
        });
      }
    });
  }
  slots.sort((a, b) => {
    if (b.bytes !== a.bytes) return b.bytes - a.bytes;
    if (a.identityId !== b.identityId) {
      return a.identityId < b.identityId ? 1 : -1;
    }
    return b.index - a.index;
  });
  let bytes = Buffer.byteLength(serializeSnapshot(snapshot), "utf8");
  let evicted = 0;
  let next = 0;
  while (bytes >= limit && next < slots.length) {
    const slot = slots[next]!;
    slot.set(null);
    evicted += 1;
    next += 1;
    bytes = Buffer.byteLength(serializeSnapshot(snapshot), "utf8");
  }
  if (bytes >= maxSnapshotBytes) {
    throw new SnapshotTooLargeError(bytes, maxSnapshotBytes);
  }
  return { evicted, bytes };
}
