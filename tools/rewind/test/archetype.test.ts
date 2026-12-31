import { describe, expect, it } from "vitest";
import {
  type ArchetypeContext,
  buildArchetype,
  rankKinds,
} from "../src/archetype.js";
import type { KindSlug } from "../src/kinds.js";

function context(overrides: Partial<ArchetypeContext> = {}): ArchetypeContext {
  return {
    identityId: "0190c0de-0000-7000-8000-000000000001",
    edgeCase: "active",
    attendedMeetups: [],
    kindTotals: new Map<KindSlug, number>(),
    tagTotals: new Map<string, number>(),
    auction: null,
    ...overrides,
  };
}

const auctionWith = (
  roles: Partial<
    NonNullable<NonNullable<ArchetypeContext["auction"]>["roles"]>
  >,
  creator = false,
  isProphet = false,
): ArchetypeContext["auction"] => ({
  roles: {
    bidder: false,
    buyer: false,
    creator,
    predictor_winner: false,
    raffle_participant: false,
    raffle_winner: false,
    set_collector: false,
    ...roles,
  },
  bidding: null,
  creator: creator
    ? {
        lots_count: 1,
        sold_revenue_rub: 0,
        bids_count: 0,
        lots: [],
      }
    : null,
  predictions: roles.predictor_winner
    ? {
        guessed_count: 1,
        nominations_guessed: ["Самый дорогой лот"],
        is_prophet: isProphet,
      }
    : null,
  raffle: null,
  lot_sets_collected: [],
});

describe("гибридный конструктор типажей", () => {
  it("собирает примеры словаря: Муринский книголюб, Джазовый бархоппер, Лесной эрудит, Хэллоуинский меломан", () => {
    const kindTotals = new Map<KindSlug, number>([
      ["book_club", 2],
      ["murino", 1],
      ["barhopping", 2],
      ["jazz", 2],
      ["quiz", 3],
      ["outdoors", 2],
      ["concert", 2],
      ["seasonal", 2],
    ]);
    expect(
      buildArchetype(
        context({
          kindTotals,
          attendedMeetups: [
            { kind_slug: "book_club", tags: ["books"], date: "2026-04-05" },
            {
              kind_slug: "book_club",
              tags: ["books", "oprichnik"],
              date: "2026-08-15",
            },
            {
              kind_slug: "murino",
              tags: ["murino", "home"],
              date: "2026-03-01",
            },
          ],
        }),
      ),
    ).toMatchObject({
      code: "murino_book_club",
      source: "generated",
      title: "Муринский книголюб",
      accent_slug: "book_club",
    });

    expect(
      buildArchetype(
        context({
          kindTotals,
          attendedMeetups: [
            {
              kind_slug: "barhopping",
              tags: ["barhopping", "bars_spring"],
              date: "2026-05-16",
            },
            {
              kind_slug: "barhopping",
              tags: ["barhopping", "bars_autumn"],
              date: "2026-09-26",
            },
            {
              kind_slug: "jazz",
              tags: ["jazz", "music", "dress_code"],
              date: "2026-08-29",
            },
          ],
        }),
      ),
    ).toMatchObject({
      code: "jazz_barhopping",
      title: "Джазовый бархоппер",
      accent_slug: "barhopping",
    });

    expect(
      buildArchetype(
        context({
          kindTotals,
          attendedMeetups: [
            { kind_slug: "quiz", tags: ["quiz"], date: "2026-01-14" },
            {
              kind_slug: "quiz",
              tags: ["quiz", "gaming_quiz"],
              date: "2026-05-10",
            },
            {
              kind_slug: "outdoors",
              tags: ["outdoors", "forest"],
              date: "2026-09-05",
            },
          ],
        }),
      ),
    ).toMatchObject({
      code: "outdoors_quiz",
      title: "Лесной эрудит",
      accent_slug: "quiz",
    });

    expect(
      buildArchetype(
        context({
          kindTotals,
          attendedMeetups: [
            {
              kind_slug: "concert",
              tags: ["concert", "music"],
              date: "2026-02-06",
            },
            {
              kind_slug: "concert",
              tags: ["concert", "music"],
              date: "2026-02-20",
            },
            {
              kind_slug: "seasonal",
              tags: [
                "seasonal",
                "autumn",
                "halloween",
                "cinema",
                "lecture",
                "auction_final",
              ],
              date: "2026-10-31",
            },
          ],
        }),
      ),
    ).toMatchObject({
      code: "seasonal_concert",
      title: "Хэллоуинский меломан",
      accent_slug: "concert",
    });
  });

  it("разрешает ничьи роли: частота в году, доля, фиксированный порядок", () => {
    const kindTotals = new Map<KindSlug, number>([
      ["murino", 1],
      ["book_club", 2],
      ["jazz", 2],
      ["quiz", 3],
    ]);
    // murino 1/1 важнее book_club 1/2: меньше общая частота.
    const murinoVsBook = rankKinds(
      new Map<KindSlug, number>([
        ["murino", 1],
        ["book_club", 1],
      ]),
      kindTotals,
    );
    expect(murinoVsBook.map((item) => item.slug)).toEqual([
      "murino",
      "book_club",
    ]);
    // jazz и book_club: 1/2 и 1/2, доля равна — порядок murino > jazz > book_club.
    const jazzVsBook = rankKinds(
      new Map<KindSlug, number>([
        ["book_club", 1],
        ["jazz", 1],
      ]),
      kindTotals,
    );
    expect(jazzVsBook.map((item) => item.slug)).toEqual(["jazz", "book_club"]);
    const built = buildArchetype(
      context({
        kindTotals,
        attendedMeetups: [
          { kind_slug: "book_club", tags: ["books"], date: "2026-04-05" },
          {
            kind_slug: "jazz",
            tags: ["jazz", "music", "dress_code"],
            date: "2026-01-31",
          },
        ],
      }),
    );
    expect(built.title).toBe("Книжный джазмен");
    expect(built.code).toBe("book_club_jazz");
  });

  it("пропускает прилагательное, совпавшее с ролью, и берёт праздничный fallback", () => {
    const built = buildArchetype(
      context({
        kindTotals: new Map<KindSlug, number>([["murino", 2]]),
        attendedMeetups: [
          { kind_slug: "murino", tags: ["murino", "home"], date: "2026-03-01" },
          { kind_slug: "murino", tags: ["murino", "home"], date: "2026-03-02" },
        ],
      }),
    );
    expect(built.code).toBe("festive_murino");
    expect(built.title).toBe("Новогодний житель Мурино");
    expect(built.accent_slug).toBe("murino");
  });

  it("при одних тегах без kind берёт роль из тега (dnd → ролевик)", () => {
    const built = buildArchetype(
      context({
        kindTotals: new Map<KindSlug, number>(),
        attendedMeetups: [
          {
            kind_slug: "",
            tags: ["dnd", "tabletop", "rare"],
            date: "2026-02-28",
          },
          {
            kind_slug: "",
            tags: ["dnd", "tabletop", "rare"],
            date: "2026-03-01",
          },
        ],
      }),
    );
    expect(built.code).toBe("festive_dnd");
    expect(built.title).toBe("Новогодний ролевик");
    expect(built.accent_slug).toBe("community");
  });

  it("вклад в аукцион идёт по приоритету creator > prophet > active", () => {
    const base = {
      kindTotals: new Map<KindSlug, number>([["quiz", 3]]),
      attendedMeetups: [
        { kind_slug: "quiz" as const, tags: ["quiz"], date: "2026-01-14" },
        { kind_slug: "quiz" as const, tags: ["quiz"], date: "2026-05-10" },
      ],
    };
    expect(
      buildArchetype(
        context({
          ...base,
          auction: auctionWith({ predictor_winner: true, bidder: true }, true),
        }),
      ).code,
    ).toBe("auction_creator_quiz");
    expect(
      buildArchetype(
        context({
          ...base,
          auction: auctionWith(
            { predictor_winner: true, bidder: true },
            false,
            true,
          ),
        }),
      ).code,
    ).toBe("auction_prophet_quiz");
    expect(
      buildArchetype(
        context({
          ...base,
          auction: auctionWith({ predictor_winner: true, bidder: true }),
        }),
      ).code,
    ).toBe("auction_active_quiz");
    expect(
      buildArchetype(
        context({
          ...base,
          auction: auctionWith({ predictor_winner: true }),
        }),
      ).code,
    ).toBe("auction_active_quiz");
    expect(
      buildArchetype(
        context({
          ...base,
          auction: auctionWith({ bidder: true }),
        }),
      ).code,
    ).toBe("auction_active_quiz");
  });

  it("X-4: 1 сходка + аукцион даёт fallback_first_meetup, а ticket-only без сходок — auction_active", () => {
    const oneMeetup = buildArchetype(
      context({
        edgeCase: "active",
        attendedMeetups: [
          { kind_slug: "quiz" as const, tags: ["quiz"], date: "2026-01-14" },
        ],
        auction: auctionWith({ raffle_participant: true }),
      }),
    );
    expect(oneMeetup).toMatchObject({
      code: "fallback_first_meetup",
      source: "fallback",
      title: "Начало положено",
      accent_slug: "quiz",
    });
    const ticketOnly = buildArchetype(
      context({
        edgeCase: "active",
        attendedMeetups: [],
        auction: auctionWith({ raffle_participant: true }),
      }),
    );
    expect(ticketOnly.code).toBe("auction_active_community");
    expect(ticketOnly.title).toBe("Азартный солегуфик");
    expect(ticketOnly.code).not.toMatch(/^festive_/);
  });

  it("fallback-типажи и override не ссылаются на «Безмолвного пациента»", () => {
    const zero = buildArchetype(context({ edgeCase: "zero_activity" }));
    expect(zero.source).toBe("fallback");
    expect(zero.code).toBe("fallback_start_2027");
    const one = buildArchetype(
      context({
        edgeCase: "one_meetup",
        attendedMeetups: [
          { kind_slug: "book_club", tags: ["books"], date: "2026-04-05" },
        ],
      }),
    );
    expect(one.code).toBe("fallback_first_meetup");
    expect(one.accent_slug).toBe("book_club");
    const creatorOnly = buildArchetype(
      context({
        edgeCase: "auction_only",
        auction: auctionWith({ creator: true }, true),
      }),
    );
    expect(creatorOnly.code).toBe("fallback_auction_creator");
    const patron = buildArchetype(
      context({
        edgeCase: "auction_only",
        auction: auctionWith({ buyer: true }),
      }),
    );
    expect(patron.code).toBe("fallback_auction_patron");
    const prophet = buildArchetype(
      context({
        edgeCase: "auction_only",
        auction: auctionWith({ predictor_winner: true }, false, true),
      }),
    );
    expect(prophet.code).toBe("fallback_auction_prophet");
    const notProphet = buildArchetype(
      context({
        edgeCase: "auction_only",
        auction: auctionWith({ predictor_winner: true }, false, false),
      }),
    );
    expect(notProphet.code).toBe("fallback_auction_hero");
    const override = buildArchetype(
      context({
        override: {
          code: "special_x",
          title: "Особый",
          subtitle: "Подпись",
          accent_slug: "community",
        },
      }),
    );
    expect(override.source).toBe("override");
    for (const built of [zero, one, creatorOnly, patron, prophet, override]) {
      expect(`${built.title} ${built.subtitle}`).not.toContain(
        "Безмолвный пациент",
      );
    }
  });
});
