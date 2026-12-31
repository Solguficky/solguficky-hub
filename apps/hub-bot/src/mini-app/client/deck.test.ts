import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseSnapshot } from "../snapshot.js";
import {
  barsInteractionId,
  buildDeck,
  cinemaInteractionId,
  closingPhrase,
  companionsForStory,
  deckText,
  effectiveEdgeCase,
  isBannedLotTitle,
  isOnlyFailedPredictions,
  personalAuctionHasVisibleRoles,
  personalAuctionRoles,
  portraitCandidatesForStory,
  portraitInteractionId,
  resolveArchetype,
  type Slide,
  type SlideDeck,
  sanitizeStoryText,
  slideKinds,
  truncateGraphemes,
} from "./deck.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";

const fixturePath = fileURLToPath(
  new URL("../../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  community: CommunitySnapshot;
  personal_by_identity_id: Record<string, PersonalSnapshot>;
};

const idVeteran = "0190c0de-0000-7000-8000-000000000001";
const idOneMeetup = "0190c0de-0000-7000-8000-000000000002";
const idZero = "0190c0de-0000-7000-8000-000000000003";
const idAuctionOnly = "0190c0de-0000-7000-8000-000000000004";
const idFailedPredictions = "0190c0de-0000-7000-8000-000000000005";
const idCreator = "0190c0de-0000-7000-8000-000000000006";

function profile(id: string): PersonalSnapshot {
  const value = fixture.personal_by_identity_id[id];
  if (value === undefined) throw new Error(`missing profile ${id}`);
  return structuredClone(value);
}

function deckFor(
  personal: PersonalSnapshot | null,
  community: CommunitySnapshot = fixture.community,
): SlideDeck {
  return buildDeck({ community, personal });
}

function kinds(deck: SlideDeck): string[] {
  return deck.slides.map((slide) => slide.kind);
}

function texts(deck: SlideDeck): string {
  return deck.slides.map(deckText).join("\n");
}

function slide(deck: SlideDeck, kind: string): Slide | undefined {
  return deck.slides.find((candidate) => candidate.kind === kind);
}

function withoutMemories(personal: PersonalSnapshot): PersonalSnapshot {
  const copy = structuredClone(personal);
  copy.memories = {
    oprichnik_2026_08_15: false,
    halloween_2026_10_31: false,
    jazz_visits_count: 2,
    dnd_2026_02_28: false,
    murino_2026_03_01: false,
    cottage_2026_07_18: true,
  };
  return copy;
}

describe("buildDeck: порядок 19 кадров", () => {
  it("строит 19 кадров активного профиля без D&D и Мурино в утверждённом порядке", () => {
    const personal = withoutMemories(profile(idVeteran));
    personal.memories.oprichnik_2026_08_15 = true;
    personal.memories.halloween_2026_10_31 = true;
    const deck = deckFor(personal);
    expect(kinds(deck)).toEqual([
      "cover",
      "calendar",
      "companions",
      "memory_jazz",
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
    ]);
    expect(deck.slides).toHaveLength(19);
  });

  it("для полного профиля с D&D и Мурино порядок сохраняется, все 21 возможный кадр на месте", () => {
    const deck = deckFor(profile(idVeteran));
    expect(kinds(deck)).toEqual([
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
    ]);
    expect(deck.slides).toHaveLength(21);
    expect(slideKinds).toEqual(expect.arrayContaining(kinds(deck)));
  });

  it("для профиля из 9 встреч и торгов без D&D/Мурино получается ровно 19 кадров", () => {
    const personal = withoutMemories(profile(idVeteran));
    personal.memories.oprichnik_2026_08_15 = true;
    personal.memories.halloween_2026_10_31 = true;
    const deck = deckFor(personal);
    expect(deck.slides).toHaveLength(19);
    expect(kinds(deck)).not.toContain("memory_dnd");
    expect(kinds(deck)).not.toContain("memory_murino");
    expect(kinds(deck)).not.toContain("personal_single_meetup");
    expect(kinds(deck)).not.toContain("personal_meetups_summary");
    expect(slideKinds).toHaveLength(21);
  });

  it("не содержит пустых слайдов-заставок глав и старых дублей", () => {
    const deck = deckFor(profile(idVeteran));
    expect(deck.chapters.every((chapter) => chapter.slideIds.length > 0)).toBe(
      true,
    );
    const legacy = [
      "personal_single_meetup",
      "personal_meetups_summary",
      "personal_favorite_kind",
      "personal_rhythm",
      "personal_streak",
      "personal_full_kinds",
      "personal_auction_bidding",
      "personal_auction_creator",
      "personal_auction_predictions",
      "personal_auction_raffle",
      "personal_auction_sets",
      "invitation_2027",
      "share_card",
      "community_scale",
      "community_quizzes",
    ];
    for (const kind of legacy) expect(kinds(deck)).not.toContain(kind);
  });
});

describe("buildDeck: краевые случаи", () => {
  it("0/0 и personal = null: общая история, 2 интерактива, без портрета и «Твоего года», фраза 0 сходок", () => {
    for (const personal of [null, profile(idZero)]) {
      const deck = deckFor(personal);
      const kindsList = kinds(deck);
      expect(kindsList).not.toContain("personal_archetype");
      expect(kindsList).not.toContain("personal_auction");
      expect(kindsList).not.toContain("companions");
      expect(kindsList).toContain("community_barhopping");
      expect(kindsList).toContain("community_cinema");
      expect(kindsList).toContain("final_cards");
      const closing = slide(deck, "closing");
      expect(closing?.body).toBe(
        "Спасибо за этот год. Увидимся на сходках в следующем?",
      );
      expect(deckText(closing as Slide)).toContain(
        "Спасибо за этот год. Увидимся на сходках в следующем?",
      );
      const allText = texts(deck).toLowerCase();
      expect(allText).not.toContain("наблюдател");
      expect(allText).not.toMatch(/(^|[^0-9])0 сходок/u);
      expect(allText).not.toContain("обещани");
    }
  });

  it("kinds профиля 0/0 совпадают с personal = null", () => {
    expect(kinds(deckFor(profile(idZero)))).toEqual(kinds(deckFor(null)));
  });

  it("1/0: календарь с 2 тактами, нет дубля кадров сходки, ровно 1 портрет, фраза >= 1", () => {
    const personal = profile(idOneMeetup);
    const deck = deckFor(personal);
    const kindsList = kinds(deck);
    expect(kindsList).not.toContain("personal_single_meetup");
    expect(kindsList).not.toContain("personal_meetups_summary");
    expect(kindsList).not.toContain("companions");
    expect(kindsList).not.toContain("memory_jazz");
    expect(kindsList).not.toContain("personal_auction");
    const calendar = slide(deck, "calendar");
    expect(calendar?.title).toBe("Год и ты");
    expect(calendar?.twoBeats).toBe(true);
    expect(calendar?.beatLabels).toEqual(["Все 20 встреч", "Твои встречи"]);
    const portrait = slide(deck, "personal_archetype");
    expect(portrait).toBeDefined();
    expect(portrait?.interactive?.id).toBe(portraitInteractionId);
    expect(portraitCandidatesForStory(personal)).toHaveLength(1);
    const closing = slide(deck, "closing");
    expect(closing?.body).toBe(
      "Спасибо за этот год. А куда ты нас позовёшь в следующем?",
    );
  });

  it("1 сходка + аукцион: edge_case active, но без дубля кадров сходки, «Твой аукцион» один", () => {
    const personal = profile(idOneMeetup);
    personal.edge_case = "active";
    personal.auction = {
      roles: {
        bidder: true,
        buyer: false,
        creator: false,
        predictor_winner: false,
        raffle_participant: false,
        raffle_winner: false,
        set_collector: false,
      },
      bidding: {
        bids_count: 2,
        lots_bid_on_count: 1,
        purchases: [],
        total_spent_rub: 0,
      },
      creator: null,
      predictions: null,
      raffle: null,
      lot_sets_collected: [],
    };
    expect(effectiveEdgeCase(personal)).toBe("active");
    const deck = deckFor(personal);
    expect(
      kinds(deck).filter((kind) => kind === "personal_auction"),
    ).toHaveLength(1);
    expect(kinds(deck)).not.toContain("personal_single_meetup");
    expect(kinds(deck)).not.toContain("personal_meetups_summary");
    expect(slide(deck, "calendar")?.twoBeats).toBe(true);
    expect(slide(deck, "closing")?.body).toBe(closingPhrase(1));
  });

  it("«только билет розыгрыша»: «Твой аукцион» показан, портрет и «Твой год» скрыты", () => {
    const personal = profile(idFailedPredictions);
    personal.auction!.roles.raffle_participant = true;
    personal.auction!.raffle = { ticket_number: 5, won: false };
    expect(isOnlyFailedPredictions(personal.auction)).toBe(false);
    expect(personalAuctionHasVisibleRoles(personal.auction)).toBe(true);
    expect(portraitCandidatesForStory(personal)).toEqual([]);
    expect(resolveArchetype(personal)).toBeNull();
    const deck = deckFor(personal);
    expect(kinds(deck)).toContain("personal_auction");
    expect(kinds(deck)).not.toContain("personal_archetype");
    expect(slide(deck, "closing")?.body).toBe(
      "Спасибо за этот год. Увидимся на сходках в следующем?",
    );
  });

  it("auction_only: «Твой аукцион», портреты аукциона и фраза 0 сходок", () => {
    const personal = profile(idAuctionOnly);
    expect(effectiveEdgeCase(personal)).toBe("auction_only");
    const deck = deckFor(personal);
    expect(kinds(deck)).toContain("personal_auction");
    expect(kinds(deck)).toContain("personal_archetype");
    expect(slide(deck, "personal_auction")?.title).toBe("Твой аукцион");
    expect(slide(deck, "closing")?.body).toBe(closingPhrase(0));
    expect(slide(deck, "calendar")?.twoBeats).toBeFalsy();
  });

  it("креатор без ставок: «Твои работы» и портрет №10 «Золотые руки»", () => {
    const personal = profile(idCreator);
    const deck = deckFor(personal);
    expect(slide(deck, "personal_auction")?.title).toBe("Твои работы");
    expect(portraitCandidatesForStory(personal)[0]?.code).toBe("golden_hands");
  });
});

describe("buildDeck: условные воспоминания, еда и фразы", () => {
  it("показывает условные воспоминания строго по флагам", () => {
    const community = structuredClone(fixture.community);
    community.conditional_stories.halloween.food_story =
      "СЕКРЕТНАЯ_ИСТОРИЯ_ЕДЫ";
    const base = withoutMemories(profile(idVeteran));
    for (const memory of [
      "dnd_2026_02_28",
      "murino_2026_03_01",
      "oprichnik_2026_08_15",
      "halloween_2026_10_31",
      "cottage_2026_07_18",
    ] as const) {
      const personal = structuredClone(base);
      personal.memories[memory] = true;
      const deck = deckFor(personal, community);
      const allText = texts(deck);
      expect(allText).not.toContain("СЕКРЕТНАЯ_ИСТОРИЯ_ЕДЫ");
    }
    const halloweenDeck = deckFor(
      { ...base, memories: { ...base.memories, halloween_2026_10_31: true } },
      community,
    );
    expect(kinds(halloweenDeck)).toContain("memory_halloween");
    expect(texts(halloweenDeck)).not.toContain("СЕКРЕТНАЯ_ИСТОРИЯ_ЕДЫ");
  });

  it("не рендерит food_story даже если поле заполнено", () => {
    const community = structuredClone(fixture.community);
    community.conditional_stories.halloween.food_story =
      "пироги → пицца → приехало всё";
    const personal = profile(idVeteran);
    const deck = deckFor(personal, community);
    expect(texts(deck)).not.toContain("пироги");
    expect(texts(deck)).not.toContain("приехало");
  });

  it("точные заключительные фразы для 0 и >= 1 сходки", () => {
    expect(closingPhrase(0)).toBe(
      "Спасибо за этот год. Увидимся на сходках в следующем?",
    );
    expect(closingPhrase(1)).toBe(
      "Спасибо за этот год. А куда ты нас позовёшь в следующем?",
    );
    expect(closingPhrase(13)).toBe(
      "Спасибо за этот год. А куда ты нас позовёшь в следующем?",
    );
    expect(slide(deckFor(profile(idVeteran)), "closing")?.body).toBe(
      closingPhrase(13),
    );
  });

  it("2 такта на 4 кадрах: календарь, джаз, финал аукциона, мемы", () => {
    const deck = deckFor(profile(idVeteran));
    for (const kind of [
      "calendar",
      "memory_jazz",
      "community_auction_totals",
      "community_chat",
    ]) {
      const entry = slide(deck, kind);
      expect(entry?.twoBeats, kind).toBe(true);
      expect(entry?.beatLabels, kind).toHaveLength(2);
    }
    expect(slide(deck, "memory_dnd")?.twoBeats).toBeFalsy();
    expect(slide(deck, "cover")?.twoBeats).toBeFalsy();
  });

  it("3 неблокирующих интерактива: бары, кинорулетка, портрет", () => {
    const personal = profile(idVeteran);
    const deck = deckFor(personal);
    const interactive = deck.slides.filter(
      (entry) => entry.interactive !== undefined,
    );
    expect(interactive.map((entry) => entry.interactive?.id)).toEqual([
      barsInteractionId,
      cinemaInteractionId,
      portraitInteractionId,
    ]);
    const noInteractions = buildDeck(
      { community: fixture.community, personal },
      { interactions: false },
    );
    expect(
      noInteractions.slides.every((entry) => entry.interactive === undefined),
    ).toBe(true);
    expect(
      deckFor(profile(idZero))
        .slides.filter((entry) => entry.interactive !== undefined)
        .map((entry) => entry.interactive?.id),
    ).toEqual([barsInteractionId, cinemaInteractionId]);
  });

  it("финал без таймера: durationMs = 0 у final_cards", () => {
    const deck = deckFor(profile(idVeteran));
    const final = slide(deck, "final_cards");
    expect(final?.durationMs).toBe(0);
    expect(deck.slides.at(-1)?.kind).toBe("final_cards");
  });

  it("обложка и титул по умолчанию — «Солегуфики: Распаковка 2026», без «итоги 2026»", () => {
    const community = structuredClone(fixture.community);
    community.cover.working_title = "";
    const allText = texts(deckFor(profile(idVeteran), community));
    expect(allText).not.toContain("итоги 2026");
    expect(deckFor(profile(idVeteran), community).slides[0]?.title).toContain(
      "20",
    );
  });

  it("напарники: только >= 2 общих, до 3, без @username, с аватаром или инициалами", () => {
    const personal = profile(idVeteran);
    expect(personal.companions.length).toBeGreaterThan(0);
    const companions = companionsForStory(personal);
    expect(companions.length).toBeGreaterThan(0);
    expect(companions.length).toBeLessThanOrEqual(3);
    for (const companion of companions) {
      expect(companion.sharedMeetups).toBeGreaterThanOrEqual(2);
      expect(companion.displayName).not.toContain("@");
      expect(companion.initials.length).toBeGreaterThanOrEqual(1);
    }
    const withLow = structuredClone(personal);
    withLow.companions = withLow.companions.map((companion) => ({
      ...companion,
      shared_meetups: 1,
    }));
    expect(companionsForStory(withLow)).toEqual([]);
    const withUsername = structuredClone(personal);
    if (withUsername.companions[0] !== undefined) {
      withUsername.companions[0].display_name = "@nick Имя";
    }
    const cleaned = companionsForStory(withUsername);
    expect(cleaned[0]?.displayName).not.toContain("@");
  });
});

describe("buildDeck: приватность и sanitize", () => {
  it("нейтрализует запрещённые названия лотов и «Безмолвного пациента»", () => {
    expect(sanitizeStoryText("Свыня")).toContain("лот сообщества");
    expect(sanitizeStoryText("Костяной инженер")).toContain("лот сообщества");
    expect(sanitizeStoryText("Обличия Гуфена")).toContain("лот сообщества");
    expect(sanitizeStoryText("Безмолвный пациент")).toContain(
      "Книжный клуб #1",
    );
    expect(isBannedLotTitle("Свыня")).toBe(true);
    expect(isBannedLotTitle("Обычный лот")).toBe(false);
  });

  it("обрезает длинные имена напарников по графемам с многоточием", () => {
    expect(truncateGraphemes("🦊".repeat(20), 18)).toBe(`${"🦊".repeat(17)}…`);
    const personal = profile(idVeteran);
    if (personal.companions[0] !== undefined) {
      personal.companions[0].display_name = "Очень-очень длинное имя напарника";
    }
    const companions = companionsForStory(personal);
    const long = companions.find((entry) =>
      entry.displayName.startsWith("Очень"),
    );
    expect(long?.displayName.endsWith("…")).toBe(true);
    expect(Array.from(long?.displayName ?? "").length).toBeLessThanOrEqual(18);
  });

  it("личный аукцион: роли объединяют метрики, переполнение даёт второй такт", () => {
    const personal = profile(idVeteran);
    personal.auction!.predictions = {
      guessed_count: 2,
      nominations_guessed: [],
      is_prophet: true,
    };
    const roles = personalAuctionRoles(personal.auction!);
    expect(roles.rows.join("\n")).toContain("Точных прогнозов: 2");
    expect(roles.rows.join("\n")).toContain("номинация «Пророк Аукциона»");
    expect(roles.rows.join("\n")).toContain("Собрано: 1 сет");
    expect(roles.rows.join("\n")).toContain("Билет №7 — счастливый");
    expect(roles.badges).toEqual(["2 лота", "11 ставок"]);
    expect(roles.badges.join(" · ").length).toBeLessThanOrEqual(22);
    const deck = deckFor(personal);
    const auctionSlide = slide(deck, "personal_auction");
    expect(auctionSlide?.twoBeats).toBe(true);
    expect(auctionSlide?.beatAtMs).toBe(3450);
  });

  it("невыигрышный билет розыгрыша попадает в строку метрик, а плашка остаётся короткой", () => {
    const personal = profile(idAuctionOnly);
    personal.auction!.bidding = null;
    personal.auction!.predictions = null;
    personal.auction!.raffle = { ticket_number: 7, won: false };
    const roles = personalAuctionRoles(personal.auction!);
    expect(roles.rows).toContain("Билет №7 — в розыгрыше");
    expect(roles.badges).toEqual(["Билет в розыгрыше"]);
  });

  it("parseSnapshot и buildDeck принимают emoji-инициалы", () => {
    const doc = structuredClone(fixture) as unknown as Record<string, any>;
    doc["personal_by_identity_id"][idVeteran]["companions"][0]["initials"] =
      "🦊А";
    const parsed = parseSnapshot(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const personal = parsed.config.personalByIdentityId.get(idVeteran) ?? null;
    const deck = buildDeck({
      community: parsed.config.community,
      personal,
    });
    const companionsSlide = slide(deck, "companions");
    expect(companionsSlide?.companions?.[0]?.initials).toBe("🦊А");
  });

  it("orderSlides переупорядочивает по options.order", () => {
    const reordered = buildDeck(
      { community: fixture.community, personal: profile(idVeteran) },
      { order: ["final_cards", "cover"] },
    );
    expect(reordered.slides[0]?.kind).toBe("final_cards");
    expect(reordered.slides[1]?.kind).toBe("cover");
  });
});
