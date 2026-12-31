import { describe, expect, it } from "vitest";
import {
  avatarDataUrlPattern,
  imageAssetPattern,
  isValidAvatarDataUrl,
  isValidImageAsset,
  maxAvatarBytes,
  maxSnapshotBytes,
  parseSnapshot,
  serializeSnapshot,
} from "../src/snapshot.js";
import type { SnapshotV1 } from "../src/types.js";
import { tinyPngDataUrl } from "./support/synthetic.js";

function baseSnapshot(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    schema_version: 1,
    year: 2026,
    generated_at: "2026-12-30T21:00:00Z",
    community: { summary: "COMMUNITY-SENTINEL" },
    personal_by_identity_id: {
      "0190c0de-0000-7000-8000-000000000001": {
        summary: "PERSONAL-A-SENTINEL",
        companions: [
          {
            display_name: "Борис",
            initials: "Б",
            shared_meetups: 2,
            avatar_data_url: null,
          },
        ],
      },
    },
    ...overrides,
  });
}

describe("строгий валидатор снимка v1", () => {
  it("принимает минимальный конверт и подставляет год/дату как snapshot.ts", () => {
    const result = parseSnapshot(
      JSON.stringify({
        schema_version: 1,
        community: {},
        personal_by_identity_id: {},
      }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.snapshot.year).toBe(2026);
      expect(result.snapshot.generated_at).toBe("");
      expect(result.snapshot.schema_version).toBe(1);
    }
  });

  it("отвергает файл 1 MiB и больше", () => {
    expect(parseSnapshot(" ".repeat(maxSnapshotBytes))).toEqual({
      ok: false,
      error: "REWIND snapshot must be smaller than 1 MiB",
    });
    expect(parseSnapshot(" ".repeat(maxSnapshotBytes + 1)).ok).toBe(false);
    expect(parseSnapshot(" ".repeat(maxSnapshotBytes - 1)).ok).toBe(false);
  });

  it("отвергает неизвестный ключ верхнего уровня, неверную версию, год и дату", () => {
    expect(parseSnapshot(baseSnapshot({ personal_by_nickname: {} })).ok).toBe(
      false,
    );
    expect(parseSnapshot(baseSnapshot({ schema_version: 2 })).ok).toBe(false);
    expect(parseSnapshot(baseSnapshot({ year: 2025 })).ok).toBe(false);
    expect(
      parseSnapshot(baseSnapshot({ generated_at: "2026-12-30 21:00:00" })).ok,
    ).toBe(false);
    expect(
      parseSnapshot(baseSnapshot({ personal_by_identity_id: { "": {} } })).ok,
    ).toBe(false);
  });

  it("отвергает зарезервированные карты рекурсивно в community и personal", () => {
    const cases: Array<[string, Record<string, unknown>]> = [
      [
        "community direct",
        { community: { personal_by_identity_id: { a: {} } } },
      ],
      [
        "community nested",
        {
          community: {
            nested: { deeper: [{ personal_by_username: "someone" }] },
          },
        },
      ],
      [
        "personal direct",
        {
          personal_by_identity_id: {
            "0190c0de-0000-7000-8000-000000000001": {
              personal_by_username: "x",
            },
          },
        },
      ],
      [
        "personal nested array",
        {
          personal_by_identity_id: {
            "0190c0de-0000-7000-8000-000000000001": {
              nested: [{ deep: { personal_by_identity_id: {} } }],
            },
          },
        },
      ],
    ];
    for (const [, overrides] of cases) {
      const result = parseSnapshot(baseSnapshot(overrides));
      expect(result).toEqual({
        ok: false,
        error: "REWIND snapshot schema is invalid",
      });
    }
  });

  it("проверяет avatar_data_url: допустимые jpeg/png/webp data URL и лимит 16 KiB", () => {
    expect(tinyPngDataUrl).toMatch(avatarDataUrlPattern);
    expect(isValidAvatarDataUrl(tinyPngDataUrl)).toBe(true);
    expect(isValidAvatarDataUrl("data:image/jpeg;base64,/9j/4AAQ")).toBe(true);
    expect(isValidAvatarDataUrl("data:image/webp;base64,UklGRg==")).toBe(true);
    expect(isValidAvatarDataUrl("data:image/gif;base64,R0lGODlh")).toBe(false);
    expect(isValidAvatarDataUrl("https://example.com/a.png")).toBe(false);
    expect(isValidAvatarDataUrl("data:image/png;base64,")).toBe(false);
    const tooBig = `data:image/png;base64,${"A".repeat(maxAvatarBytes)}`;
    expect(Buffer.byteLength(tooBig, "utf8")).toBeGreaterThan(maxAvatarBytes);
    expect(isValidAvatarDataUrl(tooBig)).toBe(false);
    const result = parseSnapshot(
      baseSnapshot({
        personal_by_identity_id: {
          "0190c0de-0000-7000-8000-000000000001": {
            companions: [{ avatar_data_url: tooBig }],
          },
        },
      }),
    );
    expect(result).toEqual({
      ok: false,
      error: "REWIND snapshot avatar_data_url is invalid",
    });
    const good = parseSnapshot(
      baseSnapshot({
        personal_by_identity_id: {
          "0190c0de-0000-7000-8000-000000000001": {
            companions: [
              { avatar_data_url: tinyPngDataUrl },
              { avatar_data_url: null },
            ],
          },
        },
      }),
    );
    expect(good.ok).toBe(true);
  });

  it("проверяет image_asset: только безопасный /app/rewind/assets/<slug>.<ext>", () => {
    const valid = [
      "/app/rewind/assets/lot-01.webp",
      "/app/rewind/assets/2026/lot_02.PNG".replace(".PNG", ".png"),
      "/app/rewind/assets/nested/dir/lot.jpeg",
      "/app/rewind/assets/lot.svg",
    ];
    for (const asset of valid) {
      expect(imageAssetPattern.test(asset)).toBe(true);
      expect(isValidImageAsset(asset)).toBe(true);
    }
    const invalid = [
      "https://cdn.example.com/lot.webp",
      "blob:https://example.com/1",
      "/app/rewind/assets/../secret.webp",
      "/app/rewind/assets/.hidden.webp",
      "/app/rewind/assets/UPPER.webp",
      "/app/rewind/assets/lot.gif",
      "/app/rewind/assets/lot.webp?x=1",
      "/app/rewind/assets/nested/../lot.webp",
      "/app/rewind/assets/lot..webp",
      "/app/rewind/assets/lot.webp/",
    ];
    for (const asset of invalid) {
      expect(isValidImageAsset(asset)).toBe(false);
    }
    const bad = parseSnapshot(
      baseSnapshot({
        community: { featured: { image_asset: "https://x/y.png" } },
      }),
    );
    expect(bad).toEqual({
      ok: false,
      error: "REWIND snapshot image_asset is invalid",
    });
    const good = parseSnapshot(
      baseSnapshot({
        community: {
          featured: { image_asset: "/app/rewind/assets/lot-01.webp" },
        },
      }),
    );
    expect(good.ok).toBe(true);
  });

  it("сериализация компактна и считает UTF-8 байты", () => {
    const result = parseSnapshot(baseSnapshot());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const snapshot: SnapshotV1 = result.snapshot;
    const json = serializeSnapshot(snapshot);
    expect(Buffer.byteLength(json, "utf8")).toBeLessThan(maxSnapshotBytes);
    expect(parseSnapshot(json).ok).toBe(true);
  });
});
