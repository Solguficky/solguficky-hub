import { isKindSlug, isKindSlugOrEmpty } from "./kinds.js";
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

export const chatCounterKeys = [
  "beglov",
  "ya_ne_pridu",
  "i_bez_nas",
  "top_drop",
  "do_in_advance",
] as const;

export function isChatCounterKey(value: unknown): boolean {
  return (
    typeof value === "string" &&
    (chatCounterKeys as readonly string[]).includes(value)
  );
}

// top_drop — общие совпадения поиска по чату, а не число обзоров;
// do_in_advance — 13 сообщений с датой последнего. Оба требуют
// содержательную пометку note, прежние ключи допускают null.
export function isValidChatCounterNote(key: unknown, note: unknown): boolean {
  if (key === "top_drop") {
    if (typeof note !== "string" || note.trim() === "") return false;
    const normalized = note.toLowerCase();
    return (
      normalized.includes("не число обзоров") ||
      (normalized.includes("совпаден") && normalized.includes("поиск"))
    );
  }
  if (key === "do_in_advance") {
    return typeof note === "string" && note.trim() !== "";
  }
  return note === null || typeof note === "string";
}

export function isValidPortrait(value: unknown): boolean {
  if (!isPlainObject(value)) return false;
  const props = value["props"];
  return (
    typeof value["code"] === "string" &&
    value["code"] !== "" &&
    (value["source"] === "override" ||
      value["source"] === "generated" ||
      value["source"] === "fallback") &&
    typeof value["title"] === "string" &&
    typeof value["subtitle"] === "string" &&
    isAccentSlug(value["accent_slug"]) &&
    typeof value["hat"] === "string" &&
    Array.isArray(props) &&
    props.every((item) => typeof item === "string") &&
    typeof value["palette"] === "string" &&
    value["palette"] !== "" &&
    typeof value["tag"] === "string"
  );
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

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isNonNegInt(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

function isNonNegNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isAssetOrNull(value: unknown): value is string | null {
  return value === null || isValidImageAsset(value);
}

function isAvatarOrNull(value: unknown): value is string | null {
  return value === null || isValidAvatarDataUrl(value);
}

function hasNonNegInts(
  value: unknown,
  keys: readonly string[],
): value is Record<string, unknown> {
  return isPlainObject(value) && keys.every((key) => isNonNegInt(value[key]));
}

function isMonthEntry(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value["month"] === "number" &&
    Number.isInteger(value["month"]) &&
    value["month"] >= 1 &&
    value["month"] <= 12 &&
    isNonNegInt(value["count"])
  );
}

function isGenreEntry(value: unknown): boolean {
  return (
    isPlainObject(value) &&
    typeof value["label"] === "string" &&
    isNonNegInt(value["count"]) &&
    isNonNegNumber(value["share_pct"])
  );
}

function isGenreArray(value: unknown): boolean {
  return Array.isArray(value) && value.every(isGenreEntry);
}

function isAccentSlug(value: unknown): boolean {
  return value === "auction" || value === "community" || isKindSlug(value);
}

function validateCommunity(value: Record<string, unknown>): boolean {
  const cover = value["cover"];
  if (
    !isPlainObject(cover) ||
    !isString(cover["working_title"]) ||
    cover["working_title"] === "" ||
    !isString(cover["frozen_at"]) ||
    cover["frozen_at"] === ""
  ) {
    return false;
  }
  const meetups = value["meetups"];
  if (
    !isPlainObject(meetups) ||
    !isNonNegInt(meetups["total_count"]) ||
    !isNonNegInt(meetups["active_months_count"]) ||
    !isNonNegInt(meetups["uncategorized_count"]) ||
    !Array.isArray(meetups["by_month"]) ||
    !meetups["by_month"].every(isMonthEntry) ||
    !Array.isArray(meetups["peak_months"]) ||
    !meetups["peak_months"].every(isMonthEntry)
  ) {
    return false;
  }
  const byKind = meetups["by_kind"];
  if (
    !Array.isArray(byKind) ||
    !byKind.every(
      (entry) =>
        isPlainObject(entry) &&
        isKindSlug(entry["slug"]) &&
        isString(entry["label"]) &&
        isNonNegInt(entry["count"]) &&
        typeof entry["eligible_for_full_kind"] === "boolean",
    )
  ) {
    return false;
  }
  const calendar = meetups["calendar"];
  if (
    !Array.isArray(calendar) ||
    !calendar.every(
      (entry) =>
        isPlainObject(entry) &&
        isString(entry["meetup_id"]) &&
        isString(entry["date"]) &&
        isString(entry["title"]) &&
        isKindSlugOrEmpty(entry["kind_slug"]) &&
        (entry["kind_label"] === "" || isString(entry["kind_label"])) &&
        isStringArray(entry["tags"]) &&
        isNonNegInt(entry["attendees_count"]),
    )
  ) {
    return false;
  }

  const highlights = value["highlights"];
  if (!isPlainObject(highlights)) return false;
  const barhopping = highlights["barhopping"];
  if (!isPlainObject(barhopping)) return false;
  if (
    !hasNonNegInts(barhopping, [
      "events_count",
      "bars_total",
      "bars_spring",
      "bars_autumn",
    ]) ||
    !isNonNegNumber(barhopping["distance_km_min"]) ||
    !isNonNegNumber(barhopping["distance_km_max"])
  ) {
    return false;
  }
  const cinema = highlights["cinema"];
  if (
    !hasNonNegInts(cinema, ["total_films"]) ||
    !hasNonNegInts(cinema["by_event"], [
      "cottage",
      "halloween",
      "new_year_stream",
    ]) ||
    !isStringArray(cinema["roulette_titles"])
  ) {
    return false;
  }
  const music = highlights["music"];
  if (
    !hasNonNegInts(music, ["total_tracks", "unique_tracks"]) ||
    !hasNonNegInts(music["playlists"], ["cottage", "halloween"]) ||
    !Array.isArray(music["top_artists"]) ||
    !music["top_artists"].every(
      (artist) =>
        isPlainObject(artist) &&
        isString(artist["name"]) &&
        isNonNegInt(artist["count"]),
    ) ||
    !isString(music["crossover_track"]) ||
    !isStringArray(music["crossover_artists"]) ||
    !isGenreArray(music["genres_overall"])
  ) {
    return false;
  }
  const genresByPlaylist = music["genres_by_playlist"];
  if (
    genresByPlaylist !== null &&
    (!isPlainObject(genresByPlaylist) ||
      !isGenreArray(genresByPlaylist["cottage"]) ||
      !isGenreArray(genresByPlaylist["halloween"]))
  ) {
    return false;
  }
  const quizzes = highlights["quizzes"];
  if (
    !isPlainObject(quizzes) ||
    !isString(quizzes["team_name"]) ||
    !isNonNegInt(quizzes["games_count"]) ||
    !isNullableString(quizzes["awards_note"])
  ) {
    return false;
  }
  if (!hasNonNegInts(highlights["secret_santa"], ["participants_count"])) {
    return false;
  }

  const chat = value["chat"];
  if (
    !isPlainObject(chat) ||
    !Array.isArray(chat["counters"]) ||
    !chat["counters"].every(
      (counter) =>
        isPlainObject(counter) &&
        isChatCounterKey(counter["key"]) &&
        isString(counter["label"]) &&
        isNonNegInt(counter["count"]) &&
        isValidChatCounterNote(counter["key"], counter["note"]),
    )
  ) {
    return false;
  }
  const dates = chat["dates_rhetorical"];
  if (
    !isPlainObject(dates) ||
    !isString(dates["question"]) ||
    !isString(dates["answer"]) ||
    !isNullableString(chat["do_in_advance_note"])
  ) {
    return false;
  }

  const auction = value["auction"];
  if (!isPlainObject(auction)) return false;
  if (
    !isString(auction["auction_id"]) ||
    !hasNonNegInts(auction, [
      "lots_total",
      "lots_sold",
      "revenue_rub",
      "donation_goal_rub",
      "bids_total",
      "bids_manual",
      "bids_proxy",
      "participants_count",
      "buyers_count",
      "predictions_participants",
      "raffle_tickets_count",
      "creators_count",
    ]) ||
    typeof auction["donation_goal_reached"] !== "boolean" ||
    !Array.isArray(auction["featured_lots"]) ||
    !auction["featured_lots"].every(
      (lot) =>
        isPlainObject(lot) &&
        isString(lot["lot_id"]) &&
        isString(lot["title"]) &&
        isAssetOrNull(lot["image_asset"]),
    )
  ) {
    return false;
  }

  const stories = value["conditional_stories"];
  if (!isPlainObject(stories)) return false;
  const oprichnik = stories["oprichnik_goyda"];
  if (
    !isPlainObject(oprichnik) ||
    !hasNonNegInts(oprichnik, ["chat_mentions"]) ||
    (oprichnik["book_mentions"] !== null &&
      !isNonNegInt(oprichnik["book_mentions"]))
  ) {
    return false;
  }
  const halloween = stories["halloween"];
  if (
    !isPlainObject(halloween) ||
    !isNonNegNumber(halloween["duration_hours"]) ||
    !isStringArray(halloween["lectures"]) ||
    !isString(halloween["food_story"])
  ) {
    return false;
  }
  const dnd = stories["dnd"];
  if (
    !isPlainObject(dnd) ||
    !hasNonNegInts(dnd, ["players_count"]) ||
    typeof dnd["has_gm"] !== "boolean"
  ) {
    return false;
  }
  return true;
}

function validatePersonal(value: Record<string, unknown>): boolean {
  if (
    value["edge_case"] !== "zero_activity" &&
    value["edge_case"] !== "one_meetup" &&
    value["edge_case"] !== "auction_only" &&
    value["edge_case"] !== "active"
  ) {
    return false;
  }
  const profile = value["profile"];
  if (
    !isPlainObject(profile) ||
    !isString(profile["display_name"]) ||
    profile["display_name"] === ""
  ) {
    return false;
  }
  const meetups = value["meetups"];
  if (
    !isPlainObject(meetups) ||
    !isNonNegInt(meetups["attended_count"]) ||
    !isStringArray(meetups["attended_meetup_ids"]) ||
    !Array.isArray(meetups["by_month"]) ||
    !meetups["by_month"].every(isMonthEntry) ||
    (meetups["peak_month"] !== null && !isMonthEntry(meetups["peak_month"])) ||
    !Array.isArray(meetups["favorite_kinds"]) ||
    !meetups["favorite_kinds"].every(
      (kind) =>
        isPlainObject(kind) &&
        isKindSlug(kind["slug"]) &&
        isString(kind["label"]) &&
        isNonNegInt(kind["count"]),
    ) ||
    !isNonNegInt(meetups["unique_people_met"]) ||
    (meetups["consecutive_months_streak"] !== null &&
      !isNonNegInt(meetups["consecutive_months_streak"])) ||
    !Array.isArray(meetups["full_kinds"]) ||
    !meetups["full_kinds"].every(
      (kind) =>
        isPlainObject(kind) &&
        isKindSlug(kind["slug"]) &&
        isString(kind["label"]) &&
        isNonNegInt(kind["total_in_year"]),
    )
  ) {
    return false;
  }
  const single = meetups["single_meetup_highlight"];
  if (
    single !== null &&
    (!isPlainObject(single) ||
      !isString(single["meetup_id"]) ||
      !isString(single["date"]) ||
      !isString(single["title"]) ||
      !isString(single["kind_label"]))
  ) {
    return false;
  }

  if (
    !Array.isArray(value["companions"]) ||
    !value["companions"].every(
      (companion) =>
        isPlainObject(companion) &&
        isString(companion["display_name"]) &&
        companion["display_name"] !== "" &&
        isString(companion["initials"]) &&
        isNonNegInt(companion["shared_meetups"]) &&
        isAvatarOrNull(companion["avatar_data_url"]),
    )
  ) {
    return false;
  }

  const memories = value["memories"];
  if (
    !isPlainObject(memories) ||
    typeof memories["oprichnik_2026_08_15"] !== "boolean" ||
    typeof memories["halloween_2026_10_31"] !== "boolean" ||
    (memories["jazz_visits_count"] !== 0 &&
      memories["jazz_visits_count"] !== 1 &&
      memories["jazz_visits_count"] !== 2) ||
    typeof memories["dnd_2026_02_28"] !== "boolean" ||
    typeof memories["murino_2026_03_01"] !== "boolean" ||
    typeof memories["cottage_2026_07_18"] !== "boolean"
  ) {
    return false;
  }

  const auction = value["auction"];
  if (auction !== null) {
    if (!isPlainObject(auction)) return false;
    const roles = auction["roles"];
    if (
      !isPlainObject(roles) ||
      typeof roles["bidder"] !== "boolean" ||
      typeof roles["buyer"] !== "boolean" ||
      typeof roles["creator"] !== "boolean" ||
      typeof roles["predictor_winner"] !== "boolean" ||
      typeof roles["raffle_participant"] !== "boolean" ||
      typeof roles["raffle_winner"] !== "boolean" ||
      typeof roles["set_collector"] !== "boolean"
    ) {
      return false;
    }
    const bidding = auction["bidding"];
    if (bidding !== null) {
      if (
        !hasNonNegInts(bidding, ["bids_count", "lots_bid_on_count"]) ||
        !isNonNegNumber(bidding["total_spent_rub"]) ||
        !Array.isArray(bidding["purchases"]) ||
        !bidding["purchases"].every(
          (purchase) =>
            isPlainObject(purchase) &&
            isString(purchase["lot_id"]) &&
            isString(purchase["title"]) &&
            isNonNegNumber(purchase["price_rub"]) &&
            isAssetOrNull(purchase["image_asset"]),
        )
      ) {
        return false;
      }
    }
    const creator = auction["creator"];
    if (creator !== null) {
      if (
        !hasNonNegInts(creator, ["lots_count", "bids_count"]) ||
        !isNonNegNumber(creator["sold_revenue_rub"]) ||
        !Array.isArray(creator["lots"]) ||
        !creator["lots"].every(
          (lot) =>
            isPlainObject(lot) &&
            isString(lot["lot_id"]) &&
            isString(lot["title"]) &&
            typeof lot["sold"] === "boolean" &&
            (lot["final_price_rub"] === null ||
              isNonNegNumber(lot["final_price_rub"])) &&
            isAssetOrNull(lot["image_asset"]),
        )
      ) {
        return false;
      }
    }
    const predictions = auction["predictions"];
    if (predictions !== null) {
      if (
        !hasNonNegInts(predictions, ["guessed_count"]) ||
        !isStringArray(predictions["nominations_guessed"]) ||
        typeof predictions["is_prophet"] !== "boolean"
      ) {
        return false;
      }
    }
    const raffle = auction["raffle"];
    if (raffle !== null) {
      if (
        !hasNonNegInts(raffle, ["ticket_number"]) ||
        typeof raffle["won"] !== "boolean"
      ) {
        return false;
      }
    }
    if (!isStringArray(auction["lot_sets_collected"])) return false;
    if (
      !Object.hasOwn(auction, "bidding") ||
      !Object.hasOwn(auction, "creator") ||
      !Object.hasOwn(auction, "predictions") ||
      !Object.hasOwn(auction, "raffle")
    ) {
      return false;
    }
  }

  if (!Object.hasOwn(value, "archetype")) return false;
  const archetype = value["archetype"];
  if (archetype !== null && !isValidPortrait(archetype)) {
    return false;
  }
  if (Object.hasOwn(value, "portrait_candidates")) {
    const candidates = value["portrait_candidates"];
    if (
      !Array.isArray(candidates) ||
      !candidates.every((item) => isValidPortrait(item))
    ) {
      return false;
    }
  }
  const share = value["share_card_defaults"];
  const allowedStatKeys = new Set([
    "attended_count",
    "favorite_kind",
    "peak_month",
    "streak",
    "unique_people_met",
    "auction_badge",
    "community_meetups",
    "community_auction",
  ]);
  if (
    !isPlainObject(share) ||
    !isString(share["headline"]) ||
    !isString(share["subtitle"]) ||
    !Array.isArray(share["stats"]) ||
    !share["stats"].every(
      (stat) =>
        isPlainObject(stat) &&
        typeof stat["key"] === "string" &&
        allowedStatKeys.has(stat["key"]) &&
        isString(stat["label"]) &&
        isString(stat["value"]) &&
        typeof stat["default_enabled"] === "boolean",
    )
  ) {
    return false;
  }
  return true;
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
  const generatedAt = parsed["generated_at"];
  if (
    typeof generatedAt !== "string" ||
    !isoTimestampPattern.test(generatedAt) ||
    Number.isNaN(Date.parse(generatedAt)) ||
    !isPlainObject(parsed["community"]) ||
    !isPlainObject(parsed["personal_by_identity_id"])
  ) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }
  const communityResult = checkNested(parsed["community"], ["community"]);
  if (!communityResult.ok) return communityResult;
  if (!validateCommunity(parsed["community"])) {
    return { ok: false, error: "REWIND snapshot schema is invalid" };
  }

  const personal: Record<string, unknown> = {};
  for (const [identityId, record] of Object.entries(
    parsed["personal_by_identity_id"],
  )) {
    if (identityId === "" || !isPlainObject(record)) {
      return { ok: false, error: "REWIND snapshot schema is invalid" };
    }
    const result = checkNested(record, ["personal", identityId]);
    if (!result.ok) return result;
    if (!validatePersonal(record)) {
      return { ok: false, error: "REWIND snapshot schema is invalid" };
    }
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
