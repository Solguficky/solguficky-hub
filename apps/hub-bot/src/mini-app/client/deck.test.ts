import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseSnapshot } from "../snapshot.js";
import {
  buildDeck,
  chapterLabels,
  companionsForStory,
  deckText,
  effectiveEdgeCase,
  isOnlyFailedPredictions,
  personalAuctionHasVisibleRoles,
  resolveArchetype,
  type Slide,
  type SlideDeck,
  sanitizeStoryText,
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
  community = fixture.community,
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

describe("buildDeck", () => {
  it("treats personal = null as zero activity: community story, warm 2027 invitation, no awkward zeros or observer label", () => {
    const deck = deckFor(null);
    const allText = texts(deck);
    const kindsList = kinds(deck);

    expect(kindsList).toContain("cover");
    expect(kindsList).toContain("community_scale");
    expect(kindsList).toContain("community_auction_totals");
    expect(kindsList).toContain("invitation_2027");
    expect(kindsList).toContain("personal_archetype");
    expect(kindsList).toContain("share_card");
    expect(kindsList).not.toContain("personal_meetups_summary");
    expect(kindsList).not.toContain("personal_single_meetup");
    expect(kindsList).not.toContain("personal_rhythm");
    expect(kindsList).not.toContain("personal_streak");
    expect(kindsList).not.toContain("personal_companions");
    expect(kindsList).not.toContain("personal_auction_bidding");
    expect(allText.toLowerCase()).not.toContain("наблюдател");
    expect(allText).not.toMatch(/(^|[^0-9])0 сходок/u);
    expect(allText).not.toMatch(/(^|[^0-9])0 встреч/u);
    expect(deck.chapters.some((chapter) => chapter.id === "memories")).toBe(
      false,
    );
    expect(deck.chapters.every((chapter) => chapter.slideIds.length > 0)).toBe(
      true,
    );
    expect(allText).toContain("26 декабря");
    expect(allText).toContain("новогодняя мини-сходка");
  });

  it("shows a ticket-only raffle participant instead of hiding the auction block", () => {
    const personal = profile(idFailedPredictions);
    personal.auction!.roles.raffle_participant = true;
    personal.auction!.raffle = { ticket_number: 5, won: false };
    expect(isOnlyFailedPredictions(personal.auction)).toBe(false);
    expect(personalAuctionHasVisibleRoles(personal.auction)).toBe(true);

    const deck = deckFor(personal);
    const raffle = slide(deck, "personal_auction_raffle");
    expect(raffle?.title).toBe("Билет розыгрыша");
    expect(deckText(raffle as Slide)).toContain("5");
    expect(kinds(deck)).not.toContain("personal_auction_bidding");
    expect(kinds(deck)).not.toContain("personal_auction_predictions");
  });

  it("neutralizes banned lot names but keeps personal purchase sums, creator prices and set counts", () => {
    const personal = profile(idVeteran);
    personal.auction!.bidding!.purchases = [
      {
        lot_id: "l-1",
        title: "Свыня",
        price_rub: 7500,
        image_asset: null,
      },
    ];
    personal.auction!.bidding!.total_spent_rub = 7500;
    personal.auction!.creator!.lots = [
      {
        lot_id: "l-2",
        title: "Костяной инженер",
        sold: true,
        final_price_rub: 4200,
        image_asset: null,
      },
    ];
    personal.auction!.creator!.lots_count = 1;
    personal.auction!.lot_sets_collected = ["Обличия Гуфена"];

    const deck = deckFor(personal);
    const bidding = slide(deck, "personal_auction_bidding");
    const creator = slide(deck, "personal_auction_creator");
    const sets = slide(deck, "personal_auction_sets");

    expect(bidding).toBeDefined();
    expect(bidding?.lines.join("\n")).toContain("лот сообщества");
    expect(bidding?.lines.join("\n")).toMatch(/7\s500/u);
    expect(bidding?.lines.join("\n")).toContain("Всего покупок");
    expect(creator).toBeDefined();
    expect(creator?.lines.join("\n")).toContain("лот сообщества");
    expect(creator?.lines.join("\n")).toMatch(/4\s200/u);
    expect(sets).toBeDefined();
    expect(sets?.lines).toEqual(["лот сообщества"]);
    expect(sets?.stats).toEqual([{ label: "Сетов", value: "1" }]);

    const allText = texts(deck).toLowerCase();
    expect(allText).not.toContain("свын");
    expect(allText).not.toContain("костяной инженер");
    expect(allText).not.toContain("обличия гуфена");
  });

  it("accepts emoji initials end-to-end through parseSnapshot and buildDeck", () => {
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
    const companionsSlide = slide(deck, "personal_companions");
    expect(companionsSlide?.companions?.[0]?.initials).toBe("🦊А");
  });

  it("kinds of zero_activity profile match personal = null", () => {
    const nullDeck = deckFor(null);
    const zeroDeck = deckFor(profile(idZero));
    expect(kinds(zeroDeck)).toEqual(kinds(nullDeck));
    expect(texts(zeroDeck).toLowerCase()).not.toContain("наблюдател");
    expect(texts(zeroDeck)).not.toMatch(/(^|[^0-9])0 сходок/u);
  });

  it("one_meetup keeps warm single-highlight without rhythm, streak, full_kinds or favorite formats", () => {
    const deck = deckFor(profile(idOneMeetup));
    const kindsList = kinds(deck);

    const highlight = slide(deck, "personal_single_meetup");
    expect(highlight?.title).toBe("Начало положено");
    expect(highlight?.body).toContain("Книжный клуб #2");
    expect(kindsList).not.toContain("personal_rhythm");
    expect(kindsList).not.toContain("personal_streak");
    expect(kindsList).not.toContain("personal_full_kinds");
    expect(kindsList).not.toContain("personal_favorite_kind");
    expect(kindsList).not.toContain("personal_meetups_summary");
    expect(kindsList).not.toContain("personal_auction_bidding");
    expect(kindsList).not.toContain("invitation_2027");
    expect(kindsList).toContain("share_card");
    expect(
      deck.slides.every(
        (entry) => entry.kind !== "share_card" || entry.chapter === "share",
      ),
    ).toBe(true);
  });

  it("shows the single meetup highlight and personal auction for one meetup with auction role", () => {
    const doc = structuredClone(fixture) as unknown as Record<string, any>;
    const personalDoc = doc["personal_by_identity_id"][idOneMeetup];
    personalDoc["edge_case"] = "active";
    personalDoc["auction"] = {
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
    const parsed = parseSnapshot(JSON.stringify(doc));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const personal =
      parsed.config.personalByIdentityId.get(idOneMeetup) ?? null;
    const deck = buildDeck({ community: parsed.config.community, personal });
    const kindsList = kinds(deck);

    const highlight = slide(deck, "personal_single_meetup");
    expect(highlight?.title).toBe("Начало положено");
    expect(deckText(highlight as Slide)).toContain("Книжный клуб #2");
    expect(kindsList).toContain("personal_auction_bidding");
    expect(kindsList).not.toContain("personal_rhythm");
    expect(kindsList).not.toContain("personal_streak");
    expect(kindsList).not.toContain("personal_favorite_kind");
    expect(kindsList).not.toContain("personal_full_kinds");
  });

  it("hides the whole personal auction block for only failed predictions", () => {
    const personal = profile(idFailedPredictions);
    expect(personal.auction).not.toBeNull();
    expect(isOnlyFailedPredictions(personal.auction)).toBe(true);
    const deck = deckFor(personal);

    expect(kinds(deck)).not.toContain("personal_auction_bidding");
    expect(kinds(deck)).not.toContain("personal_auction_creator");
    expect(kinds(deck)).not.toContain("personal_auction_predictions");
    expect(kinds(deck)).not.toContain("personal_auction_raffle");
    expect(kinds(deck)).not.toContain("personal_auction_sets");
    expect(kinds(deck)).toContain("invitation_2027");
  });

  it("auction_only shows personal auction and warm invitation to live meetups 2027", () => {
    const deck = deckFor(profile(idAuctionOnly));
    const kindsList = kinds(deck);

    expect(effectiveEdgeCase(profile(idAuctionOnly))).toBe("auction_only");
    expect(kindsList).not.toContain("personal_meetups_summary");
    expect(kindsList).not.toContain("personal_rhythm");
    expect(kindsList).toContain("personal_auction_bidding");
    expect(kindsList).toContain("personal_auction_predictions");
    expect(kindsList).toContain("personal_auction_raffle");
    const invitation = slide(deck, "invitation_2027");
    expect(invitation?.title).toContain("2027");
    expect(invitation?.subtitle).toContain("сходк");
  });

  it("active veteran gets full personal route: rhythm, streak >= 3, full_kinds, companions and all auction roles", () => {
    const personal = profile(idVeteran);
    const deck = deckFor(personal);
    const kindsList = kinds(deck);

    expect(effectiveEdgeCase(personal)).toBe("active");
    for (const kind of [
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
      "share_card",
    ]) {
      expect(kindsList, kind).toContain(kind);
    }
    expect(slide(deck, "personal_streak")?.title).toContain("5");
    const fullKinds = slide(deck, "personal_full_kinds");
    expect(fullKinds?.lines.join("\n")).toContain("Книжный клуб");
    expect(fullKinds?.lines.join("\n")).toContain("2 из 2");
    expect(fullKinds?.lines.join("\n")).not.toContain("Мурин");
  });

  it("creator-only profile shows creator with all 3 metrics and no failed predictions", () => {
    const deck = deckFor(profile(idCreator));
    const kindsList = kinds(deck);
    const creator = slide(deck, "personal_auction_creator");

    expect(kindsList).not.toContain("personal_auction_bidding");
    expect(kindsList).not.toContain("personal_auction_predictions");
    expect(kindsList).not.toContain("personal_auction_raffle");
    expect(creator?.stats).toHaveLength(3);
    const labels = creator?.stats.map((stat) => stat.label).join("|") ?? "";
    expect(labels).toContain("Лотов");
    expect(labels).toContain("Выручка");
    expect(labels).toContain("Ставок");
    expect(creator?.lines.join("\n")).toContain("Спасибо за работы");
  });

  it("does not show streak below 3 or full_kinds for formats with less than 2 meetups", () => {
    const personal = profile(idCreator);
    personal.meetups.attended_count = 2;
    personal.meetups.favorite_kinds = [
      { slug: "murino", label: "Муринская сходка", count: 1 },
    ];
    personal.meetups.full_kinds = [
      { slug: "murino", label: "Муринская сходка", total_in_year: 1 },
    ];
    personal.meetups.consecutive_months_streak = 2;
    const deck = deckFor(personal);
    expect(kinds(deck)).not.toContain("personal_streak");
    expect(kinds(deck)).not.toContain("personal_full_kinds");
  });
});

describe("buildDeck", () => {
  it("shows all six conditional memories for veteran with exact texts", () => {
    const deck = deckFor(profile(idVeteran));
    const kindsList = kinds(deck);

    for (const kind of [
      "memory_oprichnik",
      "memory_halloween",
      "memory_jazz",
      "memory_dnd",
      "memory_murino",
      "memory_cottage",
    ]) {
      expect(kindsList, kind).toContain(kind);
    }
    const oprichnik = slide(deck, "memory_oprichnik");
    expect(oprichnik?.subtitle).toContain("15 августа 2026");
    expect(oprichnik?.body).toContain("14");
    expect(oprichnik?.body).toContain("36");
    const halloween = slide(deck, "memory_halloween");
    expect(halloween?.title).toContain("20");
    expect(halloween?.lines).toHaveLength(4);
    expect(halloween?.body ?? "").not.toContain("пироги");
    expect(slide(deck, "memory_jazz")?.subtitle).toBe("Оба раза с тобой");
    expect(slide(deck, "memory_dnd")?.body).toContain("6 игроков и ГМ");
  });

  it("jazz says 'Оба раза с тобой' only for 2 visits, and not for 1", () => {
    const personal = profile(idCreator);
    personal.memories.jazz_visits_count = 1;
    const one = slide(deckFor(personal), "memory_jazz");
    expect(one).toBeDefined();
    expect(deckText(one as Slide)).not.toContain("Оба раза с тобой");
    personal.memories.jazz_visits_count = 2;
    const two = slide(deckFor(personal), "memory_jazz");
    expect(deckText(two as Slide)).toContain("Оба раза с тобой");
    personal.memories.jazz_visits_count = 0;
    expect(kinds(deckFor(personal))).not.toContain("memory_jazz");
  });

  it("oprichnik is bound to 2026-08-15 and not to another book club meeting", () => {
    const personal = profile(idVeteran);
    personal.memories.oprichnik_2026_08_15 = false;
    const withoutFlag = deckFor(personal);
    expect(kinds(withoutFlag)).not.toContain("memory_oprichnik");

    const otherBookClub = profile(idOneMeetup);
    otherBookClub.memories.oprichnik_2026_08_15 = false;
    otherBookClub.meetups.attended_meetup_ids = [
      "01940000-0000-7000-8000-000000000008",
    ];
    expect(kinds(deckFor(otherBookClub))).not.toContain("memory_oprichnik");
  });

  it("halloween appears only for participants, not for stream viewers", () => {
    const personal = profile(idCreator);
    personal.memories.halloween_2026_10_31 = false;
    expect(kinds(deckFor(personal))).not.toContain("memory_halloween");
    personal.memories.halloween_2026_10_31 = true;
    expect(kinds(deckFor(personal))).toContain("memory_halloween");
  });

  it("never mentions forbidden patient or banned auction lot records", () => {
    const personal = profile(idVeteran);
    personal.archetype!.subtitle = "Любитель «Безмолвного пациента»";
    const community = structuredClone(fixture.community);
    community.meetups.calendar[7] = {
      ...community.meetups.calendar[7]!,
      title: "Книжный клуб «Безмолвный пациент»",
    };
    community.auction.featured_lots = [
      { lot_id: "l1", title: "Свыня", image_asset: null },
      { lot_id: "l2", title: "Костяной инженер", image_asset: null },
      { lot_id: "l3", title: "Обличия Гуфена", image_asset: null },
      { lot_id: "l4", title: "Синтетический лот", image_asset: null },
    ];
    community.highlights.music.crossover_track = "Безмолвный пациент";
    community.chat.dates_rhetorical.question = "Безмолвный пациент?";
    community.chat.do_in_advance_note = "Безмолвный пациент";
    community.chat.counters[0]!.label = "Безмолвный пациент";
    community.highlights.quizzes.team_name = "Безмолвный пациент";
    personal.meetups.favorite_kinds[0]!.label = "Безмолвный пациент";
    personal.auction!.predictions!.nominations_guessed = ["Костяной инженер"];
    personal.auction!.lot_sets_collected = ["Свыня"];
    personal.auction!.creator!.lots.push({
      lot_id: "l5",
      title: "Костяной инженер",
      sold: true,
      final_price_rub: 100,
      image_asset: null,
    });
    const allText = texts(deckFor(personal, community)).toLowerCase();
    expect(allText).not.toContain("безмолвн");
    expect(allText).not.toContain("пациент");
    expect(allText).not.toContain("свын");
    expect(allText).not.toContain("костяной инженер");
    expect(allText).not.toContain("обличия гуфена");
    expect(allText).toContain("синтетический лот");
  });

  it("sanitizeStoryText replaces forbidden phrase", () => {
    expect(sanitizeStoryText("Про Безмолвного пациента")).not.toContain(
      "пациент",
    );
  });
});

describe("companionsForStory", () => {
  it("filters shared_meetups < 2, sorts ties deterministically, caps at 3 and strips username", () => {
    const personal = profile(idVeteran);
    personal.companions = [
      {
        display_name: "@hidden_username",
        initials: "Х",
        shared_meetups: 2,
        avatar_data_url: null,
      },
      {
        display_name: "Даниил",
        initials: "",
        shared_meetups: 4,
        avatar_data_url: "data:text/plain;base64,AAAA",
      },
      {
        display_name: "Борис",
        initials: "Б",
        shared_meetups: 3,
        avatar_data_url: null,
      },
      {
        display_name: "Анна",
        initials: "А",
        shared_meetups: 3,
        avatar_data_url:
          "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z2ZkAAAAASUVORK5CYII=",
      },
      {
        display_name: "Олег",
        initials: "О",
        shared_meetups: 5,
        avatar_data_url: null,
      },
      {
        display_name: "Пётр",
        initials: "П",
        shared_meetups: 5,
        avatar_data_url: null,
      },
    ];
    const companions = companionsForStory(personal);
    expect(companions).toHaveLength(3);
    expect(companions.map((entry) => entry.displayName)).toEqual([
      "Олег",
      "Пётр",
      "Даниил",
    ]);
    expect(companions[0]?.initials).toBe("О");
    expect(companions[2]?.initials).toBe("Д");
    expect(companions.every((entry) => entry.avatarDataUrl === null)).toBe(
      true,
    );
    expect(JSON.stringify(companions)).not.toContain("@hidden_username");
    expect(companions.every((entry) => entry.sharedMeetups >= 2)).toBe(true);
  });

  it("uses valid inline avatar and fallback initials for companion slide", () => {
    const deck = deckFor(profile(idVeteran));
    const companionsSlide = slide(deck, "personal_companions");
    expect(companionsSlide?.companions?.[0]?.displayName).toBe("Анна");
    expect(companionsSlide?.companions?.[0]?.avatarDataUrl).toContain(
      "data:image/png;base64,",
    );
    expect(companionsSlide?.companions?.[1]?.avatarDataUrl).toBeNull();
    expect(companionsSlide?.companions?.[1]?.initials).toBe("Б");
    expect(companionsSlide?.lines).toEqual([]);
    expect(deckText(companionsSlide as Slide)).not.toContain("@");
  });

  it("keeps distinct companions with identical name and shared count when avatars differ", () => {
    const personal = profile(idVeteran);
    const avatar =
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y9Z2ZkAAAAASUVORK5CYII=";
    personal.companions = [
      {
        display_name: "Анна",
        initials: "А",
        shared_meetups: 3,
        avatar_data_url: null,
      },
      {
        display_name: "Анна",
        initials: "А",
        shared_meetups: 3,
        avatar_data_url: avatar,
      },
    ];
    const companions = companionsForStory(personal);
    expect(companions).toHaveLength(2);
    expect(
      companions.filter((item) => item.avatarDataUrl === null),
    ).toHaveLength(1);
    expect(
      companions.filter((item) => item.avatarDataUrl === avatar),
    ).toHaveLength(1);
  });

  it("resolveArchetype returns snapshot archetype or warm fallback without observer label", () => {
    expect(resolveArchetype(profile(idVeteran), "active").title).toBe(
      "Книжный барон",
    );
    const fallback = resolveArchetype(null, "zero_activity");
    expect(fallback.source).toBe("fallback");
    expect(fallback.title.toLowerCase()).not.toContain("наблюдател");
    expect(resolveArchetype(null, "one_meetup").title).toBe("Начало положено");
  });

  it("does not duplicate archetype text in body or lines", () => {
    const deck = deckFor(profile(idVeteran));
    const archetypeSlide = slide(deck, "personal_archetype");
    expect(archetypeSlide?.body).toBeUndefined();
    expect(archetypeSlide?.lines).toEqual([]);
    expect(archetypeSlide?.title).toBe("Книжный барон");
  });
});

describe("buildDeck", () => {
  it("chapters are contiguous, non-empty, and have no empty title screens", () => {
    const deck = deckFor(profile(idZero));
    const seen = new Set<string>();
    let previous: string | null = null;
    for (const current of deck.slides) {
      expect(chapterLabels[current.chapter]).toBeTruthy();
      if (current.chapter !== previous) {
        expect(seen.has(current.chapter)).toBe(false);
        seen.add(current.chapter);
        previous = current.chapter;
      }
      expect(current.id).not.toBe("");
    }
    for (const chapter of deck.chapters) {
      expect(deck.slides[chapter.firstSlideIndex]?.chapter).toBe(chapter.id);
      expect(chapter.slideIds.length).toBeGreaterThan(0);
    }
  });

  it("supports pluggable slide order and disabling baseline interactions", () => {
    const defaultDeck = deckFor(profile(idVeteran));
    const reordered = buildDeck(
      { community: fixture.community, personal: profile(idVeteran) },
      { order: ["share_card", "cover"] },
    );
    expect(reordered.slides[0]?.kind).toBe("share_card");
    expect(reordered.slides[1]?.kind).toBe("cover");
    expect(kinds(reordered)).not.toEqual(kinds(defaultDeck));

    const plain = buildDeck(
      { community: fixture.community, personal: profile(idVeteran) },
      { interactions: false },
    );
    expect(plain.slides.every((entry) => entry.interactive === undefined)).toBe(
      true,
    );
    expect(
      defaultDeck.slides.some((entry) => entry.interactive !== undefined),
    ).toBe(true);
  });

  it("has no hard slide limit and includes every suitable memory/story", () => {
    const deck = deckFor(profile(idVeteran));
    expect(deck.slides.length).toBeGreaterThan(25);
  });
});
