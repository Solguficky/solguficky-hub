import { readFileSync } from "node:fs";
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
const fixtureText = readFileSync(fixturePath, "utf8");

const identityA = "0190c0de-0000-7000-8000-000000000001";
const identityB = "0190c0de-0000-7000-8000-000000000002";
const missingIdentity = "0190c0de-0000-7000-8000-0000000000ff";

type MutableDoc = Record<string, any>;

function fixtureDoc(): MutableDoc {
  return JSON.parse(fixtureText) as MutableDoc;
}

function parseFixture(mutate?: (doc: MutableDoc) => void) {
  const doc = fixtureDoc();
  mutate?.(doc);
  return parseSnapshot(JSON.stringify(doc));
}

describe("snapshot", () => {
  it("loads the synthetic fixture with all edge profiles", async () => {
    const loaded = await loadSnapshot(fixturePath);

    expect(loaded.ok).toBe(true);
    if (loaded.ok) {
      expect(loaded.config.schemaVersion).toBe(1);
      expect(loaded.config.year).toBe(2026);
      expect(loaded.config.generatedAt).toBe("2026-12-30T21:00:00Z");
      expect(loaded.config.personalByIdentityId.size).toBe(6);
      expect(fixtureText).not.toContain("@");
    }
  });

  it("returns only the authorized identity's personal record and envelope fields", () => {
    const loaded = parseFixture();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const response = snapshotResponseFor(loaded.config, identityA);

    expect(Object.keys(response).sort()).toEqual([
      "community",
      "generated_at",
      "personal",
      "schema_version",
      "year",
    ]);
    expect(response.schema_version).toBe(1);
    expect(response.year).toBe(2026);
    expect(response.personal?.edge_case).toBe("active");
    expect(response.personal?.profile.display_name).toBe("Алиса");
    expect(JSON.stringify(response)).not.toContain("Вера");
    expect(JSON.stringify(response)).not.toContain("Дарья");
  });

  it("returns personal null for an active member without a record", () => {
    const loaded = parseFixture();
    expect(loaded.ok).toBe(true);
    if (!loaded.ok) return;

    const response = snapshotResponseFor(loaded.config, missingIdentity);

    expect(response.personal).toBeNull();
    expect(response.community.meetups.total_count).toBe(20);
  });

  it.each([
    [
      "unknown top-level key",
      (doc: MutableDoc) => {
        doc["personal_by_nickname"] = {};
      },
    ],
    [
      "unsupported schema",
      (doc: MutableDoc) => {
        doc["schema_version"] = 2;
      },
    ],
    [
      "wrong year",
      (doc: MutableDoc) => {
        doc["year"] = 2025;
      },
    ],
    [
      "non-integer year",
      (doc: MutableDoc) => {
        doc["year"] = 2026.5;
      },
    ],
    [
      "missing community",
      (doc: MutableDoc) => {
        delete doc["community"];
      },
    ],
    [
      "missing personal map",
      (doc: MutableDoc) => {
        delete doc["personal_by_identity_id"];
      },
    ],
    [
      "empty identity key",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][""] =
          doc["personal_by_identity_id"][identityA];
      },
    ],
    [
      "personal not an object",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA] = 7;
      },
    ],
    [
      "missing community cover",
      (doc: MutableDoc) => {
        delete doc["community"]["cover"];
      },
    ],
    [
      "bad generated_at format",
      (doc: MutableDoc) => {
        doc["generated_at"] = "2026-12-30 21:00";
      },
    ],
    [
      "non-UTC generated_at",
      (doc: MutableDoc) => {
        doc["generated_at"] = "2026-12-30T21:00:00+03:00";
      },
    ],
    [
      "empty generated_at",
      (doc: MutableDoc) => {
        doc["generated_at"] = "";
      },
    ],
    [
      "unknown edge case",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["edge_case"] = "other";
      },
    ],
    [
      "peak month on one meetup",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityB]["meetups"]["peak_month"] = {
          month: 8,
          count: 1,
        };
      },
    ],
    [
      "favorite kind on one meetup",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityB]["meetups"]["favorite_kinds"] =
          [{ slug: "book_club", label: "Книжный клуб", count: 1 }];
      },
    ],
    [
      "full kind on one meetup",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityB]["meetups"]["full_kinds"] = [
          { slug: "book_club", label: "Книжный клуб", total_in_year: 2 },
        ];
      },
    ],
    [
      "streak below threshold",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["meetups"][
          "consecutive_months_streak"
        ] = 2;
      },
    ],
    [
      "single meetup highlight on active profile",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["meetups"][
          "single_meetup_highlight"
        ] = {
          meetup_id: "01940000-0000-7000-8000-000000000001",
          date: "2026-01-14",
          title: "Квиз",
          kind_label: "Квизы",
        };
      },
    ],
    [
      "companion shared_meetups below threshold",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["companions"][0][
          "shared_meetups"
        ] = 1;
      },
    ],
    [
      "too many companions",
      (doc: MutableDoc) => {
        const companions =
          doc["personal_by_identity_id"][identityA]["companions"];
        while (companions.length < 4) {
          companions.push({
            ...companions[1],
            display_name: `Гость ${companions.length}`,
          });
        }
      },
    ],
    [
      "predictions with zero guessed_count",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["auction"]["predictions"][
          "guessed_count"
        ] = 0;
      },
    ],
    [
      "profile display_name with username",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["profile"]["display_name"] =
          "@alice";
      },
    ],
  ])("rejects %s", (_name, mutate) => {
    expect(parseFixture(mutate).ok).toBe(false);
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
      parseFixture((doc) => {
        delete doc["community"];
      }).ok,
    ).toBe(false);
  });

  it("accepts the minimal envelope without year and generated_at", () => {
    const result = parseFixture((doc) => {
      delete doc["year"];
      delete doc["generated_at"];
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      const response = snapshotResponseFor(result.config, identityA);
      expect(response.year).toBe(2026);
      expect(response.generated_at).toBe("");
      expect(response.personal?.profile.display_name).toBe("Алиса");
    }
  });

  it("does not expose the rejected key in an error", () => {
    const result = parseFixture((doc) => {
      doc["personal_by_nickname"] = {};
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe("REWIND snapshot schema is invalid");
    }
  });

  it.each([
    [
      "community direct personal_by_identity_id",
      (doc: MutableDoc) => {
        doc["community"]["personal_by_identity_id"] = { [identityA]: {} };
      },
    ],
    [
      "community nested personal_by_username",
      (doc: MutableDoc) => {
        doc["community"]["nested"] = {
          deeper: { personal_by_username: "someone" },
        };
      },
    ],
    [
      "community inside an array personal_by_identity_id",
      (doc: MutableDoc) => {
        doc["community"]["items"] = [
          { ok: true },
          { personal_by_identity_id: {} },
        ];
      },
    ],
    [
      "personal record direct personal_by_username",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["personal_by_username"] =
          "someone";
      },
    ],
    [
      "personal record nested personal_by_identity_id",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["nested"] = {
          personal_by_identity_id: {},
        };
      },
    ],
    [
      "personal record inside an array personal_by_username",
      (doc: MutableDoc) => {
        doc["personal_by_identity_id"][identityA]["items"] = [
          { personal_by_username: "someone" },
        ];
      },
    ],
  ])("rejects forbidden nested key: %s", (_name, mutate) => {
    const result = parseFixture(mutate);

    expect(result).toEqual({
      ok: false,
      error: "REWIND snapshot schema is invalid",
    });
  });

  it("accepts valid image_asset paths and rejects traversal, hidden and external paths", () => {
    for (const valid of [
      "/app/rewind/assets/lot-01.webp",
      "/app/rewind/assets/lots/lot-02.png",
      "/app/rewind/assets/lots/deep/lot-03.jpg",
      "/app/rewind/assets/lot-04.jpeg",
      "/app/rewind/assets/lot-05.svg",
    ]) {
      const result = parseFixture((doc) => {
        doc["community"]["auction"]["featured_lots"][0]["image_asset"] = valid;
      });
      expect(result.ok).toBe(true);
    }

    for (const invalid of [
      "https://example.com/lot.webp",
      "/app/rewind/assets/../secret.webp",
      "/app/rewind/assets/lots/../secret.webp",
      "/app/rewind/assets/.hidden.webp",
      "/app/rewind/assets//lot.webp",
      "/app/rewind/assets/LOT.webp",
      "/app/rewind/assets/lot.gif",
      "/app/rewind/assets/lot.webp?x=1",
      "/app/rewind/assets/lot.webp/",
      "lot.webp",
    ]) {
      const result = parseFixture((doc) => {
        doc["community"]["auction"]["featured_lots"][0]["image_asset"] =
          invalid;
      });
      expect(result.ok).toBe(false);
    }
  });

  it("accepts null avatar and rejects bad or oversized avatar_data_url", () => {
    const nullResult = parseFixture((doc) => {
      doc["personal_by_identity_id"][identityA]["companions"][0][
        "avatar_data_url"
      ] = null;
    });
    expect(nullResult.ok).toBe(true);

    for (const invalid of [
      "https://example.com/avatar.png",
      "data:image/gif;base64,AAAA",
      "data:image/png;base64,not base64!",
      `data:image/png;base64,${"A".repeat(16 * 1024)}`,
    ]) {
      const result = parseFixture((doc) => {
        doc["personal_by_identity_id"][identityA]["companions"][0][
          "avatar_data_url"
        ] = invalid;
      });
      expect(result.ok).toBe(false);
    }

    const maxSize = parseFixture((doc) => {
      const prefix = "data:image/webp;base64,";
      const payload = "A".repeat(16 * 1024 - prefix.length);
      doc["personal_by_identity_id"][identityA]["companions"][0][
        "avatar_data_url"
      ] = prefix + payload;
    });
    expect(maxSize.ok).toBe(true);
  });

  it("counts companion initials by Unicode codepoints", () => {
    const two = parseFixture((doc) => {
      doc["personal_by_identity_id"][identityA]["companions"][0]["initials"] =
        "🦊А";
    });
    expect(two.ok).toBe(true);

    const three = parseFixture((doc) => {
      doc["personal_by_identity_id"][identityA]["companions"][0]["initials"] =
        "🦊АБ";
    });
    expect(three.ok).toBe(false);
  });

  it("rejects 16 KiB avatar budget overflow by one byte", () => {
    const result = parseFixture((doc) => {
      const prefix = "data:image/webp;base64,";
      const payload = "A".repeat(16 * 1024 - prefix.length + 1);
      doc["personal_by_identity_id"][identityA]["companions"][0][
        "avatar_data_url"
      ] = prefix + payload;
    });
    expect(result.ok).toBe(false);
  });
});
