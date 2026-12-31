import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import {
  type ClientState,
  clientStateForResponse,
  devProfilePreset,
  devProfilePresets,
  devProfilesEnabled,
  devProfileViews,
  firstDevEnvelope,
  initialAction,
  loadRewind,
  parseDevSnapshot,
  stateView,
} from "./client-state.js";

const fixturePath = fileURLToPath(
  new URL("../../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as Record<
  string,
  unknown
>;

function envelope(personal: unknown) {
  return {
    schema_version: 1,
    year: 2026,
    generated_at: "2026-12-30T21:00:00Z",
    community: fixture["community"],
    personal,
  };
}

describe("client state", () => {
  it("covers all six technical states with retry visibility", () => {
    const states: ClientState[] = [
      "loading",
      "ready",
      "empty_personal",
      "invalid_context",
      "access_denied",
      "unavailable",
    ];
    const views = states.map((state) => stateView(state));
    expect(views.map((view) => view.state)).toEqual(states);
    for (const view of views) {
      if (view.state === "loading") {
        expect(view.showRetry).toBe(true);
        expect(view.message).toContain("Загружаем");
      }
      if (view.state === "ready") {
        expect(view.showRetry).toBe(false);
        expect(view.showStory).toBe(true);
      }
      if (view.state === "empty_personal") {
        expect(view.showRetry).toBe(true);
        expect(view.showStory).toBe(false);
        expect(view.message).toBe("Подводим твои персональные итоги");
        expect(view.hint).not.toBeNull();
      }
      if (
        view.state === "invalid_context" ||
        view.state === "access_denied" ||
        view.state === "unavailable"
      ) {
        expect(view.showRetry).toBe(true);
        expect(view.showStory).toBe(false);
        expect(view.message).not.toBe("");
      }
    }
    expect(stateView("invalid_context").message).toBe(
      "Открой итоги в боте сообщества",
    );
    expect(stateView("invalid_context").hint).toContain("переоткрой");
    expect(stateView("access_denied").message).toBe(
      "Доступ только для участников сообщества",
    );
    expect(stateView("access_denied").hint).toBeNull();
    expect(stateView("unavailable").message).not.toBe("");
    expect(stateView("loading").showStory).toBe(false);
  });

  it.each([
    [200, { personal: {} }, "ready"],
    [200, { personal: null }, "empty_personal"],
    [401, undefined, "invalid_context"],
    [403, undefined, "access_denied"],
    [503, undefined, "unavailable"],
    [500, undefined, "unavailable"],
    [404, undefined, "unavailable"],
  ])("maps HTTP %i to %s", (status, payload, expected) => {
    expect(clientStateForResponse(status, payload)).toBe(expected);
  });

  it("shows invalid_context without calling fetch when initData is missing", async () => {
    const fetchMock = vi.fn();
    const outcome = await loadRewind({
      initData: "   ",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(outcome).toEqual({ ok: false, state: "invalid_context" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("loads ready and empty_personal envelopes with Authorization: tma header", async () => {
    const personal = { edge_case: "zero_activity" };
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify(envelope(personal)), { status: 200 }),
    );
    const outcome = await loadRewind({
      initData: "signed-init-data",
      fetchImpl: fetchMock as unknown as typeof fetch,
    });
    expect(outcome.ok).toBe(true);
    if (outcome.ok) {
      expect(outcome.state).toBe("ready");
      expect(outcome.envelope.personal).toEqual(personal);
    }
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const call = fetchMock.mock.calls[0] as unknown as [
      string,
      RequestInit & { cache?: string },
    ];
    expect(call[0]).toBe("/app/api/rewind/2026");
    expect(call[1].method).toBe("GET");
    expect(call[1].credentials).toBe("omit");
    expect(call[1].cache).toBe("no-store");
    expect((call[1].headers as Record<string, string>)["Authorization"]).toBe(
      "tma signed-init-data",
    );

    const emptyFetch = vi.fn(
      async () => new Response(JSON.stringify(envelope(null)), { status: 200 }),
    );
    const emptyOutcome = await loadRewind({
      initData: "signed-init-data",
      fetchImpl: emptyFetch as unknown as typeof fetch,
    });
    expect(emptyOutcome.ok).toBe(true);
    if (emptyOutcome.ok) expect(emptyOutcome.state).toBe("empty_personal");

    const zeroFetch = vi.fn(
      async () =>
        new Response(JSON.stringify(envelope({ edge_case: "zero_activity" })), {
          status: 200,
        }),
    );
    const zeroOutcome = await loadRewind({
      initData: "signed-init-data",
      fetchImpl: zeroFetch as unknown as typeof fetch,
    });
    expect(zeroOutcome.ok).toBe(true);
    if (zeroOutcome.ok) {
      expect(zeroOutcome.state).toBe("ready");
      expect(zeroOutcome.envelope.personal).toEqual({
        edge_case: "zero_activity",
      });
    }
  });

  it.each([
    [401, "invalid_context"],
    [403, "access_denied"],
    [503, "unavailable"],
    [500, "unavailable"],
  ] as const)(
    "maps HTTP %i failure to %s without data",
    async (status, state) => {
      const outcome = await loadRewind({
        initData: "signed-init-data",
        fetchImpl: (async () =>
          new Response("", { status })) as unknown as typeof fetch,
      });
      expect(outcome).toMatchObject({ ok: false, state, status });
    },
  );

  it("maps network errors, bad JSON and broken envelope to unavailable", async () => {
    const network = await loadRewind({
      initData: "signed-init-data",
      fetchImpl: (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch,
    });
    expect(network).toEqual({ ok: false, state: "unavailable" });

    const badJson = await loadRewind({
      initData: "signed-init-data",
      fetchImpl: (async () =>
        new Response("<html>oops</html>", {
          status: 200,
        })) as unknown as typeof fetch,
    });
    expect(badJson.ok).toBe(false);
    if (!badJson.ok) expect(badJson.state).toBe("unavailable");

    const brokenEnvelope = await loadRewind({
      initData: "signed-init-data",
      fetchImpl: (async () =>
        new Response(JSON.stringify({ schema_version: 2 }), {
          status: 200,
        })) as unknown as typeof fetch,
    });
    expect(brokenEnvelope.ok).toBe(false);
    if (!brokenEnvelope.ok) expect(brokenEnvelope.state).toBe("unavailable");
  });
});

describe("dev profiles", () => {
  it("enables the local switcher only with explicit dev marker outside production", () => {
    expect(devProfilesEnabled("1", false)).toBe(true);
    expect(devProfilesEnabled("1", true)).toBe(false);
    expect(devProfilesEnabled("0", false)).toBe(false);
    expect(devProfilesEnabled(null, false)).toBe(false);
    expect(devProfilesEnabled(undefined, false)).toBe(false);
  });

  it("parses the synthetic snapshot into selectable dev profiles", () => {
    const snapshot = parseDevSnapshot(fixture);
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const profiles = devProfileViews(snapshot);
    expect(profiles).toHaveLength(6);
    expect(profiles.map((profile) => profile.edgeCase)).toContain(
      "zero_activity",
    );
    expect(profiles.map((profile) => profile.edgeCase)).toContain("one_meetup");
    expect(profiles.map((profile) => profile.edgeCase)).toContain(
      "auction_only",
    );
    expect(profiles.map((profile) => profile.edgeCase)).toContain("active");
    expect(profiles.every((profile) => profile.displayName !== "")).toBe(true);
    expect(parseDevSnapshot(null)).toBeNull();
    expect(
      parseDevSnapshot({ community: {}, personal_by_identity_id: [] }),
    ).toBeNull();
  });

  it("строит 7 dev-пресетов синтетической фикстуры без правки tools/rewind", () => {
    const snapshot = parseDevSnapshot(fixture);
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const presets = devProfilePresets(snapshot);
    expect(presets.map((preset) => preset.id)).toEqual([
      "active",
      "personal-null",
      "zero",
      "one-meetup",
      "ticket-only",
      "auction-only",
      "creator-no-bids",
    ]);
    expect(presets[0]?.personal?.companions.length).toBeGreaterThan(0);
    expect(presets[0]?.personal?.portrait_candidates?.length).toBeGreaterThan(
      1,
    );
    expect(presets[1]?.personal).toBeNull();
    expect(presets[2]?.personal?.meetups.attended_count).toBe(0);
    expect(presets[3]?.personal?.meetups.attended_count).toBe(1);
    const ticket = presets[4]?.personal;
    expect(ticket?.archetype).toBeNull();
    expect(ticket?.portrait_candidates).toEqual([]);
    expect(ticket?.auction?.raffle).toEqual({ ticket_number: 7, won: false });
    expect(ticket?.auction?.bidding).toBeNull();
    expect(ticket?.auction?.creator).toBeNull();
    expect(presets[5]?.personal?.edge_case).toBe("auction_only");
    expect(presets[6]?.personal?.auction?.creator).not.toBeNull();
    expect(presets[6]?.personal?.auction?.bidding).toBeNull();
    expect(presets.every((preset) => preset.label !== "")).toBe(true);
  });

  it("сохраняет выбранный dev-пресет при повторе и откатывается к первому", () => {
    const snapshot = parseDevSnapshot(fixture);
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const saved = devProfilePreset(snapshot, "personal-null");
    expect(saved?.id).toBe("personal-null");
    expect(saved?.personal).toBeNull();
    expect(devProfilePreset(snapshot, "ticket-only")?.id).toBe("ticket-only");
    expect(devProfilePreset(snapshot, "missing")?.id).toBe("active");
    expect(devProfilePreset(snapshot, undefined)?.id).toBe("active");
  });

  it("opens the synthetic dev entry without initData only when dev profiles are enabled", () => {
    expect(initialAction("", true)).toBe("dev");
    expect(initialAction("   ", true)).toBe("dev");
    expect(initialAction("", false)).toBe("invalid_context");
    expect(initialAction("signed", false)).toBe("load");
    expect(initialAction("signed", true)).toBe("load");

    const snapshot = parseDevSnapshot(fixture);
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    const envelope = firstDevEnvelope(snapshot);
    expect(envelope.community).toBe(snapshot.community);
    expect(envelope.personal).toBe(snapshot.profiles[0]?.personal ?? null);
    expect(
      firstDevEnvelope({ community: snapshot.community, profiles: [] })
        .personal,
    ).toBeNull();
  });
});
