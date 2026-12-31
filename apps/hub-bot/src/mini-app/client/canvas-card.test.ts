import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  buildMyYearLayout,
  buildOurYearLayout,
  type Canvas2DLike,
  type CanvasGradientLike,
  type CanvasLike,
  drawShareCardOps,
  hatOps,
  myYearMascot,
  renderMyYearToCanvas,
  renderOurYearToCanvas,
  type ShareCardDrawOp,
  shareCardMargins,
  shareCardSafeArea,
  shareCardSize,
} from "./canvas-card.js";
import { portraitSkinOf, portraitTitleLines } from "./portrait-catalog.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import { buildMyYearPayload, buildOurYearPayload } from "./share-card.js";

const fixturePath = fileURLToPath(
  new URL("../../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);
const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as {
  community: CommunitySnapshot;
  personal_by_identity_id: Record<string, PersonalSnapshot>;
};

const idVeteran = "0190c0de-0000-7000-8000-000000000001";
const idCreator = "0190c0de-0000-7000-8000-000000000006";

function profile(id: string): PersonalSnapshot {
  const value = fixture.personal_by_identity_id[id];
  if (value === undefined) throw new Error(`missing profile ${id}`);
  return structuredClone(value);
}

function textOf(ops: readonly ShareCardDrawOp[]): string {
  return ops
    .filter(
      (op): op is Extract<ShareCardDrawOp, { type: "text" }> =>
        op.type === "text",
    )
    .map((op) => op.text)
    .join("\n");
}

function fakeContext() {
  const texts: Array<{
    text: string;
    x: number;
    y: number;
    maxWidth?: number | undefined;
  }> = [];
  const rects: Array<{ x: number; y: number; width: number; height: number }> =
    [];
  const gradients: Array<{ stops: Array<{ offset: number; color: string }> }> =
    [];
  let grainDots = 0;
  let arcs = 0;
  let lines = 0;
  const ctx: Canvas2DLike = {
    fillStyle: "",
    strokeStyle: "",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    lineWidth: 1,
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {
      lines += 1;
    },
    arc() {
      arcs += 1;
    },
    fill() {},
    stroke() {},
    fillRect(x, y, width, height) {
      if (this.globalAlpha < 1) grainDots += 1;
      rects.push({ x, y, width, height });
    },
    fillText(text, x, y, maxWidth) {
      texts.push({ text, x, y, maxWidth });
    },
    createLinearGradient(): CanvasGradientLike {
      const gradient = {
        stops: [] as Array<{ offset: number; color: string }>,
        addColorStop(offset: number, color: string) {
          gradient.stops.push({ offset, color });
        },
      };
      gradients.push(gradient);
      return gradient;
    },
  };
  return {
    ctx,
    texts,
    rects,
    gradients,
    grainDots: () => grainDots,
    arcs: () => arcs,
    lines: () => lines,
  };
}

function fakeCanvas() {
  const fake = fakeContext();
  const canvas: CanvasLike = {
    width: 0,
    height: 0,
    getContext(contextId) {
      expect(contextId).toBe("2d");
      return fake.ctx;
    },
  };
  return { canvas, ...fake };
}

describe("canvas-card: размеры и safe area", () => {
  it("1080×1920 и поля ~12% сверху, ~25% снизу, ~6% по бокам", () => {
    expect(shareCardSize).toEqual({ width: 1080, height: 1920 });
    expect(shareCardMargins.topRatio).toBeCloseTo(0.12, 2);
    expect(shareCardMargins.bottomRatio).toBeCloseTo(0.25, 2);
    expect(shareCardMargins.sidesRatio).toBeCloseTo(0.06, 2);
    expect(shareCardSafeArea.left).toBe(65);
    expect(shareCardSafeArea.right).toBe(1015);
    expect(shareCardSafeArea.top).toBe(230);
    expect(shareCardSafeArea.bottom).toBe(1440);
  });

  it("вся содержательная раскладка «Наш год» внутри safe area", () => {
    const payload = buildOurYearPayload({ community: fixture.community });
    const ops = buildOurYearLayout(payload);
    const { left, right, top, bottom } = shareCardSafeArea;
    expect(ops[0]).toMatchObject({
      type: "gradientRect",
      x: 0,
      y: 0,
      width: 1080,
      height: 1920,
    });
    expect(ops.some((op) => op.type === "grain")).toBe(true);
    for (const op of ops) {
      if (
        op.type === "gradientRect" ||
        op.type === "grain" ||
        op.type === "line" ||
        op.type === "shapes" ||
        op.decorative === true
      ) {
        continue;
      }
      if (op.type === "rect") {
        expect(op.x).toBeGreaterThanOrEqual(left);
        expect(op.x + op.width).toBeLessThanOrEqual(right);
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y + op.height).toBeLessThanOrEqual(bottom);
      } else if (op.type === "text") {
        expect(op.x).toBeGreaterThanOrEqual(left);
        expect(op.x).toBeLessThanOrEqual(right);
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y).toBeLessThanOrEqual(bottom);
      }
    }
  });

  it("«Наш год» содержит всю утверждённую подробную афишу", () => {
    const payload = buildOurYearPayload({ community: fixture.community });
    const ops = buildOurYearLayout(payload);
    const text = textOf(ops);
    expect(text).toContain("СОЛЕГУФИКИ: РАСПАКОВКА 2026");
    expect(text).toContain("Наш год");
    expect(text).toContain("20");
    expect(text).toContain("сходок");
    expect(text).toContain("10 месяцев подряд");
    expect(text).toContain("с января по октябрь");
    expect(text).toContain("В феврале — 4");
    expect(text).toContain("15");
    expect(text).toContain("баров · 8–10 км");
    expect(text).toContain("93");
    expect(text).toContain("трека в двух");
    expect(text).toContain("24");
    expect(text).toContain("фильма");
    expect(text).toContain("60 089 ₽");
    expect(text).toContain("22 из 23 лотов продано");
    expect(text).toContain("донат 60 000 ₽ закрыт");
    expect(text).toContain("323 ставки");
    expect(text).toContain("В чате «Я не приду» × 36");
    expect(text).toContain("А всё-таки собрались!");
    expect(ops.some((op) => op.type === "shapes")).toBe(true);
    expect(text).not.toContain("Обещание");
    expect(text).not.toContain("2027");
    expect(text).not.toContain("Прийти на первую сходку");
  });

  it("«Наш год» меняет выбранную фразу из чата", () => {
    const payload = buildOurYearPayload({
      community: fixture.community,
      phraseId: "do_in_advance",
    });
    const text = textOf(buildOurYearLayout(payload));
    expect(text).toContain("В чате «Делай всё заранее» × 13");
    expect(text).toContain("Следующий год начнём пораньше.");
  });
});

describe("canvas-card: «Твой год»", () => {
  it("рисует портрет, реплику, плашку, аксессуары и 2–3 личные цифры", () => {
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idVeteran),
    });
    expect(payload).not.toBeNull();
    if (payload === null) return;
    const ops = buildMyYearLayout(payload);
    const text = textOf(ops);
    expect(text).toContain("СОЛЕГУФИКИ: РАСПАКОВКА 2026");
    expect(text).toContain("Книжный");
    expect(text).toContain("барон");
    expect(text).toContain("2 клуба · 2 маршрута");
    expect(text).toMatch(/Книги — от корки/u);
    expect(text).toContain(payload.facts[0]?.value ?? "");
    expect(ops.some((op) => op.type === "grain")).toBe(true);
    expect(ops.some((op) => op.type === "circle")).toBe(true);
    expect(ops.some((op) => op.type === "rect")).toBe(true);
    expect(ops.some((op) => op.type === "shapes")).toBe(true);
    const { left, right, top, bottom } = shareCardSafeArea;
    for (const op of ops) {
      if (
        op.type === "gradientRect" ||
        op.type === "grain" ||
        op.type === "line" ||
        op.type === "shapes" ||
        op.decorative === true
      ) {
        continue;
      }
      if (op.type === "circle") {
        expect(op.x).toBeGreaterThanOrEqual(left);
        expect(op.x).toBeLessThanOrEqual(right);
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y).toBeLessThanOrEqual(bottom);
      } else if (op.type === "rect") {
        expect(op.x).toBeGreaterThanOrEqual(left);
        expect(op.x + op.width).toBeLessThanOrEqual(right);
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y + op.height).toBeLessThanOrEqual(bottom);
      } else if (op.type === "text") {
        expect(op.y).toBeGreaterThanOrEqual(top);
        expect(op.y).toBeLessThanOrEqual(bottom);
      }
    }
  });

  it("переключатель портрета меняет название, реплику, плашку и аксессуары, не меняя цифры", () => {
    const personal = profile(idVeteran);
    const first = buildMyYearPayload({
      community: fixture.community,
      personal,
      portraitIndex: 0,
    });
    const second = buildMyYearPayload({
      community: fixture.community,
      personal,
      portraitIndex: 1,
    });
    if (first === null || second === null) throw new Error("no payload");
    const opsFirst = buildMyYearLayout(first);
    const opsSecond = buildMyYearLayout(second);
    const factsText = (payload: typeof first): string =>
      payload.facts
        .flatMap((fact) => [fact.value, fact.unit1, fact.unit2])
        .join("|");
    const textFirst = textOf(opsFirst);
    const textSecond = textOf(opsSecond);
    expect(textFirst).toContain("Книжный");
    expect(textSecond).toContain("Муринский");
    expect(textFirst).not.toBe(textSecond);
    expect(factsText(first)).toBe(factsText(second));
    expect(JSON.stringify(opsFirst)).not.toBe(JSON.stringify(opsSecond));
  });

  it("allowlist приватности: ноль сумм, выручки, напарников и чужих имён", () => {
    for (const id of [idVeteran, idCreator]) {
      const payload = buildMyYearPayload({
        community: fixture.community,
        personal: profile(id),
      });
      if (payload === null) throw new Error("no payload");
      const serialized = JSON.stringify(buildMyYearLayout(payload));
      const text = textOf(buildMyYearLayout(payload));
      for (const forbidden of [
        "₽",
        "Алиса",
        "Анна",
        "Кира",
        "Саша",
        "@",
        "0 сходок",
        "Обещание",
        "2027",
        "Безмолвный пациент",
      ]) {
        expect(serialized, `${id}:${forbidden}`).not.toContain(forbidden);
        expect(text, `${id}:${forbidden}`).not.toContain(forbidden);
      }
      expect(serialized).not.toMatch(/\d[\d\s\u00a0]*\s*(?:₽|руб)/iu);
    }
  });

  it("креатор без ставок показывает количественные метрики без sold_revenue_rub", () => {
    const payload = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idCreator),
    });
    if (payload === null) throw new Error("no payload");
    const text = textOf(buildMyYearLayout(payload));
    expect(text).toContain("Золотые");
    expect(text).toContain("руки");
    const serialized = JSON.stringify(payload);
    expect(serialized).not.toContain("sold_revenue_rub");
    expect(serialized).not.toMatch(/\d[\d\s\u00a0]*\s*₽/u);
    expect(text).not.toContain("₽");
  });

  it("все 5 типов шляп ниже заголовка, один глаз в монокле, всё внутри safe area", () => {
    const base = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idVeteran),
    });
    if (base === null) throw new Error("no payload");
    const hatVariants = [
      ["beret", "берет"],
      ["hat", "цилиндр"],
      ["witch", "колпак"],
      ["cap", "шапка"],
      ["phones", "наушники"],
    ] as const;
    const { left, right, top, bottom } = shareCardSafeArea;
    for (const [hat, hatText] of hatVariants) {
      const payload = structuredClone(base);
      payload.portrait = {
        ...payload.portrait,
        code: "custom_test_hat",
        source: "override",
        title: "Книжный барон",
        subtitle: "Книги — от корки до корки",
        tag: "2 клуба · 2 маршрута",
        hat: hatText,
        props: [],
        palette: "community",
        accent_slug: "community",
      };
      expect(portraitSkinOf(payload.portrait).hat).toBe(hat);
      const ops = buildMyYearLayout(payload);
      const [titleA, titleB] = portraitTitleLines(payload.portrait.title);
      const titleOps = ops.filter(
        (op) =>
          op.type === "text" && (op.text === titleA || op.text === titleB),
      );
      expect(titleOps.length).toBeGreaterThan(0);
      const titleBottom = Math.max(
        ...titleOps.map((op) => (op.type === "text" ? op.y + op.size : 0)),
      );
      const hats = hatOps(
        hat,
        myYearMascot.x,
        myYearMascot.y,
        myYearMascot.hatScale,
      );
      expect(hats.length).toBeGreaterThan(0);
      const hatOp = hats[0];
      expect(hatOp?.type).toBe("shapes");
      if (hatOp?.type !== "shapes") throw new Error("hat is not shapes");
      const serialized = JSON.stringify(ops);
      for (const shape of hatOp.shapes) {
        expect(serialized).toContain(JSON.stringify(shape));
      }
      // Верх шляп (самая высокая точка — около 103 локальных единиц) ниже
      // заголовка с зазором не меньше 16 px.
      const hatTop = myYearMascot.y - 110 * myYearMascot.hatScale;
      expect(hatTop).toBeGreaterThanOrEqual(titleBottom + 16);

      const mascotShapes = ops.filter(
        (op): op is Extract<ShareCardDrawOp, { type: "shapes" }> =>
          op.type === "shapes",
      );
      expect(mascotShapes).toHaveLength(1);
      const pupils = mascotShapes[0]!.shapes.filter(
        (shape) => shape.kind === "circle" && shape.fill === "#548ad3",
      );
      expect(pupils).toHaveLength(1);
      expect(pupils[0]).toMatchObject({
        kind: "circle",
        cx: 0,
        cy: 0,
        r: 15.2,
      });

      for (const op of ops) {
        if (
          op.type === "gradientRect" ||
          op.type === "grain" ||
          op.type === "shapes"
        ) {
          continue;
        }
        if (op.type === "line") {
          expect(Math.min(op.x1, op.x2)).toBeGreaterThanOrEqual(left);
          expect(Math.max(op.x1, op.x2)).toBeLessThanOrEqual(right);
          expect(Math.min(op.y1, op.y2)).toBeGreaterThanOrEqual(top);
          expect(Math.max(op.y1, op.y2)).toBeLessThanOrEqual(bottom);
        } else if (op.type === "rect") {
          expect(op.x).toBeGreaterThanOrEqual(left);
          expect(op.x + op.width).toBeLessThanOrEqual(right);
          expect(op.y).toBeGreaterThanOrEqual(top);
          expect(op.y + op.height).toBeLessThanOrEqual(bottom);
        } else if (op.type === "circle") {
          const margin = (op.lineWidth ?? 0) / 2;
          expect(op.x - op.radius - margin).toBeGreaterThanOrEqual(left);
          expect(op.x + op.radius + margin).toBeLessThanOrEqual(right);
          expect(op.y - op.radius - margin).toBeGreaterThanOrEqual(top);
          expect(op.y + op.radius + margin).toBeLessThanOrEqual(bottom);
        } else if (op.type === "text") {
          const halfWidth = op.maxWidth / 2;
          const textLeft = op.align === "center" ? op.x - halfWidth : op.x;
          const textRight =
            op.align === "center" ? op.x + halfWidth : op.x + op.maxWidth;
          expect(textLeft).toBeGreaterThanOrEqual(left);
          expect(textRight).toBeLessThanOrEqual(right);
          expect(op.y - op.size * 0.8).toBeGreaterThanOrEqual(top);
          expect(op.y + op.size * 0.25).toBeLessThanOrEqual(bottom);
        }
      }
    }
  });
});

describe("canvas-card: отрисовка напрямую на 2D canvas", () => {
  it("рисует «Наш год» и «Твой год» на контексте 1080×1920 с процедурным зерном", () => {
    const our = fakeCanvas();
    const ourPayload = buildOurYearPayload({ community: fixture.community });
    expect(renderOurYearToCanvas(our.canvas, ourPayload)).toBe(true);
    expect(our.canvas.width).toBe(1080);
    expect(our.canvas.height).toBe(1920);
    expect(our.gradients.length).toBeGreaterThan(0);
    expect(our.gradients[0]?.stops.length).toBeGreaterThan(1);
    expect(our.grainDots()).toBeGreaterThan(1000);
    expect(our.texts.some((entry) => entry.text === "Наш год")).toBe(true);
    expect(our.texts.some((entry) => entry.text === "60 089 ₽")).toBe(true);
    expect(our.rects.length).toBeGreaterThan(10);

    const my = fakeCanvas();
    const myPayload = buildMyYearPayload({
      community: fixture.community,
      personal: profile(idVeteran),
    });
    if (myPayload === null) throw new Error("no payload");
    expect(renderMyYearToCanvas(my.canvas, myPayload)).toBe(true);
    expect(my.canvas.width).toBe(1080);
    expect(my.canvas.height).toBe(1920);
    expect(my.grainDots()).toBeGreaterThan(1000);
    expect(my.texts.some((entry) => entry.text === "Книжный")).toBe(true);
    expect(my.arcs()).toBeGreaterThan(5);
    expect(my.lines()).toBeGreaterThan(0);

    const direct = fakeContext();
    drawShareCardOps(direct.ctx, buildOurYearLayout(ourPayload));
    expect(direct.texts.length).toBe(our.texts.length);

    const nullCanvas: CanvasLike = {
      width: 0,
      height: 0,
      getContext: () => null,
    };
    expect(renderOurYearToCanvas(nullCanvas, ourPayload)).toBe(false);
  });

  it("исходники canvas-card и share-card-ui не используют blob: URL и SVG→Image", () => {
    const canvasSource = readFileSync(
      fileURLToPath(new URL("./canvas-card.ts", import.meta.url)),
      "utf8",
    );
    const uiSource = readFileSync(
      fileURLToPath(new URL("./share-card-ui.ts", import.meta.url)),
      "utf8",
    );
    for (const source of [canvasSource, uiSource]) {
      expect(source).not.toContain("blob:");
      expect(source).not.toContain("createObjectURL");
      expect(source).not.toContain("new Image");
      expect(source).not.toContain("sendPhoto");
      expect(source).not.toContain("HUB_BOT_TOKEN");
      expect(source).not.toContain("api.telegram.org");
    }
    expect(canvasSource).not.toContain("XMLSerializer");
    expect(canvasSource).not.toContain("data:image/svg+xml");
  });
});
