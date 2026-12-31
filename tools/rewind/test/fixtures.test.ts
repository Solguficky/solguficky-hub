import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { generateSnapshot } from "../src/generator.js";
import { parseSnapshot } from "../src/snapshot.js";
import {
  syntheticConfig,
  syntheticRaw,
  syntheticTelegramFetcher,
} from "./support/synthetic.js";

const fixturePath = fileURLToPath(
  new URL("../fixtures/snapshot.synthetic.json", import.meta.url),
);

function snapshotTitleOf(text: string): string {
  const parsed = JSON.parse(text) as {
    community?: { cover?: { working_title?: string } };
  };
  return parsed.community?.cover?.working_title ?? "";
}

describe("синтетическая фикстура Rewind 2026", () => {
  it("детерминированно совпадает со сборкой генератора и проходит валидатор", async () => {
    const config = await syntheticConfig();
    const raw = syntheticRaw();
    const fetcher = syntheticTelegramFetcher();
    const result = await generateSnapshot({
      raw,
      config,
      generated_at: "2026-12-30T21:00:00Z",
      fetcher,
    });
    if (process.env["UPDATE_REWIND_FIXTURE"] === "1") {
      await mkdir(dirname(fixturePath), { recursive: true });
      await writeFile(
        fixturePath,
        JSON.stringify(result.snapshot, null, 2),
        "utf8",
      );
    }
    const text = await readFile(fixturePath, "utf8");
    const parsed = parseSnapshot(text);
    expect(parsed.ok).toBe(true);
    expect(text.endsWith("\n")).toBe(false);
    expect(Buffer.byteLength(text, "utf8")).toBeLessThan(1_048_576);
    expect(JSON.parse(text)).toEqual(result.snapshot);
    expect(snapshotTitleOf(text)).toBe("Солегуфики: Распаковка 2026");
    expect(text).not.toContain("Солегуфики: итоги 2026");

    const snapshot = result.snapshot;
    expect(snapshot.community.meetups.total_count).toBe(20);
    expect(snapshot.community.meetups.active_months_count).toBe(11);
    expect(snapshot.community.meetups.uncategorized_count).toBe(4);
    expect(Object.keys(snapshot.personal_by_identity_id)).toHaveLength(9);

    const edgeCases = Object.values(snapshot.personal_by_identity_id).map(
      (personal) => personal.edge_case,
    );
    expect(new Set(edgeCases)).toEqual(
      new Set(["zero_activity", "one_meetup", "auction_only", "active"]),
    );
    const withAvatar = Object.values(snapshot.personal_by_identity_id)
      .flatMap((personal) => personal.companions)
      .some((companion) => companion.avatar_data_url !== null);
    expect(withAvatar).toBe(true);
    const onlyFailed = Object.values(snapshot.personal_by_identity_id).find(
      (personal) => personal.profile.display_name === "Егор",
    );
    expect(onlyFailed?.auction).toBeNull();
    const fullVeteran = Object.values(snapshot.personal_by_identity_id).find(
      (personal) => personal.profile.display_name === "Алиса",
    );
    expect(fullVeteran?.companions).toHaveLength(1);
    expect(fullVeteran?.companions[0]).toMatchObject({
      display_name: "Борис",
      shared_meetups: 6,
    });
    expect(fullVeteran?.companions[0]?.avatar_data_url).not.toBeNull();
    expect(fullVeteran?.auction?.creator?.lots_count).toBe(2);

    await expect(
      generateSnapshot({
        raw,
        config,
        generated_at: "",
      }),
    ).rejects.toThrow(/generated_at/);
    await expect(
      generateSnapshot({
        raw,
        config,
        generated_at: "2026-12-30 21:00:00",
      }),
    ).rejects.toThrow(/generated_at/);
  });
});
