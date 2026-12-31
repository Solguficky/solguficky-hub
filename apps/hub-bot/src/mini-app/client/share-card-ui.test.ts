import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

describe("createShareCardRenderer", () => {
  it("renders the preview as an img from the local canvas data url", () => {
    const source = readFileSync(
      fileURLToPath(new URL("./share-card-ui.ts", import.meta.url)),
      "utf8",
    );
    expect(source).toContain('make("img", "share__canvas")');
    expect(source).toContain('preview.alt = "Карточка итогов 2026"');
    expect(source).toContain('canvas.toDataURL("image/png")');
    expect(source).not.toContain('make("canvas", "share__canvas")');
  });
});
