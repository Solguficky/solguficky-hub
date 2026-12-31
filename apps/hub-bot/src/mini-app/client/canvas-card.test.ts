import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildShareCardLayout,
  type Canvas2DLike,
  type CanvasLike,
  drawShareCardOps,
  renderShareCardToCanvas,
  shareCardMargins,
  shareCardSafeArea,
  shareCardSize,
} from "./canvas-card.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import { buildShareCardPayload } from "./share-card.js";
import { baseDarkTheme } from "./theme.js";

const fixturePath = fileURLToPath(
  new URL("../../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  community: CommunitySnapshot;
  personal_by_identity_id: Record<string, PersonalSnapshot>;
};

function veteranPayload(
  pledge: "first_meetup" | null = null,
  allFields = false,
) {
  const personal = structuredClone(
    fixture.personal_by_identity_id["0190c0de-0000-7000-8000-000000000001"]!,
  );
  return buildShareCardPayload({
    community: fixture.community,
    personal,
    enabled: allFields
      ? {
          attended_count: true,
          favorite_kind: true,
          peak_month: true,
          streak: true,
          unique_people_met: true,
          auction_badge: true,
          community_meetups: true,
          community_auction: true,
        }
      : undefined,
    pledge2027: pledge,
  });
}

function fakeContext() {
  const rects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    color: string;
  }> = [];
  const texts: Array<{
    text: string;
    x: number;
    y: number;
    maxWidth?: number | undefined;
    color: string;
    align: string;
  }> = [];
  const ctx: Canvas2DLike = {
    fillStyle: "",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    save() {},
    restore() {},
    fillRect(x, y, width, height) {
      rects.push({ x, y, width, height, color: this.fillStyle });
    },
    fillText(text, x, y, maxWidth) {
      texts.push({
        text,
        x,
        y,
        maxWidth,
        color: this.fillStyle,
        align: this.textAlign,
      });
    },
  };
  return { ctx, rects, texts };
}

describe("buildShareCardLayout", () => {
  it("uses 1080x1920 and safe margins ~12% top, ~25% bottom, ~6% sides", () => {
    expect(shareCardSize).toEqual({ width: 1080, height: 1920 });
    expect(shareCardMargins.topRatio).toBeCloseTo(0.12, 2);
    expect(shareCardMargins.bottomRatio).toBeCloseTo(0.25, 2);
    expect(shareCardMargins.sidesRatio).toBeCloseTo(0.06, 2);
    expect(shareCardSafeArea.left).toBe(65);
    expect(shareCardSafeArea.right).toBe(1015);
    expect(shareCardSafeArea.top).toBe(230);
    expect(shareCardSafeArea.bottom).toBe(1440);
  });

  it("keeps every layout operation inside the safe area", () => {
    const payload = veteranPayload("first_meetup", true);
    const ops = buildShareCardLayout(payload, baseDarkTheme);
    const { left, right, top, bottom } = shareCardSafeArea;

    expect(ops[0]).toMatchObject({
      type: "rect",
      x: 0,
      y: 0,
      width: 1080,
      height: 1920,
      color: baseDarkTheme.card.background,
    });
    const contentOps = ops.slice(1);
    for (const op of contentOps) {
      if (op.type === "rect") {
        expect(op.x).toBeGreaterThanOrEqual(left);
        expect(op.x + op.width).toBeLessThanOrEqual(right);
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y + op.height).toBeLessThanOrEqual(bottom);
      } else {
        expect(op.x).toBeGreaterThanOrEqual(left);
        expect(op.x).toBeLessThanOrEqual(right);
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y).toBeLessThanOrEqual(bottom);
        expect(op.maxWidth).toBeLessThanOrEqual(right - left);
      }
    }
    const text = ops
      .filter(
        (op): op is Extract<typeof op, { type: "text" }> => op.type === "text",
      )
      .map((op) => op.text)
      .join("\n");
    expect(text).toContain("Солегуфики: итоги 2026");
    expect(text).toContain("2026");
    expect(text).toContain("Муринский книголюб");
    expect(text).toContain("Обещание на 2027: Прийти на первую сходку 2027");
    expect(text).not.toContain("@");
    expect(text).not.toContain("Анна");
  });

  it("omits the pledge line completely when no promise is chosen", () => {
    const ops = buildShareCardLayout(veteranPayload(null), baseDarkTheme);
    const text = ops
      .filter(
        (op): op is Extract<typeof op, { type: "text" }> => op.type === "text",
      )
      .map((op) => op.text)
      .join("\n");
    expect(text).not.toContain("Обещание");
    expect(text).not.toContain("2027");
  });

  it("draws layout ops through canvas 2D context and resizes the canvas", () => {
    const { ctx, rects, texts } = fakeContext();
    const canvas: CanvasLike = {
      width: 0,
      height: 0,
      getContext(contextId) {
        expect(contextId).toBe("2d");
        return ctx;
      },
    };
    const payload = veteranPayload(null, true);
    expect(renderShareCardToCanvas(canvas, payload, baseDarkTheme)).toBe(true);
    expect(canvas.width).toBe(1080);
    expect(canvas.height).toBe(1920);
    expect(rects.length).toBeGreaterThan(5);
    expect(texts.some((entry) => entry.text === "Муринский книголюб")).toBe(
      true,
    );

    const direct = fakeContext();
    drawShareCardOps(direct.ctx, buildShareCardLayout(payload, baseDarkTheme));
    expect(direct.texts.length).toBe(texts.length);

    const nullCanvas: CanvasLike = {
      width: 0,
      height: 0,
      getContext: () => null,
    };
    expect(renderShareCardToCanvas(nullCanvas, payload, baseDarkTheme)).toBe(
      false,
    );
  });
});
