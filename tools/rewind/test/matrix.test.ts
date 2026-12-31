import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runCli } from "../src/cli.js";
import {
  buildFramePlan,
  buildMatrix,
  closingPhrase,
  formatMatrixText,
} from "../src/matrix.js";
import { parseSnapshot } from "../src/snapshot.js";
import type { PersonalSnapshot } from "../src/types.js";
import { identityIds } from "./support/synthetic.js";

const fixturePath = fileURLToPath(
  new URL("../fixtures/snapshot.synthetic.json", import.meta.url),
);

async function loadFixture() {
  const parsed = parseSnapshot(await readFile(fixturePath, "utf8"));
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.snapshot;
}

describe("локальная диагностическая матрица (К-5)", () => {
  it("считает распределение 0 / 1 / 2+ по сходкам и аукциону и краевые случаи", async () => {
    const snapshot = await loadFixture();
    const report = buildMatrix(snapshot);
    expect(report.distribution).toEqual({
      total_participants: 9,
      meetups: { zero: 4, one: 1, many: 4 },
      auction: { none: 5, present: 4 },
      edge_cases: {
        zero_activity: 3,
        one_meetup: 1,
        auction_only: 1,
        active: 4,
      },
    });
    expect(report.participants).toHaveLength(9);
    for (const row of report.participants) {
      expect(row.frame_count).toBe(row.frames.length);
      expect(row.estimated_duration_seconds).toBe(
        row.frames.reduce((sum, frame) => sum + frame.duration_seconds, 0),
      );
      expect(row.estimated_duration_seconds).toBeGreaterThan(0);
      expect(row.frames.map((frame) => frame.id)).toContain("cover");
      expect(row.frames.map((frame) => frame.id)).toContain("our_year_card");
      expect(row.frames.map((frame) => frame.id)).toContain("address");
      expect(row.frames.map((frame) => frame.id)).not.toContain(
        "invitation_2027",
      );
    }
  });

  it("выводит основной портрет и все подходящие альтернативы", async () => {
    const snapshot = await loadFixture();
    const report = buildMatrix(snapshot);
    const aliceId = identityIds.alice;
    const aliceHash = `P-${createHash("sha256")
      .update(aliceId)
      .digest("hex")
      .slice(0, 8)}`;
    const row = report.participants.find(
      (candidate) => candidate.participant === aliceHash,
    );
    expect(row?.portrait.primary).toEqual({
      code: "jazz_barhopper",
      title: "Джазовый бархоппер",
    });
    expect(row?.portrait.candidates.map((item) => item.code)).toEqual([
      "jazz_barhopper",
      "murino_book_lover",
      "golden_hands",
      "jazz_dandy",
      "book_soul",
      "own_person",
    ]);
    const text = formatMatrixText(report);
    expect(text).toContain(
      "портрет: Джазовый бархоппер (jazz_barhopper) | альтернативы: Муринский книголюб (murino_book_lover)",
    );
    expect(text).toContain("Свой человек (own_person)");
    const zero = report.participants.find(
      (candidate) => candidate.edge_case === "zero_activity",
    );
    expect(zero?.portrait).toEqual({ primary: null, candidates: [] });
    expect(text).toContain("портрет: нет | альтернативы: нет");
    expect(JSON.stringify(report)).toContain(
      "Обложка «Солегуфики: Распаковка 2026»",
    );
  });

  it("обезличена: в отчёте нет identity_id, имён, аватаров и денег", async () => {
    const snapshot = await loadFixture();
    const report = buildMatrix(snapshot);
    const json = JSON.stringify(report);
    for (const id of Object.values(identityIds)) {
      expect(json).not.toContain(id);
    }
    expect(json).not.toContain("Алиса");
    expect(json).not.toContain("Борис");
    expect(json).not.toContain("Безмолвный пациент");
    expect(json).not.toContain("data:image");
    for (const row of report.participants) {
      expect(row.participant).toMatch(/^P-[0-9a-f]{8}$/);
    }
    expect(formatMatrixText(report)).toContain("сходки 0/1/2+: 4/1/4");
  });

  it("план кадров учитывает условные воспоминания и личные ветки", async () => {
    const snapshot = await loadFixture();
    const alice = Object.values(snapshot.personal_by_identity_id).find(
      (personal) => personal.profile.display_name === "Алиса",
    )!;
    const frames = buildFramePlan(alice);
    const ids = frames.map((frame) => frame.id);
    expect(ids).toContain("memory_oprichnik");
    expect(ids).toContain("memory_halloween");
    expect(ids).toContain("memory_jazz");
    expect(ids).not.toContain("memory_dnd");
    expect(ids).toContain("memory_murino");
    expect(ids).toContain("companions");
    expect(ids).toContain("auction_personal");
    expect(ids).toContain("streak");
    expect(ids).toContain("full_kinds");
    expect(ids).toContain("portrait");
    expect(ids).toContain("address");
    expect(ids).toContain("our_year_card");
    expect(ids).toContain("your_year_card");
    const portrait = frames.find((frame) => frame.id === "portrait");
    expect(portrait?.label).toContain("Джазовый бархоппер");
    const address = frames.find((frame) => frame.id === "address");
    expect(address?.label).toContain(
      "Спасибо за этот год. А куда ты нас позовёшь в следующем?",
    );
    const zero = buildFramePlan(null);
    expect(zero.map((frame) => frame.id)).toContain("address");
    expect(zero.map((frame) => frame.id)).toContain("our_year_card");
    expect(zero.map((frame) => frame.id)).not.toContain("portrait");
    expect(zero.map((frame) => frame.id)).not.toContain("your_year_card");
    expect(zero.map((frame) => frame.id)).not.toContain("companions");
    const zeroAddress = zero.find((frame) => frame.id === "address");
    expect(zeroAddress?.label).toContain(
      "Спасибо за этот год. Увидимся на сходках в следующем?",
    );
  });

  it("одна сходка даёт first_meetup без дублирующего meetups_summary", async () => {
    const snapshot = await loadFixture();
    const vera = Object.values(snapshot.personal_by_identity_id).find(
      (personal) => personal.profile.display_name === "Вера",
    )!;
    expect(vera.edge_case).toBe("one_meetup");
    const ids = buildFramePlan(vera).map((frame) => frame.id);
    expect(ids).toContain("first_meetup");
    expect(ids).not.toContain("meetups_summary");
  });

  it("0 сходок + только билет розыгрыша: auction_personal, address(0) и наш год без портрета", async () => {
    const snapshot = await loadFixture();
    const zero = Object.values(snapshot.personal_by_identity_id).find(
      (personal) =>
        personal.edge_case === "zero_activity" && personal.auction === null,
    )!;
    const ticketOnly: PersonalSnapshot = {
      ...zero,
      edge_case: "auction_only",
      auction: {
        roles: {
          bidder: false,
          buyer: false,
          creator: false,
          predictor_winner: false,
          raffle_participant: true,
          raffle_winner: false,
          set_collector: false,
        },
        bidding: null,
        creator: null,
        predictions: null,
        raffle: { ticket_number: 1, won: false },
        lot_sets_collected: [],
      },
      archetype: null,
      portrait_candidates: [],
    };
    const frames = buildFramePlan(ticketOnly);
    const ids = frames.map((frame) => frame.id);
    expect(ids).toContain("auction_personal");
    expect(ids).toContain("address");
    expect(ids).toContain("our_year_card");
    expect(ids).not.toContain("portrait");
    expect(ids).not.toContain("your_year_card");
    const address = frames.find((frame) => frame.id === "address");
    expect(address?.label).toContain(closingPhrase(0));
  });

  it("CLI matrix и diagnose печатают отчёт и JSON", async () => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(["matrix", "--snapshot", fixturePath], {
      stdout: (text) => out.push(text),
      stderr: (text) => err.push(text),
    });
    expect(code).toBe(0);
    expect(err).toEqual([]);
    expect(out.join("")).toContain("Всего профилей: 9");
    expect(out.join("")).toContain("портрет:");
    const jsonOut: string[] = [];
    const jsonCode = await runCli(
      ["diagnose", "--snapshot", fixturePath, "--json"],
      {
        stdout: (text) => jsonOut.push(text),
        stderr: (text) => err.push(text),
      },
    );
    expect(jsonCode).toBe(0);
    const parsed: unknown = JSON.parse(jsonOut.join(""));
    expect(parsed).toMatchObject({
      distribution: { total_participants: 9 },
    });
  });
});
