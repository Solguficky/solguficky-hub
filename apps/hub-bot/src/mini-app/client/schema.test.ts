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
