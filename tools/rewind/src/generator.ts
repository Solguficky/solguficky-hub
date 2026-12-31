import { buildSnapshot } from "./compute.js";
import {
  defaultTotalBudgetBytes,
  isoTimestampPattern,
  maxAvatarBytes,
  parseSnapshot,
  serializeSnapshot,
} from "./snapshot.js";
import {
  type AvatarCompressor,
  enforceSnapshotBudget,
  fetchCompanionAvatars,
  resolveDisplayNames,
  type TelegramFetcher,
} from "./telegram.js";
import type { CuratedConfig, RawRewindData, SnapshotV1 } from "./types.js";

export type GenerateOptions = {
  raw: RawRewindData;
  config: CuratedConfig;
  generated_at?: string;
  fetcher?: TelegramFetcher;
  compressAvatar?: AvatarCompressor;
};

export type GenerateResult = {
  snapshot: SnapshotV1;
  json: string;
  bytes: number;
  evictedAvatars: number;
};

export async function generateSnapshot(
  options: GenerateOptions,
): Promise<GenerateResult> {
  const { raw, config } = options;
  const generatedAt = options.generated_at ?? new Date().toISOString();
  if (
    !isoTimestampPattern.test(generatedAt) ||
    Number.isNaN(Date.parse(generatedAt))
  ) {
    throw new Error(
      "generated_at: нужна непустая строка ISO-8601 UTC, например 2026-12-30T21:00:00Z",
    );
  }
  const profiles = await resolveDisplayNames(raw.identities, {
    ...(options.fetcher === undefined ? {} : { fetcher: options.fetcher }),
    overrides: config.display_name_overrides ?? {},
  });

  const avatarsEnabled = config.avatars?.enabled === true;
  let avatars: ReadonlyMap<string, string | null> = new Map();
  if (avatarsEnabled && options.fetcher !== undefined) {
    avatars = await fetchCompanionAvatars(raw.identities, {
      fetcher: options.fetcher,
      maxBytes: config.avatars?.max_bytes_per_avatar ?? maxAvatarBytes,
      ...(options.compressAvatar === undefined
        ? {}
        : { compress: options.compressAvatar }),
    });
  }

  const snapshot = buildSnapshot({
    raw,
    config,
    profiles,
    avatars,
    generated_at: generatedAt,
  });
  // Бюджет и вытеснение аватаров идут до строгого валидатора: иначе снимок,
  // перешагнувший 1 MiB из-за аватаров, был бы отвергнут вместо graceful-eviction.
  const { evicted, bytes } = enforceSnapshotBudget(
    snapshot,
    config.avatars?.max_total_snapshot_bytes ?? defaultTotalBudgetBytes,
  );
  const json = serializeSnapshot(snapshot);
  const finalCheck = parseSnapshot(json);
  if (!finalCheck.ok) {
    throw new Error(`снимок не прошёл валидатор: ${finalCheck.error}`);
  }
  return { snapshot, json, bytes, evictedAvatars: evicted };
}
