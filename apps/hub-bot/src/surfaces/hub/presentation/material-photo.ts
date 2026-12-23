import { z } from "zod";
import { uuidV7Of } from "../../../core/uuid-v7.js";
import type { MeetupMaterial } from "../meetups/port.js";
import {
  materialCaptionCandidate,
  materialTitleLimit,
} from "./material-input.js";
import { type MeetupHeading, submenuText } from "./screens/kit.js";

const PhotoInput = z.object({
  photo: z
    .array(
      z.object({
        file_id: z.string().min(1),
        file_unique_id: z.string().min(1),
      }),
    )
    .min(1),
});

export function materialPhoto(
  raw: unknown,
): { fileId: string; uniqueId: string } | undefined {
  const parsed = PhotoInput.safeParse(raw);
  if (!parsed.success) return undefined;
  const photo = parsed.data.photo.at(-1);
  return photo === undefined
    ? undefined
    : { fileId: photo.file_id, uniqueId: photo.file_unique_id };
}

// Одна и та же фотография в одной сходке остаётся той же командой при повторе.
export function materialPhotoId(meetupId: string, uniqueId: string): string {
  return uuidV7Of(
    JSON.stringify(["meetup-material-photo", meetupId, uniqueId]),
    0,
  );
}

export function nextPhotoNumber(materials: readonly MeetupMaterial[]): number {
  return (
    materials.reduce((maximum, material) => {
      if (
        material.source.kind !== "file" ||
        material.source.fileKind !== "photo"
      )
        return maximum;
      const match = /^Фото ([1-9]\d*)$/.exec(material.title);
      const number = match === null ? 0 : Number(match[1]);
      return Number.isSafeInteger(number) ? Math.max(maximum, number) : maximum;
    }, 0) + 1
  );
}

function indexedAlbumTitle(base: string, position: number): string {
  const suffix = ` (${position})`;
  const maxBase = materialTitleLimit - suffix.length;
  const trimmed =
    base.length <= maxBase ? base : base.slice(0, maxBase).trimEnd();
  return `${trimmed}${suffix}`;
}

/**
 * Планирует имена фотографий альбома до подтверждения (PER-939):
 * - альбом (N >= 2) с одной общей подписью `S`: `S (1)`, `S (2)`, ...;
 * - индивидуальные подписи отдельных фото сохраняются, фото без подписи
 *   получают `Фото N`, `Фото N+1`, ...;
 * - одно фото в медиа-группе получает свою подпись без суффикса либо `Фото N`.
 */
export function planAlbumTitles(
  photos: readonly { caption?: string; existingTitle?: string }[],
  startNumber: number,
): string[] {
  const captions = photos.map((photo) => {
    const candidate = materialCaptionCandidate({ caption: photo.caption });
    return candidate.title ?? candidate.clipped;
  });
  if (photos.length === 1) {
    return [photos[0]?.existingTitle ?? captions[0] ?? `Фото ${startNumber}`];
  }
  const present = captions.filter(
    (caption): caption is string => caption !== undefined,
  );
  if (present.length === 1) {
    const base = present[0] ?? "";
    return photos.map(
      (photo, index) =>
        photo.existingTitle ?? indexedAlbumTitle(base, index + 1),
    );
  }
  let next = startNumber;
  return photos.map((photo, index) => {
    if (photo.existingTitle !== undefined) return photo.existingTitle;
    const caption = captions[index];
    if (caption !== undefined) return caption;
    const title = `Фото ${next}`;
    next += 1;
    return title;
  });
}

export type AlbumTitlesInputResult =
  | { kind: "ok"; titles: string[] }
  | { kind: "error"; reason: string };

/**
 * Разбирает ответ на «Изменить названия» альбома (PER-939):
 * 1 строка — общая основа `S (1)`, `S (2)`, ..., ровно N строк через перенос —
 * индивидуальные имена по порядку.
 */
export function parseAlbumTitlesInput(
  rawText: string | undefined,
  count: number,
): AlbumTitlesInputResult {
  if (rawText === undefined || rawText.trim() === "") {
    return {
      kind: "error",
      reason:
        count === 1
          ? "Название должно быть текстом от 1 до 200 символов."
          : `Пришли названия текстом: 1 строку для всех фото или ровно ${count} строк через перенос — по одной на каждое фото.`,
    };
  }
  const lines = rawText.split(/\r?\n/).map((line) => line.trim());
  if (lines.length === 1) {
    const base = lines[0] ?? "";
    if (base === "" || base.length > materialTitleLimit) {
      return {
        kind: "error",
        reason: "Название должно быть текстом от 1 до 200 символов.",
      };
    }
    return {
      kind: "ok",
      titles:
        count === 1
          ? [base]
          : Array.from({ length: count }, (_, index) =>
              indexedAlbumTitle(base, index + 1),
            ),
    };
  }
  if (lines.length !== count) {
    return {
      kind: "error",
      reason: `Нужна 1 строка (общее название) или ровно ${count} строк через перенос, а пришло ${lines.length}.`,
    };
  }
  if (lines.some((line) => line === "")) {
    return {
      kind: "error",
      reason: "Каждая строка должна содержать непустое название.",
    };
  }
  if (lines.some((line) => line.length > materialTitleLimit)) {
    return {
      kind: "error",
      reason: "Каждое название должно быть не длиннее 200 символов.",
    };
  }
  return { kind: "ok", titles: lines };
}

export function albumConfirmationHtml(
  titles: readonly string[],
  escapeHtml: (value: string) => string,
  meetup: MeetupHeading,
): string {
  return submenuText(
    "Прикрепить альбом?",
    meetup,
    `Фотографий: ${titles.length}\n<pre>${escapeHtml(titles.join("\n"))}</pre>`,
  );
}
