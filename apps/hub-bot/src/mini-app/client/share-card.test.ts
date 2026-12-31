import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import {
  buildMyYearPayload,
  buildOurYearPayload,
  chatPhraseOptions,
  factSummary,
  shareCardText,
} from "./share-card.js";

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

describe("карточка «Наш год»", () => {
  it("собирает подробную афишу с фразами из чата и без обещаний 2027", () => {
    const payload = buildOurYearPayload({ community: fixture.community });
    expect(payload.communityTitle).toBe("Солегуфики: Распаковка 2026");
    expect(payload.year).toBe(2026);
    expect(payload.meetupsTotal).toBe(20);
    expect(payload.months).toHaveLength(12);
    expect(payload.months[1]?.count).toBe(4);
    expect(payload.consecutiveMonths).toBe(10);
    expect(payload.peakMonthLine).toBe("В феврале — 4");
    expect(payload.barsTotal).toBe(15);
    expect(payload.tracksTotal).toBe(93);
    expect(payload.filmsTotal).toBe(24);
    expect(payload.auctionRevenue).toBe("60 089 ₽");
    expect(payload.lotsSold).toBe(22);
    expect(payload.bidsTotal).toBe(323);
    const text = shareCardText(payload);
    expect(text).toContain("Наш год");
    expect(text).toContain("60 089 ₽");
    expect(text).toContain("22 из 23 лотов продано");
    expect(text).toContain("донат 60 000 ₽ закрыт");
    expect(text).toContain("323 ставки");
    expect(text).not.toContain("Обещание");
    expect(text).not.toContain("2027");
    expect(text).not.toContain("Самокат");
    expect(text).not.toContain("Безмолвный пациент");
  });

  it("даёт выбор из 4 фраз, включая top_drop и do_in_advance, с репликой Гуфена", () => {
    const phrases = chatPhraseOptions(fixture.community);
    expect(phrases.map((phrase) => phrase.id)).toEqual([
      "ya_ne_pridu",
      "i_bez_nas",
      "do_in_advance",
      "top_drop",
    ]);
    const byId = new Map(phrases.map((phrase) => [phrase.id, phrase]));
    expect(byId.get("ya_ne_pridu")?.count).toBe(36);
    expect(byId.get("ya_ne_pridu")?.reply).toBe("А всё-таки собрались!");
    expect(byId.get("i_bez_nas")?.count).toBe(33);
    expect(byId.get("do_in_advance")?.count).toBe(13);
    expect(byId.get("do_in_advance")?.reply).toBe(
      "Следующий год начнём пораньше.",
    );
    expect(byId.get("top_drop")?.count).toBe(9);
    expect(byId.get("top_drop")?.reply).toContain("поиск по чату");

    const changed = buildOurYearPayload({
      community: fixture.community,
      phraseId: "top_drop",
    });
    expect(changed.phrase.id).toBe("top_drop");
    expect(shareCardText(changed)).toContain("«Топ дроп» × 9");
    expect(shareCardText(changed)).toContain("поиск по чату");
    const unknown = buildOurYearPayload({
      community: fixture.community,
      phraseId: "unknown" as never,
    });
    expect(unknown.phrase.id).toBe("ya_ne_pridu");
  });

  it("не содержит персональных данных и чужих имён", () => {
    const payload = buildOurYearPayload({ community: fixture.community });
    const serialized = JSON.stringify(payload);
    for (const forbidden of [
      "Алиса",
      "Борис",
      "Дарья",
      "@",
      "Безмолвный пациент",
      "Свыня",
      "Костяной инженер",
      "Обличия Гуфена",
      "Самокат",
    ]) {
      expect(serialized, forbidden).not.toContain(forbidden);
    }
  });
});

describe("карточка «Твой год»", () => {
  it("активный профиль: портрет, реплика, плашка и 2–3 личные цифры без сумм и имён", () => {
    const personal = profile(idVeteran);
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal,
    });
    expect(payload).not.toBeNull();
    if (payload === null) return;
    expect(payload.communityTitle).toBe("Солегуфики: Распаковка 2026");
    expect(payload.portrait.title).toBe("Книжный барон");
    expect(payload.portrait.subtitle).toContain("Книги — от корки до корки");
    expect(payload.portrait.tag).toBe("2 клуба · 2 маршрута");
    expect(payload.candidates.length).toBeGreaterThan(1);
    expect(payload.facts.length).toBeGreaterThanOrEqual(2);
    expect(payload.facts.length).toBeLessThanOrEqual(3);
    const serialized = JSON.stringify(payload);
    const text = shareCardText(payload);
    for (const forbidden of [
      "Алиса",
      "Анна",
      "Кира",
      "Саша",
      "₽",
      "price_rub",
      "total_spent",
      "sold_revenue",
      "companions",
      "display_name",
      "@",
      "Безмолвный пациент",
      "Свыня",
      "Костяной инженер",
      "0 сходок",
      "Обещание",
      "2027",
    ]) {
      expect(serialized, forbidden).not.toContain(forbidden);
      expect(text, forbidden).not.toContain(forbidden);
    }
    expect(serialized).not.toMatch(/\d[\d\s\u00a0]*\s*(?:₽|руб)/iu);
    expect(text).toContain("Книжный барон");
  });

  it("переключатель портрета меняет образ и реплику, но не личные цифры", () => {
    const personal = profile(idVeteran);
    const first = buildMyYearPayload({
      community: fixture.community,
      personal,
      portraitIndex: 0,
    });
    const second = buildMyYearPayload({
      community: fixture.community,
      personal,
      portraitIndex: 1,
    });
    expect(first).not.toBeNull();
    expect(second).not.toBeNull();
    if (first === null || second === null) return;
    expect(second.portrait.title).not.toBe(first.portrait.title);
    expect(second.portrait.subtitle).not.toBe(first.portrait.subtitle);
    expect(second.portrait.tag).not.toBe(first.portrait.tag);
    expect(second.portrait.hat).not.toBe(first.portrait.hat);
    expect(second.facts).toEqual(first.facts);
    const clamped = buildMyYearPayload({
      community: fixture.community,
      personal,
      portraitIndex: 999,
    });
    expect(clamped?.portraitIndex).toBe(first.candidates.length - 1);
  });

  it("одна встреча: ровно 1 портрет, переключатель скрыт (кандидатов <= 1)", () => {
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idOneMeetup),
    });
    expect(payload).not.toBeNull();
    expect(payload?.candidates).toHaveLength(1);
    expect(payload?.portrait.title).toBe("Человек с закладкой");
  });

  it.each([
    ["personal = null", null],
    ["0/0", profile(idZero)],
  ])("%s: карточка «Твой год» скрыта целиком", (_name, personal) => {
    expect(
      buildMyYearPayload({ community: fixture.community, personal }),
    ).toBeNull();
  });

  it("«только билет розыгрыша»: карточка скрыта, портрет не выдумывается", () => {
    const personal = profile(idFailedPredictions);
    personal.auction!.roles.raffle_participant = true;
    personal.auction!.raffle = { ticket_number: 5, won: false };
    expect(
      buildMyYearPayload({ community: fixture.community, personal }),
    ).toBeNull();
  });

  it("«только торги»: портреты аукциона и личные цифры без денег", () => {
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idAuctionOnly),
    });
    expect(payload).not.toBeNull();
    if (payload === null) return;
    expect(payload.candidates.map((candidate) => candidate.code)).toContain(
      "sure_eye",
    );
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("₽");
    expect(serialized).not.toContain("900");
    expect(serialized).not.toContain("1500");
    expect(payload.facts.map((fact) => fact.key)).toContain("auction_bids");
    expect(payload.facts.map((fact) => fact.key)).toContain(
      "predictions_guessed",
    );
  });

  it("креатор без ставок: все количественные метрики в допустимых, но ноль sold_revenue_rub", () => {
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idCreator),
      factKeys: ["attended_count", "creator_lots", "creator_bids"],
    });
    expect(payload).not.toBeNull();
    if (payload === null) return;
    const serialized = JSON.stringify(payload);
    const keys = payload.facts.map((fact) => fact.key);
    expect(keys).toEqual(["attended_count", "creator_lots", "creator_bids"]);
    expect(payload.availableFacts.map((fact) => fact.key)).toEqual(
      expect.arrayContaining(["creator_lots", "creator_bids"]),
    );
    expect(serialized).not.toContain("₽");
    expect(serialized).not.toContain("sold_revenue");
    expect(serialized).not.toMatch(/\d[\d\s\u00a0]*\s*(?:₽|руб)/iu);
  });

  it("настройка личных цифр: минимум 2, максимум 3, без молчаливой потери первой", () => {
    const personal = profile(idVeteran);
    const one = buildMyYearPayload({
      community: fixture.community,
      personal,
      factKeys: ["attended_count"],
    });
    expect(one?.facts).toHaveLength(2);
    expect(one?.facts[0]?.key).toBe("attended_count");
    const tooMany = buildMyYearPayload({
      community: fixture.community,
      personal,
      factKeys: [
        "attended_count",
        "jazz_visits",
        "auction_bids",
        "predictions_guessed",
        "unique_people_met",
      ],
    });
    expect(tooMany?.facts.length).toBe(3);
    expect(tooMany?.facts[0]?.key).toBe("attended_count");
    expect(tooMany?.facts[1]?.key).toBe("jazz_visits");
    expect(tooMany?.facts[2]?.key).toBe("auction_bids");
    const empty = buildMyYearPayload({
      community: fixture.community,
      personal,
      factKeys: [],
    });
    expect(empty?.facts.length).toBe(2);
    const unknown = buildMyYearPayload({
      community: fixture.community,
      personal,
      factKeys: ["missing"],
    });
    expect(unknown?.facts.length).toBe(2);
    const oneMeetup = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idOneMeetup),
    });
    expect(oneMeetup?.facts).toHaveLength(2);
  });

  it("склонения любимого формата и сетов: «Книжный клуб · 2 раза», «1 собранный сет»", () => {
    const personal = profile(idVeteran);
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal,
      factKeys: ["favorite_kind", "lot_sets", "auction_bids"],
    });
    const favorite = payload?.facts.find(
      (fact) => fact.key === "favorite_kind",
    );
    expect(favorite).toMatchObject({ unit1: "раза", unit2: "Книжный клуб" });
    expect(favorite ? factSummary(favorite) : "").toBe("Книжный клуб · 2 раза");
    const sets = payload?.facts.find((fact) => fact.key === "lot_sets");
    expect(sets).toMatchObject({
      value: "1",
      unit1: "собранный",
      unit2: "сет",
    });
    expect(sets ? factSummary(sets) : "").toBe("1 собранный сет");
    const bids = payload?.facts.find((fact) => fact.key === "auction_bids");
    expect(bids).toMatchObject({ value: "11", unit1: "моих", unit2: "ставок" });
  });

  it("отбрасывает испорченный текст портрета с суммой, @username или именем напарника", () => {
    const personal = profile(idVeteran);
    personal.archetype!.title = "Алиса и рубли 7500";
    personal.portrait_candidates = [
      personal.archetype!,
      ...(personal.portrait_candidates ?? []).slice(1),
    ];
    const titleLeak = buildMyYearPayload({
      community: fixture.community,
      personal,
    });
    expect(titleLeak).not.toBeNull();
    expect(JSON.stringify(titleLeak)).not.toContain("Алиса");
    expect(JSON.stringify(titleLeak)).not.toContain("7500");
    expect(titleLeak?.portrait.title).not.toBe(personal.archetype!.title);

    const clean = profile(idVeteran);
    clean.archetype!.title = "@alice «Безмолвный пациент»";
    clean.archetype!.subtitle = "Подпись с @username";
    if (clean.portrait_candidates !== undefined) {
      clean.portrait_candidates = [clean.archetype!];
    }
    const sanitized = buildMyYearPayload({
      community: fixture.community,
      personal: clean,
    });
    expect(sanitized).not.toBeNull();
    const serialized = JSON.stringify(sanitized);
    expect(serialized).not.toContain("@");
    expect(serialized.toLowerCase()).not.toContain("пациент");
  });

  it("allowlist имён работает по границам букв Unicode: короткие имена не режут канонические тексты", () => {
    const allowed = profile(idVeteran);
    allowed.profile.display_name = "Ира";
    allowed.companions = [
      {
        display_name: "Кот",
        initials: "К",
        shared_meetups: 2,
        avatar_data_url: null,
      },
    ];
    allowed.archetype!.title = "Собиратель лотов";
    allowed.archetype!.subtitle = "Книги — от корки до корки";
    allowed.archetype!.tag = "Коттедж · Хэллоуин";
    allowed.portrait_candidates = [allowed.archetype!];

    const payload = buildMyYearPayload({
      community: fixture.community,
      personal: allowed,
    });
    expect(payload).not.toBeNull();
    expect(payload?.portrait.title).toBe("Собиратель лотов");
    expect(payload?.portrait.tag).toBe("Коттедж · Хэллоуин");

    const ownNameLeak = profile(idVeteran);
    ownNameLeak.profile.display_name = "Ира";
    ownNameLeak.companions = allowed.companions;
    ownNameLeak.archetype!.title = "Собиратель лотов";
    ownNameLeak.archetype!.subtitle = "Привет, Ира!";
    ownNameLeak.archetype!.tag = "Коттедж · Хэллоуин";
    ownNameLeak.portrait_candidates = [ownNameLeak.archetype!];
    expect(
      buildMyYearPayload({
        community: fixture.community,
        personal: ownNameLeak,
      }),
    ).toBeNull();

    const companionLeak = profile(idVeteran);
    companionLeak.profile.display_name = "Ира";
    companionLeak.companions = allowed.companions;
    companionLeak.archetype!.title = "Собиратель лотов";
    companionLeak.archetype!.subtitle = "Книги — от корки до корки";
    companionLeak.archetype!.tag = "Кот";
    companionLeak.portrait_candidates = [companionLeak.archetype!];
    expect(
      buildMyYearPayload({
        community: fixture.community,
        personal: companionLeak,
      }),
    ).toBeNull();
  });

  it("склоняет личные цифры: streak=3, bids=1 и bids=2", () => {
    const streakPersonal = profile(idVeteran);
    streakPersonal.meetups.consecutive_months_streak = 3;
    const streakPayload = buildMyYearPayload({
      community: fixture.community,
      personal: streakPersonal,
      factKeys: ["streak"],
    });
    expect(streakPayload?.facts[0]).toMatchObject({
      key: "streak",
      value: "3",
      unit1: "месяца",
      unit2: "подряд",
    });

    const oneBid = profile(idAuctionOnly);
    oneBid.auction!.bidding!.bids_count = 1;
    const oneBidPayload = buildMyYearPayload({
      community: fixture.community,
      personal: oneBid,
      factKeys: ["auction_bids"],
    });
    expect(oneBidPayload?.facts[0]).toMatchObject({
      key: "auction_bids",
      value: "1",
      unit1: "моя",
      unit2: "ставка",
    });

    const twoBids = profile(idAuctionOnly);
    twoBids.auction!.bidding!.bids_count = 2;
    const twoBidsPayload = buildMyYearPayload({
      community: fixture.community,
      personal: twoBids,
      factKeys: ["auction_bids"],
    });
    expect(twoBidsPayload?.facts[0]).toMatchObject({
      key: "auction_bids",
      value: "2",
      unit1: "мои",
      unit2: "ставки",
    });
  });
});
