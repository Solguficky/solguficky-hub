// Каноническая внутренняя схема снимка Rewind 2026 v1 (PER-951, §7).
// Модуль чистый: его типы и проверки используют и сервер (`snapshot.ts`),
// и клиентский движок сторис. Никаких Node-only API здесь нет.

export const kindSlugs = [
  "quiz",
  "seasonal",
  "jazz",
  "concert",
  "outdoors",
  "barhopping",
  "book_club",
  "murino",
] as const;

export type KindSlug = (typeof kindSlugs)[number];

export type EdgeCase =
  | "zero_activity"
  | "one_meetup"
  | "auction_only"
  | "active";

export type ArchetypeSource = "override" | "generated" | "fallback";

export type ArchetypeAccent = KindSlug | "auction" | "community";

export type ChatCounterKey =
  | "beglov"
  | "ya_ne_pridu"
  | "i_bez_nas"
  | "top_drop"
  | "do_in_advance";

export type Portrait = {
  code: string;
  source: ArchetypeSource;
  title: string;
  subtitle: string;
  accent_slug: ArchetypeAccent;
  hat: string;
  props: string[];
  palette: string;
  tag: string;
};

export type ShareStatKey =
  | "attended_count"
  | "favorite_kind"
  | "peak_month"
  | "streak"
  | "unique_people_met"
  | "auction_badge"
  | "community_meetups"
  | "community_auction";

export type CommunitySnapshot = {
  cover: {
    working_title: string;
    frozen_at: string;
  };
  meetups: {
    total_count: number;
    active_months_count: number;
    by_month: Array<{ month: number; count: number }>;
    peak_months: Array<{ month: number; count: number }>;
    by_kind: Array<{
      slug: KindSlug;
      label: string;
      count: number;
      eligible_for_full_kind: boolean;
    }>;
    uncategorized_count: number;
    calendar: Array<{
      meetup_id: string;
      date: string;
      title: string;
      kind_slug: KindSlug | "";
      kind_label: string;
      tags: string[];
      attendees_count: number;
    }>;
  };
  highlights: {
    barhopping: {
      events_count: number;
      bars_total: number;
      bars_spring: number;
      bars_autumn: number;
      distance_km_min: number;
      distance_km_max: number;
    };
    cinema: {
      total_films: number;
      by_event: { cottage: number; halloween: number; new_year_stream: number };
      roulette_titles: string[];
    };
    music: {
      total_tracks: number;
      unique_tracks: number;
      playlists: { cottage: number; halloween: number };
      top_artists: Array<{ name: string; count: number }>;
      crossover_track: string;
      crossover_artists: string[];
      genres_overall: Array<{
        label: string;
        count: number;
        share_pct: number;
      }>;
      genres_by_playlist: {
        cottage: Array<{ label: string; count: number; share_pct: number }>;
        halloween: Array<{ label: string; count: number; share_pct: number }>;
      } | null;
    };
    quizzes: {
      team_name: string;
      games_count: number;
      awards_note: string | null;
    };
    secret_santa: {
      participants_count: number;
    };
  };
  chat: {
    counters: Array<{
      key: ChatCounterKey;
      label: string;
      count: number;
      note: string | null;
    }>;
    dates_rhetorical: {
      question: string;
      answer: string;
    };
    // Устаревшее поле для совместимости: канонический источник —
    // счётчик chat.counters с key = "do_in_advance".
    do_in_advance_note: string | null;
  };
  auction: {
    auction_id: string;
    lots_total: number;
    lots_sold: number;
    revenue_rub: number;
    donation_goal_rub: number;
    donation_goal_reached: boolean;
    bids_total: number;
    bids_manual: number;
    bids_proxy: number;
    participants_count: number;
    buyers_count: number;
    predictions_participants: number;
    raffle_tickets_count: number;
    creators_count: number;
    featured_lots: Array<{
      lot_id: string;
      title: string;
      image_asset: string | null;
    }>;
  };
  conditional_stories: {
    oprichnik_goyda: {
      chat_mentions: number;
      book_mentions: number | null;
    };
    halloween: {
      duration_hours: number;
      lectures: string[];
      // Исключено решением 31.12.2026; пустая строка для совместимости v1.
      food_story: string;
    };
    dnd: {
      players_count: number;
      has_gm: boolean;
    };
  };
};

export type PersonalSnapshot = {
  edge_case: EdgeCase;
  profile: {
    display_name: string;
  };
  meetups: {
    attended_count: number;
    attended_meetup_ids: string[];
    by_month: Array<{ month: number; count: number }>;
    peak_month: { month: number; count: number } | null;
    favorite_kinds: Array<{
      slug: KindSlug;
      label: string;
      count: number;
    }>;
    unique_people_met: number;
    consecutive_months_streak: number | null;
    full_kinds: Array<{
      slug: KindSlug;
      label: string;
      total_in_year: number;
    }>;
    single_meetup_highlight: {
      meetup_id: string;
      date: string;
      title: string;
      kind_label: string;
    } | null;
  };
  companions: Array<{
    display_name: string;
    initials: string;
    shared_meetups: number;
    avatar_data_url: string | null;
  }>;
  memories: {
    oprichnik_2026_08_15: boolean;
    halloween_2026_10_31: boolean;
    jazz_visits_count: 0 | 1 | 2;
    dnd_2026_02_28: boolean;
    murino_2026_03_01: boolean;
    cottage_2026_07_18: boolean;
  };
  auction: {
    roles: {
      bidder: boolean;
      buyer: boolean;
      creator: boolean;
      predictor_winner: boolean;
      raffle_participant: boolean;
      raffle_winner: boolean;
      set_collector: boolean;
    };
    bidding: {
      bids_count: number;
      lots_bid_on_count: number;
      purchases: Array<{
        lot_id: string;
        title: string;
        price_rub: number;
        image_asset: string | null;
      }>;
      total_spent_rub: number;
    } | null;
    creator: {
      lots_count: number;
      sold_revenue_rub: number;
      bids_count: number;
      lots: Array<{
        lot_id: string;
        title: string;
        sold: boolean;
        final_price_rub: number | null;
        image_asset: string | null;
      }>;
    } | null;
    predictions: {
      guessed_count: number;
      nominations_guessed: string[];
      is_prophet: boolean;
    } | null;
    raffle: {
      ticket_number: number;
      won: boolean;
    } | null;
    lot_sets_collected: string[];
  } | null;
  // Основной портрет = первый из portrait_candidates; null, если портрета
  // нет (0/0, personal = null, только билет розыгрыша).
  archetype: Portrait | null;
  // Все подходящие портреты в порядке примерки; опционален для старых v1.
  portrait_candidates?: Portrait[];
  share_card_defaults: {
    headline: string;
    subtitle: string;
    stats: Array<{
      key: ShareStatKey;
      label: string;
      value: string;
      default_enabled: boolean;
    }>;
  };
};

export const maxAvatarBytes = 16 * 1024;
export const maxSnapshotBytes = 1024 * 1024;
export const defaultRewindYear = 2026;

export const avatarDataUrlPattern =
  /^data:image\/(?:webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/;

// Каждый сегмент начинается с [a-z0-9]: `..`, скрытые сегменты, внешние URL и
// верхний регистр отвергаются; расширение — только webp/png/jpe?g/svg.
export const imageAssetPattern =
  /^\/app\/rewind\/assets\/(?:[a-z0-9][a-z0-9._-]*\/)*[a-z0-9][a-z0-9._-]*\.(?:webp|png|jpe?g|svg)$/;

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

export function isValidImageAsset(value: unknown): value is string {
  return typeof value === "string" && imageAssetPattern.test(value);
}

export function isValidAvatarDataUrl(value: unknown): value is string {
  return (
    typeof value === "string" &&
    utf8ByteLength(value) <= maxAvatarBytes &&
    avatarDataUrlPattern.test(value)
  );
}

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStr(value: unknown): value is string {
  return typeof value === "string";
}

function isNonEmptyStr(value: unknown): value is string {
  return typeof value === "string" && value.trim() !== "";
}

function isNum(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInt(value: unknown, min = 0): value is number {
  return isNum(value) && Number.isInteger(value) && value >= min;
}

function isBool(value: unknown): value is boolean {
  return typeof value === "boolean";
}

function isNullableStr(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isArrayOf<T>(
  value: unknown,
  predicate: (item: unknown) => item is T,
): value is T[] {
  return Array.isArray(value) && value.every(predicate);
}

function isKindSlug(value: unknown): value is KindSlug {
  return (
    typeof value === "string" &&
    (kindSlugs as readonly string[]).includes(value)
  );
}

function isKindSlugOrEmpty(value: unknown): value is KindSlug | "" {
  return value === "" || isKindSlug(value);
}

export const chatCounterKeys: readonly ChatCounterKey[] = [
  "beglov",
  "ya_ne_pridu",
  "i_bez_nas",
  "top_drop",
  "do_in_advance",
];

function isChatCounterKey(value: unknown): value is ChatCounterKey {
  return (
    typeof value === "string" &&
    (chatCounterKeys as readonly string[]).includes(value)
  );
}

// top_drop — общие совпадения поиска по чату, не число обзоров;
// do_in_advance — 13 сообщений с датой последнего. Оба требуют
// содержательную пометку note, прежние ключи допускают null.
function isValidChatCounterNote(key: ChatCounterKey, note: unknown): boolean {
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

function isPortrait(value: unknown): value is Portrait {
  return (
    isObj(value) &&
    isNonEmptyStr(value["code"]) &&
    (value["source"] === "override" ||
      value["source"] === "generated" ||
      value["source"] === "fallback") &&
    isStr(value["title"]) &&
    isStr(value["subtitle"]) &&
    (isKindSlug(value["accent_slug"]) ||
      value["accent_slug"] === "auction" ||
      value["accent_slug"] === "community") &&
    isStr(value["hat"]) &&
    isArrayOf(value["props"], isStr) &&
    isNonEmptyStr(value["palette"]) &&
    isStr(value["tag"])
  );
}

function isMonthCount(
  value: unknown,
): value is { month: number; count: number } {
  return (
    isObj(value) &&
    isInt(value["month"], 1) &&
    (value["month"] as number) <= 12 &&
    isInt(value["count"], 0)
  );
}

export function containsForbiddenNestedKey(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.some(containsForbiddenNestedKey);
  }
  if (!isObj(value)) {
    return false;
  }
  for (const [key, child] of Object.entries(value)) {
    if (
      key === "personal_by_identity_id" ||
      key === "personal_by_username" ||
      containsForbiddenNestedKey(child)
    ) {
      return true;
    }
  }
  return false;
}

// Проверяет приватные поля на любой глубине community и personal: аватар не
// больше 16 KiB и только data:image/(webp|jpeg|png), image_asset — только
// локальный путь /app/rewind/assets/... без traversal.
export function validatePrivacyFields(value: unknown): boolean {
  if (Array.isArray(value)) {
    return value.every(validatePrivacyFields);
  }
  if (!isObj(value)) {
    return true;
  }
  for (const [key, child] of Object.entries(value)) {
    if (key === "avatar_data_url" && child !== null) {
      if (!isValidAvatarDataUrl(child)) {
        return false;
      }
    }
    if (key === "image_asset" && child !== null) {
      if (!isValidImageAsset(child)) {
        return false;
      }
    }
    if (!validatePrivacyFields(child)) {
      return false;
    }
  }
  return true;
}

function isNoUsernameName(value: unknown): value is string {
  return isNonEmptyStr(value) && !value.includes("@");
}

function isInitials(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const codePoints = Array.from(value.trim());
  return codePoints.length >= 1 && codePoints.length <= 2;
}

function validateCalendarEntry(
  value: unknown,
): value is Record<string, unknown> {
  return (
    isObj(value) &&
    isNonEmptyStr(value["meetup_id"]) &&
    isNonEmptyStr(value["date"]) &&
    isStr(value["title"]) &&
    isKindSlugOrEmpty(value["kind_slug"]) &&
    isStr(value["kind_label"]) &&
    isArrayOf(value["tags"], isStr) &&
    isInt(value["attendees_count"], 0)
  );
}

function validateCommunity(value: unknown): value is CommunitySnapshot {
  if (!isObj(value)) return false;
  const cover = value["cover"];
  if (
    !isObj(cover) ||
    !isStr(cover["working_title"]) ||
    !isStr(cover["frozen_at"])
  ) {
    return false;
  }

  const meetups = value["meetups"];
  if (
    !isObj(meetups) ||
    !isInt(meetups["total_count"], 0) ||
    !isInt(meetups["active_months_count"], 0) ||
    !isArrayOf(meetups["by_month"], isMonthCount) ||
    !isArrayOf(meetups["peak_months"], isMonthCount) ||
    !isArrayOf(
      meetups["by_kind"],
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isKindSlug(item["slug"]) &&
        isStr(item["label"]) &&
        isInt(item["count"], 0) &&
        isBool(item["eligible_for_full_kind"]),
    ) ||
    !isInt(meetups["uncategorized_count"], 0) ||
    !isArrayOf(meetups["calendar"], validateCalendarEntry)
  ) {
    return false;
  }

  const highlights = value["highlights"];
  if (!isObj(highlights)) return false;
  const barhopping = highlights["barhopping"];
  const cinema = highlights["cinema"];
  const music = highlights["music"];
  const quizzes = highlights["quizzes"];
  const secretSanta = highlights["secret_santa"];
  const isGenre = (item: unknown): item is Record<string, unknown> =>
    isObj(item) &&
    isStr(item["label"]) &&
    isInt(item["count"], 0) &&
    isNum(item["share_pct"]);
  if (
    !isObj(barhopping) ||
    !isInt(barhopping["events_count"], 0) ||
    !isInt(barhopping["bars_total"], 0) ||
    !isInt(barhopping["bars_spring"], 0) ||
    !isInt(barhopping["bars_autumn"], 0) ||
    !isNum(barhopping["distance_km_min"]) ||
    !isNum(barhopping["distance_km_max"]) ||
    !isObj(cinema) ||
    !isInt(cinema["total_films"], 0) ||
    !isObj(cinema["by_event"]) ||
    !isInt(cinema["by_event"]["cottage"], 0) ||
    !isInt(cinema["by_event"]["halloween"], 0) ||
    !isInt(cinema["by_event"]["new_year_stream"], 0) ||
    !isArrayOf(cinema["roulette_titles"], isStr) ||
    !isObj(music) ||
    !isInt(music["total_tracks"], 0) ||
    !isInt(music["unique_tracks"], 0) ||
    !isObj(music["playlists"]) ||
    !isInt(music["playlists"]["cottage"], 0) ||
    !isInt(music["playlists"]["halloween"], 0) ||
    !isArrayOf(
      music["top_artists"],
      (item): item is Record<string, unknown> =>
        isObj(item) && isStr(item["name"]) && isInt(item["count"], 0),
    ) ||
    !isStr(music["crossover_track"]) ||
    !isArrayOf(music["crossover_artists"], isStr) ||
    !isArrayOf(music["genres_overall"], isGenre) ||
    !(
      music["genres_by_playlist"] === null ||
      (isObj(music["genres_by_playlist"]) &&
        isArrayOf(music["genres_by_playlist"]["cottage"], isGenre) &&
        isArrayOf(music["genres_by_playlist"]["halloween"], isGenre))
    ) ||
    !isObj(quizzes) ||
    !isStr(quizzes["team_name"]) ||
    !isInt(quizzes["games_count"], 0) ||
    !isNullableStr(quizzes["awards_note"]) ||
    !isObj(secretSanta) ||
    !isInt(secretSanta["participants_count"], 0)
  ) {
    return false;
  }

  const chat = value["chat"];
  if (
    !isObj(chat) ||
    !isArrayOf(
      chat["counters"],
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isChatCounterKey(item["key"]) &&
        isStr(item["label"]) &&
        isInt(item["count"], 0) &&
        isValidChatCounterNote(item["key"], item["note"]),
    ) ||
    !isObj(chat["dates_rhetorical"]) ||
    !isStr(chat["dates_rhetorical"]["question"]) ||
    !isStr(chat["dates_rhetorical"]["answer"]) ||
    !isNullableStr(chat["do_in_advance_note"])
  ) {
    return false;
  }

  const auction = value["auction"];
  if (
    !isObj(auction) ||
    !isStr(auction["auction_id"]) ||
    !isInt(auction["lots_total"], 0) ||
    !isInt(auction["lots_sold"], 0) ||
    !isInt(auction["revenue_rub"], 0) ||
    !isInt(auction["donation_goal_rub"], 0) ||
    !isBool(auction["donation_goal_reached"]) ||
    !isInt(auction["bids_total"], 0) ||
    !isInt(auction["bids_manual"], 0) ||
    !isInt(auction["bids_proxy"], 0) ||
    !isInt(auction["participants_count"], 0) ||
    !isInt(auction["buyers_count"], 0) ||
    !isInt(auction["predictions_participants"], 0) ||
    !isInt(auction["raffle_tickets_count"], 0) ||
    !isInt(auction["creators_count"], 0) ||
    !isArrayOf(
      auction["featured_lots"],
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isStr(item["lot_id"]) &&
        isStr(item["title"]) &&
        isNullableStr(item["image_asset"]),
    )
  ) {
    return false;
  }

  const stories = value["conditional_stories"];
  if (!isObj(stories)) return false;
  const oprichnik = stories["oprichnik_goyda"];
  const halloween = stories["halloween"];
  const dnd = stories["dnd"];
  return (
    isObj(oprichnik) &&
    isInt(oprichnik["chat_mentions"], 0) &&
    (oprichnik["book_mentions"] === null ||
      isInt(oprichnik["book_mentions"], 0)) &&
    isObj(halloween) &&
    isInt(halloween["duration_hours"], 0) &&
    isArrayOf(halloween["lectures"], isStr) &&
    isStr(halloween["food_story"]) &&
    isObj(dnd) &&
    isInt(dnd["players_count"], 0) &&
    isBool(dnd["has_gm"])
  );
}

function validatePersonal(value: unknown): value is PersonalSnapshot {
  if (!isObj(value)) return false;
  if (
    value["edge_case"] !== "zero_activity" &&
    value["edge_case"] !== "one_meetup" &&
    value["edge_case"] !== "auction_only" &&
    value["edge_case"] !== "active"
  ) {
    return false;
  }

  const profile = value["profile"];
  if (!isObj(profile) || !isNoUsernameName(profile["display_name"])) {
    return false;
  }

  const meetups = value["meetups"];
  if (!isObj(meetups)) return false;
  const highlight = meetups["single_meetup_highlight"];
  const peakMonth = meetups["peak_month"];
  if (
    !isInt(meetups["attended_count"], 0) ||
    !isArrayOf(meetups["attended_meetup_ids"], isStr) ||
    !isArrayOf(meetups["by_month"], isMonthCount) ||
    !(
      peakMonth === null ||
      (isMonthCount(peakMonth) && (peakMonth["count"] as number) > 0)
    ) ||
    !isArrayOf(
      meetups["favorite_kinds"],
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isKindSlug(item["slug"]) &&
        isStr(item["label"]) &&
        isInt(item["count"], 1),
    ) ||
    !isInt(meetups["unique_people_met"], 0) ||
    !(
      meetups["consecutive_months_streak"] === null ||
      isInt(meetups["consecutive_months_streak"], 3)
    ) ||
    !isArrayOf(
      meetups["full_kinds"],
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isKindSlug(item["slug"]) &&
        isStr(item["label"]) &&
        isInt(item["total_in_year"], 2),
    ) ||
    !(
      highlight === null ||
      (isObj(highlight) &&
        isStr(highlight["meetup_id"]) &&
        isStr(highlight["date"]) &&
        isStr(highlight["title"]) &&
        isStr(highlight["kind_label"]))
    )
  ) {
    return false;
  }
  const attendedCount = meetups["attended_count"] as number;
  const favoriteKinds = meetups["favorite_kinds"] as unknown[];
  const fullKinds = meetups["full_kinds"] as unknown[];
  if (attendedCount > 20) return false;
  if (
    attendedCount < 2 &&
    (peakMonth !== null || favoriteKinds.length > 0 || fullKinds.length > 0)
  ) {
    return false;
  }
  if (attendedCount !== 1 && highlight !== null) {
    return false;
  }

  const companions = value["companions"];
  if (
    !isArrayOf(
      companions,
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isNoUsernameName(item["display_name"]) &&
        isInitials(item["initials"]) &&
        isInt(item["shared_meetups"], 2) &&
        (item["avatar_data_url"] === null ||
          isValidAvatarDataUrl(item["avatar_data_url"])),
    ) ||
    companions.length > 3
  ) {
    return false;
  }

  const memories = value["memories"];
  if (
    !isObj(memories) ||
    !isBool(memories["oprichnik_2026_08_15"]) ||
    !isBool(memories["halloween_2026_10_31"]) ||
    !(
      memories["jazz_visits_count"] === 0 ||
      memories["jazz_visits_count"] === 1 ||
      memories["jazz_visits_count"] === 2
    ) ||
    !isBool(memories["dnd_2026_02_28"]) ||
    !isBool(memories["murino_2026_03_01"]) ||
    !isBool(memories["cottage_2026_07_18"])
  ) {
    return false;
  }

  const auction = value["auction"];
  if (auction !== null) {
    if (!isObj(auction)) return false;
    const roles = auction["roles"];
    const bidding = auction["bidding"];
    const creator = auction["creator"];
    const predictions = auction["predictions"];
    const raffle = auction["raffle"];
    if (
      !isObj(roles) ||
      !isBool(roles["bidder"]) ||
      !isBool(roles["buyer"]) ||
      !isBool(roles["creator"]) ||
      !isBool(roles["predictor_winner"]) ||
      !isBool(roles["raffle_participant"]) ||
      !isBool(roles["raffle_winner"]) ||
      !isBool(roles["set_collector"]) ||
      !(
        bidding === null ||
        (isObj(bidding) &&
          isInt(bidding["bids_count"], 0) &&
          isInt(bidding["lots_bid_on_count"], 0) &&
          isArrayOf(
            bidding["purchases"],
            (item): item is Record<string, unknown> =>
              isObj(item) &&
              isStr(item["lot_id"]) &&
              isStr(item["title"]) &&
              isInt(item["price_rub"], 0) &&
              isNullableStr(item["image_asset"]),
          ) &&
          isInt(bidding["total_spent_rub"], 0))
      ) ||
      !(
        creator === null ||
        (isObj(creator) &&
          isInt(creator["lots_count"], 0) &&
          isInt(creator["sold_revenue_rub"], 0) &&
          isInt(creator["bids_count"], 0) &&
          isArrayOf(
            creator["lots"],
            (item): item is Record<string, unknown> =>
              isObj(item) &&
              isStr(item["lot_id"]) &&
              isStr(item["title"]) &&
              isBool(item["sold"]) &&
              (item["final_price_rub"] === null ||
                isInt(item["final_price_rub"], 0)) &&
              isNullableStr(item["image_asset"]),
          ))
      ) ||
      !(
        predictions === null ||
        (isObj(predictions) &&
          isInt(predictions["guessed_count"], 1) &&
          isArrayOf(predictions["nominations_guessed"], isStr) &&
          isBool(predictions["is_prophet"]))
      ) ||
      !(
        raffle === null ||
        (isObj(raffle) &&
          isInt(raffle["ticket_number"], 1) &&
          isBool(raffle["won"]))
      ) ||
      !isArrayOf(auction["lot_sets_collected"], isStr)
    ) {
      return false;
    }
  }

  if (!Object.hasOwn(value, "archetype")) return false;
  const archetype = value["archetype"];
  if (archetype !== null && !isPortrait(archetype)) {
    return false;
  }
  if (Object.hasOwn(value, "portrait_candidates")) {
    const candidates = value["portrait_candidates"];
    if (!isArrayOf(candidates, isPortrait)) {
      return false;
    }
  }

  const shareCard = value["share_card_defaults"];
  if (
    !isObj(shareCard) ||
    !isStr(shareCard["headline"]) ||
    !isStr(shareCard["subtitle"]) ||
    !isArrayOf(
      shareCard["stats"],
      (item): item is Record<string, unknown> =>
        isObj(item) &&
        isShareStatKey(item["key"]) &&
        isStr(item["label"]) &&
        isStr(item["value"]) &&
        isBool(item["default_enabled"]),
    )
  ) {
    return false;
  }

  return true;
}

export function isShareStatKey(value: unknown): value is ShareStatKey {
  return (
    value === "attended_count" ||
    value === "favorite_kind" ||
    value === "peak_month" ||
    value === "streak" ||
    value === "unique_people_met" ||
    value === "auction_badge" ||
    value === "community_meetups" ||
    value === "community_auction"
  );
}

export function validateCommunitySnapshot(
  value: unknown,
): value is CommunitySnapshot {
  return (
    validateCommunity(value) &&
    validatePrivacyFields(value) &&
    !containsForbiddenNestedKey(value)
  );
}

export function validatePersonalSnapshot(
  value: unknown,
): value is PersonalSnapshot {
  return (
    validatePersonal(value) &&
    validatePrivacyFields(value) &&
    !containsForbiddenNestedKey(value)
  );
}
