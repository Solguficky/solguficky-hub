import {
  gufenFigureShapes,
  hatShapes,
  type Shape,
  withTransform,
} from "./mascot.js";
import { pluralizeFact } from "./plural.js";
import {
  portraitPalette,
  portraitSkinOf,
  portraitTitleLines,
} from "./portrait-catalog.js";
import type { MyYearPayload, OurYearPayload } from "./share-card.js";

// Прямая отрисовка двух карточек 9:16 на 2D <canvas> 1080×1920 (PER-978/983):
// без SVG→Image, без временных URL-объектов и без tainted canvas в Safari/iOS
// WebView; бумажная фактура рисуется процедурно, векторные примитивы Гуфена
// общие с SVG (mascot.ts) и рисуются через Path2D. Раскладка — чистые операции
// над контекстом (его подменяют в unit-тестах).
export const shareCardSize = { width: 1080, height: 1920 } as const;

export const shareCardMargins = {
  topRatio: 0.12,
  bottomRatio: 0.25,
  sidesRatio: 0.06,
} as const;

export const shareCardSafeArea = {
  left: Math.round(shareCardSize.width * shareCardMargins.sidesRatio),
  right:
    shareCardSize.width -
    Math.round(shareCardSize.width * shareCardMargins.sidesRatio),
  top: Math.round(shareCardSize.height * shareCardMargins.topRatio),
  bottom:
    shareCardSize.height -
    Math.round(shareCardSize.height * shareCardMargins.bottomRatio),
} as const;

const INK = "#142e57";
const RED = "#e83b25";
const GOLD = "#ffc947";
const PAPER = "#fff2d6";
const SKY = "#9fcde9";

export type CanvasStop = { offset: number; color: string };
export type CanvasFont = "serif" | "sans";

export type CanvasGradientLike = {
  addColorStop(offset: number, color: string): void;
};

export type Canvas2DLike = {
  fillStyle: string | CanvasGradientLike;
  strokeStyle: string | CanvasGradientLike;
  font: string;
  textAlign: "left" | "center" | "right";
  textBaseline: "alphabetic" | "top" | "middle" | "bottom";
  globalAlpha: number;
  lineWidth: number;
  save(): void;
  restore(): void;
  translate?(x: number, y: number): void;
  rotate?(angle: number): void;
  scale?(x: number, y: number): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(path?: unknown): void;
  stroke(path?: unknown): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
  measureText?(text: string): { width: number };
  createLinearGradient(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
  ): CanvasGradientLike;
  roundRect?(
    x: number,
    y: number,
    width: number,
    height: number,
    radii: number | number[],
  ): void;
};

export type CanvasLike = {
  width: number;
  height: number;
  getContext(contextId: "2d"): Canvas2DLike | null;
};

export type ShareCardDrawOp =
  | {
      type: "gradientRect";
      x: number;
      y: number;
      width: number;
      height: number;
      stops: readonly CanvasStop[];
    }
  | {
      type: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      radius?: number;
      stroke?: string;
      lineWidth?: number;
      decorative?: boolean;
    }
  | {
      type: "circle";
      x: number;
      y: number;
      radius: number;
      color: string;
      stroke?: string;
      lineWidth?: number;
      decorative?: boolean;
    }
  | {
      type: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      lineWidth: number;
      decorative?: boolean;
    }
  | {
      type: "text";
      text: string;
      x: number;
      y: number;
      size: number;
      font: CanvasFont;
      weight: number;
      color: string;
      align: "left" | "center" | "right";
      maxWidth: number;
      decorative?: boolean;
    }
  | { type: "grain"; seed: number; count: number; opacity: number }
  | { type: "shapes"; shapes: readonly Shape[]; decorative?: boolean };

function fontOf(weight: number, size: number, font: CanvasFont): string {
  return `${weight} ${size}px ${font === "serif" ? "Georgia, serif" : "Arial, sans-serif"}`;
}

function measureWidth(
  ctx: Canvas2DLike | undefined,
  text: string,
  size: number,
  font: CanvasFont,
  weight: number,
): number {
  if (ctx !== undefined && typeof ctx.measureText === "function") {
    try {
      ctx.save();
      ctx.font = fontOf(weight, size, font);
      const width = ctx.measureText(text).width;
      ctx.restore();
      if (Number.isFinite(width) && width > 0) return width;
    } catch {
      // Ниже — оценка ширины, если контекст не умеет measureText.
    }
  }
  return Array.from(text).length * size * (font === "serif" ? 0.56 : 0.6);
}

function wrapByWidth(
  ctx: Canvas2DLike | undefined,
  text: string,
  maxWidth: number,
  size: number,
  font: CanvasFont,
  weight: number,
  maxLines: number,
): string[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  if (words.length === 0) return [];
  const rows: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (
      current !== "" &&
      measureWidth(ctx, candidate, size, font, weight) > maxWidth
    ) {
      rows.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current !== "") rows.push(current);
  if (rows.length > maxLines) {
    const head = rows.slice(0, maxLines - 1);
    const rest = rows.slice(maxLines - 1).join(" ");
    head.push(rest);
    return head;
  }
  return rows;
}

function applyTransforms(ctx: Canvas2DLike, shape: Shape): void {
  const transforms = shape.transforms;
  if (transforms === undefined) return;
  for (const transform of transforms) {
    if (transform.tx !== undefined || transform.ty !== undefined) {
      ctx.translate?.(transform.tx ?? 0, transform.ty ?? 0);
    }
    if (transform.rotate !== undefined) {
      ctx.rotate?.((transform.rotate * Math.PI) / 180);
    }
    if (transform.scale !== undefined) {
      ctx.scale?.(transform.scale, transform.scale);
    }
  }
}

function drawShape(ctx: Canvas2DLike, shape: Shape): void {
  ctx.save();
  applyTransforms(ctx, shape);
  if (shape.kind === "path") {
    const Path2DCtor = (
      globalThis as unknown as { Path2D?: new (d: string) => unknown }
    ).Path2D;
    if (typeof Path2DCtor === "function") {
      const path2d = new Path2DCtor(shape.d);
      if (shape.fill !== "none" && shape.fill !== "") {
        ctx.fillStyle = shape.fill;
        ctx.fill(path2d);
      }
      if (shape.stroke !== undefined && shape.stroke !== "") {
        ctx.strokeStyle = shape.stroke;
        ctx.lineWidth = shape.strokeWidth ?? 2;
        ctx.stroke(path2d);
      }
    }
  } else if (shape.kind === "circle" || shape.kind === "ellipse") {
    const rx = shape.kind === "circle" ? shape.r : shape.rx;
    const ry = shape.kind === "circle" ? shape.r : shape.ry;
    ctx.beginPath();
    ctx.save();
    if (rx !== ry) ctx.scale?.(1, ry / rx);
    ctx.arc(shape.cx, shape.cy, rx, 0, Math.PI * 2);
    ctx.restore();
    if (shape.fill !== "none") {
      ctx.fillStyle = shape.fill;
      ctx.fill();
    }
    if (shape.stroke !== undefined && shape.stroke !== "") {
      ctx.strokeStyle = shape.stroke;
      ctx.lineWidth = shape.strokeWidth ?? 2;
      ctx.stroke();
    }
  } else if (shape.kind === "rect") {
    const radius = shape.radius ?? 0;
    if (radius > 0 && typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(shape.x, shape.y, shape.width, shape.height, radius);
      if (shape.fill !== "none") {
        ctx.fillStyle = shape.fill;
        ctx.fill();
      }
      if (shape.stroke !== undefined && shape.stroke !== "") {
        ctx.strokeStyle = shape.stroke;
        ctx.lineWidth = shape.strokeWidth ?? 2;
        ctx.stroke();
      }
    } else {
      if (shape.fill !== "none") {
        ctx.fillStyle = shape.fill;
        ctx.fillRect(shape.x, shape.y, shape.width, shape.height);
      }
      if (shape.stroke !== undefined && shape.stroke !== "") {
        ctx.strokeStyle = shape.stroke;
        ctx.lineWidth = shape.strokeWidth ?? 2;
        ctx.beginPath();
        ctx.moveTo(shape.x, shape.y);
        ctx.lineTo(shape.x + shape.width, shape.y);
        ctx.lineTo(shape.x + shape.width, shape.y + shape.height);
        ctx.lineTo(shape.x, shape.y + shape.height);
        ctx.closePath();
        ctx.stroke();
      }
    }
  } else if (shape.kind === "line") {
    ctx.strokeStyle = shape.stroke;
    ctx.lineWidth = shape.strokeWidth ?? 1;
    ctx.beginPath();
    ctx.moveTo(shape.x1, shape.y1);
    ctx.lineTo(shape.x2, shape.y2);
    ctx.stroke();
  } else {
    ctx.fillStyle = shape.fill;
    ctx.font = fontOf(
      shape.klass === "pen" ? 400 : 700,
      shape.size,
      shape.klass === "print" ? "serif" : "sans",
    );
    ctx.textAlign =
      shape.anchor === "middle"
        ? "center"
        : shape.anchor === "end"
          ? "right"
          : "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(shape.text, shape.x, shape.y);
  }
  ctx.restore();
}

function drawOp(ctx: Canvas2DLike, op: ShareCardDrawOp): void {
  if (op.type === "gradientRect") {
    const gradient = ctx.createLinearGradient(
      op.x,
      op.y,
      op.x + op.width * 0.3,
      op.y + op.height,
    );
    for (const stop of op.stops) gradient.addColorStop(stop.offset, stop.color);
    ctx.save();
    ctx.fillStyle = gradient;
    ctx.fillRect(op.x, op.y, op.width, op.height);
    ctx.restore();
    return;
  }
  if (op.type === "grain") {
    ctx.save();
    ctx.globalAlpha = op.opacity;
    let seed = op.seed >>> 0;
    const next = (): number => {
      seed = (seed + 0x6d2b79f5) >>> 0;
      let value = seed;
      value = Math.imul(value ^ (value >>> 15), value | 1);
      value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
      return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
    };
    for (let index = 0; index < op.count; index++) {
      const x = next() * shareCardSize.width;
      const y = next() * shareCardSize.height;
      const size = 1 + Math.floor(next() * 2);
      ctx.fillStyle = index % 3 === 0 ? "#142e57" : "#fff8e7";
      ctx.fillRect(x, y, size, size);
    }
    ctx.restore();
    return;
  }
  if (op.type === "shapes") {
    for (const shape of op.shapes) drawShape(ctx, shape);
    return;
  }
  if (op.type === "rect") {
    ctx.save();
    const radius = op.radius ?? 0;
    if (radius > 0 && typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(op.x, op.y, op.width, op.height, radius);
      if (op.color !== "none") {
        ctx.fillStyle = op.color;
        ctx.fill();
      }
      if (op.stroke !== undefined) {
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = op.lineWidth ?? 2;
        ctx.stroke();
      }
    } else {
      if (op.color !== "none") {
        ctx.fillStyle = op.color;
        ctx.fillRect(op.x, op.y, op.width, op.height);
      }
      if (op.stroke !== undefined) {
        ctx.strokeStyle = op.stroke;
        ctx.lineWidth = op.lineWidth ?? 2;
        ctx.beginPath();
        ctx.moveTo(op.x, op.y);
        ctx.lineTo(op.x + op.width, op.y);
        ctx.lineTo(op.x + op.width, op.y + op.height);
        ctx.lineTo(op.x, op.y + op.height);
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
    return;
  }
  if (op.type === "circle") {
    ctx.save();
    ctx.beginPath();
    ctx.arc(op.x, op.y, op.radius, 0, Math.PI * 2);
    if (op.color !== "none") {
      ctx.fillStyle = op.color;
      ctx.fill();
    }
    if (op.stroke !== undefined) {
      ctx.strokeStyle = op.stroke;
      ctx.lineWidth = op.lineWidth ?? 3;
      ctx.stroke();
    }
    ctx.restore();
    return;
  }
  if (op.type === "line") {
    ctx.save();
    ctx.strokeStyle = op.color;
    ctx.lineWidth = op.lineWidth;
    ctx.beginPath();
    ctx.moveTo(op.x1, op.y1);
    ctx.lineTo(op.x2, op.y2);
    ctx.stroke();
    ctx.restore();
    return;
  }
  ctx.save();
  ctx.fillStyle = op.color;
  ctx.font = fontOf(op.weight, op.size, op.font);
  ctx.textAlign = op.align;
  ctx.textBaseline = "alphabetic";
  ctx.fillText(op.text, op.x, op.y, op.maxWidth);
  ctx.restore();
}

export function drawShareCardOps(
  ctx: Canvas2DLike,
  ops: readonly ShareCardDrawOp[],
): void {
  ctx.save();
  for (const op of ops) drawOp(ctx, op);
  ctx.restore();
}

function baseBackground(
  stops: readonly CanvasStop[],
  seed: number,
): ShareCardDrawOp[] {
  return [
    {
      type: "gradientRect",
      x: 0,
      y: 0,
      width: shareCardSize.width,
      height: shareCardSize.height,
      stops,
    },
    { type: "grain", seed, count: 1600, opacity: 0.08 },
  ];
}

const monthLetters = "ЯФМАМИИАСОНД";

function formatRub(value: number): string {
  return `${value.toLocaleString("ru-RU").replace(/\u00a0/g, " ")} ₽`;
}

function decorativeFrame(ops: ShareCardDrawOp[]): void {
  // Декоративная рамка вне смыслового блока и заполнение полей лучами,
  // орнаментом и звёздами (PER-983 #11).
  const frame = { x: 30, y: 178, width: 1020, height: 1260 } as const;
  ops.push(
    {
      type: "rect",
      x: frame.x,
      y: frame.y,
      width: frame.width,
      height: frame.height,
      color: "none",
      radius: 24,
      stroke: INK,
      lineWidth: 6,
      decorative: true,
    },
    {
      type: "rect",
      x: frame.x + 12,
      y: frame.y + 12,
      width: frame.width - 24,
      height: frame.height - 24,
      color: "none",
      radius: 18,
      stroke: INK,
      lineWidth: 2,
      decorative: true,
    },
  );
  const cx = shareCardSize.width / 2;
  const cy = shareCardSize.height / 2;
  for (let index = 0; index < 32; index++) {
    const angle = (index / 32) * Math.PI * 2;
    const inner = index % 2 === 0 ? 0.9 : 0.955;
    const outer = 0.995;
    ops.push({
      type: "line",
      x1: cx + Math.cos(angle) * cx * inner,
      y1: cy + Math.sin(angle) * cy * inner,
      x2: cx + Math.cos(angle) * cx * outer,
      y2: cy + Math.sin(angle) * cy * outer,
      color: index % 2 === 0 ? INK : RED,
      lineWidth: 4,
      decorative: true,
    });
  }
  // Орнамент в углах полей.
  for (const [x, y] of [
    [95, 130],
    [985, 130],
    [95, 1620],
    [985, 1620],
  ] as const) {
    ops.push(
      {
        type: "circle",
        x,
        y,
        radius: 14,
        color: GOLD,
        stroke: INK,
        lineWidth: 3,
        decorative: true,
      },
      {
        type: "circle",
        x,
        y,
        radius: 5,
        color: INK,
        decorative: true,
      },
    );
  }
  for (let x = 150; x <= 930; x += 60) {
    ops.push({
      type: "line",
      x1: x,
      y1: 1562,
      x2: x + 18,
      y2: 1590,
      color: INK,
      lineWidth: 4,
      decorative: true,
    });
    ops.push({
      type: "line",
      x1: x + 18,
      y1: 1590,
      x2: x + 36,
      y2: 1562,
      color: INK,
      lineWidth: 4,
      decorative: true,
    });
  }
}

function miniGufenHeaderOps(centerX: number, centerY: number): ShareCardDrawOp {
  const shapes = withTransform(
    gufenFigureShapes({ hatKey: "cap", mode: "greet" }),
    { tx: centerX, ty: centerY, scale: 0.5 },
  );
  return { type: "shapes", shapes };
}

function factIconOps(index: number, x: number, y: number): ShareCardDrawOp[] {
  const ops: ShareCardDrawOp[] = [];
  if (index === 0) {
    // Маршрут: ломаная с точками.
    ops.push(
      {
        type: "line",
        x1: x - 20,
        y1: y + 8,
        x2: x - 6,
        y2: y - 6,
        color: INK,
        lineWidth: 4,
      },
      {
        type: "line",
        x1: x - 6,
        y1: y - 6,
        x2: x + 6,
        y2: y + 4,
        color: INK,
        lineWidth: 4,
      },
      {
        type: "line",
        x1: x + 6,
        y1: y + 4,
        x2: x + 20,
        y2: y - 8,
        color: INK,
        lineWidth: 4,
      },
      { type: "circle", x: x - 20, y: y + 8, radius: 5, color: RED },
      { type: "circle", x: x + 20, y: y - 8, radius: 5, color: RED },
    );
  } else if (index === 1) {
    // Пластинка.
    ops.push(
      {
        type: "circle",
        x,
        y,
        radius: 18,
        color: INK,
        stroke: INK,
        lineWidth: 3,
      },
      {
        type: "circle",
        x,
        y,
        radius: 10,
        color: "none",
        stroke: PAPER,
        lineWidth: 2,
      },
      { type: "circle", x, y, radius: 4, color: GOLD },
    );
  } else {
    // Катушка киноплёнки.
    ops.push(
      {
        type: "circle",
        x,
        y,
        radius: 18,
        color: INK,
        stroke: INK,
        lineWidth: 3,
      },
      { type: "circle", x, y, radius: 8, color: PAPER },
      { type: "circle", x: x - 9, y: y - 5, radius: 3, color: PAPER },
      { type: "circle", x: x + 9, y: y - 5, radius: 3, color: PAPER },
      { type: "circle", x, y: y + 10, radius: 3, color: PAPER },
    );
  }
  return ops;
}

export function buildOurYearLayout(
  payload: OurYearPayload,
  ctx?: Canvas2DLike,
): ShareCardDrawOp[] {
  const { left, right, top, bottom } = shareCardSafeArea;
  const width = right - left;
  const center = shareCardSize.width / 2;
  const ops: ShareCardDrawOp[] = baseBackground(
    [
      { offset: 0, color: "#fff5a9" },
      { offset: 0.5, color: "#ffac7b" },
      { offset: 1, color: "#fa7452" },
    ],
    2026,
  );
  decorativeFrame(ops);
  ops.push(
    {
      type: "text",
      text: payload.communityTitle.toUpperCase(),
      x: left + 24,
      y: top + 32,
      size: 28,
      font: "sans",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: width - 200,
    },
    {
      type: "line",
      x1: left + 24,
      y1: top + 82,
      x2: right - 24,
      y2: top + 82,
      color: INK,
      lineWidth: 3,
    },
    miniGufenHeaderOps(966, top + 54),
    {
      type: "text",
      text: "Наш год",
      x: left + 24,
      y: top + 172,
      size: 92,
      font: "serif",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: width - 48,
    },
  );

  // Число и слово на общей baseline, слово — сразу после измеренного «20».
  const numberText = String(payload.meetupsTotal);
  const numberX = left + 24;
  const numberBaseline = top + 332;
  const numberSize = 150;
  const numberWidth = measureWidth(ctx, numberText, numberSize, "serif", 700);
  ops.push(
    {
      type: "text",
      text: numberText,
      x: numberX,
      y: numberBaseline,
      size: numberSize,
      font: "serif",
      weight: 700,
      color: RED,
      align: "left",
      maxWidth: 420,
    },
    {
      type: "text",
      text: "сходок",
      x: numberX + numberWidth + 20,
      y: numberBaseline,
      size: 52,
      font: "sans",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: width - numberWidth - 70,
    },
  );

  const panelX = left + 24;
  const panelY = top + 370;
  const panelW = width - 48;
  const panelH = 262;
  ops.push(
    {
      type: "rect",
      x: panelX,
      y: panelY + 6,
      width: panelW,
      height: panelH,
      color: INK,
      radius: 18,
    },
    {
      type: "rect",
      x: panelX,
      y: panelY,
      width: panelW,
      height: panelH,
      color: PAPER,
      radius: 18,
      stroke: INK,
      lineWidth: 5,
    },
    {
      type: "text",
      text: `${payload.consecutiveMonths} месяцев подряд`,
      x: panelX + 24,
      y: panelY + 46,
      size: 34,
      font: "sans",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: 430,
    },
    {
      type: "text",
      text: "с января по октябрь",
      x: panelX + 24,
      y: panelY + 82,
      size: 28,
      font: "sans",
      weight: 400,
      color: INK,
      align: "left",
      maxWidth: 430,
    },
    {
      type: "rect",
      x: panelX + panelW - 250,
      y: panelY + 18,
      width: 230,
      height: 52,
      color: INK,
      radius: 10,
    },
    {
      type: "text",
      text: payload.peakMonthLine,
      x: panelX + panelW - 135,
      y: panelY + 54,
      size: 25,
      font: "sans",
      weight: 700,
      color: PAPER,
      align: "center",
      maxWidth: 208,
    },
  );
  const chartX = panelX + 28;
  const chartStep = (panelW - 56) / 12;
  const baseline = panelY + panelH - 28;
  payload.months.forEach((entry, index) => {
    const x = chartX + (index + 0.5) * chartStep;
    ops.push({
      type: "text",
      text: monthLetters[index] ?? "",
      x,
      y: baseline,
      size: 22,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: chartStep - 2,
    });
    if (entry.count <= 0) {
      ops.push({
        type: "line",
        x1: x - 13,
        y1: baseline - 32,
        x2: x + 13,
        y2: baseline - 32,
        color: "#bbb19e",
        lineWidth: 5,
      });
      return;
    }
    for (let bar = 0; bar < entry.count; bar++) {
      ops.push({
        type: "rect",
        x: x - 15,
        y: baseline - 58 - bar * 21,
        width: 30,
        height: 15,
        color: index === 1 ? RED : INK,
        radius: 4,
      });
    }
  });

  const facts = [
    [
      `${payload.barsTotal}`,
      `баров · ${Math.ceil(payload.distanceKmMin)}–${Math.floor(payload.distanceKmMax)} км`,
      "в маршрутах",
    ],
    [`${payload.tracksTotal}`, "трека в двух", "плейлистах"],
    [`${payload.filmsTotal}`, "фильма", "в заявках"],
  ] as const;
  const factsY = panelY + panelH + 24;
  const cardH = 196;
  const cardW = (panelW - 28) / 3;
  facts.forEach(([value, unit1, unit2], index) => {
    const x = panelX + index * (cardW + 14);
    ops.push(
      {
        type: "rect",
        x,
        y: factsY + 6,
        width: cardW,
        height: cardH,
        color: INK,
        radius: 16,
      },
      {
        type: "rect",
        x,
        y: factsY,
        width: cardW,
        height: cardH,
        color: index === 0 ? GOLD : index === 1 ? SKY : "#9ee5d5",
        radius: 16,
        stroke: INK,
        lineWidth: 4,
      },
      ...factIconOps(index, x + cardW / 2, factsY + 34),
      {
        type: "text",
        text: value,
        x: x + cardW / 2,
        y: factsY + 126,
        size: 80,
        font: "serif",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: cardW - 20,
      },
      {
        type: "text",
        text: unit1,
        x: x + cardW / 2,
        y: factsY + 160,
        size: 26,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: cardW - 20,
      },
      {
        type: "text",
        text: unit2,
        x: x + cardW / 2,
        y: factsY + 186,
        size: 26,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: cardW - 20,
      },
    );
  });

  const auctionY = factsY + cardH + 24;
  const auctionH = 150;
  ops.push(
    {
      type: "rect",
      x: panelX,
      y: auctionY,
      width: panelW,
      height: auctionH,
      color: INK,
      radius: 16,
    },
    {
      type: "text",
      text: "Аукцион",
      x: panelX + 24,
      y: auctionY + 40,
      size: 28,
      font: "sans",
      weight: 700,
      color: GOLD,
      align: "left",
      maxWidth: 260,
    },
    {
      type: "text",
      text: payload.auctionRevenue,
      x: panelX + 24,
      y: auctionY + 110,
      size: 58,
      font: "serif",
      weight: 700,
      color: PAPER,
      align: "left",
      maxWidth: 460,
    },
    {
      type: "line",
      x1: panelX + 500,
      y1: auctionY + 22,
      x2: panelX + 500,
      y2: auctionY + 128,
      color: "#7f94ad",
      lineWidth: 3,
    },
    {
      type: "text",
      text: `${payload.lotsSold} из ${payload.lotsTotal} лотов продано`,
      x: panelX + 520,
      y: auctionY + 48,
      size: 26,
      font: "sans",
      weight: 700,
      color: PAPER,
      align: "left",
      maxWidth: panelW - 540,
    },
    {
      type: "text",
      text: `${payload.bidsTotal} ${pluralizeFact(payload.bidsTotal, "ставка", "ставки", "ставок")}`,
      x: panelX + 520,
      y: auctionY + 84,
      size: 26,
      font: "sans",
      weight: 400,
      color: PAPER,
      align: "left",
      maxWidth: panelW - 540,
    },
    {
      type: "text",
      text: `${payload.donationGoalReached ? "донат" : "цель"} ${formatRub(payload.donationGoalRub)} ${payload.donationGoalReached ? "закрыт" : ""}`.trim(),
      x: panelX + 520,
      y: auctionY + 120,
      size: 24,
      font: "sans",
      weight: 700,
      color: GOLD,
      align: "left",
      maxWidth: panelW - 540,
    },
  );

  const phraseY = auctionY + auctionH + 22;
  ops.push(
    {
      type: "rect",
      x: panelX + 20,
      y: phraseY + 6,
      width: panelW - 40,
      height: 72,
      color: INK,
      radius: 14,
    },
    {
      type: "rect",
      x: panelX + 20,
      y: phraseY,
      width: panelW - 40,
      height: 72,
      color: GOLD,
      radius: 14,
      stroke: INK,
      lineWidth: 4,
    },
    {
      type: "text",
      text: `В чате ${payload.phrase.label} × ${payload.phrase.count}`,
      x: center,
      y: phraseY + 46,
      size: 34,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: panelW - 90,
    },
    {
      type: "text",
      text: payload.phrase.reply,
      x: center,
      y: phraseY + 114,
      size: 32,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: panelW,
    },
  );
  // Последняя строка не должна пересекать нижнюю границу safe area.
  void bottom;
  return ops;
}

export const myYearMascot = {
  x: shareCardSize.width / 2,
  y: shareCardSafeArea.top + 560,
  radius: 120,
  hatScale: 1.75,
} as const;

export function hatOps(
  hat: string,
  x: number,
  y: number,
  scale = 1,
): ShareCardDrawOp[] {
  return [
    {
      type: "shapes",
      shapes: withTransform(hatShapes(hat), { tx: x, ty: y, scale }),
    },
  ];
}

export function buildMyYearLayout(
  payload: MyYearPayload,
  ctx?: Canvas2DLike,
): ShareCardDrawOp[] {
  const { left, right, top, bottom } = shareCardSafeArea;
  const width = right - left;
  const center = shareCardSize.width / 2;
  const portrait = payload.portrait;
  const skin = portraitSkinOf(portrait);
  const [c1, c2, c3] = portraitPalette(portrait);
  const [titleA, titleB] = portraitTitleLines(portrait.title);
  const ops: ShareCardDrawOp[] = baseBackground(
    [
      { offset: 0, color: c1 },
      { offset: 0.55, color: c2 },
      { offset: 1, color: c3 },
    ],
    978,
  );
  ops.push(
    {
      type: "rect",
      x: left,
      y: top,
      width,
      height: bottom - top,
      color: "none",
      radius: 10,
      stroke: INK,
      lineWidth: 5,
    },
    {
      type: "text",
      text: payload.communityTitle.toUpperCase(),
      x: left + 24,
      y: top + 40,
      size: 30,
      font: "sans",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: width - 48,
    },
    {
      type: "line",
      x1: left + 24,
      y1: top + 62,
      x2: right - 24,
      y2: top + 62,
      color: INK,
      lineWidth: 3,
    },
    {
      type: "text",
      text: titleA,
      x: center,
      y: top + 142,
      size: 74,
      font: "serif",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: width - 60,
    },
  );
  if (titleB !== "") {
    ops.push({
      type: "text",
      text: titleB,
      x: center,
      y: top + 220,
      size: 74,
      font: "serif",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: width - 60,
    });
  }

  const mascotX = myYearMascot.x;
  const mascotY = myYearMascot.y;
  const mascotScale = myYearMascot.hatScale;
  const mascotMode =
    skin.actor === "regular"
      ? "greet"
      : skin.actor === "gigs"
        ? "jazz"
        : "idle";
  ops.push(
    {
      type: "circle",
      x: mascotX,
      y: mascotY,
      radius: 120,
      color: c3,
      stroke: INK,
      lineWidth: 4,
    },
    {
      type: "circle",
      x: mascotX,
      y: mascotY,
      radius: 106,
      color: "#fffdf5",
      stroke: INK,
      lineWidth: 6,
    },
    {
      type: "shapes",
      shapes: withTransform(
        gufenFigureShapes({
          hatKey: skin.hat,
          actor: skin.actor,
          leftItem: skin.left,
          rightItem: skin.right,
          mode: mascotMode,
        }),
        { tx: mascotX, ty: mascotY, scale: mascotScale },
      ),
    },
  );

  const tagY = mascotY + 164;
  const tagSize = 38;
  const tagMaxWidth = width - 110;
  const tagLines = wrapByWidth(
    ctx,
    portrait.tag,
    tagMaxWidth,
    tagSize,
    "sans",
    700,
    2,
  );
  const tagTextWidth = Math.max(
    0,
    ...tagLines.map((line) => measureWidth(ctx, line, tagSize, "sans", 700)),
  );
  const badgeWidth = Math.min(width - 40, Math.max(480, tagTextWidth + 88));
  const badgeHeight = tagLines.length > 1 ? 112 : 76;
  ops.push(
    {
      type: "rect",
      x: center - badgeWidth / 2,
      y: tagY + 6,
      width: badgeWidth,
      height: badgeHeight,
      color: INK,
      radius: 14,
    },
    {
      type: "rect",
      x: center - badgeWidth / 2,
      y: tagY,
      width: badgeWidth,
      height: badgeHeight,
      color: GOLD,
      radius: 14,
      stroke: INK,
      lineWidth: 4,
    },
  );
  tagLines.forEach((line, index) => {
    const baseline =
      tagLines.length > 1
        ? tagY + 45 + index * 40
        : tagY + badgeHeight / 2 + 13;
    ops.push({
      type: "text",
      text: line,
      x: center,
      y: baseline,
      size: tagSize,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: tagMaxWidth,
    });
  });

  const replySize = 40;
  const replyLineHeight = 46;
  const replyLines = wrapByWidth(
    ctx,
    portrait.subtitle,
    width - 80,
    replySize,
    "sans",
    700,
    3,
  );
  const replyStart = tagY + badgeHeight + 44;
  replyLines.forEach((line, index) => {
    ops.push({
      type: "text",
      text: line,
      x: center,
      y: replyStart + index * replyLineHeight,
      size: replySize,
      font: "sans",
      weight: index === replyLines.length - 1 ? 700 : 400,
      color: INK,
      align: "center",
      maxWidth: width - 80,
    });
  });

  const replyBottom =
    replyStart + Math.max(0, replyLines.length - 1) * replyLineHeight;
  const facts = payload.facts.slice(0, 3);
  const factsY = replyBottom + 42;
  const columnWidth = width / Math.max(1, facts.length);
  const unitSize = 36;
  const unitLineHeight = 40;
  facts.forEach((fact, index) => {
    const x = left + columnWidth * (index + 0.5);
    if (index > 0) {
      ops.push({
        type: "line",
        x1: left + columnWidth * index,
        y1: factsY - 8,
        x2: left + columnWidth * index,
        y2: Math.min(bottom - 34, factsY + 150),
        color: INK,
        lineWidth: 3,
      });
    }
    ops.push({
      type: "text",
      text: fact.value,
      x,
      y: factsY + 58,
      size: 82,
      font: "serif",
      weight: 700,
      color: "#c42d22",
      align: "center",
      maxWidth: columnWidth - 24,
    });
    const unit1Lines = wrapByWidth(
      ctx,
      fact.unit1,
      columnWidth - 24,
      unitSize,
      "sans",
      700,
      2,
    );
    const unit2Lines = wrapByWidth(
      ctx,
      fact.unit2,
      columnWidth - 24,
      unitSize,
      "sans",
      700,
      2,
    );
    let y = factsY + 94;
    for (const line of unit1Lines) {
      ops.push({
        type: "text",
        text: line,
        x,
        y,
        size: unitSize,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: columnWidth - 24,
      });
      y += unitLineHeight;
    }
    for (const line of unit2Lines) {
      ops.push({
        type: "text",
        text: line,
        x,
        y: y - 4,
        size: unitSize,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: columnWidth - 24,
      });
      y += unitLineHeight;
    }
  });
  return ops;
}

function renderLayout(
  canvas: CanvasLike,
  build: (ctx: Canvas2DLike) => ShareCardDrawOp[],
): boolean {
  canvas.width = shareCardSize.width;
  canvas.height = shareCardSize.height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return false;
  drawShareCardOps(ctx, build(ctx));
  return true;
}

export function renderOurYearToCanvas(
  canvas: CanvasLike,
  payload: OurYearPayload,
): boolean {
  return renderLayout(canvas, (ctx) => buildOurYearLayout(payload, ctx));
}

export function renderMyYearToCanvas(
  canvas: CanvasLike,
  payload: MyYearPayload,
): boolean {
  return renderLayout(canvas, (ctx) => buildMyYearLayout(payload, ctx));
}

// Совместимое имя прежней границы: рендерит карточку по готовой раскладке.
export function renderShareCardToCanvas(
  canvas: CanvasLike,
  payload: OurYearPayload | MyYearPayload,
): boolean {
  return payload.kind === "our"
    ? renderOurYearToCanvas(canvas, payload)
    : renderMyYearToCanvas(canvas, payload);
}
