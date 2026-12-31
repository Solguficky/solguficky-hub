import { describe, expect, it } from "vitest";
import { buildSnapshot, publicTitleOf } from "../src/compute.js";
import { generateSnapshot } from "../src/generator.js";
import { buildMatrix } from "../src/matrix.js";
import type { CuratedConfig, SnapshotV1 } from "../src/types.js";
import {
  identityIds,
  lotIds,
  meetupIds,
  syntheticConfig,
  syntheticRaw,
  syntheticTelegramFetcher,
  tinyPngDataUrl,
} from "./support/synthetic.js";

async function syntheticSnapshot(): Promise<SnapshotV1> {
  const config = await syntheticConfig();
  const result = await generateSnapshot({
    raw: syntheticRaw(),
    config,
    generated_at: "2026-12-30T21:00:00Z",
    fetcher: syntheticTelegramFetcher(),
  });
  return result.snapshot;
}

function byName(snapshot: SnapshotV1, name: string) {
  const entry = Object.entries(snapshot.personal_by_identity_id).find(
    ([, personal]) => personal.profile.display_name === name,
  );
  if (entry === undefined) throw new Error(`нет профиля ${name}`);
  return entry[1];
}

describe("сборка снимка из синтетического среза", () => {
  it("community: 20 сходок, 11 месяцев, 4 без категории, пики и разметка kind/tags", async () => {
    const snapshot = await syntheticSnapshot();
    const meetups = snapshot.community.meetups;
    expect(meetups.total_count).toBe(20);
    expect(meetups.active_months_count).toBe(11);
    expect(meetups.uncategorized_count).toBe(4);
    expect(meetups.by_month.find((entry) => entry.month === 2)?.count).toBe(4);
    expect(meetups.by_month.find((entry) => entry.month === 8)?.count).toBe(3);
    expect(meetups.by_month.find((entry) => entry.month === 11)?.count).toBe(0);
    expect(meetups.peak_months).toEqual([
      { month: 2, count: 4 },
      { month: 8, count: 3 },
    ]);
    expect(meetups.by_kind).toEqual([
      { slug: "quiz", label: "Квизы", count: 3, eligible_for_full_kind: true },
      {
        slug: "seasonal",
        label: "Сезонная сходка",
        count: 2,
        eligible_for_full_kind: true,
      },
      {
        slug: "jazz",
        label: "Джазогуфики",
        count: 2,
        eligible_for_full_kind: true,
      },
      {
        slug: "concert",
        label: "Концерты",
        count: 2,
        eligible_for_full_kind: true,
      },
      {
        slug: "outdoors",
        label: "Выезды на природу",
        count: 2,
        eligible_for_full_kind: true,
      },
      {
        slug: "barhopping",
        label: "Бархоппинг",
        count: 2,
        eligible_for_full_kind: true,
      },
      {
        slug: "book_club",
        label: "Книжный клуб",
        count: 2,
        eligible_for_full_kind: true,
      },
      {
        slug: "murino",
        label: "Муринская сходка",
        count: 1,
        eligible_for_full_kind: false,
      },
    ]);
    expect(meetups.calendar).toHaveLength(20);
    expect(meetups.calendar[0]).toMatchObject({
      date: "2026-01-14",
      kind_slug: "quiz",
      kind_label: "Квизы",
      tags: ["quiz"],
    });
    const patient = meetups.calendar.find(
      (entry) => entry.date === "2026-04-05",
    );
    expect(patient?.title).toBe("Книжный клуб #1");
    expect(patient?.kind_slug).toBe("book_club");
    expect(JSON.stringify(snapshot)).not.toContain("Безмолвный пациент");
    const oprichnik = meetups.calendar.find(
      (entry) => entry.date === "2026-08-15",
    );
    expect(oprichnik?.tags).toEqual(["books"]);
    const halloween = meetups.calendar.find(
      (entry) => entry.date === "2026-10-31",
    );
    expect(halloween?.tags).toEqual([
      "seasonal",
      "autumn",
      "halloween",
      "cinema",
      "lecture",
      "auction_final",
    ]);
  });

  it("исключает cancelled/hidden сходки и отказы «Я не был»", async () => {
    const snapshot = await syntheticSnapshot();
    const ids = new Set(
      snapshot.community.meetups.calendar.map((entry) => entry.meetup_id),
    );
    expect(ids.has("01940000-0000-7000-8000-000000000901")).toBe(false);
    expect(ids.has("01940000-0000-7000-8000-000000000902")).toBe(false);
    const alice = byName(snapshot, "Алиса");
    expect(alice.meetups.attended_count).toBe(8);
    expect(alice.meetups.attended_meetup_ids).not.toContain(
      "01940000-0000-7000-8000-000000000901",
    );
    const zhenya = byName(snapshot, "Женя");
    expect(zhenya.edge_case).toBe("zero_activity");
    expect(zhenya.meetups.attended_count).toBe(0);
    const firstMeetup = snapshot.community.meetups.calendar.find(
      (entry) => entry.meetup_id === "01940000-0000-7000-8000-000000000001",
    );
    // Алиса, Борис и два непривязанных ника; Женя исключён отказом.
    expect(firstMeetup?.attendees_count).toBe(4);
  });

  it("community.auction: донат-гол 60 000 ₽ подтверждён, Unredeemed и removed отфильтрованы", async () => {
    const snapshot = await syntheticSnapshot();
    const auction = snapshot.community.auction;
    expect(auction.lots_total).toBe(4);
    expect(auction.lots_sold).toBe(2);
    expect(auction.revenue_rub).toBe(60089);
    expect(auction.donation_goal_rub).toBe(60000);
    expect(auction.donation_goal_reached).toBe(true);
    expect(auction.bids_total).toBe(7);
    expect(auction.bids_manual).toBe(5);
    expect(auction.bids_proxy).toBe(2);
    expect(auction.participants_count).toBe(3);
    expect(auction.buyers_count).toBe(2);
    expect(auction.predictions_participants).toBe(4);
    expect(auction.raffle_tickets_count).toBe(3);
    expect(auction.creators_count).toBe(2);
    expect(auction.featured_lots.map((lot) => lot.lot_id)).toEqual([
      lotIds.first,
      lotIds.second,
    ]);
    expect(auction.featured_lots[0]?.image_asset).toBe(
      "/app/rewind/assets/lot-01.webp",
    );
  });

  it("креаторы, ставки, покупки, прогнозы, розыгрыш и сеты считаются по правилам", async () => {
    const snapshot = await syntheticSnapshot();
    const alice = byName(snapshot, "Алиса");
    expect(alice.auction?.creator).toEqual({
      lots_count: 2,
      sold_revenue_rub: 60089,
      bids_count: 5,
      lots: [
        {
          lot_id: lotIds.first,
          title: "Синтетический лот",
          sold: true,
          final_price_rub: 50000,
          image_asset: "/app/rewind/assets/lot-01.webp",
        },
        {
          lot_id: lotIds.second,
          title: "Авторский лот",
          sold: true,
          final_price_rub: 10089,
          image_asset: null,
        },
      ],
    });
    expect(alice.auction?.roles.creator).toBe(true);

    const boris = byName(snapshot, "Борис");
    expect(boris.auction?.bidding).toEqual({
      bids_count: 3,
      lots_bid_on_count: 3,
      purchases: [
        {
          lot_id: lotIds.first,
          title: "Синтетический лот",
          price_rub: 50000,
          image_asset: "/app/rewind/assets/lot-01.webp",
        },
      ],
      total_spent_rub: 50000,
    });
    expect(boris.auction?.creator).toMatchObject({
      lots_count: 1,
      sold_revenue_rub: 0,
      bids_count: 1,
    });
    expect(boris.auction?.predictions).toEqual({
      guessed_count: 1,
      nominations_guessed: ["Самый дорогой лот"],
      is_prophet: false,
    });
    expect(boris.auction?.raffle).toEqual({
      ticket_number: 1,
      won: false,
    });

    const dina = byName(snapshot, "Дина");
    expect(dina.edge_case).toBe("auction_only");
    expect(dina.auction?.roles).toEqual({
      bidder: true,
      buyer: true,
      creator: false,
      predictor_winner: true,
      raffle_participant: true,
      raffle_winner: true,
      set_collector: true,
    });
    expect(dina.auction?.bidding).toEqual({
      bids_count: 3,
      lots_bid_on_count: 1,
      purchases: [
        {
          lot_id: lotIds.second,
          title: "Авторский лот",
          price_rub: 10089,
          image_asset: null,
        },
      ],
      total_spent_rub: 10089,
    });
    expect(dina.auction?.predictions).toEqual({
      guessed_count: 2,
      nominations_guessed: ["Самый дорогой лот", "Всего ставок"],
      is_prophet: true,
    });
    expect(dina.auction?.raffle).toEqual({ ticket_number: 2, won: true });
    expect(dina.auction?.lot_sets_collected).toEqual(["Новогодний сет"]);
  });

  it("только неудачные прогнозы скрывают личный аукцион целиком", async () => {
    const snapshot = await syntheticSnapshot();
    const egor = byName(snapshot, "Егор");
    expect(egor.auction).toBeNull();
    expect(egor.edge_case).toBe("zero_activity");
    // Ручное переопределение типажа сильнее автоматического каталога.
    expect(egor.archetype).toMatchObject({
      code: "special_season_keeper",
      source: "override",
      title: "Хранитель сезонов",
      hat: "",
      props: [],
      palette: "seasonal",
      tag: "",
    });
    expect(egor.portrait_candidates).toHaveLength(1);

    const zoya = byName(snapshot, "Зоя");
    expect(zoya.auction).not.toBeNull();
    expect(zoya.auction?.predictions).toBeNull();
    expect(zoya.auction?.bidding?.bids_count).toBe(1);
    expect(zoya.auction?.bidding?.purchases).toEqual([]);
    expect(zoya.auction?.raffle).toEqual({ ticket_number: 3, won: false });
  });

  it("личные метрики: месяцы, ничьи, серия, полные форматы, люди и воспоминания", async () => {
    const snapshot = await syntheticSnapshot();
    const alice = byName(snapshot, "Алиса");
    expect(alice.meetups.by_month).toEqual([
      { month: 1, count: 2 },
      { month: 3, count: 1 },
      { month: 4, count: 1 },
      { month: 5, count: 1 },
      { month: 8, count: 2 },
      { month: 10, count: 1 },
    ]);
    // Ничья января и августа по 2 — берётся более ранний месяц.
    expect(alice.meetups.peak_month).toEqual({ month: 1, count: 2 });
    expect(alice.meetups.favorite_kinds.map((kind) => kind.slug)).toEqual([
      "jazz",
      "book_club",
      "quiz",
      "seasonal",
      "barhopping",
      "murino",
    ]);
    expect(alice.meetups.consecutive_months_streak).toBe(3);
    expect(alice.meetups.full_kinds.map((kind) => kind.slug)).toEqual([
      "jazz",
      "book_club",
    ]);
    expect(alice.meetups.unique_people_met).toBe(5);
    expect(alice.memories).toEqual({
      oprichnik_2026_08_15: true,
      halloween_2026_10_31: true,
      jazz_visits_count: 2,
      dnd_2026_02_28: false,
      murino_2026_03_01: true,
      cottage_2026_07_18: false,
    });
    // Ничья 2/2 не попадает в companions, пока есть напарник с 6 общих сходок.
    expect(alice.companions).toEqual([
      {
        display_name: "Борис",
        initials: "Б",
        shared_meetups: 6,
        avatar_data_url: tinyPngDataUrl,
      },
    ]);

    const vera = byName(snapshot, "Вера");
    expect(vera.edge_case).toBe("one_meetup");
    expect(vera.meetups.attended_count).toBe(1);
    expect(vera.meetups.peak_month).toBeNull();
    expect(vera.meetups.favorite_kinds).toEqual([]);
    expect(vera.meetups.consecutive_months_streak).toBeNull();
    expect(vera.meetups.full_kinds).toEqual([]);
    expect(vera.meetups.single_meetup_highlight).toEqual({
      meetup_id: "01940000-0000-7000-8000-000000000003",
      date: "2026-02-06",
      title: "Порез на собаке",
      kind_label: "Концерты",
    });

    const gleb = byName(snapshot, "Глеб");
    expect(gleb.edge_case).toBe("zero_activity");
    expect(gleb.meetups.attended_count).toBe(0);
    expect(gleb.meetups.unique_people_met).toBe(0);

    const ira = byName(snapshot, "Ира");
    expect(ira.edge_case).toBe("active");
    expect(ira.meetups.attended_meetup_ids).toContain(
      "01940000-0000-7000-8000-000000000008",
    );
    expect(ira.memories.oprichnik_2026_08_15).toBe(false);
    expect(ira.meetups.peak_month).toEqual({ month: 3, count: 1 });
    expect(ira.meetups.consecutive_months_streak).toBeNull();
    expect(ira.meetups.favorite_kinds.map((kind) => kind.slug)).toEqual([
      "book_club",
      "murino",
    ]);
  });

  it("портреты: каталог 40, приоритет, альтернативы и override", async () => {
    const snapshot = await syntheticSnapshot();
    const alice = byName(snapshot, "Алиса");
    expect(alice.archetype).toMatchObject({
      code: "jazz_barhopper",
      source: "generated",
      title: "Джазовый бархоппер",
      accent_slug: "jazz",
    });
    expect(alice.portrait_candidates?.map((item) => item.code)).toEqual([
      "jazz_barhopper",
      "murino_book_lover",
      "golden_hands",
      "jazz_dandy",
      "book_soul",
      "own_person",
    ]);
    const vera = byName(snapshot, "Вера");
    expect(vera.archetype).toMatchObject({
      code: "concert_guest",
      source: "generated",
      title: "Концертный гость",
      accent_slug: "concert",
    });
    expect(vera.portrait_candidates).toHaveLength(1);
    const dina = byName(snapshot, "Дина");
    expect(dina.archetype).toMatchObject({
      code: "auction_oracle",
      source: "generated",
      title: "Оракул аукциона",
      accent_slug: "auction",
    });
    expect(dina.portrait_candidates?.map((item) => item.code)).toEqual([
      "auction_oracle",
      "lucky_buyer",
      "nomination_hero",
      "lot_hunter",
    ]);
    const gleb = byName(snapshot, "Глеб");
    expect(gleb.archetype).toBeNull();
    expect(gleb.portrait_candidates).toEqual([]);
    const ira = byName(snapshot, "Ира");
    expect(ira.archetype).toMatchObject({
      code: "murino_book_lover",
      source: "generated",
      title: "Муринский книголюб",
      accent_slug: "book_club",
    });
    const zoya = byName(snapshot, "Зоя");
    expect(zoya.archetype).toMatchObject({
      code: "murino_book_lover",
      source: "generated",
      title: "Муринский книголюб",
      accent_slug: "book_club",
    });
    expect(zoya.portrait_candidates?.map((item) => item.code)).toEqual([
      "murino_book_lover",
      "lot_hunter",
    ]);
    expect(
      snapshot.personal_by_identity_id[identityIds.egor]?.archetype,
    ).toEqual({
      code: "special_season_keeper",
      source: "override",
      title: "Хранитель сезонов",
      subtitle: "Специальный типаж из ручной редактуры",
      accent_slug: "seasonal",
      hat: "",
      props: [],
      palette: "seasonal",
      tag: "",
    });
  });

  it("share_card_defaults безопасны: без сумм, чужих имён, @ и нулей", async () => {
    const snapshot = await syntheticSnapshot();
    const alice = byName(snapshot, "Алиса");
    expect(alice.share_card_defaults.headline).toBe(alice.archetype?.title);
    expect(alice.share_card_defaults.subtitle).toBe(
      "Солегуфики: Распаковка 2026",
    );
    const keys = alice.share_card_defaults.stats.map((stat) => stat.key);
    expect(keys).toContain("attended_count");
    expect(keys).toContain("favorite_kind");
    expect(keys).toContain("peak_month");
    expect(keys).toContain("streak");
    expect(keys).toContain("auction_badge");
    expect(keys).toContain("community_meetups");
    expect(keys).toContain("community_auction");
    const aliceJson = JSON.stringify(alice.share_card_defaults);
    expect(aliceJson).not.toContain("50000");
    expect(aliceJson).not.toContain("50 000");
    expect(aliceJson).not.toContain("Борис");
    expect(aliceJson).not.toContain("@");

    const gleb = byName(snapshot, "Глеб");
    const glebKeys = gleb.share_card_defaults.stats.map((stat) => stat.key);
    expect(glebKeys).toEqual(["community_meetups", "community_auction"]);
    expect(JSON.stringify(gleb.share_card_defaults)).not.toContain(
      "Сходок за год",
    );

    const dina = byName(snapshot, "Дина");
    const dinaStats = Object.fromEntries(
      dina.share_card_defaults.stats.map((stat) => [stat.key, stat.value]),
    );
    expect(dinaStats["auction_badge"]).toBe("Пророк аукциона");
    expect(JSON.stringify(dina.share_card_defaults)).not.toContain("10089");
  });

  it("ничьи и лимиты напарников: до 3 человек, сортировка shared DESC, name ASC, id ASC", () => {
    const config: CuratedConfig = {
      year: 2026,
      frozen_at: "2026-12-30",
      auction_id: "auction",
      meetup_annotations: {
        m1: { kind_slug: "quiz", kind_label: "Квизы", tags: ["quiz"] },
        m2: { kind_slug: "quiz", kind_label: "Квизы", tags: ["quiz"] },
      },
      lot_creators: {},
      curated_facts: {
        donation_goal_rub: 0,
        highlights: {
          barhopping: {
            events_count: 0,
            bars_total: 0,
            bars_spring: 0,
            bars_autumn: 0,
            distance_km_min: 0,
            distance_km_max: 0,
          },
          cinema: {
            total_films: 0,
            by_event: { cottage: 0, halloween: 0, new_year_stream: 0 },
            roulette_titles: [],
          },
          music: {
            total_tracks: 0,
            unique_tracks: 0,
            playlists: { cottage: 0, halloween: 0 },
            top_artists: [],
            crossover_track: "",
            crossover_artists: [],
            genres_overall: [],
            genres_by_playlist: null,
          },
          quizzes: { team_name: "", games_count: 0, awards_note: null },
          secret_santa: { participants_count: 0 },
        },
        chat: {
          counters: [],
          dates_rhetorical: { question: "", answer: "" },
          do_in_advance_note: null,
        },
        conditional_stories: {
          oprichnik_goyda: { chat_mentions: 0, book_mentions: null },
          halloween: { duration_hours: 0, lectures: [], food_story: "" },
          dnd: { players_count: 0, has_gm: false },
        },
      },
    };
    const viewer = "00000000-0000-7000-8000-000000000001";
    const people = [1, 2, 3, 4].map(
      (n) => `00000000-0000-7000-8000-00000000000${n + 1}`,
    );
    const names = ["Аня", "Аня", "Боря", "Витя"];
    const profiles = new Map<
      string,
      { display_name: string; initials: string }
    >([
      [viewer, { display_name: "Я", initials: "Я" }],
      ...people.map(
        (id, index) =>
          [id, { display_name: names[index]!, initials: "А" }] as const,
      ),
    ]);
    const snapshot = buildSnapshot({
      raw: {
        year: 2026,
        meetups: [
          {
            id: "m1",
            title: "Квиз 1",
            date: "2026-01-10",
            lifecycle: "held",
            visibility: "visible",
          },
          {
            id: "m2",
            title: "Квиз 2",
            date: "2026-02-10",
            lifecycle: "held",
            visibility: "visible",
          },
        ],
        attendances: ["m1", "m2"].flatMap((meetupId) =>
          [viewer, ...people].map((identity_id) => ({
            meetup_id: meetupId,
            identity_id,
            normalized_username: null,
          })),
        ),
        declines: [],
        identities: [viewer, ...people].map((identity_id, index) => ({
          identity_id,
          telegram_user_id: String(1000 + index),
          username: null,
        })),
        auction: {
          auction_id: "auction",
          lots: [],
          bids: [],
          invoices: [],
          predictions: [],
          raffle_tickets: [],
          raffle_winner_ticket: null,
          lot_sets: [],
          settled_nominations: [],
        },
      },
      config,
      profiles,
      generated_at: "2026-12-30T21:00:00Z",
    });
    const companions =
      snapshot.personal_by_identity_id[viewer]?.companions ?? [];
    expect(companions).toHaveLength(3);
    expect(companions.map((companion) => companion.display_name)).toEqual([
      "Аня",
      "Аня",
      "Боря",
    ]);
    expect(companions.map((companion) => companion.shared_meetups)).toEqual([
      2, 2, 2,
    ]);
  });

  it("название сходки 2026-04-05 всегда нейтральное и override с пациентом не проходит", () => {
    const annotation = {
      kind_slug: "book_club" as const,
      kind_label: "Книжный клуб",
      tags: ["books"],
      public_title_override: null,
    };
    expect(
      publicTitleOf(
        { title: "Книжный клуб #1: Безмолвный пациент", date: "2026-04-05" },
        annotation,
      ),
    ).toBe("Книжный клуб #1");
    expect(
      publicTitleOf(
        { title: "Книжный клуб #1", date: "2026-04-05" },
        {
          ...annotation,
          public_title_override: "Книжный клуб #1: Безмолвный пациент",
        },
      ),
    ).toBe("Книжный клуб #1");
    expect(
      publicTitleOf(
        { title: "Обычная сходка", date: "2026-05-10" },
        {
          ...annotation,
          kind_slug: "quiz",
          kind_label: "Квизы",
          public_title_override: "Квиз: Безмолвный пациент",
        },
      ),
    ).toBe("Книжный клуб #1");
  });

  it("креатор и community считают продажи и цены по действующим счетам, а не по lot_view", async () => {
    const config = await syntheticConfig();
    const raw = syntheticRaw();
    const firstInvoice = raw.auction.invoices.find(
      (invoice) => invoice.lot_id === lotIds.first,
    )!;
    firstInvoice.amount_minor = 5_500_000;
    raw.auction.invoices.push({
      lot_id: "01940000-0000-7000-8000-999999999999",
      winner_id: identityIds.boris,
      amount_minor: 9_999_900,
      currency: "RUB",
      status: "Paid",
    });
    const result = await generateSnapshot({
      raw,
      config,
      generated_at: "2026-12-30T21:00:00Z",
    });
    const snapshot = result.snapshot;
    expect(snapshot.community.auction.lots_sold).toBe(2);
    expect(snapshot.community.auction.revenue_rub).toBe(65089);
    const alice = byName(snapshot, "Алиса");
    expect(alice.auction?.creator?.lots[0]).toMatchObject({
      lot_id: lotIds.first,
      sold: true,
      final_price_rub: 55000,
    });
    expect(alice.auction?.creator?.sold_revenue_rub).toBe(65089);
    const boris = byName(snapshot, "Борис");
    expect(boris.auction?.bidding?.purchases[0]).toMatchObject({
      lot_id: lotIds.first,
      price_rub: 55000,
    });
    expect(boris.auction?.bidding?.total_spent_rub).toBe(55000);
  });

  it("полностью невыкупленные лоты не считаются проданными и не дают выручки", async () => {
    const config = await syntheticConfig();
    const raw = syntheticRaw();
    for (const invoice of raw.auction.invoices) {
      invoice.status = "Unredeemed";
    }
    const result = await generateSnapshot({
      raw,
      config,
      generated_at: "2026-12-30T21:00:00Z",
    });
    const snapshot = result.snapshot;
    expect(snapshot.community.auction.lots_sold).toBe(0);
    expect(snapshot.community.auction.revenue_rub).toBe(0);
    expect(snapshot.community.auction.donation_goal_reached).toBe(false);
    const alice = byName(snapshot, "Алиса");
    expect(alice.auction?.creator).toMatchObject({
      lots_count: 2,
      sold_revenue_rub: 0,
    });
    expect(alice.auction?.creator?.lots.every((lot) => !lot.sold)).toBe(true);
    expect(
      alice.auction?.creator?.lots.every((lot) => lot.final_price_rub === null),
    ).toBe(true);
    const boris = byName(snapshot, "Борис");
    expect(boris.auction?.bidding?.purchases).toEqual([]);
    expect(boris.auction?.bidding?.total_spent_rub).toBe(0);
  });

  it("участник только с невыигравшим билетом сохраняет личный аукцион", async () => {
    const config = await syntheticConfig();
    const raw = syntheticRaw();
    const ticketOnly = "0190c0de-0000-7000-8000-000000000010";
    const failedTicket = "0190c0de-0000-7000-8000-000000000011";
    raw.identities.push(
      { identity_id: ticketOnly, telegram_user_id: "1010", username: null },
      { identity_id: failedTicket, telegram_user_id: "1011", username: null },
    );
    raw.auction.raffle_tickets.push(ticketOnly, failedTicket);
    raw.auction.predictions.push({
      participant_id: failedTicket,
      nomination: "total_sales",
      guessed: false,
    });
    const result = await generateSnapshot({
      raw,
      config,
      generated_at: "2026-12-30T21:00:00Z",
    });
    const snapshot = result.snapshot;
    const onlyTicket = snapshot.personal_by_identity_id[ticketOnly]!;
    expect(onlyTicket.edge_case).toBe("auction_only");
    expect(onlyTicket.auction).not.toBeNull();
    expect(onlyTicket.auction?.roles.raffle_participant).toBe(true);
    expect(onlyTicket.auction?.roles.raffle_winner).toBe(false);
    expect(onlyTicket.auction?.predictions).toBeNull();
    expect(onlyTicket.auction?.raffle).toEqual({
      ticket_number: 4,
      won: false,
    });
    const ticketAndFailure = snapshot.personal_by_identity_id[failedTicket]!;
    expect(ticketAndFailure.auction).not.toBeNull();
    expect(ticketAndFailure.auction?.predictions).toBeNull();
    expect(ticketAndFailure.auction?.roles.raffle_participant).toBe(true);
    expect(onlyTicket.archetype).toBeNull();
    expect(onlyTicket.portrait_candidates).toEqual([]);
    expect(ticketAndFailure.archetype).toBeNull();
    expect(ticketAndFailure.portrait_candidates).toEqual([]);
    expect(onlyTicket.edge_case).toBe("auction_only");
  });

  it("1 сходка + аукцион: сохраняет single_meetup_highlight, портрет встречи и кадр first_meetup", async () => {
    const config = await syntheticConfig();
    const raw = syntheticRaw();
    const onePlusAuction = "0190c0de-0000-7000-8000-000000000013";
    raw.identities.push({
      identity_id: onePlusAuction,
      telegram_user_id: "1013",
      username: null,
    });
    raw.attendances.push({
      meetup_id: meetupIds[0]!,
      identity_id: onePlusAuction,
      normalized_username: null,
    });
    raw.auction.raffle_tickets.push(onePlusAuction);
    const result = await generateSnapshot({
      raw,
      config,
      generated_at: "2026-12-30T21:00:00Z",
    });
    const snapshot = result.snapshot;
    const personal = snapshot.personal_by_identity_id[onePlusAuction]!;
    expect(personal.edge_case).toBe("active");
    expect(personal.meetups.attended_count).toBe(1);
    expect(personal.meetups.single_meetup_highlight).toEqual({
      meetup_id: meetupIds[0]!,
      date: "2026-01-14",
      title: "Квиз 300к1",
      kind_label: "Квизы",
    });
    expect(personal.meetups.peak_month).toBeNull();
    expect(personal.meetups.favorite_kinds).toEqual([]);
    expect(personal.meetups.consecutive_months_streak).toBeNull();
    expect(personal.archetype).toMatchObject({
      code: "quiz_connoisseur",
      source: "generated",
      title: "Знаток квизов",
      accent_slug: "quiz",
    });
    expect(personal.portrait_candidates?.map((item) => item.code)).toEqual([
      "quiz_connoisseur",
    ]);
    const matrix = buildMatrix(snapshot);
    const row = matrix.participants.find(
      (candidate) =>
        candidate.edge_case === "active" &&
        candidate.meetups_bucket === "1" &&
        candidate.auction_present,
    );
    expect(row?.frames.map((frame) => frame.id)).toContain("first_meetup");
    expect(row?.portrait.primary?.code).toBe("quiz_connoisseur");
  });

  it("не-пророк с одним попаданием не получает «Пророка аукциона»", async () => {
    const config = await syntheticConfig();
    const raw = syntheticRaw();
    const oneHit = "0190c0de-0000-7000-8000-000000000012";
    raw.identities.push({
      identity_id: oneHit,
      telegram_user_id: "1012",
      username: null,
    });
    raw.auction.predictions.push({
      participant_id: oneHit,
      nomination: "most_expensive_lot",
      guessed: true,
    });
    const result = await generateSnapshot({
      raw,
      config,
      generated_at: "2026-12-30T21:00:00Z",
    });
    const snapshot = result.snapshot;
    const personal = snapshot.personal_by_identity_id[oneHit]!;
    expect(personal.auction?.predictions).toEqual({
      guessed_count: 1,
      nominations_guessed: ["Самый дорогой лот"],
      is_prophet: false,
    });
    expect(
      personal.share_card_defaults.stats.find(
        (stat) => stat.key === "auction_badge",
      )?.value,
    ).toBe("Угадано прогнозов: 1");
    expect(personal.archetype).toMatchObject({
      code: "sure_eye",
      source: "generated",
      title: "Верный глаз",
      accent_slug: "auction",
    });
    expect(personal.portrait_candidates?.map((item) => item.code)).toEqual([
      "sure_eye",
      "nomination_hero",
    ]);
    expect(personal.edge_case).toBe("auction_only");
  });
});
