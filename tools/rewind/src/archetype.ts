import {
  isKindSlug,
  KIND_CANONICAL_ORDER,
  KIND_TIE_PRIORITY,
  type KindSlug,
} from "./kinds.js";
import type {
  AccentSlug,
  ArchetypeOverride,
  EdgeCase,
  PersonalSnapshot,
} from "./types.js";

type Gender = "m" | "f";
type Adjective = { m: string; f: string };

const ROLE_BY_KIND: Record<
  KindSlug,
  { slug: string; noun: string; gender: Gender; subtitle: string }
> = {
  book_club: {
    slug: "book_club",
    noun: "книголюб",
    gender: "m",
    subtitle: "Знает толк в книгах и домашних посиделках",
  },
  barhopping: {
    slug: "barhopping",
    noun: "бархоппер",
    gender: "m",
    subtitle: "Знает все бары на маршруте и не только",
  },
  quiz: {
    slug: "quiz",
    noun: "эрудит",
    gender: "m",
    subtitle: "Блещет эрудицией и берёт квизы нахрапом",
  },
  jazz: {
    slug: "jazz",
    noun: "джазмен",
    gender: "m",
    subtitle: "Любит джаз и красивые вечера",
  },
  concert: {
    slug: "concert",
    noun: "меломан",
    gender: "m",
    subtitle: "Живёт на концертах и собирает плейлисты",
  },
  outdoors: {
    slug: "outdoors",
    noun: "походник",
    gender: "m",
    subtitle: "Выходит из города за свежими впечатлениями",
  },
  seasonal: {
    slug: "seasonal",
    noun: "легенда сезонов",
    gender: "f",
    subtitle: "Душа главных событий сезона",
  },
  murino: {
    slug: "murino",
    noun: "житель Мурино",
    gender: "m",
    subtitle: "Умеет превращать встречу в домашний праздник",
  },
};

const ADJECTIVES_BY_KIND: Record<KindSlug, Adjective> = {
  quiz: { m: "квизовый", f: "квизовая" },
  seasonal: { m: "сезонный", f: "сезонная" },
  jazz: { m: "джазовый", f: "джазовая" },
  concert: { m: "концертный", f: "концертная" },
  outdoors: { m: "походный", f: "походная" },
  barhopping: { m: "барный", f: "барная" },
  book_club: { m: "книжный", f: "книжная" },
  murino: { m: "муринский", f: "муринская" },
};

const TAG_ADJECTIVES: Readonly<Record<string, Adjective>> = {
  murino: { m: "муринский", f: "муринская" },
  jazz: { m: "джазовый", f: "джазовая" },
  forest: { m: "лесной", f: "лесная" },
  lighthouse: { m: "маячный", f: "маячная" },
  halloween: { m: "хэллоуинский", f: "хэллоуинская" },
  cottage: { m: "коттеджный", f: "коттеджная" },
  dnd: { m: "ролевой", f: "ролевая" },
  new_year: { m: "новогодний", f: "новогодняя" },
  swap: { m: "гаражный", f: "гаражная" },
};

const TAG_TIE_ORDER = [
  "murino",
  "jazz",
  "forest",
  "lighthouse",
  "halloween",
  "cottage",
  "dnd",
  "new_year",
  "swap",
];

const AUCTION_ADJECTIVES: Readonly<Record<string, Adjective>> = {
  auction_creator: { m: "аукционный", f: "аукционная" },
  auction_prophet: { m: "прозорливый", f: "прозорливая" },
  auction_active: { m: "азартный", f: "азартная" },
};

const FESTIVE_ADJECTIVE: Adjective = { m: "новогодний", f: "новогодняя" };

export type AttendedMeetupForArchetype = {
  kind_slug: KindSlug | "";
  tags: readonly string[];
  date: string;
};

export type ArchetypeContext = {
  identityId: string;
  edgeCase: EdgeCase;
  attendedMeetups: readonly AttendedMeetupForArchetype[];
  kindTotals: ReadonlyMap<KindSlug, number>;
  tagTotals: ReadonlyMap<string, number>;
  auction: PersonalSnapshot["auction"] | null;
  override?: ArchetypeOverride;
};

export type BuiltArchetype = PersonalSnapshot["archetype"];

function capitalize(text: string): string {
  if (text === "") return text;
  return text[0]!.toUpperCase() + text.slice(1);
}

function formatTitle(
  adjective: Adjective,
  gender: Gender,
  noun: string,
): string {
  const word = gender === "m" ? adjective.m : adjective.f;
  return capitalize(`${word} ${noun}`);
}

function fallback(
  edgeCase: Exclude<EdgeCase, "active">,
  attendedMeetups: readonly AttendedMeetupForArchetype[],
  auction: PersonalSnapshot["auction"] | null,
): BuiltArchetype {
  if (edgeCase === "zero_activity") {
    return {
      code: "fallback_start_2027",
      source: "fallback",
      title: "Герой нового года",
      subtitle: "Впереди целый год встреч — с тобой будет ещё теплее",
      accent_slug: "community",
    };
  }
  if (edgeCase === "one_meetup") {
    const only = attendedMeetups[0];
    const accent: AccentSlug =
      only !== undefined && only.kind_slug !== ""
        ? only.kind_slug
        : "community";
    return {
      code: "fallback_first_meetup",
      source: "fallback",
      title: "Начало положено",
      subtitle: "Первая встреча уже вписана в итоги года",
      accent_slug: accent,
    };
  }
  if (auction?.creator !== null && auction?.creator !== undefined) {
    return {
      code: "fallback_auction_creator",
      source: "fallback",
      title: "Творец аукциона",
      subtitle:
        "Твои работы стали частью общего праздника — ждём на сходках 2027",
      accent_slug: "auction",
    };
  }
  if (auction?.roles.buyer === true) {
    return {
      code: "fallback_auction_patron",
      source: "fallback",
      title: "Меценат аукциона",
      subtitle: "Спасибо за щедрость — до встречи на живых сходках 2027",
      accent_slug: "auction",
    };
  }
  if (auction?.predictions?.is_prophet === true) {
    return {
      code: "fallback_auction_prophet",
      source: "fallback",
      title: "Пророк аукциона",
      subtitle: "Ты угадал главное — проверим интуицию на сходках 2027",
      accent_slug: "auction",
    };
  }
  return {
    code: "fallback_auction_hero",
    source: "fallback",
    title: "Герой аукциона",
    subtitle: "Твой азарт украсил аукцион — увидимся на сходках 2027",
    accent_slug: "auction",
  };
}

type RankedKind = {
  slug: KindSlug;
  visited: number;
  total: number;
  share: number;
  priority: number;
};

export function rankKinds(
  visitedCounts: ReadonlyMap<KindSlug, number>,
  kindTotals: ReadonlyMap<KindSlug, number>,
): RankedKind[] {
  const ranked: RankedKind[] = [];
  for (const [slug, visited] of visitedCounts) {
    if (visited <= 0) continue;
    const total = kindTotals.get(slug) ?? 0;
    ranked.push({
      slug,
      visited,
      total,
      share: total > 0 ? visited / total : 0,
      priority: KIND_TIE_PRIORITY.indexOf(slug),
    });
  }
  ranked.sort((a, b) => {
    if (b.visited !== a.visited) return b.visited - a.visited;
    if (a.total !== b.total) return a.total - b.total;
    if (b.share !== a.share) return b.share - a.share;
    return a.priority - b.priority;
  });
  return ranked;
}

function roleFromTags(tags: ReadonlySet<string>): {
  slug: string;
  noun: string;
  gender: Gender;
  subtitle: string;
} | null {
  if (tags.has("dnd")) {
    return {
      slug: "dnd",
      noun: "ролевик",
      gender: "m",
      subtitle: "За пару часов проживает целую историю",
    };
  }
  if (tags.has("garagesale") || tags.has("swap")) {
    return {
      slug: "swap",
      noun: "барахольщик",
      gender: "m",
      subtitle: "Находит сокровища там, где другие видят старые вещи",
    };
  }
  if (tags.has("guest_visit") || tags.has("informal")) {
    return {
      slug: "informal",
      noun: "солегуфик",
      gender: "m",
      subtitle: "Ценит тёплые встречи без формальностей",
    };
  }
  return null;
}

function adjectiveForKind(
  slug: KindSlug,
  attendedMeetups: readonly AttendedMeetupForArchetype[],
): Adjective {
  const tags = new Set<string>();
  for (const meetup of attendedMeetups) {
    if (meetup.kind_slug !== slug) continue;
    for (const tag of meetup.tags) tags.add(tag);
  }
  const bright = [...tags]
    .filter((tag) => TAG_ADJECTIVES[tag] !== undefined)
    .sort((a, b) => {
      const orderA = TAG_TIE_ORDER.indexOf(a);
      const orderB = TAG_TIE_ORDER.indexOf(b);
      if (orderA !== orderB) return orderA - orderB;
      return a.localeCompare(b);
    });
  if (bright[0] !== undefined) {
    const adjective = TAG_ADJECTIVES[bright[0]];
    if (adjective !== undefined) return adjective;
  }
  return ADJECTIVES_BY_KIND[slug];
}

export function buildArchetype(context: ArchetypeContext): BuiltArchetype {
  if (context.override !== undefined) {
    return {
      code: context.override.code,
      source: "override",
      title: context.override.title,
      subtitle: context.override.subtitle,
      accent_slug: context.override.accent_slug,
    };
  }
  if (context.attendedMeetups.length === 1) {
    return fallback("one_meetup", context.attendedMeetups, context.auction);
  }
  if (context.edgeCase !== "active") {
    return fallback(context.edgeCase, context.attendedMeetups, context.auction);
  }

  const visitedCounts = new Map<KindSlug, number>();
  const visitedTags = new Set<string>();
  for (const meetup of context.attendedMeetups) {
    if (meetup.kind_slug !== "") {
      visitedCounts.set(
        meetup.kind_slug,
        (visitedCounts.get(meetup.kind_slug) ?? 0) + 1,
      );
    }
    for (const tag of meetup.tags) visitedTags.add(tag);
  }
  const ranked = rankKinds(visitedCounts, context.kindTotals);

  let role: {
    slug: string;
    noun: string;
    gender: Gender;
    subtitle: string;
  };
  if (ranked.length > 0) {
    const first = ranked[0]!;
    role = ROLE_BY_KIND[first.slug];
  } else {
    role = roleFromTags(visitedTags) ?? {
      slug: "community",
      noun: "солегуфик",
      gender: "m",
      subtitle: "Был частью года и его больших историй",
    };
  }

  type AdjectiveCandidate = { sourceSlug: string; adjective: Adjective };
  const candidates: AdjectiveCandidate[] = [];
  if (
    context.auction?.creator !== null &&
    context.auction?.creator !== undefined
  ) {
    candidates.push({
      sourceSlug: "auction_creator",
      adjective: AUCTION_ADJECTIVES["auction_creator"]!,
    });
  }
  if (context.auction?.predictions?.is_prophet === true) {
    candidates.push({
      sourceSlug: "auction_prophet",
      adjective: AUCTION_ADJECTIVES["auction_prophet"]!,
    });
  }
  if (
    context.auction !== null &&
    (context.auction.roles.bidder ||
      context.auction.roles.buyer ||
      context.auction.roles.predictor_winner ||
      context.auction.roles.raffle_participant ||
      context.auction.roles.raffle_winner ||
      context.auction.roles.set_collector)
  ) {
    candidates.push({
      sourceSlug: "auction_active",
      adjective: AUCTION_ADJECTIVES["auction_active"]!,
    });
  }
  for (const item of ranked.slice(1)) {
    candidates.push({
      sourceSlug: item.slug,
      adjective: adjectiveForKind(item.slug, context.attendedMeetups),
    });
  }
  const tagCandidates = [...visitedTags]
    .filter((tag) => TAG_ADJECTIVES[tag] !== undefined)
    .sort((a, b) => {
      const totalA = context.tagTotals.get(a) ?? 0;
      const totalB = context.tagTotals.get(b) ?? 0;
      if (totalA !== totalB) return totalA - totalB;
      const orderA = TAG_TIE_ORDER.indexOf(a);
      const orderB = TAG_TIE_ORDER.indexOf(b);
      if (orderA !== orderB) return orderA - orderB;
      return a.localeCompare(b);
    });
  for (const tag of tagCandidates) {
    candidates.push({
      sourceSlug: tag,
      adjective: TAG_ADJECTIVES[tag]!,
    });
  }
  candidates.push({ sourceSlug: "festive", adjective: FESTIVE_ADJECTIVE });

  const chosen =
    candidates.find((candidate) => candidate.sourceSlug !== role.slug) ??
    candidates[candidates.length - 1]!;

  const accent: AccentSlug = isKindSlug(role.slug) ? role.slug : "community";
  return {
    code: `${chosen.sourceSlug}_${role.slug}`,
    source: "generated",
    title: formatTitle(chosen.adjective, role.gender, role.noun),
    subtitle: role.subtitle,
    accent_slug: accent,
  };
}

// Проверка, что разметка kind не изменилась внезапно: канонический порядок
// используется в community.meetups.by_kind и favorite_kinds.
export const canonicalKindOrder: readonly KindSlug[] = KIND_CANONICAL_ORDER;
