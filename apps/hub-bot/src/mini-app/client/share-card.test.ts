import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import {
  buildShareCardOptions,
  buildShareCardPayload,
  pledgeOptions,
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

describe("buildShareCardPayload", () => {
  it("builds a safe payload for the full veteran without money, names, companions or usernames", () => {
    const personal = profile(idVeteran);
    const payload = buildShareCardPayload({
      community: fixture.community,
      personal,
    });
    const serialized = JSON.stringify(payload);
    const text = shareCardText(payload);

    expect(payload.communityTitle).toBe("Солегуфики: Распаковка 2026");
    expect(payload.year).toBe(2026);
    expect(payload.archetype?.title).toBe("Книжный барон");
    expect(payload.stats.map((stat) => stat.key)).toContain("attended_count");
    expect(
      payload.stats.find((stat) => stat.key === "attended_count")?.value,
    ).toBe("13");
    expect(payload.stats.find((stat) => stat.key === "streak")?.value).toBe(
      "5",
    );
    expect(
      payload.stats.find((stat) => stat.key === "auction_badge")?.value,
    ).toContain("Креатор лотов: 2");

    for (const forbidden of [
      "Алиса",
      "Анна",
      "Борис",
      "Виктор",
      "1 500",
      "1500",
      "4200",
      "4 200",
      "7 800",
      "7800",
      "@",
      "price_rub",
      "total_spent",
      "sold_revenue",
      "companions",
      "display_name",
      "Безмолвный пациент",
      "Свыня",
      "Костяной инженер",
    ]) {
      expect(serialized, forbidden).not.toContain(forbidden);
      expect(text, forbidden).not.toContain(forbidden);
    }
    expect(payload.pledge2027).toBeNull();
    expect(text).not.toContain("Обещание");
  });

  it.each([
    ["personal = null", null, "Мой старт в 2027"],
    ["zero_activity", profile(idZero), "Новый согуфик"],
  ])(
    "for %s hides awkward zero stats and shows community totals",
    (_name, personal, expectedTitle) => {
      const payload = buildShareCardPayload({
        community: fixture.community,
        personal,
      });
      const text = shareCardText(payload);

      expect(payload.stats.map((stat) => stat.key)).toEqual([
        "community_meetups",
        "community_auction",
      ]);
      expect(
        payload.stats.find((stat) => stat.key === "community_meetups")?.value,
      ).toBe("20 сходок");
      expect(
        payload.stats.find((stat) => stat.key === "community_auction")?.value,
      ).toContain("60 089");
      expect(
        payload.stats.find((stat) => stat.key === "community_auction")?.value,
      ).toContain("22 из 23");
      expect(text).not.toMatch(/(^|[^0-9])0 сходок/u);
      expect(text).not.toContain("наблюдател");
      expect(payload.archetype?.title).toBe(expectedTitle);
    },
  );

  it("one_meetup exposes only attended count and community totals, no unavailable fields", () => {
    const options = buildShareCardOptions({
      community: fixture.community,
      personal: profile(idOneMeetup),
    });
    const available = options.filter((option) => option.available);
    expect(available.map((option) => option.key)).toEqual([
      "attended_count",
      "unique_people_met",
      "community_meetups",
      "community_auction",
    ]);
    const unavailable = options.filter((option) => !option.available);
    expect(unavailable.map((option) => option.key)).toEqual([
      "favorite_kind",
      "peak_month",
      "streak",
      "auction_badge",
    ]);
    const payload = buildShareCardPayload({
      community: fixture.community,
      personal: profile(idOneMeetup),
    });
    expect(payload.stats.map((stat) => stat.key)).toEqual(["attended_count"]);
    expect(payload.stats[0]?.value).toBe("1");
  });

  it("toggles available fields before save and ignores unavailable ones", () => {
    const personal = profile(idVeteran);
    const base = buildShareCardPayload({
      community: fixture.community,
      personal,
    });
    expect(base.stats.map((stat) => stat.key)).not.toContain(
      "unique_people_met",
    );

    const toggledOff = buildShareCardPayload({
      community: fixture.community,
      personal,
      enabled: {
        attended_count: false,
        unique_people_met: true,
        favorite_kind: false,
      },
    });
    expect(toggledOff.stats.map((stat) => stat.key)).toContain(
      "unique_people_met",
    );
    expect(toggledOff.stats.map((stat) => stat.key)).not.toContain(
      "attended_count",
    );
    expect(toggledOff.stats.map((stat) => stat.key)).not.toContain(
      "favorite_kind",
    );

    const unavailableForced = buildShareCardPayload({
      community: fixture.community,
      personal: profile(idOneMeetup),
      enabled: { streak: true, favorite_kind: true, peak_month: true },
    });
    expect(unavailableForced.stats.map((stat) => stat.key)).not.toContain(
      "streak",
    );
    expect(unavailableForced.stats.map((stat) => stat.key)).not.toContain(
      "favorite_kind",
    );
    expect(unavailableForced.stats.map((stat) => stat.key)).not.toContain(
      "peak_month",
    );
  });

  it("keeps community totals togglable for personal cards too", () => {
    const payload = buildShareCardPayload({
      community: fixture.community,
      personal: profile(idVeteran),
      enabled: { community_meetups: true, community_auction: true },
    });
    expect(payload.stats.map((stat) => stat.key)).toContain(
      "community_meetups",
    );
    expect(payload.stats.map((stat) => stat.key)).toContain(
      "community_auction",
    );
  });

  it("keeps auction badge without money for auction roles and hides failed predictions", () => {
    const auctionOnly = buildShareCardPayload({
      community: fixture.community,
      personal: profile(idAuctionOnly),
    });
    const auctionBadge = auctionOnly.stats.find(
      (stat) => stat.key === "auction_badge",
    );
    expect(auctionBadge?.value).toContain("Ставок: 4");
    expect(auctionBadge?.value).toContain("Угадано прогнозов: 1");
    expect(auctionBadge?.value).not.toContain("₽");
    expect(auctionBadge?.value).not.toContain("900");

    const creator = buildShareCardPayload({
      community: fixture.community,
      personal: profile(idCreator),
    });
    const creatorBadge = creator.stats.find(
      (stat) => stat.key === "auction_badge",
    );
    expect(creatorBadge?.value).toBe("Креатор лотов: 3");
    expect(creatorBadge?.value).not.toContain("₽");

    const failed = buildShareCardOptions({
      community: fixture.community,
      personal: profile(idFailedPredictions),
    });
    expect(
      failed.find((option) => option.key === "auction_badge")?.available,
    ).toBe(false);
  });

  it("renders pledge 2027 only when the viewer chooses it, unknown pledge is ignored", () => {
    const personal = profile(idVeteran);
    for (const option of pledgeOptions) {
      const payload = buildShareCardPayload({
        community: fixture.community,
        personal,
        pledge2027: option.id,
      });
      expect(payload.pledge2027).toEqual({
        id: option.id,
        label: option.label,
      });
      expect(shareCardText(payload)).toContain(option.label);
    }
    const none = buildShareCardPayload({
      community: fixture.community,
      personal,
      pledge2027: null,
    });
    expect(none.pledge2027).toBeNull();
    expect(shareCardText(none)).not.toContain("Обещание");

    const unknown = buildShareCardPayload({
      community: fixture.community,
      personal,
      pledge2027: "unknown" as never,
    });
    expect(unknown.pledge2027).toBeNull();
  });

  it("rejects contaminated headline and stat.label, keeping controlled labels and community totals", () => {
    const personal = profile(idVeteran);
    personal.share_card_defaults.headline = "Анна · покупки 7500 ₽";
    for (const stat of personal.share_card_defaults.stats) {
      stat.label = "Покупки 7500 ₽";
    }
    const payload = buildShareCardPayload({
      community: fixture.community,
      personal,
      enabled: { community_auction: true, attended_count: true },
    });
    const serialized = JSON.stringify(payload);
    expect(payload.archetype?.title).toBe("Книжный барон");
    expect(serialized).not.toContain("Анна");
    expect(serialized).not.toContain("7500");
    expect(
      payload.stats.find((stat) => stat.key === "attended_count")?.label,
    ).toBe("Сходок за год");
    expect(serialized).not.toContain("Покупки 7500");
    expect(
      payload.stats.find((stat) => stat.key === "community_auction")?.value,
    ).toContain("60 089 ₽");
  });

  it("falls back to the safe archetype when personal archetype text leaks money or a companion name", () => {
    const personal = profile(idVeteran);
    personal.share_card_defaults.headline = "Анна · покупки 7500 ₽";
    personal.archetype!.title = "Анна и рубли 7500";
    personal.archetype!.subtitle = "Покупки на 4200 ₽";
    const payload = buildShareCardPayload({
      community: fixture.community,
      personal,
    });
    expect(payload.archetype?.title).toBe("Согуфик года");
    expect(payload.archetype?.subtitle).toBe(
      "Был рядом, и год получился общим",
    );
    expect(JSON.stringify(payload)).not.toContain("Анна");
    expect(JSON.stringify(payload)).not.toContain("7500");
  });

  it("sanitizes forbidden phrases and strips @username from all card text", () => {
    const personal = profile(idVeteran);
    personal.archetype!.title = "@alice «Безмолвный пациент»";
    personal.archetype!.subtitle = "Подпись с @username";
    const community = structuredClone(fixture.community);
    community.cover.working_title = "Солегуфики @community 2026";
    const payload = buildShareCardPayload({ community, personal });
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("@");
    expect(serialized.toLowerCase()).not.toContain("пациент");
    expect(payload.communityTitle).not.toContain("@");
  });
});
