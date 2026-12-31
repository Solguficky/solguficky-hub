import {
  portraitPalette,
  portraitSkinOf,
  portraitTitleLines,
} from "./portrait-catalog.js";
import type { MyYearPayload, OurYearPayload } from "./share-card.js";

// Прямая отрисовка двух карточек 9:16 на 2D <canvas> 1080×1920 (PER-978):
// без SVG→Image, без временных URL-объектов и без tainted canvas в Safari/iOS
// WebView; бумажная фактура рисуется процедурно. Раскладка — чистые операции,
// исполняемые над контекстом (его подменяют в unit-тестах).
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
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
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
    }
  | {
      type: "circle";
      x: number;
      y: number;
      radius: number;
      color: string;
      stroke?: string;
      lineWidth?: number;
    }
  | {
      type: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      color: string;
      lineWidth: number;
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
    }
  | { type: "grain"; seed: number; count: number; opacity: number };

function fontOf(weight: number, size: number, font: CanvasFont): string {
  return `${weight} ${size}px ${font === "serif" ? "Georgia, serif" : "Arial, sans-serif"}`;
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
      ctx.fillStyle = op.color;
      ctx.fillRect(op.x, op.y, op.width, op.height);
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

function drawLayout(
  canvas: CanvasLike,
  ops: readonly ShareCardDrawOp[],
): boolean {
  canvas.width = shareCardSize.width;
  canvas.height = shareCardSize.height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return false;
  drawShareCardOps(ctx, ops);
  return true;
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

export function buildOurYearLayout(payload: OurYearPayload): ShareCardDrawOp[] {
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
      y: top + 44,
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
      y1: top + 64,
      x2: right - 24,
      y2: top + 64,
      color: INK,
      lineWidth: 3,
    },
    {
      type: "text",
      text: "Наш год",
      x: left + 24,
      y: top + 170,
      size: 100,
      font: "serif",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: width - 48,
    },
    {
      type: "text",
      text: String(payload.meetupsTotal),
      x: left + 24,
      y: top + 310,
      size: 150,
      font: "serif",
      weight: 700,
      color: RED,
      align: "left",
      maxWidth: 260,
    },
    {
      type: "text",
      text: "сходок",
      x: left + 300,
      y: top + 300,
      size: 52,
      font: "sans",
      weight: 700,
      color: INK,
      align: "left",
      maxWidth: 260,
    },
  );

  const panelX = left + 24;
  const panelY = top + 345;
  const panelW = width - 48;
  const panelH = 240;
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
      y: panelY + 50,
      size: 36,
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
      y: panelY + 86,
      size: 30,
      font: "sans",
      weight: 400,
      color: INK,
      align: "left",
      maxWidth: 430,
    },
    {
      type: "rect",
      x: panelX + panelW - 250,
      y: panelY + 24,
      width: 230,
      height: 54,
      color: INK,
      radius: 10,
    },
    {
      type: "text",
      text: payload.peakMonthLine,
      x: panelX + panelW - 135,
      y: panelY + 62,
      size: 26,
      font: "sans",
      weight: 700,
      color: PAPER,
      align: "center",
      maxWidth: 210,
    },
  );
  const chartX = panelX + 40;
  const chartStep = (panelW - 80) / 12;
  const baseline = panelY + panelH - 28;
  payload.months.forEach((entry, index) => {
    const x = chartX + chartStep * index;
    ops.push({
      type: "text",
      text: monthLetters[index] ?? "",
      x,
      y: baseline,
      size: 24,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: chartStep - 4,
    });
    if (entry.count <= 0) {
      ops.push({
        type: "line",
        x1: x - 14,
        y1: baseline - 34,
        x2: x + 14,
        y2: baseline - 34,
        color: "#bbb19e",
        lineWidth: 5,
      });
      return;
    }
    for (let bar = 0; bar < entry.count; bar++) {
      ops.push({
        type: "rect",
        x: x - 16,
        y: baseline - 60 - bar * 22,
        width: 32,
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
  const factsY = panelY + panelH + 26;
  const cardW = (panelW - 28) / 3;
  facts.forEach(([value, unit1, unit2], index) => {
    const x = panelX + index * (cardW + 14);
    ops.push(
      {
        type: "rect",
        x,
        y: factsY + 6,
        width: cardW,
        height: 232,
        color: INK,
        radius: 16,
      },
      {
        type: "rect",
        x,
        y: factsY,
        width: cardW,
        height: 232,
        color: index === 0 ? GOLD : index === 1 ? SKY : "#9ee5d5",
        radius: 16,
        stroke: INK,
        lineWidth: 4,
      },
      {
        type: "text",
        text: value,
        x: x + cardW / 2,
        y: factsY + 104,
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
        y: factsY + 150,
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
        y: factsY + 184,
        size: 26,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: cardW - 20,
      },
    );
  });

  const auctionY = factsY + 260;
  const auctionH = 170;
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
      y: auctionY + 44,
      size: 30,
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
      y: auctionY + 118,
      size: 64,
      font: "serif",
      weight: 700,
      color: PAPER,
      align: "left",
      maxWidth: 420,
    },
    {
      type: "line",
      x1: panelX + 470,
      y1: auctionY + 24,
      x2: panelX + 470,
      y2: auctionY + 146,
      color: "#7f94ad",
      lineWidth: 3,
    },
    {
      type: "text",
      text: `${payload.lotsSold} лота продано`,
      x: panelX + 500,
      y: auctionY + 64,
      size: 32,
      font: "sans",
      weight: 700,
      color: PAPER,
      align: "left",
      maxWidth: panelW - 524,
    },
    {
      type: "text",
      text: `${payload.bidsTotal} ставки`,
      x: panelX + 500,
      y: auctionY + 118,
      size: 30,
      font: "sans",
      weight: 400,
      color: PAPER,
      align: "left",
      maxWidth: panelW - 524,
    },
  );

  const phraseY = auctionY + auctionH + 30;
  ops.push(
    {
      type: "rect",
      x: panelX + 20,
      y: phraseY + 6,
      width: panelW - 40,
      height: 78,
      color: INK,
      radius: 14,
    },
    {
      type: "rect",
      x: panelX + 20,
      y: phraseY,
      width: panelW - 40,
      height: 78,
      color: GOLD,
      radius: 14,
      stroke: INK,
      lineWidth: 4,
    },
    {
      type: "text",
      text: `В чате ${payload.phrase.label} × ${payload.phrase.count}`,
      x: center,
      y: phraseY + 54,
      size: 38,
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
      y: phraseY + 130,
      size: 36,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: panelW,
    },
  );
  return ops;
}

function propOps(key: string, x: number, y: number): ShareCardDrawOp[] {
  const ops: ShareCardDrawOp[] = [];
  const rect = (
    dx: number,
    dy: number,
    w: number,
    h: number,
    color: string,
    radius = 6,
  ): void => {
    ops.push({
      type: "rect",
      x: x + dx,
      y: y + dy,
      width: w,
      height: h,
      color,
      radius,
      stroke: INK,
      lineWidth: 5,
    });
  };
  const circleOp = (dx: number, dy: number, r: number, color: string): void => {
    ops.push({
      type: "circle",
      x: x + dx,
      y: y + dy,
      radius: r,
      color,
      stroke: INK,
      lineWidth: 5,
    });
  };
  switch (key) {
    case "book":
    case "bluebook":
      rect(-34, -58, 68, 82, key === "bluebook" ? "#5bafba" : "#ed5230", 8);
      break;
    case "drink":
      rect(-30, -60, 60, 48, PAPER, 8);
      rect(-18, -48, 36, 24, RED, 4);
      break;
    case "paddle":
      circleOp(0, -74, 36, RED);
      rect(-6, -42, 12, 62, GOLD, 4);
      break;
    case "brush":
      rect(-6, -44, 12, 66, GOLD, 4);
      rect(-14, -70, 28, 22, SKY, 6);
      break;
    case "die":
      rect(-38, -76, 76, 76, "#e05131", 12);
      break;
    case "crystal":
      circleOp(0, -48, 42, "#ac89eb");
      break;
    case "horn":
      rect(-10, -70, 20, 58, GOLD, 10);
      circleOp(18, -30, 18, GOLD);
      break;
    case "tree":
      rect(-24, -64, 48, 42, "#67c799", 14);
      rect(-12, -30, 24, 30, "#67c799", 6);
      break;
    case "question":
      rect(-30, -64, 60, 52, GOLD, 10);
      break;
    case "mug":
      rect(-30, -52, 60, 54, RED, 10);
      circleOp(34, -26, 16, "none");
      break;
    case "bat":
      rect(-44, -64, 88, 35, INK, 14);
      break;
    case "ticket":
      rect(-30, -74, 60, 72, GOLD, 8);
      break;
    case "pad":
      rect(-42, -56, 84, 42, SKY, 16);
      break;
    case "hammer":
      rect(-5, -40, 10, 66, GOLD, 4);
      rect(-44, -76, 88, 34, RED, 8);
      break;
    case "target":
      circleOp(0, -44, 40, RED);
      circleOp(0, -44, 24, PAPER);
      circleOp(0, -44, 10, RED);
      break;
    case "box":
      rect(-38, -62, 76, 60, "#f8a155", 8);
      break;
    case "gift":
      rect(-36, -58, 72, 52, RED, 8);
      rect(-42, -70, 84, 20, GOLD, 6);
      break;
    case "key":
      circleOp(0, -64, 22, GOLD);
      rect(-5, -44, 10, 44, GOLD, 4);
      break;
    case "ribbon":
      circleOp(0, -52, 34, GOLD);
      rect(-28, -28, 56, 24, RED, 8);
      break;
    case "map":
      rect(-40, -64, 80, 62, PAPER, 8);
      break;
    case "compass":
      circleOp(0, -44, 36, GOLD);
      circleOp(0, -44, 20, PAPER);
      break;
    case "light":
      rect(-26, -68, 52, 24, GOLD, 6);
      rect(-34, -44, 68, 48, PAPER, 8);
      break;
    case "pumpkin":
      circleOp(0, -44, 40, "#f9802a");
      break;
    case "tag":
      rect(-32, -60, 64, 58, GOLD, 10);
      break;
    case "calendar":
      rect(-32, -66, 64, 60, PAPER, 8);
      rect(-32, -66, 64, 18, RED, 4);
      break;
    case "music":
      circleOp(-12, -34, 16, INK);
      rect(4, -74, 10, 44, INK, 4);
      break;
    default:
      break;
  }
  return ops;
}

export function hatOps(
  hat: string,
  x: number,
  y: number,
  scale = 1,
): ShareCardDrawOp[] {
  const ops: ShareCardDrawOp[] = [];
  const px = (value: number): number => x + value * scale;
  const py = (value: number): number => y + value * scale;
  const sw = (value: number): number => value * scale;
  const slw = (value: number): number => Math.max(2, value * scale);
  const circleOp = (
    dx: number,
    dy: number,
    radius: number,
    color: string,
    lineWidth = 6,
  ): void => {
    ops.push({
      type: "circle",
      x: px(dx),
      y: py(dy),
      radius: sw(radius),
      color,
      stroke: INK,
      lineWidth: slw(lineWidth),
    });
  };
  if (hat === "witch") {
    ops.push({
      type: "rect",
      x: px(-95),
      y: py(-300),
      width: sw(190),
      height: sw(26),
      color: INK,
      radius: sw(12),
    });
    ops.push({
      type: "rect",
      x: px(-55),
      y: py(-260),
      width: sw(110),
      height: sw(150),
      color: INK,
      radius: sw(40),
    });
  } else if (hat === "cap") {
    ops.push({
      type: "rect",
      x: px(-110),
      y: py(-290),
      width: sw(220),
      height: sw(120),
      color: RED,
      radius: sw(52),
      stroke: INK,
      lineWidth: slw(6),
    });
    ops.push({
      type: "rect",
      x: px(-140),
      y: py(-195),
      width: sw(280),
      height: sw(34),
      color: PAPER,
      radius: sw(16),
      stroke: INK,
      lineWidth: slw(6),
    });
    circleOp(130, -235, 30, PAPER);
  } else if (hat === "phones") {
    ops.push({
      type: "rect",
      x: px(-140),
      y: py(-230),
      width: sw(280),
      height: sw(160),
      color: "none",
      radius: sw(80),
      stroke: INK,
      lineWidth: slw(14),
    });
    ops.push({
      type: "rect",
      x: px(-165),
      y: py(-105),
      width: sw(54),
      height: sw(92),
      color: RED,
      radius: sw(22),
      stroke: INK,
      lineWidth: slw(6),
    });
    ops.push({
      type: "rect",
      x: px(111),
      y: py(-105),
      width: sw(54),
      height: sw(92),
      color: RED,
      radius: sw(22),
      stroke: INK,
      lineWidth: slw(6),
    });
  } else if (hat === "beret") {
    ops.push({
      type: "circle",
      x: px(-10),
      y: py(-230),
      radius: sw(120),
      color: RED,
      stroke: INK,
      lineWidth: slw(6),
    });
    ops.push({
      type: "rect",
      x: px(-120),
      y: py(-190),
      width: sw(240),
      height: sw(28),
      color: INK,
      radius: sw(12),
    });
  } else if (hat === "hat") {
    ops.push({
      type: "rect",
      x: px(-75),
      y: py(-330),
      width: sw(150),
      height: sw(230),
      color: INK,
      radius: sw(10),
    });
    ops.push({
      type: "rect",
      x: px(-120),
      y: py(-155),
      width: sw(240),
      height: sw(28),
      color: RED,
      radius: sw(10),
    });
  }
  return ops;
}

export const myYearMascot = {
  x: shareCardSize.width / 2,
  y: shareCardSafeArea.top + 590,
  radius: 125,
  hatScale: 0.72,
} as const;

export function buildMyYearLayout(payload: MyYearPayload): ShareCardDrawOp[] {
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
      y: top + 44,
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
      y1: top + 64,
      x2: right - 24,
      y2: top + 64,
      color: INK,
      lineWidth: 3,
    },
    {
      type: "text",
      text: titleA,
      x: center,
      y: top + 140,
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
  ops.push(
    {
      type: "circle",
      x: mascotX,
      y: mascotY,
      radius: 125,
      color: c3,
      stroke: INK,
      lineWidth: 4,
    },
    {
      type: "circle",
      x: mascotX,
      y: mascotY,
      radius: 108,
      color: "#fffdf5",
      stroke: INK,
      lineWidth: 8,
    },
    {
      type: "circle",
      x: mascotX + 48,
      y: mascotY - 14,
      radius: 44,
      color: GOLD,
      stroke: INK,
      lineWidth: 6,
    },
    {
      type: "circle",
      x: mascotX + 48,
      y: mascotY - 14,
      radius: 27,
      color: "#fffdf5",
      stroke: INK,
      lineWidth: 5,
    },
    {
      type: "circle",
      x: mascotX + 45,
      y: mascotY - 14,
      radius: 14,
      color: "#548ad3",
      stroke: INK,
      lineWidth: 3,
    },
    {
      type: "line",
      x1: mascotX - 95,
      y1: mascotY + 57,
      x2: mascotX - 24,
      y2: mascotY + 74,
      color: INK,
      lineWidth: 12,
    },
    {
      type: "line",
      x1: mascotX + 24,
      y1: mascotY + 74,
      x2: mascotX + 95,
      y2: mascotY + 57,
      color: INK,
      lineWidth: 12,
    },
  );
  ops.push(...hatOps(skin.hat, mascotX, mascotY, myYearMascot.hatScale));
  if (skin.left !== "-") {
    ops.push(...propOps(skin.left, mascotX - 210, mascotY + 120));
  }
  if (skin.right !== "-") {
    ops.push(...propOps(skin.right, mascotX + 210, mascotY + 120));
  }

  const tagY = mascotY + 170;
  ops.push(
    {
      type: "rect",
      x: center - 240,
      y: tagY + 6,
      width: 480,
      height: 72,
      color: INK,
      radius: 14,
    },
    {
      type: "rect",
      x: center - 240,
      y: tagY,
      width: 480,
      height: 72,
      color: GOLD,
      radius: 14,
      stroke: INK,
      lineWidth: 4,
    },
    {
      type: "text",
      text: portrait.tag,
      x: center,
      y: tagY + 49,
      size: 32,
      font: "sans",
      weight: 700,
      color: INK,
      align: "center",
      maxWidth: 440,
    },
  );

  const replyLines = wrapLines(portrait.subtitle, 40, 3);
  replyLines.forEach((line, index) => {
    ops.push({
      type: "text",
      text: line,
      x: center,
      y: tagY + 110 + index * 40,
      size: 32,
      font: "sans",
      weight: index === replyLines.length - 1 ? 700 : 400,
      color: INK,
      align: "center",
      maxWidth: width - 80,
    });
  });

  const factsY = tagY + 240;
  const facts = payload.facts.slice(0, 3);
  const columnWidth = width / Math.max(1, facts.length);
  facts.forEach((fact, index) => {
    const x = left + columnWidth * (index + 0.5);
    if (index > 0) {
      ops.push({
        type: "line",
        x1: left + columnWidth * index,
        y1: factsY - 26,
        x2: left + columnWidth * index,
        y2: factsY + 154,
        color: INK,
        lineWidth: 3,
      });
    }
    ops.push(
      {
        type: "text",
        text: fact.value,
        x,
        y: factsY + 76,
        size: 92,
        font: "serif",
        weight: 700,
        color: "#c42d22",
        align: "center",
        maxWidth: columnWidth - 24,
      },
      {
        type: "text",
        text: fact.unit1,
        x,
        y: factsY + 118,
        size: 28,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: columnWidth - 24,
      },
      {
        type: "text",
        text: fact.unit2,
        x,
        y: factsY + 152,
        size: 28,
        font: "sans",
        weight: 700,
        color: INK,
        align: "center",
        maxWidth: columnWidth - 24,
      },
    );
  });
  return ops;
}

function wrapLines(text: string, maxChars: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter((word) => word !== "");
  const rows: string[] = [];
  let current = "";
  for (const word of words) {
    const candidate = current === "" ? word : `${current} ${word}`;
    if (
      candidate.length > maxChars &&
      current !== "" &&
      rows.length < maxLines - 1
    ) {
      rows.push(current);
      current = word;
    } else {
      current = candidate;
    }
  }
  if (current !== "") rows.push(current);
  return rows.slice(0, maxLines);
}

export function renderOurYearToCanvas(
  canvas: CanvasLike,
  payload: OurYearPayload,
): boolean {
  return drawLayout(canvas, buildOurYearLayout(payload));
}

export function renderMyYearToCanvas(
  canvas: CanvasLike,
  payload: MyYearPayload,
): boolean {
  return drawLayout(canvas, buildMyYearLayout(payload));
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
