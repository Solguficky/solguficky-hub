import { readFile, stat } from "node:fs/promises";
import type { Loaded } from "../core/config.js";
import {
  type CommunitySnapshot,
  defaultRewindYear,
  maxSnapshotBytes,
  type PersonalSnapshot,
  validateCommunitySnapshot,
  validatePersonalSnapshot,
} from "./client/schema.js";

export { defaultRewindYear, maxSnapshotBytes };

// Замороженный снимок Rewind 2026, оболочечный JSON-конверт v1 (ADR-090,
// PER-951 §7): схема хранит личные данные только по identity_id, без
// сопоставления по Telegram-нику. Неизвестные ключи верхнего уровня
// отвергаются строго, как и файл больше 1 MiB (лимит etcd/Secret).
const allowedKeys = new Set([
  "schema_version",
  "year",
  "generated_at",
  "community",
  "personal_by_identity_id",
]);
const isoUtcPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;

export type Snapshot = {
  schemaVersion: 1;
  year: number;
  generatedAt: string;
  community: CommunitySnapshot;
  personalByIdentityId: ReadonlyMap<string, PersonalSnapshot>;
};

export type SnapshotEnvelope = {
  schema_version: 1;
  year: number;
  generated_at: string;
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidGeneratedAt(value: string): boolean {
  return isoUtcPattern.test(value) && !Number.isNaN(Date.parse(value));
}

export function parseSnapshot(text: string): Loaded<Snapshot> {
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
  const keys = Object.keys(parsed);
  if (keys.some((key) => !allowedKeys.has(key))) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (
    !Object.hasOwn(parsed, "schema_version") ||
    !Object.hasOwn(parsed, "community") ||
    !Object.hasOwn(parsed, "personal_by_identity_id")
  ) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (parsed["schema_version"] !== 1) {
    return {
      ok: false,
      error: "REWIND snapshot schema version is unsupported",
    };
  }
  const rawYear = parsed["year"];
  const year = rawYear === undefined ? defaultRewindYear : rawYear;
  if (typeof year !== "number" || !Number.isInteger(year) || year <= 0) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (year !== defaultRewindYear) {
    return { ok: false, error: "REWIND snapshot year must be 2026" };
  }
  const rawGeneratedAt = parsed["generated_at"];
  const generatedAt = rawGeneratedAt === undefined ? "" : rawGeneratedAt;
  if (typeof generatedAt !== "string") {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (rawGeneratedAt !== undefined && !isValidGeneratedAt(generatedAt)) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (!validateCommunitySnapshot(parsed["community"])) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  if (!isPlainObject(parsed["personal_by_identity_id"])) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }

  const personal = new Map<string, PersonalSnapshot>();
  for (const [identityId, record] of Object.entries(
    parsed["personal_by_identity_id"],
  )) {
    if (identityId === "" || !validatePersonalSnapshot(record)) {
      return { ok: false, error: "REWIND snapshot schema is invalid" };
    }
    personal.set(identityId, record);
  }

  return {
    ok: true,
    config: {
      schemaVersion: 1,
      year,
      generatedAt,
      community: parsed["community"],
      personalByIdentityId: personal,
    },
  };
}

export async function loadSnapshot(path: string): Promise<Loaded<Snapshot>> {
  try {
    const info = await stat(path);
    if (!info.isFile()) {
      return { ok: false, error: "REWIND snapshot path is not a file" };
    }
    if (info.size >= maxSnapshotBytes) {
      return { ok: false, error: "REWIND snapshot must be smaller than 1 MiB" };
    }
    const text = await readFile(path, "utf8");
    return parseSnapshot(text);
  } catch {
    return { ok: false, error: "REWIND snapshot cannot be read" };
  }
}

export function snapshotResponseFor(
  snapshot: Snapshot,
  identityId: string,
): SnapshotEnvelope {
  const own = snapshot.personalByIdentityId.get(identityId);
  return {
    schema_version: snapshot.schemaVersion,
    year: snapshot.year,
    generated_at: snapshot.generatedAt,
    community: snapshot.community,
    personal: own ?? null,
  };
}

export function snapshotDocument(snapshot: Snapshot): {
  schema_version: 1;
  year: number;
  generated_at: string;
  community: CommunitySnapshot;
  personal_by_identity_id: Record<string, PersonalSnapshot>;
} {
  return {
    schema_version: snapshot.schemaVersion,
    year: snapshot.year,
    generated_at: snapshot.generatedAt,
    community: snapshot.community,
    personal_by_identity_id: Object.fromEntries(
      snapshot.personalByIdentityId.entries(),
    ),
  };
}
