import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  loadSnapshot,
  parseSnapshot,
  snapshotResponseFor,
} from "./snapshot.js";

const fixturePath = fileURLToPath(
  new URL("../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);

const identityA = "0190c0de-0000-7000-8000-0000000000a1";
const identityB = "0190c0de-0000-7000-8000-0000000000b2";

function snapshotWith(overrides: Record<string, unknown> = {}) {
  return parseSnapshot(
    JSON.stringify({
      schema_version: 1,
      year: 2026,
      generated_at: "2026-01-01T00:00:00Z",
      community: { summary: "COMMUNITY-SENTINEL" },
      personal_by_identity_id: {
        [identityA]: { summary: "PERSONAL-A-SENTINEL" },
        [identityB]: { summary: "PERSONAL-B-SENTINEL" },
      },
      ...overrides,
    }),
  );
}

describe("snapshot", () => {
  it("loads the synthetic fixture without personal data", async () => {
    const loaded = await loadSnapshot(fixturePath);

    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.config.schemaVersion).toBe(1);
      expect(loaded.config.year).toBe(2026);
      expect(loaded.config.personalByIdentityId.size).toBe(1);
    }
  });

  it("returns only the authorized identity's personal record and envelope fields", () => {
    const loaded = snapshotWith();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const response = snapshotResponseFor(loaded.config, identityA);

    expect(response).toEqual({
      schema_version: 1,
      year: 2026,
      generated_at: "2026-01-01T00:00:00Z",
      community: { summary: "COMMUNITY-SENTINEL" },
      personal: { summary: "PERSONAL-A-SENTINEL" },
    });
    expect(JSON.stringify(response)).not.toContain("PERSONAL-B-SENTINEL");
    expect(Object.keys(response).sort()).toEqual([
      "community",
      "generated_at",
      "personal",
      "schema_version",
      "year",
    ]);
  });

  it("returns personal null for an active member without a record", () => {
    const loaded = snapshotWith();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const response = snapshotResponseFor(
      loaded.config,
      "0190c0de-0000-7000-8000-0000000000c3",
    );

    expect(response.personal).toBeNull();
    expect(response.community).toEqual({ summary: "COMMUNITY-SENTINEL" });
  });

  it.each([
    ["unknown top-level key", { personal_by_nickname: {} }],
    ["unsupported schema", { schema_version: 2 }],
    ["wrong year", { year: 2025 }],
    ["missing community", {}],
    ["empty identity key", { personal_by_identity_id: { "": {} } }],
    ["personal not an object", { personal_by_identity_id: { [identityA]: 7 } }],
  ])("rejects %s", (_name, overrides) => {
    const base: Record<string, unknown> = {
      schema_version: 1,
      year: 2026,
      generated_at: "2026-01-01T00:00:00Z",
      community: {},
      personal_by_identity_id: {},
    };
    for (const [key, value] of Object.entries(overrides)) {
      if (value === undefined) delete base[key];
      else base[key] = value;
    }
    if (_name === "missing community") delete base["community"];

    expect(parseSnapshot(JSON.stringify(base)).ok).toBe(false);
  });

  it("rejects snapshots of 1 MiB or more", () => {
    expect(parseSnapshot(" ".repeat(1024 * 1024))).toEqual({
      ok: false,
      error: "REWIND snapshot must be smaller than 1 MiB",
    });
    expect(parseSnapshot(" ".repeat(1024 * 1024 + 1)).ok).toBe(false);
  });

  it("rejects missing community", () => {
    expect(
      parseSnapshot(
        JSON.stringify({
          schema_version: 1,
          year: 2026,
          generated_at: "2026-01-01T00:00:00Z",
          personal_by_identity_id: {},
        }),
      ).ok,
    ).toBe(false);
  });

  it("accepts the minimal task envelope without year and generated_at", () => {
    const result = parseSnapshot(
      JSON.stringify({
        schema_version: 1,
        community: { summary: "COMMUNITY-SENTINEL" },
        personal_by_identity_id: { "identity-a": { summary: "A" } },
      }),
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      const response = snapshotResponseFor(result.config, "identity-a");
      expect(response.year).toBe(2026);
      expect(response.generated_at).toBe("");
      expect(response.personal).toEqual({ summary: "A" });
    }
  });

  it("does not expose the rejected key in an error", () => {
    const result = parseSnapshot(
      JSON.stringify({
        schema_version: 1,
        year: 2026,
        generated_at: "2026-01-01T00:00:00Z",
        community: {},
        personal_by_identity_id: {},
        personal_by_nickname: {},
      }),
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe("REWIND snapshot schema is invalid");
    }
  });

  it.each([
    [
      "community direct personal_by_identity_id",
      {
        community: {
          personal_by_identity_id: { [identityA]: {} },
        },
      },
    ],
    [
      "community nested personal_by_username",
      {
        community: {
          nested: { deeper: { personal_by_username: "someone" } },
        },
      },
    ],
    [
      "community inside an array personal_by_identity_id",
      {
        community: {
          items: [{ ok: true }, { personal_by_identity_id: {} }],
        },
      },
    ],
    [
      "personal record direct personal_by_username",
      {
        personal_by_identity_id: {
          [identityA]: { personal_by_username: "someone" },
        },
      },
    ],
    [
      "personal record nested personal_by_identity_id",
      {
        personal_by_identity_id: {
          [identityA]: { nested: { personal_by_identity_id: {} } },
        },
      },
    ],
    [
      "personal record inside an array personal_by_username",
      {
        personal_by_identity_id: {
          [identityA]: { items: [{ personal_by_username: "someone" }] },
        },
      },
    ],
  ])("rejects forbidden nested key: %s", (_name, overrides) => {
    const result = snapshotWith(overrides as Record<string, unknown>);

    expect(result).toEqual({
      ok: false,
      error: "REWIND snapshot schema is invalid",
    });
  });
});
