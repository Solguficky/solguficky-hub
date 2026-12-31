import type {
  ArchetypeAccent,
  CommunitySnapshot,
  EdgeCase,
  KindSlug,
  PersonalSnapshot,
} from "./schema.js";
import { isValidAvatarDataUrl } from "./schema.js";

// Чистый построитель колоды видимых слайдов (PER-981, PER-951 §1.2, §2.2,
// §4, §5). Без DOM: его зовут и клиентский плеер, и unit-тесты. Финальный
// порядок, скин и выбор интерактивов накладываются через DeckOptions/тему
// (PER-977/PER-978), движок и правила видимости при этом не переписываются.

export type SlideKind =
  | "cover"
  | "community_scale"
  | "community_barhopping"
  | "community_cinema"
  | "community_music"
  | "community_quizzes"
  | "community_secret_santa"
  | "community_chat"
  | "community_auction_totals"
  | "memory_oprichnik"
  | "memory_halloween"
  | "memory_jazz"
  | "memory_dnd"
  | "memory_murino"
  | "memory_cottage"
  | "personal_single_meetup"
  | "personal_meetups_summary"
  | "personal_favorite_kind"
  | "personal_rhythm"
  | "personal_streak"
  | "personal_full_kinds"
  | "personal_companions"
  | "personal_archetype"
  | "personal_auction_bidding"
  | "personal_auction_creator"
  | "personal_auction_predictions"
  | "personal_auction_raffle"
  | "personal_auction_sets"
  | "invitation_2027"
  | "share_card";

export const slideKinds: readonly SlideKind[] = [
  "cover",
  "community_scale",
  "community_barhopping",
  "community_cinema",
  "community_music",
  "community_quizzes",
  "community_secret_santa",
  "community_chat",
  "community_auction_totals",
  "memory_oprichnik",
  "memory_halloween",
  "memory_jazz",
  "memory_dnd",
  "memory_murino",
  "memory_cottage",
  "personal_single_meetup",
  "personal_meetups_summary",
  "personal_favorite_kind",
  "personal_rhythm",
  "personal_streak",
  "personal_full_kinds",
  "personal_companions",
  "personal_archetype",
  "personal_auction_bidding",
  "personal_auction_creator",
  "personal_auction_predictions",
  "personal_auction_raffle",
  "personal_auction_sets",
  "invitation_2027",
  "share_card",
];

export type ChapterId =
  | "year"
  | "memories"
  | "personal"
  | "auction"
  | "invitation"
  | "share";

export type SlideStat = {
  label: string;
  value: string;
};

export type SlideInteraction = {
  id: string;
  label: string;
  kind: "reveal" | "share-card" | "custom";
};

export type CompanionSlideView = {
  displayName: string;
  initials: string;
  sharedMeetups: number;
  avatarDataUrl: string | null;
};

export type Slide = {
  id: string;
  kind: SlideKind;
  chapter: ChapterId;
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
  slideDurationMs?: number;
  animationMs?: number;
  interactions?: boolean;
};

export type DeckInput = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
};

export const defaultSlideDurationMs = 6000;
export const defaultAnimationMs = 700;

export const chapterLabels: Readonly<Record<ChapterId, string>> = {
  year: "Год сообщества",
  memories: "Воспоминания",
  personal: "Твои сходки",
  auction: "Аукцион",
  invitation: "2027",
  share: "Карточка",
};

const monthNames = [
  "Январь",
  "Февраль",
  "Март",
  "Апрель",
  "Май",
  "Июнь",
  "Июль",
  "Август",
  "Сентябрь",
  "Октябрь",
  "Ноябрь",
  "Декабрь",
] as const;

const monthGenitive = [
  "январе",
  "феврале",
  "марте",
  "апреле",
  "мае",
  "июне",
  "июле",
  "августе",
  "сентябре",
  "октябре",
  "ноябре",
  "декабре",
] as const;

const bannedPatientPhrase = /безмолвн[а-яё]*\s+пациент[а-яё]*/giu;
const bannedLotPhrase =
  /(?:свын[а-яё]*|костяной\s+инженер[а-яё]*|обличи[а-яё]*\s+гуфен[а-яё]*)/giu;
const bannedLotMarkers = ["свын", "костяной инженер", "обличия гуфена"];

export function monthName(month: number): string {
  return monthNames[month - 1] ?? `${month}`;
}

export function monthIn(month: number): string {
  return monthGenitive[month - 1] ?? `${month}`;
}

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
  // Строго без @username: если генератор по ошибке положил ник, он не
  // попадает на экран — остаётся только человеческая часть или пусто.
  return name
    .replace(/@[A-Za-z0-9_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
    companions.push({
      displayName: displayName !== "" ? displayName : initials,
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

export type ResolvedArchetype = {
  code: string;
  source: "override" | "generated" | "fallback";
  title: string;
  subtitle: string;
  accentSlug: ArchetypeAccent;
};

const fallbackArchetypes: Readonly<
  Record<
    EdgeCase,
    { code: string; title: string; subtitle: string; accent: ArchetypeAccent }
  >
> = {
  zero_activity: {
    code: "fallback_start_2027",
    title: "Новый согуфик",
    subtitle: "Впереди — первая сходка и целый год вместе",
    accent: "community",
  },
  one_meetup: {
    code: "fallback_one_meetup",
    title: "Начало положено",
    subtitle: "Первая сходка года — с неё всё и начинается",
    accent: "community",
  },
  auction_only: {
    code: "fallback_auction_only",
    title: "Меценат аукциона",
    subtitle: "Поддержал аукцион сообщества — до встречи на сходке",
    accent: "auction",
  },
  active: {
    code: "fallback_active",
    title: "Согуфик года",
    subtitle: "Был рядом, и год получился общим",
    accent: "community",
  },
};

export function fallbackArchetype(edgeCase: EdgeCase): ResolvedArchetype {
  const fallback = fallbackArchetypes[edgeCase];
  return {
    code: fallback.code,
    source: "fallback",
    title: fallback.title,
    subtitle: fallback.subtitle,
    accentSlug: fallback.accent,
  };
}

export function resolveArchetype(
  personal: PersonalSnapshot | null,
  edgeCase: EdgeCase,
): ResolvedArchetype {
  const raw = personal?.archetype;
  if (
    raw !== undefined &&
    raw !== null &&
    typeof raw === "object" &&
    typeof raw.title === "string" &&
    raw.title.trim() !== ""
  ) {
    return {
      code: raw.code,
      source: raw.source,
      title: clean(raw.title),
      subtitle: clean(raw.subtitle ?? ""),
      accentSlug: raw.accent_slug ?? "community",
    };
  }
  return fallbackArchetype(edgeCase);
}

type AuctionRolesView = {
  visible: boolean;
  onlyFailed: boolean;
  slides: Slide[];
};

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

function auctionSlides(
  auction: PersonalSnapshot["auction"],
  baseDuration: number,
  animationMs: number,
): AuctionRolesView {
  if (auction === null) {
    return { visible: false, onlyFailed: false, slides: [] };
  }
  const onlyFailed = isOnlyFailedPredictions(auction);
  if (onlyFailed || !personalAuctionHasVisibleRoles(auction)) {
    return { visible: false, onlyFailed, slides: [] };
  }

  const slides: Slide[] = [];
  const bidding = auction.bidding;
  const purchases = bidding?.purchases ?? [];
  if (bidding !== null && (bidding.bids_count > 0 || purchases.length > 0)) {
    const lines = cleanLines([
      ...purchases.map(
        (lot) =>
          `Куплено: «${lot.title}» — ${lot.price_rub.toLocaleString("ru-RU")} ₽`,
      ),
      ...(purchases.length > 0
        ? [
            `Всего покупок: ${bidding.total_spent_rub.toLocaleString("ru-RU")} ₽`,
          ]
        : []),
    ]);
    slides.push({
      id: "personal-auction-bidding",
      kind: "personal_auction_bidding",
      chapter: "auction",
      durationMs: baseDuration,
      animationMs,
      title:
        purchases.length > 0 ? "Ставки и покупки" : "Твои ставки на аукционе",
      subtitle: "Ты был в зале — спасибо за азарт и поддержку",
      lines,
      stats: [
        { label: "Ставок", value: String(bidding.bids_count) },
        { label: "Лотов в борьбе", value: String(bidding.lots_bid_on_count) },
      ],
    });
  }

  if (auction.creator !== null) {
    const creator = auction.creator;
    const lots = creator.lots;
    const lines = cleanLines([
      "Спасибо за работы — они сделали аукцион особенным",
      ...lots.map((lot) =>
        lot.sold && lot.final_price_rub !== null
          ? `«${lot.title}» — продано за ${lot.final_price_rub.toLocaleString("ru-RU")} ₽`
          : `«${lot.title}» — ${lot.sold ? "продано" : "в поисках хозяина"}`,
      ),
    ]);
    slides.push({
      id: "personal-auction-creator",
      kind: "personal_auction_creator",
      chapter: "auction",
      durationMs: baseDuration,
      animationMs,
      title: "Ты — креатор аукциона",
      subtitle: "Твои работы и благодарность сообщества",
      lines,
      stats: [
        { label: "Лотов", value: String(creator.lots_count) },
        {
          label: "Выручка, ₽",
          value: creator.sold_revenue_rub.toLocaleString("ru-RU"),
        },
        { label: "Ставок на лоты", value: String(creator.bids_count) },
      ],
    });
  }

  if (auction.predictions !== null && auction.predictions.guessed_count > 0) {
    const predictions = auction.predictions;
    const lines = cleanLines([
      ...predictions.nominations_guessed.map(
        (nomination) => `Угадано: ${nomination}`,
      ),
      ...(predictions.is_prophet
        ? ["Максимум попаданий — номинация «Пророк Аукциона»"]
        : []),
    ]);
    slides.push({
      id: "personal-auction-predictions",
      kind: "personal_auction_predictions",
      chapter: "auction",
      durationMs: baseDuration,
      animationMs,
      title: predictions.is_prophet ? "Пророк Аукциона" : "Твои прогнозы",
      subtitle: "Точность, которая удивила даже ведущего",
      lines,
      stats: [{ label: "Попаданий", value: String(predictions.guessed_count) }],
    });
  }

  if (auction.raffle !== null) {
    const raffle = auction.raffle;
    slides.push({
      id: "personal-auction-raffle",
      kind: "personal_auction_raffle",
      chapter: "auction",
      durationMs: baseDuration,
      animationMs,
      title: raffle.won ? "Победа в розыгрыше" : "Билет розыгрыша",
      subtitle: raffle.won
        ? "Твой билет оказался счастливым"
        : "Ты был в игре до самого финала",
      lines: cleanLines([
        `Билет №${raffle.ticket_number}`,
        raffle.won
          ? "И он выиграл!"
          : "В этот раз удача улыбнулась другому — впереди новые розыгрыши",
      ]),
      stats: [{ label: "Номер билета", value: String(raffle.ticket_number) }],
    });
  }

  if (auction.lot_sets_collected.length > 0) {
    const sets = cleanLines(auction.lot_sets_collected);
    slides.push({
      id: "personal-auction-sets",
      kind: "personal_auction_sets",
      chapter: "auction",
      durationMs: baseDuration,
      animationMs,
      title: "Ты собрал сет",
      subtitle: "Целый набор лотов — в одни руки",
      lines: sets,
      stats: [
        {
          label: "Сетов",
          value: String(auction.lot_sets_collected.length),
        },
      ],
    });
  }

  return { visible: slides.length > 0, onlyFailed, slides };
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

function personalSlides(
  personal: PersonalSnapshot | null,
  edge: EdgeCase,
  baseDuration: number,
  animationMs: number,
  interactions: boolean,
): Slide[] {
  const slides: Slide[] = [];
  const meetups = personal?.meetups;

  if (
    personal !== null &&
    meetups !== undefined &&
    (edge === "one_meetup" || meetups.single_meetup_highlight !== null)
  ) {
    const highlight = meetups.single_meetup_highlight;
    const calendarEntry =
      highlight === null ? personal.meetups.attended_meetup_ids[0] : undefined;
    const titleText = highlight
      ? `«${highlight.title}»`
      : calendarEntry !== undefined
        ? "Твоя первая сходка"
        : "Твоя первая сходка";
    const dateLabel = highlight ? highlight.date : "";
    const kindLabel = highlight ? highlight.kind_label : "";
    slides.push({
      id: "personal-single-meetup",
      kind: "personal_single_meetup",
      chapter: "personal",
      durationMs: baseDuration,
      animationMs,
      title: "Начало положено",
      subtitle: clean(
        [dateLabel, kindLabel].filter((part) => part !== "").join(" · "),
      ),
      body: clean(
        `Эта встреча — ${titleText}. С неё начинается твой год в сообществе.`,
      ),
      lines: cleanLines([
        "Одна встреча — и уже часть общей истории",
        "В 2027 году сходок будет ещё больше — приходи чаще",
      ]),
      stats: [{ label: "Встреч в 2026", value: "1" }],
    });
  }

  if (
    personal !== null &&
    meetups !== undefined &&
    edge === "active" &&
    meetups.attended_count >= 1
  ) {
    slides.push({
      id: "personal-meetups-summary",
      kind: "personal_meetups_summary",
      chapter: "personal",
      durationMs: baseDuration,
      animationMs,
      title: `${meetups.attended_count} ${
        meetups.attended_count % 10 === 1 && meetups.attended_count % 100 !== 11
          ? "сходка"
          : [2, 3, 4].includes(meetups.attended_count % 10) &&
              ![12, 13, 14].includes(meetups.attended_count % 100)
            ? "сходки"
            : "сходок"
      } в 2026 году`,
      subtitle: "Ты был рядом — и это главное",
      lines: cleanLines(
        meetups.unique_people_met > 0
          ? [`Людей рядом: ${meetups.unique_people_met}`]
          : [],
      ),
      stats: [
        { label: "Сходок", value: String(meetups.attended_count) },
        ...(meetups.unique_people_met > 0
          ? [
              {
                label: "Людей рядом",
                value: String(meetups.unique_people_met),
              },
            ]
          : []),
      ],
    });

    if (meetups.attended_count >= 2 && meetups.favorite_kinds.length > 0) {
      const favorite = meetups.favorite_kinds[0];
      if (favorite !== undefined) {
        slides.push({
          id: "personal-favorite-kind",
          kind: "personal_favorite_kind",
          chapter: "personal",
          durationMs: baseDuration,
          animationMs,
          title: "Любимый формат",
          subtitle: clean(`${favorite.label} — твой главный формат года`),
          lines: cleanLines(
            meetups.favorite_kinds
              .slice(0, 4)
              .map((kind) => `${kind.label} — ${kind.count}`),
          ),
          stats: [
            { label: clean(favorite.label), value: String(favorite.count) },
          ],
        });
      }
    }

    if (meetups.attended_count >= 2 && meetups.by_month.length > 0) {
      const peak = meetups.peak_month;
      const monthLines = meetups.by_month
        .filter((entry) => entry.count > 0)
        .map((entry) => `${monthName(entry.month)} — ${entry.count}`);
      slides.push({
        id: "personal-rhythm",
        kind: "personal_rhythm",
        chapter: "personal",
        durationMs: baseDuration,
        animationMs,
        title:
          peak !== null
            ? `Самый активный месяц — ${monthName(peak.month).toLowerCase()}`
            : "Ритм твоего года",
        subtitle:
          peak !== null
            ? `${peak.count} в ${monthIn(peak.month)} — твой пик`
            : "Месяцы, в которые ты был вместе со всеми",
        lines: cleanLines(monthLines),
        stats:
          peak !== null
            ? [
                {
                  label: `Пик: ${monthName(peak.month)}`,
                  value: String(peak.count),
                },
              ]
            : [],
      });
    }

    if (
      meetups.consecutive_months_streak !== null &&
      meetups.consecutive_months_streak >= 3
    ) {
      slides.push({
        id: "personal-streak",
        kind: "personal_streak",
        chapter: "personal",
        durationMs: baseDuration,
        animationMs,
        title: `${meetups.consecutive_months_streak} месяцев подряд`,
        subtitle: "Ни одного пропущенного месяца в этой серии",
        lines: cleanLines([
          "Серия — это когда встречаешься с людьми снова и снова",
        ]),
        stats: [
          {
            label: "Месяцев подряд",
            value: String(meetups.consecutive_months_streak),
          },
        ],
      });
    }

    if (meetups.attended_count >= 2) {
      const fullKinds = meetups.full_kinds.filter(
        (kind) => kind.total_in_year >= 2,
      );
      if (fullKinds.length > 0) {
        slides.push({
          id: "personal-full-kinds",
          kind: "personal_full_kinds",
          chapter: "personal",
          durationMs: baseDuration,
          animationMs,
          title: "Все встречи формата",
          subtitle: "Ты не пропустил ни одной встречи этих форматов",
          lines: cleanLines(
            fullKinds.map(
              (kind) =>
                `${kind.label} — ${kind.total_in_year} из ${kind.total_in_year}`,
            ),
          ),
          stats: [{ label: "Форматов", value: String(fullKinds.length) }],
        });
      }
    }

    const companions = companionsForStory(personal);
    if (companions.length > 0) {
      const headline =
        companions.length === 1
          ? "Напарник по сходкам"
          : "Напарники по сходкам";
      slides.push({
        id: "personal-companions",
        kind: "personal_companions",
        chapter: "personal",
        durationMs: baseDuration,
        animationMs,
        title: headline,
        subtitle: "Люди, с которыми ты пересекался чаще всего",
        lines: [],
        stats: [],
        companions,
      });
    }
  }

  const archetype = resolveArchetype(personal, edge);
  slides.push({
    id: "personal-archetype",
    kind: "personal_archetype",
    chapter: edge === "zero_activity" ? "invitation" : "personal",
    durationMs: baseDuration,
    animationMs,
    title: archetype.title,
    subtitle: archetype.subtitle,
    lines: [],
    stats: [],
    interactive: interactions
      ? {
          id: "archetype-reveal",
          label: "Открыть свой портрет",
          kind: "reveal",
        }
      : undefined,
  });

  return slides;
}

function communitySlides(
  community: CommunitySnapshot,
  baseDuration: number,
  animationMs: number,
): Slide[] {
  const slides: Slide[] = [];
  const meetups = community.meetups;
  const highlights = community.highlights;

  slides.push({
    id: "cover",
    kind: "cover",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: clean(community.cover.working_title || "Солегуфики: итоги 2026"),
    subtitle: "Год, который мы сделали вместе",
    body: "Листай вправо — впереди всё, что случилось с сообществом и с тобой",
    lines: cleanLines([`Заморожено ${community.cover.frozen_at}`]),
    stats: [],
  });

  const peakLines = meetups.peak_months.map(
    (peak) => `${monthName(peak.month)} — ${peak.count} сходок`,
  );
  const newYearMeetup = meetups.calendar.find(
    (meetup) =>
      meetup.date === "2026-12-26" || meetup.tags.includes("new_year"),
  );
  if (newYearMeetup !== undefined) {
    peakLines.push(
      `${newYearMeetup.date.slice(8, 10)} декабря — новогодняя мини-сходка / стрим (входит в ${meetups.total_count} сходок)`,
    );
  }
  slides.push({
    id: "community-scale",
    kind: "community_scale",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: `${meetups.total_count} сходок в ${meetups.active_months_count} месяцах`,
    subtitle: "Год получился плотным и тёплым",
    lines: cleanLines(peakLines),
    stats: [
      { label: "Сходок", value: String(meetups.total_count) },
      { label: "Активных месяцев", value: String(meetups.active_months_count) },
    ],
  });

  const barhopping = highlights.barhopping;
  slides.push({
    id: "community-barhopping",
    kind: "community_barhopping",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: "Бархоппинги ×2",
    subtitle: `${barhopping.bars_total} заведений: ${barhopping.bars_spring} весной и ${barhopping.bars_autumn} осенью`,
    body: `Пешком примерно ${barhopping.distance_km_min}–${barhopping.distance_km_max} км по маршруту`,
    lines: [],
    stats: [
      { label: "Заведений", value: String(barhopping.bars_total) },
      { label: "Маршрутов", value: String(barhopping.events_count) },
    ],
  });

  const cinema = highlights.cinema;
  slides.push({
    id: "community-cinema",
    kind: "community_cinema",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: `Кинорулетка: ${cinema.total_films} фильма`,
    subtitle: "Предложка киноклуба — отдельно от итогов голосований",
    lines: cleanLines(cinema.roulette_titles.slice(0, 6)),
    stats: [
      { label: "Коттедж", value: String(cinema.by_event.cottage) },
      { label: "Хэллоуин", value: String(cinema.by_event.halloween) },
      { label: "Новый год", value: String(cinema.by_event.new_year_stream) },
    ],
  });

  const music = highlights.music;
  slides.push({
    id: "community-music",
    kind: "community_music",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: `${music.total_tracks} трека в двух плейлистах`,
    subtitle: `Коттедж — ${music.playlists.cottage}, Хэллоуин — ${music.playlists.halloween}`,
    body: clean(`Кроссовер: ${music.crossover_track}`),
    lines: cleanLines([
      ...music.top_artists
        .slice(0, 4)
        .map((artist) => `${artist.name} — ${artist.count}`),
      ...music.genres_overall
        .slice(0, 3)
        .map((genre) => `${genre.label} — ${genre.share_pct}%`),
    ]),
    stats: [
      { label: "Треков", value: String(music.total_tracks) },
      { label: "Уникальных", value: String(music.unique_tracks) },
    ],
  });

  const quizzes = highlights.quizzes;
  slides.push({
    id: "community-quizzes",
    kind: "community_quizzes",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: "Игровые квизы",
    subtitle: clean(`Команда «${quizzes.team_name}»`),
    lines: cleanLines(
      [quizzes.awards_note ?? ""].filter((line) => line !== ""),
    ),
    stats: [{ label: "Игр", value: String(quizzes.games_count) }],
  });

  slides.push({
    id: "community-secret-santa",
    kind: "community_secret_santa",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: "Тайный Санта",
    subtitle: "Отдельное событие вне 20 сходок",
    body: `${highlights.secret_santa.participants_count} участников — и подарки нашли своих людей к концу года`,
    lines: [],
    stats: [
      {
        label: "Участников",
        value: String(highlights.secret_santa.participants_count),
      },
    ],
  });

  const chat = community.chat;
  slides.push({
    id: "community-chat",
    kind: "community_chat",
    chapter: "year",
    durationMs: baseDuration,
    animationMs,
    title: "Жизнь чата",
    subtitle: clean(
      `${chat.dates_rhetorical.question} — ${chat.dates_rhetorical.answer}`,
    ),
    body:
      chat.do_in_advance_note === null
        ? undefined
        : clean(chat.do_in_advance_note),
    lines: cleanLines(
      chat.counters.map((counter) =>
        [counter.label, `${counter.count}`, counter.note ?? ""]
          .filter((part) => part !== "")
          .join(" — "),
      ),
    ),
    stats: chat.counters.slice(0, 3).map((counter) => ({
      label: clean(counter.label),
      value: String(counter.count),
    })),
  });

  const auction = community.auction;
  const featuredLots = auction.featured_lots.filter(
    (lot) => !isBannedLotTitle(lot.title),
  );
  slides.push({
    id: "community-auction-totals",
    kind: "community_auction_totals",
    chapter: "auction",
    durationMs: baseDuration,
    animationMs,
    title: "Аукцион сообщества",
    subtitle: `${auction.lots_sold} из ${auction.lots_total} лотов продано · ${auction.revenue_rub.toLocaleString("ru-RU")} ₽`,
    body: auction.donation_goal_reached
      ? `Донат-гол ${auction.donation_goal_rub.toLocaleString("ru-RU")} ₽ закрыт`
      : `Донат-гол ${auction.donation_goal_rub.toLocaleString("ru-RU")} ₽`,
    lines: cleanLines([
      `Ставок: ${auction.bids_total} (${auction.bids_manual} ручных и ${auction.bids_proxy} авто)`,
      `Участников: ${auction.participants_count}, покупателей: ${auction.buyers_count}`,
      `Прогнозы: ${auction.predictions_participants} участников`,
      `Билетов розыгрыша: ${auction.raffle_tickets_count}`,
      `Креаторов лотов: ${auction.creators_count}`,
      ...featuredLots.map((lot) => `Лот: «${lot.title}»`),
    ]),
    stats: [
      {
        label: "Продано лотов",
        value: `${auction.lots_sold}/${auction.lots_total}`,
      },
      {
        label: "Выручка, ₽",
        value: auction.revenue_rub.toLocaleString("ru-RU"),
      },
      { label: "Ставок", value: String(auction.bids_total) },
      { label: "Участников", value: String(auction.participants_count) },
    ],
  });

  return slides;
}

function memorySlides(
  community: CommunitySnapshot,
  personal: PersonalSnapshot | null,
  baseDuration: number,
  animationMs: number,
): Slide[] {
  if (personal === null) return [];
  const mem = personal.memories;
  const slides: Slide[] = [];
  const stories = community.conditional_stories;

  if (mem.oprichnik_2026_08_15) {
    const oprichnik = stories.oprichnik_goyda;
    slides.push({
      id: "memory-oprichnik",
      kind: "memory_oprichnik",
      chapter: "memories",
      durationMs: baseDuration,
      animationMs,
      title: "День опричника",
      subtitle: "Книжный клуб #2, 15 августа 2026",
      body: `«Гойда» — ${oprichnik.chat_mentions} раз в чате${
        oprichnik.book_mentions === null
          ? ""
          : ` и ${oprichnik.book_mentions} раз в книге`
      }`,
      lines: cleanLines(["Книжный клуб #2 — отдельная книжная встреча года"]),
      stats: [
        {
          label: "«Гойда» в чате",
          value: String(oprichnik.chat_mentions),
        },
      ],
    });
  }

  if (mem.halloween_2026_10_31) {
    const halloween = stories.halloween;
    slides.push({
      id: "memory-halloween",
      kind: "memory_halloween",
      chapter: "memories",
      durationMs: baseDuration,
      animationMs,
      title: `Хэллоуин: ${halloween.duration_hours} часов вместе`,
      subtitle: "Лекторий и главная история с едой",
      body: clean(halloween.food_story),
      lines: cleanLines(halloween.lectures),
      stats: [
        {
          label: "Часов",
          value: String(halloween.duration_hours),
        },
      ],
    });
  }

  if (mem.jazz_visits_count >= 1) {
    const both = mem.jazz_visits_count === 2;
    slides.push({
      id: "memory-jazz",
      kind: "memory_jazz",
      chapter: "memories",
      durationMs: baseDuration,
      animationMs,
      title: both ? "Джазогуфики: оба раза с тобой" : "Джазогуфики",
      subtitle: both
        ? "Оба раза с тобой"
        : "Одна джазовая встреча — и уже тепло",
      body: both
        ? "Оба раза с тобой — и оба раза музыка звучала по-особенному"
        : "Джазовая встреча, которая осталась в памяти",
      lines: [],
      stats: [
        {
          label: "Джазовых встреч",
          value: String(mem.jazz_visits_count),
        },
      ],
    });
  }

  if (mem.dnd_2026_02_28) {
    const dnd = stories.dnd;
    slides.push({
      id: "memory-dnd",
      kind: "memory_dnd",
      chapter: "memories",
      durationMs: baseDuration,
      animationMs,
      title: "D&D",
      subtitle: "Пробная игра 28 февраля 2026",
      body: dnd.has_gm
        ? `${dnd.players_count} игроков и ГМ — вечер, который ушёл в приключение`
        : `${dnd.players_count} игроков за одним столом`,
      lines: [],
      stats: [{ label: "Игроков", value: String(dnd.players_count) }],
    });
  }

  if (mem.murino_2026_03_01) {
    slides.push({
      id: "memory-murino",
      kind: "memory_murino",
      chapter: "memories",
      durationMs: baseDuration,
      animationMs,
      title: "Мурино",
      subtitle: "Домашняя сходка 1 марта 2026",
      body: "Тёплый домашний вечер, с которого началась весна сообщества",
      lines: [],
      stats: [],
    });
  }

  if (mem.cottage_2026_07_18) {
    slides.push({
      id: "memory-cottage",
      kind: "memory_cottage",
      chapter: "memories",
      durationMs: baseDuration,
      animationMs,
      title: "Коттедж",
      subtitle: "Летняя сходка 18 июля 2026",
      body: "Лето, кино и люди, с которыми хочется встречаться снова",
      lines: [],
      stats: [],
    });
  }

  return slides;
}

export function buildDeck(
  input: DeckInput,
  options: DeckOptions = {},
): SlideDeck {
  const baseDuration = options.slideDurationMs ?? defaultSlideDurationMs;
  const animationMs = options.animationMs ?? defaultAnimationMs;
  const interactions = options.interactions !== false;
  const personal = input.personal;
  const edge = effectiveEdgeCase(personal);
  const auction = auctionSlides(
    personal?.auction ?? null,
    baseDuration,
    animationMs,
  );

  const community = communitySlides(input.community, baseDuration, animationMs);
  const yearSlides = community.filter((slide) => slide.chapter === "year");
  const communityAuctionSlides = community.filter(
    (slide) => slide.chapter === "auction",
  );
  const memories = memorySlides(
    input.community,
    personal,
    baseDuration,
    animationMs,
  );
  const personalAll = personalSlides(
    personal,
    edge,
    baseDuration,
    animationMs,
    interactions,
  );
  const archetypeSlide = personalAll.find(
    (slide) => slide.id === "personal-archetype",
  );
  const personalContent = personalAll.filter(
    (slide) => slide.id !== "personal-archetype",
  );

  const slides: Slide[] = [];
  slides.push(...yearSlides);
  slides.push(...memories);
  slides.push(...personalContent);
  if (archetypeSlide !== undefined && archetypeSlide.chapter === "personal") {
    slides.push(archetypeSlide);
  }
  slides.push(...communityAuctionSlides);
  slides.push(...auction.slides);

  if (edge === "zero_activity" || edge === "auction_only") {
    if (
      archetypeSlide !== undefined &&
      archetypeSlide.chapter === "invitation"
    ) {
      slides.push(archetypeSlide);
    }
    slides.push({
      id: "invitation-2027",
      kind: "invitation_2027",
      chapter: "invitation",
      durationMs: baseDuration,
      animationMs,
      title:
        edge === "auction_only"
          ? "До встречи на живых сходках в 2027"
          : "Твой 2027 начинается здесь",
      subtitle:
        edge === "auction_only"
          ? "Ты уже часть сообщества — теперь очередь за сходками"
          : "Сообщество уже ждёт тебя на первой сходке",
      body: "В 2027 году будет ещё больше встреч, музыки, книг и людей рядом",
      lines: cleanLines([
        "Приходи на любую сходку — тебя встретят",
        "Организовать свою встречу может каждый участник",
      ]),
      stats: [],
    });
  }

  slides.push({
    id: "share-card",
    kind: "share_card",
    chapter: "share",
    durationMs: baseDuration,
    animationMs,
    title: "Твоя карточка 9:16",
    subtitle: "Выбери поля, которые не жалко показать, и сохрани карточку",
    lines: [],
    stats: [],
    interactive: interactions
      ? {
          id: "share-card",
          label: "Выбери поля и сохрани карточку",
          kind: "share-card",
        }
      : undefined,
  });

  const ordered = orderSlides(slides, options.order);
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

// Проверка, что в текстах колоды нет запрещённых продуктовых упоминаний —
// используется тестами и может быть полезна рендереру/аналитике.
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
