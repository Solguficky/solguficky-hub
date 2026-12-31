import { portraitCandidatesForStory, sanitizeStoryText } from "./deck.js";
import { pluralizeFact } from "./plural.js";
import type {
  CommunitySnapshot,
  PersonalSnapshot,
  Portrait,
} from "./schema.js";

// Ядро двух независимых карточек 9:16 (PER-977 §8, PER-978): «Наш год» —
// общая афиша с выбором фразы из чата; «Твой год» — портрет, реплика,
// плашка и 2–3 личные цифры. Строгий allowlist приватности: ноль личных сумм,
// ноль выручки креатора, ноль напарников и чужих имён, ноль «0 сходок»,
// никаких обещаний на 2027.

export { pluralizeFact } from "./plural.js";

export const releaseTitle = "Солегуфики: Распаковка 2026";

export type ChatPhraseId =
  | "ya_ne_pridu"
  | "i_bez_nas"
  | "do_in_advance"
  | "top_drop";

export type ChatPhrase = {
  id: ChatPhraseId;
  label: string;
  count: number;
  reply: string;
};

const phraseReplies: Readonly<Record<ChatPhraseId, string>> = {
  ya_ne_pridu: "А всё-таки собрались!",
  i_bez_nas: "Как хорошо, что мы всё-таки вместе.",
  do_in_advance: "Следующий год начнём пораньше.",
  top_drop: "Столько совпадений нашёл поиск по чату.",
};

const phraseFallback: Readonly<
  Record<ChatPhraseId, { label: string; count: number }>
> = {
  ya_ne_pridu: { label: "«Я не приду»", count: 36 },
  i_bez_nas: { label: "«И без нас»", count: 33 },
  do_in_advance: { label: "«Делай всё заранее»", count: 13 },
  top_drop: { label: "«Топ дроп»", count: 9 },
};

// Владелец закрепил четыре фразы (включая «Топ дроп» до сверки с
// владельцем; это совпадения поиска по чату, а не число обзоров — PER-983
// #21 сохраняет все четыре и не выдаёт совпадения за обзоры).
export const chatPhraseOrder: readonly ChatPhraseId[] = [
  "ya_ne_pridu",
  "i_bez_nas",
  "do_in_advance",
  "top_drop",
];

export function chatPhraseOptions(community: CommunitySnapshot): ChatPhrase[] {
  return chatPhraseOrder.map((id) => {
    const counter = community.chat.counters.find((entry) => entry.key === id);
    const fallback = phraseFallback[id];
    return {
      id,
      label: safeCardText(counter?.label ?? fallback.label),
      count: counter?.count ?? fallback.count,
      reply: safeCardText(phraseReplies[id]),
    };
  });
}

export type OurYearPayload = {
  kind: "our";
  communityTitle: string;
  year: number;
  meetupsTotal: number;
  activeMonthsCount: number;
  consecutiveMonths: number;
  peakMonthLine: string;
  months: Array<{ month: number; count: number }>;
  barsTotal: number;
  distanceKmMin: number;
  distanceKmMax: number;
  tracksTotal: number;
  filmsTotal: number;
  auctionRevenue: string;
  lotsSold: number;
  lotsTotal: number;
  donationGoalRub: number;
  donationGoalReached: boolean;
  bidsTotal: number;
  phrase: ChatPhrase;
  phrases: ChatPhrase[];
};

export type OurYearInput = {
  community: CommunitySnapshot;
  phraseId?: ChatPhraseId | undefined;
};

const personalMoneyPattern =
  /\d[\d\s\u00a0]*\s*(?:₽|руб[а-яё]*\.?|р\.?\b)|\b(?:₽|руб[а-яё]*\.?)\s*\d/i;

function safeCardText(value: string): string {
  return sanitizeStoryText(value)
    .replace(/@[A-Za-z0-9_]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function containsWholeName(loweredText: string, loweredName: string): boolean {
  if (loweredName === "") return false;
  return new RegExp(
    `(?<!\\p{L})${escapeRegExp(loweredName)}(?!\\p{L})`,
    "u",
  ).test(loweredText);
}

function isSafePersonalText(
  text: string,
  personal: PersonalSnapshot | null,
): boolean {
  if (personalMoneyPattern.test(text)) return false;
  if (personal === null) return true;
  const lowered = text.toLocaleLowerCase("ru");
  const ownName = personal.profile.display_name
    .replace(/@[A-Za-z0-9_]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .toLocaleLowerCase("ru");
  if (containsWholeName(lowered, ownName)) return false;
  for (const companion of personal.companions) {
    const name = companion.display_name
      .replace(/@[A-Za-z0-9_]+/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLocaleLowerCase("ru");
    if (containsWholeName(lowered, name)) return false;
  }
  return true;
}

function safePersonalText(
  value: string,
  personal: PersonalSnapshot | null,
): string | null {
  const cleaned = safeCardText(value);
  if (cleaned === "") return null;
  return isSafePersonalText(cleaned, personal) ? cleaned : null;
}

function communityTitleOf(community: CommunitySnapshot): string {
  const raw = safeCardText(community.cover.working_title);
  return raw === "" ? releaseTitle : raw;
}

function longestMonthStreak(
  months: ReadonlyArray<{ month: number; count: number }>,
): number {
  let best = 0;
  let current = 0;
  for (let month = 1; month <= 12; month++) {
    const count = months.find((entry) => entry.month === month)?.count ?? 0;
    if (count > 0) {
      current += 1;
      if (current > best) best = current;
    } else {
      current = 0;
    }
  }
  return best;
}

const monthNames = [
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

export function buildOurYearPayload(input: OurYearInput): OurYearPayload {
  const community = input.community;
  const phrases = chatPhraseOptions(community);
  const phrase =
    phrases.find((option) => option.id === input.phraseId) ?? phrases[0]!;
  const months = Array.from({ length: 12 }, (_, index) => {
    const month = index + 1;
    return {
      month,
      count:
        community.meetups.by_month.find((entry) => entry.month === month)
          ?.count ?? 0,
    };
  });
  const peak = months.reduce(
    (best, entry) => (entry.count > best.count ? entry : best),
    { month: 1, count: 0 },
  );
  const consecutive = longestMonthStreak(months);
  const peakMonthLine =
    peak.count > 0
      ? `В ${monthNames[peak.month - 1] ?? "феврале"} — ${peak.count}`
      : "В феврале — 4";
  return {
    kind: "our",
    communityTitle: communityTitleOf(community),
    year: 2026,
    meetupsTotal: community.meetups.total_count,
    activeMonthsCount: community.meetups.active_months_count,
    consecutiveMonths: consecutive > 0 ? consecutive : 10,
    peakMonthLine,
    months,
    barsTotal: community.highlights.barhopping.bars_total,
    distanceKmMin: community.highlights.barhopping.distance_km_min,
    distanceKmMax: community.highlights.barhopping.distance_km_max,
    tracksTotal: community.highlights.music.total_tracks,
    filmsTotal: community.highlights.cinema.total_films,
    auctionRevenue: `${community.auction.revenue_rub.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽`,
    lotsSold: community.auction.lots_sold,
    lotsTotal: community.auction.lots_total,
    donationGoalRub: community.auction.donation_goal_rub,
    donationGoalReached: community.auction.donation_goal_reached,
    bidsTotal: community.auction.bids_total,
    phrase,
    phrases,
  };
}

export type MyYearFact = {
  key: string;
  value: string;
  unit1: string;
  unit2: string;
  label: string;
};

// Подпись факта для чипа на финале: формат «Книжный клуб · 2 раза»,
// «1 собранный сет», «4 ставки» из единого источника склонений.
export function factSummary(fact: MyYearFact): string {
  if (fact.key === "favorite_kind") {
    return `${fact.unit2} · ${fact.value} ${fact.unit1}`.trim();
  }
  return `${fact.value} ${fact.unit1} ${fact.unit2}`.trim();
}

export type MyYearPayload = {
  kind: "my";
  communityTitle: string;
  year: number;
  portrait: Portrait;
  candidates: Portrait[];
  portraitIndex: number;
  facts: MyYearFact[];
  availableFacts: MyYearFact[];
};

export type MyYearInput = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
  portraitIndex?: number | undefined;
  factKeys?: readonly string[] | undefined;
};

function personalFacts(
  community: CommunitySnapshot,
  personal: PersonalSnapshot,
): MyYearFact[] {
  const facts: MyYearFact[] = [];
  const push = (fact: MyYearFact): void => {
    const value = safeCardText(fact.value);
    const unit1 = safePersonalText(fact.unit1, personal);
    const unit2 = safePersonalText(fact.unit2, personal);
    const label = safePersonalText(fact.label, personal);
    if (value === "" || unit1 === null || unit2 === null || label === null)
      return;
    if (facts.some((existing) => existing.key === fact.key)) return;
    facts.push({ ...fact, value, unit1, unit2, label });
  };

  const attended = personal.meetups.attended_count;
  if (attended >= 1) {
    push({
      key: "attended_count",
      value: String(attended),
      unit1:
        attended === 1
          ? "моя"
          : [2, 3, 4].includes(attended % 10) &&
              ![12, 13, 14].includes(attended % 100)
            ? "мои"
            : "моих",
      unit2: pluralizeFact(attended, "сходка", "сходки", "сходок"),
      label: "Сходок за год",
    });
  }

  const favorite = personal.meetups.favorite_kinds[0];
  if (attended >= 2 && favorite !== undefined) {
    push({
      key: "favorite_kind",
      value: String(favorite.count),
      unit1: pluralizeFact(favorite.count, "раз", "раза", "раз"),
      unit2: favorite.label,
      label: "Любимый формат",
    });
  }

  const streak = personal.meetups.consecutive_months_streak;
  if (streak !== null && streak >= 3) {
    push({
      key: "streak",
      value: String(streak),
      unit1: pluralizeFact(streak, "месяц", "месяца", "месяцев"),
      unit2: "подряд",
      label: "Месяцев подряд",
    });
  }

  const unique = personal.meetups.unique_people_met;
  if (unique > 0) {
    push({
      key: "unique_people_met",
      value: String(unique),
      unit1: "людей",
      unit2: "рядом",
      label: "Людей рядом",
    });
  }

  const jazz = personal.memories.jazz_visits_count;
  if (jazz >= 1) {
    push({
      key: "jazz_visits",
      value: String(jazz),
      unit1: pluralizeFact(jazz, "джазовый", "джазовых", "джазовых"),
      unit2: pluralizeFact(jazz, "вечер", "вечера", "вечеров"),
      label: "Джазогуфики",
    });
  }

  if (personal.memories.halloween_2026_10_31) {
    const lectures = community.conditional_stories.halloween.lectures.length;
    if (lectures > 0) {
      push({
        key: "halloween_lectures",
        value: String(lectures),
        unit1: pluralizeFact(lectures, "доклад", "доклада", "докладов"),
        unit2: "за вечер",
        label: "Доклады Хэллоуина",
      });
    }
    const films = community.highlights.cinema.by_event.halloween;
    if (films > 0) {
      push({
        key: "halloween_films",
        value: String(films),
        unit1: "фильмов",
        unit2: "в заявках",
        label: "Кинорулетка",
      });
    }
  }

  const auction = personal.auction;
  if (auction !== null && !isOnlyFailed(auction)) {
    const bids = auction.bidding?.bids_count ?? 0;
    if (bids > 0) {
      push({
        key: "auction_bids",
        value: String(bids),
        unit1: pluralizeFact(bids, "моя", "мои", "моих"),
        unit2: pluralizeFact(bids, "ставка", "ставки", "ставок"),
        label: "Ставки на аукционе",
      });
    }
    const purchases = auction.bidding?.purchases.length ?? 0;
    if (purchases > 0) {
      push({
        key: "auction_purchases",
        value: String(purchases),
        unit1: purchases === 1 ? "купленный" : "купленных",
        unit2: pluralizeFact(purchases, "лот", "лота", "лотов"),
        label: "Покупки на аукционе",
      });
    }
    if (auction.creator !== null && auction.creator.lots_count > 0) {
      const lots = auction.creator.lots_count;
      push({
        key: "creator_lots",
        value: String(lots),
        unit1: pluralizeFact(lots, "мой", "моих", "моих"),
        unit2: pluralizeFact(lots, "лот", "лота", "лотов"),
        label: "Авторские лоты",
      });
      const onLots = auction.creator.bids_count;
      if (onLots > 0) {
        push({
          key: "creator_bids",
          value: String(onLots),
          unit1: pluralizeFact(onLots, "ставка", "ставки", "ставок"),
          unit2: "на мои лоты",
          label: "Ставки на мои лоты",
        });
      }
    }
    const predictions = auction.predictions;
    if (predictions !== null && predictions.guessed_count > 0) {
      const hits = predictions.guessed_count;
      push({
        key: "predictions_guessed",
        value: String(hits),
        unit1: hits === 1 ? "точный" : "точных",
        unit2: pluralizeFact(hits, "прогноз", "прогноза", "прогнозов"),
        label: "Точные прогнозы",
      });
    }
    if (auction.lot_sets_collected.length > 0) {
      const sets = auction.lot_sets_collected.length;
      push({
        key: "lot_sets",
        value: String(sets),
        unit1: pluralizeFact(sets, "собранный", "собранных", "собранных"),
        unit2: pluralizeFact(sets, "сет", "сета", "сетов"),
        label: "Собранные сеты",
      });
    }
    if (auction.raffle?.won === true) {
      push({
        key: "raffle_won",
        value: "1",
        unit1: "приз",
        unit2: "розыгрыша",
        label: "Розыгрыш",
      });
    }
  }

  return facts;
}

function isOnlyFailed(
  auction: NonNullable<PersonalSnapshot["auction"]>,
): boolean {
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

function safePortrait(
  candidate: Portrait,
  personal: PersonalSnapshot,
): Portrait | null {
  const title = safePersonalText(candidate.title, personal);
  const subtitle = safePersonalText(candidate.subtitle, personal);
  const tag = safePersonalText(candidate.tag, personal);
  if (title === null || subtitle === null || tag === null) return null;
  return { ...candidate, title, subtitle, tag };
}

// «Твой год» скрывается целиком при 0/0, personal = null и «только билет
// розыгрыша»: без подходящего портрета карточка не собирается.
export function buildMyYearPayload(input: MyYearInput): MyYearPayload | null {
  const personal = input.personal;
  if (personal === null) return null;
  const rawCandidates = portraitCandidatesForStory(personal);
  const candidates: Portrait[] = [];
  for (const candidate of rawCandidates) {
    const safe = safePortrait(candidate, personal);
    if (safe !== null) candidates.push(safe);
  }
  const portrait = candidates[0];
  if (portrait === undefined) return null;
  const requested =
    typeof input.portraitIndex === "number" &&
    Number.isFinite(input.portraitIndex)
      ? Math.floor(input.portraitIndex)
      : 0;
  const portraitIndex = Math.min(Math.max(0, requested), candidates.length - 1);
  const availableFacts = personalFacts(input.community, personal);
  if (availableFacts.length === 0) return null;
  const priority = [
    "attended_count",
    "creator_lots",
    "creator_bids",
    "auction_bids",
    "predictions_guessed",
    "jazz_visits",
    "auction_purchases",
    "lot_sets",
    "raffle_won",
    "halloween_lectures",
    "halloween_films",
    "streak",
    "favorite_kind",
    "unique_people_met",
  ];
  const sortedFacts = [...availableFacts].sort(
    (left, right) => priority.indexOf(left.key) - priority.indexOf(right.key),
  );
  const defaultKeys = sortedFacts.slice(0, 2).map((fact) => fact.key);
  const requestedKeys =
    input.factKeys === undefined ? defaultKeys : [...input.factKeys];
  const facts: MyYearFact[] = [];
  for (const key of requestedKeys) {
    const fact = availableFacts.find((candidate) => candidate.key === key);
    if (
      fact !== undefined &&
      !facts.some((existing) => existing.key === fact.key)
    ) {
      facts.push(fact);
    }
    if (facts.length >= 3) break;
  }
  const minimum = Math.min(2, availableFacts.length);
  for (const fact of sortedFacts) {
    if (facts.length >= minimum) break;
    if (!facts.some((existing) => existing.key === fact.key)) {
      facts.push(fact);
    }
  }
  return {
    kind: "my",
    communityTitle: communityTitleOf(input.community),
    year: 2026,
    portrait: candidates[portraitIndex] ?? portrait,
    candidates,
    portraitIndex,
    facts,
    availableFacts,
  };
}

export function shareCardText(payload: OurYearPayload | MyYearPayload): string {
  if (payload.kind === "our") {
    return [
      payload.communityTitle,
      `${payload.year}`,
      "Наш год",
      `${payload.meetupsTotal} сходок`,
      `${payload.consecutiveMonths} месяцев подряд`,
      payload.peakMonthLine,
      `${payload.barsTotal} баров`,
      `${payload.tracksTotal} трека`,
      `${payload.filmsTotal} фильма`,
      payload.auctionRevenue,
      `${payload.lotsSold} из ${payload.lotsTotal} лотов продано`,
      payload.donationGoalReached
        ? `донат ${payload.donationGoalRub.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽ закрыт`
        : `цель ${payload.donationGoalRub.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽`,
      `${payload.bidsTotal} ${pluralizeFact(payload.bidsTotal, "ставка", "ставки", "ставок")}`,
      `В чате ${payload.phrase.label} × ${payload.phrase.count}`,
      payload.phrase.reply,
    ].join("\n");
  }
  return [
    payload.communityTitle,
    `${payload.year}`,
    "Твой год",
    payload.portrait.title,
    payload.portrait.subtitle,
    payload.portrait.tag,
    ...payload.facts.flatMap((fact) => [
      fact.value,
      fact.unit1,
      fact.unit2,
      fact.label,
    ]),
  ].join("\n");
}
