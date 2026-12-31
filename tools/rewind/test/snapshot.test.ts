import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { emitGeneratedJson } from "../src/cli.js";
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

const fixturePath = fileURLToPath(
  new URL("../fixtures/snapshot.synthetic.json", import.meta.url),
);

function validSnapshotObject(): Record<string, unknown> {
  return JSON.parse(readFileSync(fixturePath, "utf8")) as Record<
    string,
    unknown
  >;
}

function baseSnapshot(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({ ...validSnapshotObject(), ...overrides });
}

type Mutable = Record<string, unknown>;

describe("строгий валидатор снимка v1", () => {
  it("принимает полный валидный снимок и подставляет год 2026 при отсутствии year", () => {
    const result = parseSnapshot(JSON.stringify(validSnapshotObject()));
    expect(result.ok).toBe(true);
    const withoutYear = validSnapshotObject();
    delete withoutYear["year"];
    const parsed = parseSnapshot(JSON.stringify(withoutYear));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.snapshot.year).toBe(2026);
      expect(parsed.snapshot.schema_version).toBe(1);
    }
  });

  it("отвергает файл 1 MiB и больше и граничный файл 1 048 575 байт пропускает", async () => {
    expect(parseSnapshot(" ".repeat(maxSnapshotBytes))).toEqual({
      ok: false,
      error: "REWIND snapshot must be smaller than 1 MiB",
    });
    expect(parseSnapshot(" ".repeat(maxSnapshotBytes + 1)).ok).toBe(false);

    const snapshot = validSnapshotObject() as SnapshotV1 &
      Record<string, unknown>;
    const cover = (snapshot["community"] as Mutable)["cover"] as Mutable;
    const base = Buffer.byteLength(serializeSnapshot(snapshot), "utf8");
    const padLength = maxSnapshotBytes - 1 - base;
    expect(padLength).toBeGreaterThan(0);
    cover["working_title"] =
      `${String(cover["working_title"])}${"X".repeat(padLength)}`;
    const text = serializeSnapshot(snapshot);
    expect(Buffer.byteLength(text, "utf8")).toBe(maxSnapshotBytes - 1);
    expect(parseSnapshot(text).ok).toBe(true);

    const captured: string[] = [];
    const io = {
      stdout: (chunk: string) => captured.push(chunk),
      stderr: () => undefined,
    };
    await emitGeneratedJson(text, undefined, io);
    expect(captured.join("")).toBe(text);
    expect(captured.join("")).not.toMatch(/\n$/);

    const dir = await mkdtemp(join(tmpdir(), "rewind-boundary-"));
    try {
      const outPath = join(dir, "snapshot.json");
      await emitGeneratedJson(text, outPath, io);
      const written = await readFile(outPath, "utf8");
      expect(Buffer.byteLength(written, "utf8")).toBe(maxSnapshotBytes - 1);
      expect(written).not.toMatch(/\n$/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("отвергает неизвестный ключ верхнего уровня, неверную версию, год и generated_at", () => {
    expect(parseSnapshot(baseSnapshot({ personal_by_nickname: {} })).ok).toBe(
      false,
    );
    expect(parseSnapshot(baseSnapshot({ schema_version: 2 })).ok).toBe(false);
    expect(parseSnapshot(baseSnapshot({ year: 2025 })).ok).toBe(false);
    expect(parseSnapshot(baseSnapshot({ generated_at: "" })).ok).toBe(false);
    expect(parseSnapshot(baseSnapshot({ generated_at: undefined })).ok).toBe(
      false,
    );
    expect(
      parseSnapshot(
        JSON.stringify(
          (() => {
            const copy = validSnapshotObject();
            delete copy["generated_at"];
            return copy;
          })(),
        ),
      ).ok,
    ).toBe(false);
    expect(
      parseSnapshot(baseSnapshot({ generated_at: "2026-12-30 21:00:00" })).ok,
    ).toBe(false);
    expect(
      parseSnapshot(baseSnapshot({ generated_at: "2026-13-40T99:00:00Z" })).ok,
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

    const badObj = validSnapshotObject();
    const badPersonal = badObj["personal_by_identity_id"] as Mutable;
    const firstId = Object.keys(badPersonal)[0]!;
    const record = badPersonal[firstId] as Mutable;
    const companions = record["companions"] as Mutable[];
    companions[0]!["avatar_data_url"] = tooBig;
    expect(parseSnapshot(JSON.stringify(badObj))).toEqual({
      ok: false,
      error: "REWIND snapshot avatar_data_url is invalid",
    });

    const goodObj = validSnapshotObject();
    const goodPersonal = goodObj["personal_by_identity_id"] as Mutable;
    const goodRecord = goodPersonal[firstId] as Mutable;
    const goodCompanions = goodRecord["companions"] as Mutable[];
    goodCompanions[0]!["avatar_data_url"] = tinyPngDataUrl;
    expect(goodCompanions[1]).toBeUndefined();
    expect(parseSnapshot(JSON.stringify(goodObj)).ok).toBe(true);
  });

  it("проверяет image_asset: только безопасный /app/rewind/assets/<slug>.<ext>", () => {
    const valid = [
      "/app/rewind/assets/lot-01.webp",
      "/app/rewind/assets/2026/lot_02.png",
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
    const badObj = validSnapshotObject();
    const badCommunity = badObj["community"] as Mutable;
    const badAuction = badCommunity["auction"] as Mutable;
    const badFeatured = badAuction["featured_lots"] as Mutable[];
    badFeatured[0]!["image_asset"] = "https://x/y.png";
    expect(parseSnapshot(JSON.stringify(badObj))).toEqual({
      ok: false,
      error: "REWIND snapshot image_asset is invalid",
    });
    const goodObj = validSnapshotObject();
    const goodCommunity = goodObj["community"] as Mutable;
    const goodAuction = goodCommunity["auction"] as Mutable;
    const goodFeatured = goodAuction["featured_lots"] as Mutable[];
    goodFeatured[0]!["image_asset"] = "/app/rewind/assets/lot-01.webp";
    expect(parseSnapshot(JSON.stringify(goodObj)).ok).toBe(true);
  });

  it("отвергает отсутствие обязательных вложенных секций и отрицательные счётчики", () => {
    const cases: Array<(obj: Mutable) => void> = [
      (obj) => {
        delete (obj["community"] as Mutable)["meetups"];
      },
      (obj) => {
        delete (obj["community"] as Mutable)["highlights"];
      },
      (obj) => {
        delete (obj["community"] as Mutable)["chat"];
      },
      (obj) => {
        delete ((obj["community"] as Mutable)["auction"] as Mutable)[
          "donation_goal_reached"
        ];
      },
      (obj) => {
        delete (obj["community"] as Mutable)["conditional_stories"];
      },
      (obj) => {
        const meetups = (obj["community"] as Mutable)["meetups"] as Mutable;
        meetups["total_count"] = -1;
      },
      (obj) => {
        const personal = obj["personal_by_identity_id"] as Mutable;
        const first = personal[Object.keys(personal)[0]!] as Mutable;
        (first["meetups"] as Mutable)["unique_people_met"] = -1;
      },
      (obj) => {
        const personal = obj["personal_by_identity_id"] as Mutable;
        const first = personal[Object.keys(personal)[0]!] as Mutable;
        delete first["archetype"];
      },
      (obj) => {
        const personal = obj["personal_by_identity_id"] as Mutable;
        const first = personal[Object.keys(personal)[0]!] as Mutable;
        (first["memories"] as Mutable)["jazz_visits_count"] = 3;
      },
    ];
    for (const mutate of cases) {
      const obj = validSnapshotObject();
      mutate(obj);
      expect(parseSnapshot(JSON.stringify(obj))).toEqual({
        ok: false,
        error: "REWIND snapshot schema is invalid",
      });
    }
  });

  it("чат-счётчики: top_drop и do_in_advance проходят с обязательными пометками и отвергаются без них", () => {
    const valid = validSnapshotObject();
    const chat = (valid["community"] as Mutable)["chat"] as Mutable;
    const counters = chat["counters"] as Mutable[];
    counters.push({
      key: "top_drop",
      label: "«Топ дроп»",
      count: 9,
      note: "общие совпадения поиска по чату, не число обзоров",
    });
    counters.push({
      key: "do_in_advance",
      label: "«Делай всё заранее»",
      count: 13,
      note: "Последнее — 25 декабря",
    });
    chat["do_in_advance_note"] = "13 сообщений, последнее — 25 декабря";
    expect(parseSnapshot(JSON.stringify(valid)).ok).toBe(true);

    const mutations: Array<[string, (doc: Mutable) => void]> = [
      [
        "top_drop без note",
        (doc) => {
          const c = (doc["community"] as Mutable)["chat"] as Mutable;
          (c["counters"] as Mutable[]).push({
            key: "top_drop",
            label: "Топ дроп",
            count: 9,
            note: null,
          });
        },
      ],
      [
        "top_drop как число обзоров",
        (doc) => {
          const c = (doc["community"] as Mutable)["chat"] as Mutable;
          (c["counters"] as Mutable[]).push({
            key: "top_drop",
            label: "Топ дроп",
            count: 9,
            note: "число обзоров",
          });
        },
      ],
      [
        "do_in_advance без note",
        (doc) => {
          const c = (doc["community"] as Mutable)["chat"] as Mutable;
          (c["counters"] as Mutable[]).push({
            key: "do_in_advance",
            label: "Делай всё заранее",
            count: 13,
            note: null,
          });
        },
      ],
      [
        "неизвестный ключ счётчика",
        (doc) => {
          const c = (doc["community"] as Mutable)["chat"] as Mutable;
          (c["counters"] as Mutable[]).push({
            key: "samokat_52",
            label: "Самокат",
            count: 52,
            note: null,
          });
        },
      ],
    ];
    for (const [name, mutate] of mutations) {
      const doc = validSnapshotObject();
      mutate(doc);
      expect(parseSnapshot(JSON.stringify(doc)).ok, name).toBe(false);
    }
  });

  it("archetype допускает null, portrait_candidates опционален и проверяется при наличии", () => {
    const nullArchetype = validSnapshotObject();
    const personal = nullArchetype["personal_by_identity_id"] as Mutable;
    const firstId = Object.keys(personal)[0]!;
    const record = personal[firstId] as Mutable;
    record["archetype"] = null;
    delete record["portrait_candidates"];
    expect(parseSnapshot(JSON.stringify(nullArchetype)).ok).toBe(true);

    const withCandidates = validSnapshotObject();
    const personal2 = withCandidates["personal_by_identity_id"] as Mutable;
    const record2 = personal2[firstId] as Mutable;
    expect(Array.isArray(record2["portrait_candidates"])).toBe(true);
    expect(parseSnapshot(JSON.stringify(withCandidates)).ok).toBe(true);

    const badPortrait = validSnapshotObject();
    const personal3 = badPortrait["personal_by_identity_id"] as Mutable;
    const record3 = personal3[firstId] as Mutable;
    const archetype = record3["archetype"] as Mutable;
    archetype["hat"] = 7;
    expect(parseSnapshot(JSON.stringify(badPortrait)).ok).toBe(false);

    const badCandidates = validSnapshotObject();
    const personal4 = badCandidates["personal_by_identity_id"] as Mutable;
    const record4 = personal4[firstId] as Mutable;
    (record4["portrait_candidates"] as Mutable[])[0]!["props"] = "книга";
    expect(parseSnapshot(JSON.stringify(badCandidates)).ok).toBe(false);

    const missingArchetype = validSnapshotObject();
    const personal5 = missingArchetype["personal_by_identity_id"] as Mutable;
    const record5 = personal5[firstId] as Mutable;
    delete record5["archetype"];
    expect(parseSnapshot(JSON.stringify(missingArchetype)).ok).toBe(false);
  });

  it("food_story допускает пустую строку для совместимости v1", () => {
    const doc = validSnapshotObject();
    const community = doc["community"] as Mutable;
    const stories = community["conditional_stories"] as Mutable;
    const halloween = stories["halloween"] as Mutable;
    halloween["food_story"] = "";
    expect(parseSnapshot(JSON.stringify(doc)).ok).toBe(true);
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
