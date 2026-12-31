import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseSnapshot } from "../snapshot.js";
import { validatePersonalSnapshot } from "./schema.js";

const fixturePath = fileURLToPath(
  new URL("../../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);
const idOneMeetup = "0190c0de-0000-7000-8000-000000000002";
const idVeteran = "0190c0de-0000-7000-8000-000000000001";

type MutableDoc = Record<string, any>;

function oneMeetupWithAuctionDoc(): MutableDoc {
  const doc = JSON.parse(readFileSync(fixturePath, "utf8")) as MutableDoc;
  const personal = doc["personal_by_identity_id"][idOneMeetup];
  personal["edge_case"] = "active";
  personal["auction"] = {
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
  return doc;
}

describe("validatePersonalSnapshot", () => {
  it("accepts one meetup highlight for active edge with auction role", () => {
    const doc = oneMeetupWithAuctionDoc();
    const personal = doc["personal_by_identity_id"][idOneMeetup] as unknown;

    expect(validatePersonalSnapshot(personal)).toBe(true);
    expect(parseSnapshot(JSON.stringify(doc)).ok).toBe(true);
  });

  it("rejects non-null single meetup highlight when attended_count is not 1", () => {
    const doc = oneMeetupWithAuctionDoc();
    const veteran = doc["personal_by_identity_id"][idVeteran];
    veteran["meetups"]["single_meetup_highlight"] = {
      meetup_id: "01940000-0000-7000-8000-000000000001",
      date: "2026-01-14",
      title: "Квиз",
      kind_label: "Квизы",
    };

    expect(validatePersonalSnapshot(veteran as unknown)).toBe(false);
    expect(parseSnapshot(JSON.stringify(doc)).ok).toBe(false);
  });
});

describe("Rewind schema v1: чат-счётчики и портреты (PER-982)", () => {
  function fixtureText(): string {
    return readFileSync(fixturePath, "utf8");
  }

  function doc(): MutableDoc {
    return JSON.parse(fixtureText()) as MutableDoc;
  }

  it("фикстура синхронизирована: новое название, счётчики, 40-портретный визуал, без trailing LF и < 1 MiB", () => {
    const text = fixtureText();
    expect(text.endsWith("\n")).toBe(false);
    expect(Buffer.byteLength(text, "utf8")).toBeLessThan(1_048_576);
    const parsed = doc();
    expect(parsed["community"]["cover"]["working_title"]).toBe(
      "Солегуфики: Распаковка 2026",
    );
    expect(text).not.toContain("Солегуфики: итоги 2026");
    const counters = parsed["community"]["chat"]["counters"] as MutableDoc[];
    expect(counters.find((item) => item["key"] === "top_drop")).toEqual({
      key: "top_drop",
      label: "«Топ дроп»",
      count: 9,
      note: "общие совпадения поиска по чату, не число обзоров",
    });
    expect(counters.find((item) => item["key"] === "do_in_advance")).toEqual({
      key: "do_in_advance",
      label: "«Делай всё заранее»",
      count: 13,
      note: "Последнее — 25 декабря",
    });
    expect(
      parsed["community"]["conditional_stories"]["halloween"]["food_story"],
    ).toBe("");
    expect(parseSnapshot(text).ok).toBe(true);
    const personal = parsed["personal_by_identity_id"] as Record<
      string,
      MutableDoc
    >;
    const veteran = personal[idVeteran]!;
    expect(veteran["archetype"]).toMatchObject({
      title: "Книжный барон",
      source: "generated",
      hat: "берет с пером",
      props: ["книга", "бокал"],
      palette: "book_club",
      tag: "2 клуба · 2 маршрута",
      subtitle: "Книги — от корки до корки. А бархоппинг? От бара до бара!",
    });
    expect(
      (veteran["portrait_candidates"] as MutableDoc[]).length,
    ).toBeGreaterThan(1);
    const zero = personal["0190c0de-0000-7000-8000-000000000003"]!;
    expect(zero["archetype"]).toBeNull();
    expect(zero["portrait_candidates"]).toEqual([]);
  });

  it("принимает top_drop и do_in_advance с обязательными пометками и отвергает нарушения", () => {
    const valid = doc();
    const counters = valid["community"]["chat"]["counters"] as MutableDoc[];
    expect(counters.some((item) => item["key"] === "top_drop")).toBe(true);
    expect(counters.some((item) => item["key"] === "do_in_advance")).toBe(true);
    valid["community"]["chat"]["do_in_advance_note"] =
      "13 сообщений, последнее — 25 декабря";
    expect(parseSnapshot(JSON.stringify(valid)).ok).toBe(true);

    const mutations: Array<[string, (value: MutableDoc) => void]> = [
      [
        "top_drop без пометки",
        (value) => {
          const list = value["community"]["chat"]["counters"] as MutableDoc[];
          const entry = list.find((item) => item["key"] === "top_drop")!;
          entry["note"] = null;
        },
      ],
      [
        "top_drop как число обзоров",
        (value) => {
          const list = value["community"]["chat"]["counters"] as MutableDoc[];
          const entry = list.find((item) => item["key"] === "top_drop")!;
          entry["note"] = "число обзоров";
        },
      ],
      [
        "do_in_advance без пометки",
        (value) => {
          const list = value["community"]["chat"]["counters"] as MutableDoc[];
          const entry = list.find((item) => item["key"] === "do_in_advance")!;
          entry["note"] = null;
        },
      ],
      [
        "неизвестный ключ счётчика",
        (value) => {
          const list = value["community"]["chat"]["counters"] as MutableDoc[];
          list.push({
            key: "samokat_52",
            label: "Самокат",
            count: 52,
            note: null,
          });
        },
      ],
    ];
    for (const [name, mutate] of mutations) {
      const value = doc();
      mutate(value);
      expect(parseSnapshot(JSON.stringify(value)).ok, name).toBe(false);
    }
  });

  it("archetype может быть null, portrait_candidates опционален, визуал проверяется", () => {
    const nullArchetype = doc();
    const personal = nullArchetype["personal_by_identity_id"][
      idVeteran
    ] as MutableDoc;
    personal["archetype"] = null;
    delete personal["portrait_candidates"];
    const parsed = parseSnapshot(JSON.stringify(nullArchetype));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(personal["archetype"]).toBeNull();
    }

    const withoutCandidates = doc();
    const veteran = withoutCandidates["personal_by_identity_id"][
      idVeteran
    ] as MutableDoc;
    delete veteran["portrait_candidates"];
    expect(parseSnapshot(JSON.stringify(withoutCandidates)).ok).toBe(true);

    const badVisual = doc();
    const badVeteran = badVisual["personal_by_identity_id"][
      idVeteran
    ] as MutableDoc;
    (badVeteran["archetype"] as MutableDoc)["props"] = "книга";
    expect(parseSnapshot(JSON.stringify(badVisual)).ok).toBe(false);
    expect(validatePersonalSnapshot(badVeteran as unknown)).toBe(false);

    const badCandidates = doc();
    const candidateVeteran = badCandidates["personal_by_identity_id"][
      idVeteran
    ] as MutableDoc;
    const candidates = candidateVeteran["portrait_candidates"] as MutableDoc[];
    candidates[0]!["hat"] = 7;
    expect(parseSnapshot(JSON.stringify(badCandidates)).ok).toBe(false);
    expect(validatePersonalSnapshot(candidateVeteran as unknown)).toBe(false);

    const missingArchetype = doc();
    const missing = missingArchetype["personal_by_identity_id"][
      idVeteran
    ] as MutableDoc;
    delete missing["archetype"];
    expect(parseSnapshot(JSON.stringify(missingArchetype)).ok).toBe(false);
  });

  it("resolve Archetype-safe: personal с archetype = null не роняет разбор", () => {
    const zero = doc()["personal_by_identity_id"][
      "0190c0de-0000-7000-8000-000000000003"
    ] as MutableDoc;
    expect(zero["archetype"]).toBeNull();
    expect(validatePersonalSnapshot(zero as unknown)).toBe(true);
  });
});
