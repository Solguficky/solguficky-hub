import { pluralizeFact } from "./plural.js";
import type {
  ArchetypeAccent,
  CommunitySnapshot,
  EdgeCase,
  KindSlug,
  PersonalSnapshot,
  Portrait,
} from "./schema.js";
import { isValidAvatarDataUrl } from "./schema.js";

// Построитель единой динамической истории Rewind 2026 (PER-977/PER-982,
// PER-978): финальный порядок кадров монтажной, 2 такта внутри слайда,
// 3 неблокирующих интерактива, финал без таймера. Чистый TS без DOM.

export type SlideKind =
  | "cover"
  | "calendar"
  | "companions"
  | "memory_jazz"
  | "memory_dnd"
  | "memory_murino"
  | "memory_oprichnik"
  | "community_barhopping"
  | "memory_cottage"
  | "community_music"
  | "community_genres"
  | "community_cinema"
  | "memory_halloween"
  | "community_auction_totals"
  | "personal_auction"
  | "community_chat"
  | "community_dates"
  | "community_secret_santa"
  | "personal_archetype"
  | "closing"
  | "final_cards";

export const slideKinds: readonly SlideKind[] = [
  "cover",
  "calendar",
  "companions",
  "memory_jazz",
  "memory_dnd",
  "memory_murino",
  "memory_oprichnik",
  "community_barhopping",
  "memory_cottage",
  "community_music",
  "community_genres",
  "community_cinema",
  "memory_halloween",
  "community_auction_totals",
  "personal_auction",
  "community_chat",
  "community_dates",
  "community_secret_santa",
  "personal_archetype",
  "closing",
  "final_cards",
];

export type ChapterId =
  | "year"
  | "memories"
  | "music"
  | "auction"
  | "outro"
  | "memory";

export type SlideStat = {
  label: string;
  value: string;
};

export type SlideInteraction = {
  id: string;
  label: string;
  kind: "reveal" | "share-card" | "custom";
};

export const barsInteractionId = "bars-guess";
export const cinemaInteractionId = "cinema-roulette";
export const portraitInteractionId = "portrait-flip";

export type CompanionSlideView = {
  displayName: string;
  initials: string;
  sharedMeetups: number;
  avatarDataUrl: string | null;
};

export type SlideTone = "Q" | "U" | "Y" | "R" | "I";

export type Slide = {
  id: string;
  kind: SlideKind;
  chapter: ChapterId;
  tone: SlideTone;
  index: number;
  durationMs: number;
  animationMs: number;
  title: string;
  subtitle?: string | undefined;
  body?: string | undefined;
  lines: string[];
  stats: SlideStat[];
  imageAsset?: string | null | undefined;
  companions?: CompanionSlideView[] | undefined;
  interactive?: SlideInteraction | undefined;
  twoBeats?: boolean | undefined;
  beatLabels?: readonly [string, string] | undefined;
  beatAtMs?: number | undefined;
};

export type DeckChapter = {
  id: ChapterId;
  label: string;
  firstSlideIndex: number;
  slideIds: string[];
};

export type SlideDeck = {
  slides: Slide[];
  chapters: DeckChapter[];
};

export type DeckOptions = {
  order?: readonly SlideKind[];
  animationMs?: number;
  interactions?: boolean;
  slideDurationMs?: number;
};

export type DeckInput = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
};

export const defaultAnimationMs = 700;
export const finalSlideDurationMs = 0;

export const chapterLabels: Readonly<Record<ChapterId, string>> = {
  year: "Год в цифрах",
  memories: "Наши встречи",
  music: "Музыка и кино",
  auction: "Аукцион",
  outro: "К концу года",
  memory: "На память",
};

const bannedPatientPhrase = /безмолвн[а-яё]*\s+пациент[а-яё]*/giu;
const bannedLotPhrase =
  /(?:свын[а-яё]*|костяной\s+инженер[а-яё]*|обличи[а-яё]*\s+гуфен[а-яё]*)/giu;
const bannedLotMarkers = ["свын", "костяной инженер", "обличия гуфена"];

export function sanitizeStoryText(text: string): string {
  return text
    .replace(bannedPatientPhrase, "Книжный клуб #1")
    .replace(bannedLotPhrase, "лот сообщества");
}

export function isBannedLotTitle(title: string): boolean {
  const normalized = title.toLowerCase();
  return bannedLotMarkers.some((marker) => normalized.includes(marker));
}

function clean(text: string): string {
  return sanitizeStoryText(text);
}

function cleanLines(lines: readonly string[]): string[] {
  return lines.map(clean).filter((line) => line.trim() !== "");
}

function displayNameWithoutUsername(name: string): string {
  return name
    .replace(/@[A-Za-z0-9_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateGraphemes(
  text: string,
  maxGraphemes: number,
  ellipsis = "…",
): string {
  const trimmed = text.trim();
  if (maxGraphemes <= 0) return "";
  let segments: string[];
  try {
    if (typeof Intl.Segmenter === "function") {
      segments = Array.from(
        new Intl.Segmenter("ru", { granularity: "grapheme" }).segment(trimmed),
        (entry) => entry.segment,
      );
    } else {
      segments = Array.from(trimmed);
    }
  } catch {
    segments = Array.from(trimmed);
  }
  if (segments.length <= maxGraphemes) return trimmed;
  const head = segments.slice(0, Math.max(1, maxGraphemes - 1)).join("");
  return `${head}${ellipsis}`;
}

function initialsOf(name: string): string {
  const words = name
    .split(/\s+/)
    .map((word) => word.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((word) => word !== "");
  if (words.length === 0) return "•";
  const first = words.slice(0, 2).map((word) => [...word][0] ?? "");
  return (
    Array.from(first.join("").toLocaleUpperCase("ru")).slice(0, 2).join("") ||
    "•"
  );
}

export function companionsForStory(
  personal: PersonalSnapshot | null,
): CompanionSlideView[] {
  if (personal === null) return [];
  const companions: CompanionSlideView[] = [];
  for (const companion of personal.companions) {
    if (companion.shared_meetups < 2) continue;
    const displayName = displayNameWithoutUsername(companion.display_name);
    const initials =
      Array.from(companion.initials.trim()).slice(0, 2).join("") ||
      (displayName !== "" ? initialsOf(displayName) : "•");
    const safeName = displayName !== "" ? displayName : initials;
    companions.push({
      displayName: truncateGraphemes(safeName, 18),
      initials,
      sharedMeetups: companion.shared_meetups,
      avatarDataUrl: isValidAvatarDataUrl(companion.avatar_data_url)
        ? companion.avatar_data_url
        : null,
    });
  }
  companions.sort((left, right) => {
    if (right.sharedMeetups !== left.sharedMeetups) {
      return right.sharedMeetups - left.sharedMeetups;
    }
    const byName = left.displayName.localeCompare(right.displayName, "ru");
    if (byName !== 0) return byName;
    return left.initials.localeCompare(right.initials, "ru");
  });
  return companions.slice(0, 3);
}

function isPortraitLike(value: unknown): value is Portrait {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record["code"] === "string" &&
    typeof record["title"] === "string" &&
    record["title"].trim() !== "" &&
    typeof record["subtitle"] === "string"
  );
}

// Все подходящие портреты в порядке примерки; при 0/0, personal = null и
// «только билет розыгрыша» список пуст — портрет не выдумывается.
export function portraitCandidatesForStory(
  personal: PersonalSnapshot | null,
): Portrait[] {
  if (personal === null) return [];
  const candidates = personal.portrait_candidates;
  if (Array.isArray(candidates) && candidates.length > 0) {
    return candidates.filter(isPortraitLike).map((portrait) => ({
      ...portrait,
      title: clean(portrait.title),
      subtitle: clean(portrait.subtitle),
      tag: clean(portrait.tag),
    }));
  }
  if (isPortraitLike(personal.archetype)) {
    const portrait = personal.archetype;
    return [
      {
        ...portrait,
        title: clean(portrait.title),
        subtitle: clean(portrait.subtitle),
        tag: clean(portrait.tag),
      },
    ];
  }
  return [];
}

export type ResolvedArchetype = {
  code: string;
  source: "override" | "generated" | "fallback";
  title: string;
  subtitle: string;
  accentSlug: ArchetypeAccent;
};

export function resolveArchetype(
  personal: PersonalSnapshot | null,
): ResolvedArchetype | null {
  const portrait = portraitCandidatesForStory(personal)[0];
  if (portrait === undefined) return null;
  return {
    code: portrait.code,
    source: portrait.source,
    title: portrait.title,
    subtitle: portrait.subtitle,
    accentSlug: portrait.accent_slug ?? "community",
  };
}

export type PersonalAuctionRoles = {
  badges: string[];
  rows: string[];
};

function formatRub(value: number): string {
  return `${value.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽`;
}

// Роли личного аукциона: бейджи-плашки и строки метрик без потери ролей
// (PER-983 #8). Повторяющиеся числа объединены в одну строку одной роли.
export function personalAuctionRoles(
  auction: NonNullable<PersonalSnapshot["auction"]>,
): PersonalAuctionRoles {
  const badges: string[] = [];
  const rows: string[] = [];
  const creator = auction.creator;
  const bidding = auction.bidding;
  const predictions = auction.predictions;
  const raffle = auction.raffle;
  const sets = auction.lot_sets_collected ?? [];

  if (creator !== null) {
    badges.push(
      `${creator.lots_count} ${pluralizeFact(creator.lots_count, "лот", "лота", "лотов")}`,
    );
    rows.push(
      `Лотов: ${creator.lots_count} · ставок на лоты: ${creator.bids_count}`,
    );
    rows.push(`выручка: ${formatRub(creator.sold_revenue_rub)}`);
  }
  if (
    bidding !== null &&
    (bidding.bids_count > 0 || bidding.purchases.length > 0)
  ) {
    if (bidding.bids_count > 0) {
      badges.push(
        `${bidding.bids_count} ${pluralizeFact(bidding.bids_count, "ставка", "ставки", "ставок")}`,
      );
      const purchases =
        bidding.purchases.length > 0
          ? ` · покупок: ${bidding.purchases.length}`
          : "";
      rows.push(
        `Ставок: ${bidding.bids_count} · лотов в борьбе: ${bidding.lots_bid_on_count}${purchases}`,
      );
    } else if (bidding.purchases.length > 0) {
      badges.push(
        `${bidding.purchases.length} ${pluralizeFact(bidding.purchases.length, "покупка", "покупки", "покупок")}`,
      );
      rows.push(`покупок: ${bidding.purchases.length}`);
    }
  }
  if (predictions !== null && predictions.guessed_count > 0) {
    badges.push(
      `${predictions.guessed_count} ${pluralizeFact(predictions.guessed_count, "точный прогноз", "точных прогноза", "точных прогнозов")}`,
    );
    rows.push(`Точных прогнозов: ${predictions.guessed_count}`);
    if (predictions.is_prophet) {
      rows.push("Максимум попаданий —");
      rows.push("номинация «Пророк Аукциона»");
    }
  }
  if (raffle !== null) {
    if (raffle.won) {
      badges.push("Победа в розыгрыше");
      rows.push(`Билет №${raffle.ticket_number} — счастливый`);
    } else {
      badges.push("Билет в розыгрыше");
      rows.push(`Билет №${raffle.ticket_number} — в розыгрыше`);
    }
  }
  if (sets.length > 0) {
    badges.push(
      `${sets.length} ${pluralizeFact(sets.length, "сет", "сета", "сетов")}`,
    );
    rows.push(
      `Собрано: ${sets.length} ${pluralizeFact(sets.length, "сет", "сета", "сетов")}`,
    );
  }
  // Плашка остаётся короткой (PER-983, ревью Astra #8): 1–2 основных токена
  // до 22 знаков, все уникальные числа и роли — в строках метрик по тактам.
  const shortBadges: string[] = [];
  for (const badge of badges) {
    if (shortBadges.length >= 2) break;
    const candidate = [...shortBadges, badge].join(" · ");
    if (shortBadges.length === 0 || [...candidate].length <= 22) {
      shortBadges.push(badge);
    }
  }
  return { badges: shortBadges, rows };
}

export const personalAuctionRowsPerBeat = 6;

export function personalAuctionHasOverflow(
  auction: NonNullable<PersonalSnapshot["auction"]>,
): boolean {
  return personalAuctionRoles(auction).rows.length > personalAuctionRowsPerBeat;
}

export function personalAuctionHasVisibleRoles(
  auction: PersonalSnapshot["auction"],
): boolean {
  if (auction === null) return false;
  if (auction.bidding !== null && auction.bidding.bids_count > 0) return true;
  if (auction.bidding !== null && auction.bidding.purchases.length > 0) {
    return true;
  }
  if (auction.creator !== null) return true;
  if (auction.predictions !== null && auction.predictions.guessed_count > 0) {
    return true;
  }
  if (auction.raffle !== null) return true;
  if (auction.lot_sets_collected.length > 0) return true;
  return false;
}

export function isOnlyFailedPredictions(
  auction: PersonalSnapshot["auction"],
): boolean {
  if (auction === null) return false;
  const bids = auction.bidding?.bids_count ?? 0;
  const purchases = auction.bidding?.purchases.length ?? 0;
  const guessed = auction.predictions?.guessed_count ?? 0;
  return (
    bids === 0 &&
    purchases === 0 &&
    auction.creator === null &&
    auction.raffle === null &&
    auction.lot_sets_collected.length === 0 &&
    guessed === 0
  );
}

export function effectiveEdgeCase(personal: PersonalSnapshot | null): EdgeCase {
  if (personal === null) return "zero_activity";
  const attended = personal.meetups.attended_count;
  const auctionVisible = personalAuctionHasVisibleRoles(personal.auction);
  if (attended === 0) {
    return auctionVisible ? "auction_only" : "zero_activity";
  }
  if (attended === 1 && !auctionVisible) return "one_meetup";
  return "active";
}

export function closingPhrase(attendedCount: number): string {
  return attendedCount >= 1
    ? "Спасибо за этот год. А куда ты нас позовёшь в следующем?"
    : "Спасибо за этот год. Увидимся на сходках в следующем?";
}

type SlideBuild = {
  slide: Slide;
  show: boolean;
};

function makeSlide(
  kind: SlideKind,
  chapter: ChapterId,
  tone: SlideTone,
  durationMs: number,
  animationMs: number,
  title: string,
  extra: Partial<Slide> = {},
): Slide {
  return {
    id: kind,
    kind,
    chapter,
    tone,
    index: 0,
    durationMs,
    animationMs,
    title: clean(title),
    lines: [],
    stats: [],
    ...extra,
  };
}

function duration(baseMs: number, options: DeckOptions): number {
  void options;
  return baseMs;
}

function chatCounter(
  community: CommunitySnapshot,
  key: CommunitySnapshot["chat"]["counters"][number]["key"],
  fallback: number,
): number {
  return (
    community.chat.counters.find((counter) => counter.key === key)?.count ??
    fallback
  );
}

function pluralMeetups(count: number): string {
  if (count % 10 === 1 && count % 100 !== 11) return "сходка";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) {
    return "сходки";
  }
  return "сходок";
}

function buildSlides(input: DeckInput, options: DeckOptions): Slide[] {
  const community = input.community;
  const personal = input.personal;
  const animationMs = options.animationMs ?? defaultAnimationMs;
  const interactions = options.interactions !== false;
  const attended = personal?.meetups.attended_count ?? 0;
  const portraits = portraitCandidatesForStory(personal);
  const companions = companionsForStory(personal);
  const memories = personal?.memories ?? null;
  const auction = personal?.auction ?? null;
  const auctionVisible =
    auction !== null &&
    !isOnlyFailedPredictions(auction) &&
    personalAuctionHasVisibleRoles(auction);
  const creator = auction?.creator ?? null;
  const hasBids =
    auction !== null &&
    auction.bidding !== null &&
    (auction.bidding.bids_count > 0 || auction.bidding.purchases.length > 0);
  const totalMeetups = community.meetups.total_count;
  const yaNePridu = chatCounter(community, "ya_ne_pridu", 36);

  const slides: Slide[] = [];
  const add = (
    kind: SlideKind,
    chapter: ChapterId,
    tone: SlideTone,
    durationMs: number,
    title: string,
    extra: Partial<Slide> = {},
  ): void => {
    slides.push(
      makeSlide(kind, chapter, tone, durationMs, animationMs, title, extra),
    );
  };

  add(
    "cover",
    "year",
    "Q",
    duration(durationSec(5.2), options),
    `${yaNePridu} раз → ${totalMeetups} ${pluralMeetups(totalMeetups)}`,
    { lines: ["Я не приду → 20 сходок"] },
  );

  add(
    "calendar",
    "year",
    "U",
    duration(durationSec(attended > 0 ? 6.9 : 5.2), options),
    attended > 0 ? "Год и ты" : "Календарь",
    {
      ...(attended > 0
        ? {
            twoBeats: true,
            beatLabels: ["Все 20 встреч", "Твои встречи"] as const,
          }
        : {}),
    },
  );

  if (companions.length > 0) {
    add(
      "companions",
      "year",
      "Q",
      duration(durationSec(5.8), options),
      companions.length === 1 ? "Напарник по сходкам" : "С кем чаще",
      { companions },
    );
  }

  if (memories !== null && memories.jazz_visits_count >= 1) {
    add(
      "memory_jazz",
      "memories",
      "Q",
      duration(durationSec(6.9), options),
      "Джазогуфики",
      {
        twoBeats: true,
        beatLabels: ["31 января", "29 августа"] as const,
      },
    );
  }

  if (memories?.dnd_2026_02_28 === true) {
    add(
      "memory_dnd",
      "memories",
      "Y",
      duration(durationSec(5), options),
      "Первая партия D&D",
    );
  }

  if (memories?.murino_2026_03_01 === true) {
    add(
      "memory_murino",
      "memories",
      "Q",
      duration(durationSec(5), options),
      "В Мурине",
    );
  }

  if (memories?.oprichnik_2026_08_15 === true) {
    add(
      "memory_oprichnik",
      "memories",
      "U",
      duration(durationSec(5), options),
      "Гойда!",
    );
  }

  add(
    "community_barhopping",
    "memories",
    "Y",
    duration(durationSec(6.8), options),
    "Бархоппинги",
    interactions
      ? {
          interactive: {
            id: barsInteractionId,
            label: "Угадать число баров",
            kind: "custom",
          },
        }
      : {},
  );

  if (memories?.cottage_2026_07_18 === true) {
    add(
      "memory_cottage",
      "memories",
      "Q",
      duration(durationSec(5.2), options),
      "Коттедж",
    );
  }

  add(
    "community_music",
    "music",
    "R",
    duration(durationSec(5.8), options),
    "Два плейлиста",
  );

  add(
    "community_genres",
    "music",
    "U",
    duration(durationSec(5.8), options),
    "Жанры",
  );

  add(
    "community_cinema",
    "music",
    "U",
    duration(durationSec(7.2), options),
    "Кинорулетка",
    interactions
      ? {
          interactive: {
            id: cinemaInteractionId,
            label: "Крутить рулетку",
            kind: "custom",
          },
        }
      : {},
  );

  if (memories?.halloween_2026_10_31 === true) {
    add(
      "memory_halloween",
      "music",
      "Q",
      duration(durationSec(5.8), options),
      "Лекторий",
    );
  }

  add(
    "community_auction_totals",
    "auction",
    "Q",
    duration(durationSec(6.9), options),
    "Финал аукциона",
    {
      twoBeats: true,
      beatLabels: ["До удара", "Продано!"] as const,
    },
  );

  if (auctionVisible && auction !== null) {
    const worksOnly = creator !== null && !hasBids;
    add(
      "personal_auction",
      "auction",
      "Y",
      duration(durationSec(5.8), options),
      worksOnly ? "Твои работы" : "Твой аукцион",
      personalAuctionHasOverflow(auction)
        ? { twoBeats: true, beatLabels: ["Роли", "Подробно"] as const }
        : {},
    );
  }

  add(
    "community_chat",
    "outro",
    "U",
    duration(durationSec(8.6), options),
    "Мемы в цифрах",
    {
      twoBeats: true,
      beatLabels: ["В чате", "Делай всё заранее"] as const,
    },
  );

  add(
    "community_dates",
    "outro",
    "U",
    duration(durationSec(5.5), options),
    "Вопрос года",
  );

  add(
    "community_secret_santa",
    "outro",
    "Y",
    duration(durationSec(5.2), options),
    "Тайный Санта",
  );

  if (portraits.length > 0) {
    add(
      "personal_archetype",
      "memory",
      "U",
      duration(durationSec(6.8), options),
      "Твой портрет",
      interactions
        ? {
            interactive: {
              id: portraitInteractionId,
              label: "Открыть портрет",
              kind: "reveal",
            },
          }
        : {},
    );
  }

  add(
    "closing",
    "memory",
    "Q",
    duration(durationSec(5.8), options),
    "Обращение",
    {
      body: closingPhrase(attended),
      lines: [
        attended >= 1
          ? "Спасибо за этот год. А куда ты нас позовёшь в следующем?"
          : "Спасибо за этот год. Увидимся на сходках в следующем?",
      ],
    },
  );

  add("final_cards", "memory", "I", finalSlideDurationMs, "Итоги года");

  return slides
    .filter((slide) => slide.kind !== undefined)
    .map((slide) => {
      if (slide.twoBeats === true && slide.beatAtMs === undefined) {
        slide.beatAtMs = slide.kind === "community_chat" ? 4300 : 3450;
      }
      return slide;
    });
}

function durationSec(seconds: number): number {
  return Math.round(seconds * 1000);
}

export function buildDeck(
  input: DeckInput,
  options: DeckOptions = {},
): SlideDeck {
  const ordered = orderSlides(buildSlides(input, options), options.order);
  ordered.forEach((slide, index) => {
    slide.index = index;
  });
  const chapters: DeckChapter[] = [];
  for (const [index, slide] of ordered.entries()) {
    const last = chapters[chapters.length - 1];
    if (last !== undefined && last.id === slide.chapter) {
      last.slideIds.push(slide.id);
    } else {
      chapters.push({
        id: slide.chapter,
        label: chapterLabels[slide.chapter],
        firstSlideIndex: index,
        slideIds: [slide.id],
      });
    }
  }
  return { slides: ordered, chapters };
}

function orderSlides(
  slides: Slide[],
  order: readonly SlideKind[] | undefined,
): Slide[] {
  if (order === undefined || order.length === 0) return slides;
  const rank = new Map<SlideKind, number>();
  for (const [index, kind] of order.entries()) {
    if (!rank.has(kind)) rank.set(kind, index);
  }
  return slides
    .map((slide, index) => ({ slide, index }))
    .sort((left, right) => {
      const leftRank = rank.get(left.slide.kind);
      const rightRank = rank.get(right.slide.kind);
      if (leftRank !== undefined && rightRank !== undefined) {
        return leftRank - rightRank || left.index - right.index;
      }
      if (leftRank !== undefined) return -1;
      if (rightRank !== undefined) return 1;
      return left.index - right.index;
    })
    .map((entry) => entry.slide);
}

export function deckText(slide: Slide): string {
  return [
    slide.title,
    slide.subtitle ?? "",
    slide.body ?? "",
    ...slide.lines,
    ...slide.stats.flatMap((stat) => [stat.label, stat.value]),
  ].join("\n");
}

export type { KindSlug };
