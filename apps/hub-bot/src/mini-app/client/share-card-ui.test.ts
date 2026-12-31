import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("createFinalCardsRenderer", () => {
  it("собирает две независимые карточки 9:16 без техжаргона, 2027 и blob: URL", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./share-card-ui.ts", import.meta.url)),
      "utf8",
    );
    expect(source).toContain("createFinalCardsRenderer");
    expect(source).toContain('kind: "final_cards"');
    expect(source).toContain("buildOurYearPayload");
    expect(source).toContain("buildMyYearPayload");
    expect(source).toContain("renderOurYearToCanvas");
    expect(source).toContain("renderMyYearToCanvas");
    expect(source).toContain('make("canvas", "card-preview")');
    expect(source).toContain('"Наш год"');
    expect(source).toContain('"Твой год"');
    expect(source).toContain("Выбери, что оставить на память");
    expect(source).toContain("Выбери фразу для нашей открытки");
    expect(source).toContain("Фраза из чата");
    expect(source).toContain("Выбери портрет");
    expect(source).toContain("Выбери 2–3 факта");
    expect(source).toContain("На открытке нет имён и личных сумм.");
    expect(source).toContain("Сохранить");
    expect(source).toContain("Поделиться…");
    expect(source).toContain("card-fallback");
    expect(source).toContain("sharePreparedFile");
    expect(source).toContain("exportShareCardPng");
    expect(source).toContain("defaultShareCardFileName");
    expect(source).toContain("myYearCardFileName");
    expect(source).toContain("context.replay()");
    for (const forbidden of [
      "pledge",
      "2027",
      "blob:",
      "createObjectURL",
      "sendPhoto",
      "HUB_BOT_TOKEN",
      "toDataURL",
      "downloadFile",
      "Две независимые",
      "1080×1920",
      "Подходит ровно",
      "personal = null",
      "Напарники",
      "Сохранить PNG",
      "карточки собираются локально",
    ]) {
      expect(source, forbidden).not.toContain(forbidden);
    }
  });
});
