import { readFile } from "node:fs/promises";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import { ConfigError, parseCuratedConfig } from "../src/config.js";
import { exampleConfigPath } from "./support/synthetic.js";

describe("курируемый конфиг 2026", () => {
  it("пример принимается: 20 сходок размечены kind+tags, facts заполнены", async () => {
    const config = parseCuratedConfig(
      await readFile(exampleConfigPath, "utf8"),
    );
    expect(config.year).toBe(2026);
    expect(config.frozen_at).toBe("2026-12-30");
    expect(Object.keys(config.meetup_annotations)).toHaveLength(20);
    const counts = new Map<string, number>();
    for (const annotation of Object.values(config.meetup_annotations)) {
      expect(annotation.tags.length).toBeGreaterThan(0);
      counts.set(
        annotation.kind_slug,
        (counts.get(annotation.kind_slug) ?? 0) + 1,
      );
    }
    expect(Object.fromEntries(counts)).toEqual({
      quiz: 3,
      jazz: 2,
      concert: 2,
      outdoors: 2,
      seasonal: 2,
      barhopping: 2,
      book_club: 2,
      murino: 1,
      "": 4,
    });
    expect(
      config.meetup_annotations["01940000-0000-7000-8000-000000000008"]
        ?.public_title_override,
    ).toBe("Книжный клуб #1");
    expect(
      config.meetup_annotations["01940000-0000-7000-8000-000000000015"]?.tags,
    ).toEqual(["books", "oprichnik"]);
    expect(config.curated_facts.donation_goal_rub).toBe(60000);
    expect(
      config.curated_facts.highlights.secret_santa.participants_count,
    ).toBe(9);
    expect(config.display_name_overrides).toBeDefined();
    for (const name of Object.values(config.display_name_overrides ?? {})) {
      expect(name).not.toContain("@");
    }
    for (const asset of Object.values(config.lot_image_assets ?? {})) {
      expect(asset).toMatch(/^\/app\/rewind\/assets\//);
    }
    expect(() =>
      parseCuratedConfig(
        JSON.stringify({
          ...config,
          display_name_overrides: {
            "0190c0de-0000-7000-8000-000000000001": "@alice",
          },
        }),
      ),
    ).toThrow(ConfigError);
  });

  it("отвергает неверный year, kind_slug, image_asset и avatars-лимиты", async () => {
    const base = JSON.parse(
      await readFile(exampleConfigPath, "utf8"),
    ) as Record<string, unknown>;
    const bad = (patch: Record<string, unknown>) => {
      let caught: ConfigError | undefined;
      try {
        parseCuratedConfig(JSON.stringify({ ...base, ...patch }));
      } catch (cause) {
        caught = cause as ConfigError;
      }
      expect(caught).toBeInstanceOf(ConfigError);
      return caught!.problems.join("\n");
    };
    expect(bad({ year: 2025 })).toContain("year");
    expect(
      bad({
        meetup_annotations: {
          "01940000-0000-7000-8000-000000000001": {
            kind_slug: "unknown",
            kind_label: "X",
            tags: [],
          },
        },
      }),
    ).toContain("kind_slug");
    expect(
      bad({ lot_image_assets: { lot: "https://evil.example/x.png" } }),
    ).toContain("lot_image_assets");
    expect(
      bad({
        avatars: {
          enabled: true,
          max_bytes_per_avatar: 99999,
          max_total_snapshot_bytes: 2000000,
        },
      }),
    ).toContain("avatars");
  });

  it("CLI generate без адресов БД отказывает до подключения, help печатает команды", async () => {
    const err: string[] = [];
    const out: string[] = [];
    const code = await runCli(["generate", "--curated", exampleConfigPath], {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
      env: {},
    });
    expect(code).toBe(1);
    expect(err.join("")).toContain("REWIND_MEETUPS_DATABASE_URL");
    expect(out).toEqual([]);
    const helpCode = await runCli(["help"], {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    });
    expect(helpCode).toBe(0);
    expect(out.join("")).toContain("backfill-sql");
    expect(out.join("")).toContain("matrix");
    const unknown = await runCli(["nope"], {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    });
    expect(unknown).toBe(2);
  });
});
