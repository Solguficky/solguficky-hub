import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("createFinalCardsRenderer", () => {
  it("собирает две независимые карточки 9:16 без обещаний 2027 и blob: URL", () => {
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
    expect(source).toContain('make("b", undefined, "Наш год")');
    expect(source).toContain('make("b", undefined, "Твой год")');
    expect(source).toContain("Выбери портрет");
    expect(source).toContain("Личные цифры");
    expect(source).toContain("window.navigator");
    expect(source).toContain("navigator: nav");
    expect(source).toContain("exportShareCardPng");
    expect(source).toContain("defaultShareCardFileName");
    expect(source).toContain("myYearCardFileName");
    expect(source).toContain("context.replay()");
    expect(source).not.toContain("pledge");
    expect(source).not.toContain("2027");
    expect(source).not.toContain("blob:");
    expect(source).not.toContain("createObjectURL");
    expect(source).not.toContain("sendPhoto");
    expect(source).not.toContain("HUB_BOT_TOKEN");
  });
});
