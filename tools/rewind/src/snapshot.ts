import {
  REWIND_SCHEMA_VERSION,
  REWIND_YEAR,
  type SnapshotV1,
} from "./types.js";

// Строгий валидатор конверта снимка Rewind 2026, совместимый с
// apps/hub-bot/src/mini-app/snapshot.ts (PER-976): тот же лимит файла < 1 MiB,
// те же 5 разрешённых ключей верхнего уровня, тот же рекурсивный запрет карт
// personal_by_identity_id и personal_by_username, плюс проверка вложенных
// avatar_data_url (К-1) и image_asset (К-3).

export const maxSnapshotBytes = 1024 * 1024;
export const maxAvatarBytes = 16 * 1024;
export const defaultTotalBudgetBytes = 1_000_000;

export const avatarDataUrlPattern =
  /^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;
export const imageAssetPattern =
  /^\/app\/rewind\/assets\/(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|svg)$/;
export const isoTimestampPattern =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/;

export const allowedTopLevelKeys = new Set([
  "schema_version",
  "year",
  "generated_at",
  "community",
  "personal_by_identity_id",
]);

export const forbiddenNestedKeys = new Set([
  "personal_by_identity_id",
  "personal_by_username",
]);

export type ParseSnapshotResult =
  { ok: true; snapshot: SnapshotV1 } | { ok: false; error: string };

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isValidAvatarDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Buffer.byteLength(value, "utf8") <= maxAvatarBytes &&
    avatarDataUrlPattern.test(value)
  );
}

export function isValidImageAsset(value: unknown): value is string {
  return (
    typeof value === "string" &&
    !value.includes("..") &&
    imageAssetPattern.test(value)
  );
}

function checkNested(
  value: unknown,
  path: string[],
): { ok: true } | { ok: false; error: string } {
  if (Array.isArray(value)) {
    for (const item of value) {
      const result = checkNested(item, path);
      if (!result.ok) return result;
    }
    return { ok: true };
  }
  if (!isPlainObject(value)) return { ok: true };
  for (const [key, child] of Object.entries(value)) {
    if (forbiddenNestedKeys.has(key)) {
      return { ok: false, error: "REWIND snapshot schema is invalid" };
    }
    if (key === "avatar_data_url" && child !== null) {
      if (!isValidAvatarDataUrl(child)) {
        return {
          ok: false,
          error: "REWIND snapshot avatar_data_url is invalid",
        };
      }
    }
    if (key === "image_asset" && child !== null) {
      if (!isValidImageAsset(child)) {
        return { ok: false, error: "REWIND snapshot image_asset is invalid" };
      }
    }
    if (key === "avatar_data_url" || key === "image_asset") {
      if (child === null) continue;
    }
    const result = checkNested(child, [...path, key]);
    if (!result.ok) return result;
  }
  return { ok: true };
}

export function parseSnapshot(text: string): ParseSnapshotResult {
  if (Buffer.byteLength(text, "utf8") >= maxSnapshotBytes) {
    return { ok: false, error: "REWIND snapshot must be smaller than 1 MiB" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return { ok: false, error: "REWIND snapshot is not valid JSON" };
  }
  if (!isPlainObject(parsed)) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  for (const key of Object.keys(parsed)) {
    if (!allowedTopLevelKeys.has(key)) {
      return { ok: false, error: "REWIND snapshot schema is invalid" };
    }
  }
  if (
    !Object.hasOwn(parsed, "schema_version") ||
    !Object.hasOwn(parsed, "community") ||
    !Object.hasOwn(parsed, "personal_by_identity_id")
  ) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (parsed["schema_version"] !== REWIND_SCHEMA_VERSION) {
    return {
      ok: false,
      error: "REWIND snapshot schema version is unsupported",
    };
  }
  const rawYear = parsed["year"];
  const year = rawYear === undefined ? REWIND_YEAR : rawYear;
  if (typeof year !== "number" || !Number.isInteger(year) || year <= 0) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (year !== REWIND_YEAR) {
    return { ok: false, error: "REWIND snapshot year must be 2026" };
  }
  const rawGeneratedAt = parsed["generated_at"];
  const generatedAt = rawGeneratedAt === undefined ? "" : rawGeneratedAt;
  if (
    typeof generatedAt !== "string" ||
    !isPlainObject(parsed["community"]) ||
    !isPlainObject(parsed["personal_by_identity_id"])
  ) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (
    generatedAt !== "" &&
    (!isoTimestampPattern.test(generatedAt) ||
      Number.isNaN(Date.parse(generatedAt)))
  ) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  const communityResult = checkNested(parsed["community"], ["community"]);
  if (!communityResult.ok) return communityResult;

  const personal: Record<string, unknown> = {};
  for (const [identityId, record] of Object.entries(
    parsed["personal_by_identity_id"],
  )) {
    if (identityId === "" || !isPlainObject(record)) {
      return { ok: false, error: "REWIND snapshot schema is invalid" };
    }
    const result = checkNested(record, ["personal", identityId]);
    if (!result.ok) return result;
    personal[identityId] = record;
  }

  return {
    ok: true,
    snapshot: {
      schema_version: 1,
      year: REWIND_YEAR,
      generated_at: generatedAt,
      community: parsed["community"] as SnapshotV1["community"],
      personal_by_identity_id:
        personal as SnapshotV1["personal_by_identity_id"],
    },
  };
}

export function serializeSnapshot(snapshot: SnapshotV1): string {
  return JSON.stringify(snapshot);
}

export function snapshotByteLength(snapshot: SnapshotV1): number {
  return Buffer.byteLength(serializeSnapshot(snapshot), "utf8");
}
