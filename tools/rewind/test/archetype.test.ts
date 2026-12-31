import { describe, expect, it } from "vitest";
import {
  type ArchetypeContext,
  type AttendedMeetupForArchetype,
  buildArchetype,
  buildPortraitCandidates,
  PORTRAIT_CATALOG,
  PORTRAIT_NUMBERS,
  PORTRAIT_PRIORITY_CODES,
} from "../src/archetype.js";
import type { ArchetypeOverride, Portrait } from "../src/types.js";

const EVENT_MEETUPS: Readonly<Record<number, AttendedMeetupForArchetype>> = {
  1: { date: "2026-01-14", kind_slug: "quiz", tags: ["quiz"] },
  2: {
    date: "2026-01-31",
    kind_slug: "jazz",
    tags: ["jazz", "music", "dress_code"],
  },
  3: {
    date: "2026-02-06",
    kind_slug: "concert",
    tags: ["concert", "music"],
  },
  4: {
    date: "2026-02-08",
    kind_slug: "outdoors",
    tags: ["outdoors", "lighthouse", "walk"],
  },
  5: {
    date: "2026-02-20",
    kind_slug: "concert",
    tags: ["concert", "music"],
  },
  6: {
    date: "2026-02-28",
    kind_slug: "",
    tags: ["dnd", "tabletop", "rare"],
  },
  7: {
    date: "2026-03-01",
    kind_slug: "murino",
    tags: ["murino", "home"],
  },
  8: { date: "2026-04-05", kind_slug: "book_club", tags: ["books"] },
  9: {
    date: "2026-05-10",
    kind_slug: "quiz",
    tags: ["quiz", "gaming_quiz"],
  },
  10: {
    date: "2026-05-16",
    kind_slug: "barhopping",
    tags: ["barhopping", "bars_spring"],
  },
  11: {
    date: "2026-06-14",
    kind_slug: "",
    tags: ["garagesale", "swap", "home"],
  },
  12: {
    date: "2026-06-21",
    kind_slug: "",
    tags: ["guest_visit", "informal"],
  },
  13: {
    date: "2026-07-18",
    kind_slug: "seasonal",
    tags: ["seasonal", "summer", "cottage", "outdoors", "cinema"],
  },
  14: {
    date: "2026-08-08",
    kind_slug: "quiz",
    tags: ["quiz", "gaming_quiz"],
  },
  15: { date: "2026-08-15", kind_slug: "book_club", tags: ["books"] },
  16: {
    date: "2026-08-29",
    kind_slug: "jazz",
    tags: ["jazz", "music", "dress_code"],
  },
  17: {
    date: "2026-09-05",
    kind_slug: "outdoors",
    tags: ["outdoors", "forest"],
  },
  18: {
    date: "2026-09-26",
    kind_slug: "barhopping",
    tags: ["barhopping", "bars_autumn"],
  },
  19: {
    date: "2026-10-31",
    kind_slug: "seasonal",
    tags: [
      "seasonal",
      "autumn",
      "halloween",
      "cinema",
      "lecture",
      "auction_final",
    ],
  },
  20: {
    date: "2026-12-26",
    kind_slug: "",
    tags: ["winter", "new_year", "stream", "cinema"],
  },
};

function meetupsByNumber(
  numbers: readonly number[],
): AttendedMeetupForArchetype[] {
  return numbers.map((number) => {
    const meetup = EVENT_MEETUPS[number];
    if (meetup === undefined) throw new Error(`unknown meetup ${number}`);
    return meetup;
  });
}

type AuctionOptions = {
  bids?: number;
  purchases?: number;
  creator?: boolean;
  guessed?: number;
  isProphet?: boolean;
  raffle?: boolean;
  sets?: string[];
};

function auctionWith(
  options: AuctionOptions = {},
): NonNullable<ArchetypeContext["auction"]> {
  const bids = options.bids ?? 0;
  const purchases = options.purchases ?? 0;
  const guessed = options.guessed ?? 0;
  const creator = options.creator === true;
  const raffle = options.raffle === true;
  const sets = options.sets ?? [];
  const hasBidding = bids > 0 || purchases > 0;
  return {
    roles: {
      bidder: bids > 0,
      buyer: purchases > 0,
      creator,
      predictor_winner: guessed > 0,
      raffle_participant: raffle,
      raffle_winner: false,
      set_collector: sets.length > 0,
    },
    bidding: hasBidding
      ? {
          bids_count: bids,
          lots_bid_on_count: bids > 0 ? 1 : 0,
          purchases: Array.from({ length: purchases }, (_, index) => ({
            lot_id: `lot-${index + 1}`,
            title: `Лот ${index + 1}`,
            price_rub: 1000,
            image_asset: null,
          })),
          total_spent_rub: purchases * 1000,
        }
      : null,
    creator: creator
      ? {
          lots_count: 1,
          sold_revenue_rub: 0,
          bids_count: 0,
          lots: [],
        }
      : null,
    predictions:
      guessed > 0
        ? {
            guessed_count: guessed,
            nominations_guessed: Array.from(
              { length: guessed },
              (_, index) => `Номинация ${index + 1}`,
            ),
            is_prophet: options.isProphet === true,
          }
        : null,
    raffle: raffle ? { ticket_number: 1, won: false } : null,
    lot_sets_collected: sets,
  };
}

function context(overrides: Partial<ArchetypeContext> = {}): ArchetypeContext {
  return {
    identityId: "0190c0de-0000-7000-8000-000000000001",
    edgeCase: overrides.attendedMeetups?.length === 1 ? "one_meetup" : "active",
    attendedMeetups: [],
    auction: null,
    ...overrides,
  };
}

function codesOf(contextValue: ArchetypeContext): string[] {
  return buildPortraitCandidates(contextValue).map((item) => item.code);
}

describe("каталог 40 портретов (PER-982)", () => {
  it("содержит все 40 образов в порядке номеров с заполненным визуалом и репликами", () => {
    expect(PORTRAIT_CATALOG).toHaveLength(40);
    expect(Object.keys(PORTRAIT_NUMBERS)).toHaveLength(40);
    expect(new Set(PORTRAIT_CATALOG.map((item) => item.code)).size).toBe(40);
    expect(PORTRAIT_CATALOG.map((item) => PORTRAIT_NUMBERS[item.code])).toEqual(
      Array.from({ length: 40 }, (_, index) =>
        String(index + 1).padStart(2, "0"),
      ),
    );
    const titles = PORTRAIT_CATALOG.map((item) => item.title);
    expect(titles).toEqual([
      "Книжный барон",
      "Муринский маг",
      "Мастер на все руки",
      "Джазовый бархоппер",
      "Лесной эрудит",
      "Муринский книголюб",
      "Полуночный меломан",
      "Знаток заклинаний",
      "Гость финала",
      "Золотые руки",
      "Оракул аукциона",
      "Верный глаз",
      "Собиратель лотов",
      "Счастливый покупатель",
      "Герой номинации",
      "Охотник за лотами",
      "Джазовый франт",
      "Штурман баров",
      "Книжная душа",
      "Игровой знаток",
      "Ходячая энциклопедия",
      "Февральский меломан",
      "Друг природы",
      "Гость двух сезонов",
      "Гость Хэллоуина",
      "Дачный меломан",
      "Искатель приключений",
      "Муринский гость",
      "Смотритель маяка",
      "Лесной гость",
      "Охотник за находками",
      "Июньский гость",
      "Новогодний гость",
      "Знаток квизов",
      "Друг джаза",
      "Концертный гость",
      "Человек с закладкой",
      "Городской штурман",
      "Свой человек",
      "Добрый знакомый",
    ]);
    for (const portrait of PORTRAIT_CATALOG) {
      expect(portrait.title, portrait.code).not.toBe("");
      expect(portrait.subtitle, portrait.code).not.toBe("");
      expect(portrait.tag, portrait.code).not.toBe("");
      expect(portrait.hat, portrait.code).not.toBe("");
      expect(Array.isArray(portrait.props), portrait.code).toBe(true);
      expect(portrait.palette, portrait.code).not.toBe("");
      expect(portrait.source).toBe("generated");
    }
    expect(PORTRAIT_PRIORITY_CODES).toEqual([
      "book_baron",
      "murino_mage",
      "jack_of_all_trades",
      "jazz_barhopper",
      "forest_scholar",
      "murino_book_lover",
      "midnight_music_lover",
      "spell_connoisseur",
      "finale_guest",
      "golden_hands",
      "walking_encyclopedia",
      "jazz_dandy",
      "bar_helmsman",
      "book_soul",
      "game_connoisseur",
      "february_music_lover",
      "nature_friend",
      "two_seasons_guest",
      "auction_oracle",
      "sure_eye",
      "lot_collector",
      "lucky_buyer",
      "nomination_hero",
      "lot_hunter",
      "halloween_guest",
      "cottage_music_lover",
      "adventurer",
      "murino_guest",
      "lighthouse_keeper",
      "forest_guest",
      "bargain_hunter",
      "june_guest",
      "new_year_guest",
      "quiz_connoisseur",
      "jazz_friend",
      "concert_guest",
      "bookmark_person",
      "city_helmsman",
      "own_person",
      "kind_acquaintance",
    ]);
  });

  it("сверяет реплики Гуфена и аксессуары ключевых портретов с каталогом", () => {
    const byCode = new Map(PORTRAIT_CATALOG.map((item) => [item.code, item]));
    expect(byCode.get("book_baron")).toMatchObject({
      title: "Книжный барон",
      tag: "2 клуба · 2 маршрута",
      hat: "берет с пером",
      props: ["книга", "бокал"],
      subtitle: "Книги — от корки до корки. А бархоппинг? От бара до бара!",
    });
    expect(byCode.get("nomination_hero")).toMatchObject({
      title: "Герой номинации",
      tag: "Номинация аукциона",
      hat: "цилиндр",
      props: ["розетка со звездой"],
      subtitle: "А теперь читаю номинации. О, знакомое имя! Твоё.",
    });
    expect(byCode.get("kind_acquaintance")).toMatchObject({
      title: "Добрый знакомый",
      tag: "Наши встречи",
      hat: "цилиндр",
      props: ["два билета"],
      subtitle: "Вроде только попрощались. А я снова машу тебе. Привет!",
    });
  });

  it("каждый из 40 портретов достижим своим условием", () => {
    const cases: Array<[number, ArchetypeContext]> = [
      [1, context({ attendedMeetups: meetupsByNumber([8, 15, 10, 18]) })],
      [2, context({ attendedMeetups: meetupsByNumber([6, 7]) })],
      [
        3,
        context({
          auction: auctionWith({ creator: true, bids: 1 }),
        }),
      ],
      [4, context({ attendedMeetups: meetupsByNumber([2, 10]) })],
      [5, context({ attendedMeetups: meetupsByNumber([17, 9]) })],
      [6, context({ attendedMeetups: meetupsByNumber([7, 8]) })],
      [7, context({ attendedMeetups: meetupsByNumber([19, 3]) })],
      [8, context({ attendedMeetups: meetupsByNumber([6, 9]) })],
      [
        9,
        context({
          attendedMeetups: meetupsByNumber([19]),
          auction: auctionWith({ bids: 1 }),
        }),
      ],
      [10, context({ auction: auctionWith({ creator: true }) })],
      [11, context({ auction: auctionWith({ guessed: 2 }) })],
      [12, context({ auction: auctionWith({ guessed: 1 }) })],
      [13, context({ auction: auctionWith({ purchases: 2 }) })],
      [14, context({ auction: auctionWith({ purchases: 1 }) })],
      [15, context({ auction: auctionWith({ guessed: 1, isProphet: true }) })],
      [16, context({ auction: auctionWith({ bids: 1 }) })],
      [17, context({ attendedMeetups: meetupsByNumber([2, 16]) })],
      [18, context({ attendedMeetups: meetupsByNumber([10, 18]) })],
      [19, context({ attendedMeetups: meetupsByNumber([8, 15]) })],
      [20, context({ attendedMeetups: meetupsByNumber([9, 14]) })],
      [21, context({ attendedMeetups: meetupsByNumber([1, 9, 14]) })],
      [22, context({ attendedMeetups: meetupsByNumber([3, 5]) })],
      [23, context({ attendedMeetups: meetupsByNumber([4, 17]) })],
      [24, context({ attendedMeetups: meetupsByNumber([13, 19]) })],
      [25, context({ attendedMeetups: meetupsByNumber([19]) })],
      [26, context({ attendedMeetups: meetupsByNumber([13]) })],
      [27, context({ attendedMeetups: meetupsByNumber([6]) })],
      [28, context({ attendedMeetups: meetupsByNumber([7]) })],
      [29, context({ attendedMeetups: meetupsByNumber([4]) })],
      [30, context({ attendedMeetups: meetupsByNumber([17]) })],
      [31, context({ attendedMeetups: meetupsByNumber([11]) })],
      [32, context({ attendedMeetups: meetupsByNumber([12]) })],
      [33, context({ attendedMeetups: meetupsByNumber([20]) })],
      [34, context({ attendedMeetups: meetupsByNumber([1]) })],
      [35, context({ attendedMeetups: meetupsByNumber([2]) })],
      [36, context({ attendedMeetups: meetupsByNumber([3]) })],
      [37, context({ attendedMeetups: meetupsByNumber([8]) })],
      [38, context({ attendedMeetups: meetupsByNumber([10]) })],
      [39, context({ attendedMeetups: meetupsByNumber([1, 2, 3, 4, 5]) })],
      [40, context({ attendedMeetups: meetupsByNumber([11, 12]) })],
    ];
    expect(cases).toHaveLength(40);
    for (const [number, value] of cases) {
      const expected = PORTRAIT_CATALOG[number - 1]!;
      expect(codesOf(value), `портрет ${number} ${expected.title}`).toContain(
        expected.code,
      );
      expect(buildArchetype(value)).not.toBeNull();
    }
  });

  it("приоритет примерки: 01–09, 10, 21, 17–20, 22–24, 11–16, 25–38, 39–40", () => {
    const example = buildPortraitCandidates(
      context({
        attendedMeetups: meetupsByNumber([8, 15, 10, 18]),
        auction: auctionWith({ creator: true, bids: 1 }),
      }),
    );
    expect(example.map((item) => item.code)).toEqual([
      "book_baron",
      "jack_of_all_trades",
      "golden_hands",
      "bar_helmsman",
      "book_soul",
      "lot_hunter",
    ]);
    expect(example[0]).toMatchObject({
      title: "Книжный барон",
      source: "generated",
    });

    const all = buildPortraitCandidates(
      context({
        attendedMeetups: meetupsByNumber(
          Array.from({ length: 20 }, (_, index) => index + 1),
        ),
        auction: auctionWith({
          creator: true,
          bids: 1,
          purchases: 2,
          guessed: 2,
          isProphet: true,
          raffle: true,
          sets: ["Сет"],
        }),
      }),
    );
    expect(all.map((item) => item.code)).toEqual([
      "book_baron",
      "murino_mage",
      "jack_of_all_trades",
      "jazz_barhopper",
      "forest_scholar",
      "murino_book_lover",
      "midnight_music_lover",
      "spell_connoisseur",
      "finale_guest",
      "golden_hands",
      "walking_encyclopedia",
      "jazz_dandy",
      "bar_helmsman",
      "book_soul",
      "game_connoisseur",
      "february_music_lover",
      "nature_friend",
      "two_seasons_guest",
      "auction_oracle",
      "lot_collector",
      "nomination_hero",
      "lot_hunter",
      "own_person",
    ]);
  });

  it("attended_count === 1 назначает портреты встречи № 25–38, аукционные доступны рядом", () => {
    const singleMeetupCases: Array<[number, string]> = [
      [1, "quiz_connoisseur"],
      [2, "jazz_friend"],
      [3, "concert_guest"],
      [4, "lighthouse_keeper"],
      [5, "concert_guest"],
      [6, "adventurer"],
      [7, "murino_guest"],
      [8, "bookmark_person"],
      [9, "quiz_connoisseur"],
      [10, "city_helmsman"],
      [11, "bargain_hunter"],
      [12, "june_guest"],
      [13, "cottage_music_lover"],
      [14, "quiz_connoisseur"],
      [15, "bookmark_person"],
      [16, "jazz_friend"],
      [17, "forest_guest"],
      [18, "city_helmsman"],
      [19, "halloween_guest"],
      [20, "new_year_guest"],
    ];
    const covered = new Set<string>();
    for (const [number, expected] of singleMeetupCases) {
      const candidates = buildPortraitCandidates(
        context({ attendedMeetups: meetupsByNumber([number]) }),
      );
      expect(candidates.map((item) => item.code)).toEqual([expected]);
      covered.add(expected);
    }
    expect(covered.size).toBe(14);
    expect(
      PORTRAIT_CATALOG.slice(24, 38).every((item) => covered.has(item.code)),
    ).toBe(true);

    const withAuction = buildPortraitCandidates(
      context({
        attendedMeetups: meetupsByNumber([1]),
        auction: auctionWith({ bids: 1 }),
      }),
    );
    expect(withAuction.map((item) => item.code)).toEqual([
      "lot_hunter",
      "quiz_connoisseur",
    ]);
  });

  it("№ 15 «Герой номинации» опирается на личную номинацию «Пророк Аукциона» (predictions.is_prophet === true)", () => {
    const prophet = buildPortraitCandidates(
      context({
        auction: auctionWith({ guessed: 1, isProphet: true }),
      }),
    );
    expect(prophet.map((item) => item.code)).toEqual([
      "sure_eye",
      "nomination_hero",
    ]);
    const example = buildPortraitCandidates(
      context({
        auction: auctionWith({ bids: 1, guessed: 1, isProphet: false }),
      }),
    );
    expect(example.map((item) => item.code)).toEqual([
      "sure_eye",
      "lot_hunter",
    ]);
    expect(example.map((item) => item.code)).not.toContain("nomination_hero");
    const exampleProphet = buildPortraitCandidates(
      context({
        auction: auctionWith({ bids: 1, guessed: 1, isProphet: true }),
      }),
    );
    expect(exampleProphet.map((item) => item.code)).toEqual([
      "sure_eye",
      "nomination_hero",
      "lot_hunter",
    ]);
    const noGuessed = buildPortraitCandidates(
      context({ auction: auctionWith({ bids: 1 }) }),
    );
    expect(noGuessed.map((item) => item.code)).not.toContain("nomination_hero");
  });

  it("0/0 и «только билет розыгрыша» дают пустой список портретов без выдуманной роли", () => {
    const zero = context({
      edgeCase: "zero_activity",
      attendedMeetups: [],
      auction: null,
    });
    expect(buildPortraitCandidates(zero)).toEqual([]);
    expect(buildArchetype(zero)).toBeNull();

    const ticketOnly = context({
      edgeCase: "auction_only",
      attendedMeetups: [],
      auction: auctionWith({ raffle: true }),
    });
    expect(buildPortraitCandidates(ticketOnly)).toEqual([]);
    expect(buildArchetype(ticketOnly)).toBeNull();
  });

  it("«Добрый знакомый» (40) только для 2–4 встреч без другого портрета; «Свой человек» (39) с пяти", () => {
    const fallback = buildPortraitCandidates(
      context({ attendedMeetups: meetupsByNumber([11, 12]) }),
    );
    expect(fallback.map((item) => item.code)).toEqual(["kind_acquaintance"]);
    expect(fallback[0]?.title).toBe("Добрый знакомый");

    const matched = buildPortraitCandidates(
      context({ attendedMeetups: meetupsByNumber([6, 7]) }),
    );
    expect(matched.map((item) => item.code)).not.toContain("kind_acquaintance");

    const fourMatched = buildPortraitCandidates(
      context({ attendedMeetups: meetupsByNumber([8, 15, 10, 18]) }),
    );
    expect(fourMatched.map((item) => item.code)).not.toContain(
      "kind_acquaintance",
    );

    const five = buildPortraitCandidates(
      context({ attendedMeetups: meetupsByNumber([1, 2, 3, 4, 5]) }),
    );
    expect(five.map((item) => item.code)).toContain("own_person");
    const four = buildPortraitCandidates(
      context({ attendedMeetups: meetupsByNumber([1, 2, 3, 4]) }),
    );
    expect(four.map((item) => item.code)).not.toContain("own_person");
  });

  it("ArchetypeOverride с визуалом всегда на позиции 0, без визуала получает безопасные дефолты", () => {
    const override: ArchetypeOverride = {
      code: "special_x",
      title: "Особый",
      subtitle: "Подпись",
      accent_slug: "seasonal",
      hat: "корона",
      props: ["жезл"],
      palette: "custom_palette",
      tag: "Ручной образ",
    };
    const withVisual = buildPortraitCandidates(
      context({
        override,
        attendedMeetups: meetupsByNumber([19]),
      }),
    );
    expect(withVisual[0]).toEqual({
      code: "special_x",
      source: "override",
      title: "Особый",
      subtitle: "Подпись",
      accent_slug: "seasonal",
      hat: "корона",
      props: ["жезл"],
      palette: "custom_palette",
      tag: "Ручной образ",
    });
    expect(withVisual.map((item) => item.code)).toContain("halloween_guest");
    expect(buildArchetype(context({ override }))?.source).toBe("override");

    const defaults = buildPortraitCandidates(
      context({
        override: {
          code: "special_default",
          title: "Особый",
          subtitle: "Подпись",
          accent_slug: "auction",
        },
        edgeCase: "zero_activity",
      }),
    );
    expect(defaults).toEqual([
      {
        code: "special_default",
        source: "override",
        title: "Особый",
        subtitle: "Подпись",
        accent_slug: "auction",
        hat: "",
        props: [],
        palette: "auction",
        tag: "",
      } satisfies Portrait,
    ]);
  });
});
