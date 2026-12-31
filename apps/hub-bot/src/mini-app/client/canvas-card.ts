import type { ShareCardPayload } from "./share-card.js";
import type { RewindTheme } from "./theme.js";

// Рендер итоговой карточки 9:16 на <canvas> 2D (PER-981, PER-951 §5.2):
// 1080×1920, безопасные поля ~12% сверху, ~25% снизу, ~6% по бокам.
// Раскладка чистая и проверяется тестами, а `drawShareCard` лишь исполняет
// готовые операции над контекстом (его подменяют в unit-тестах).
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

export type ShareCardDrawOp =
  | {
      type: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      color: string;
      radius?: number;
    }
  | {
      type: "text";
      text: string;
      x: number;
      y: number;
      font: string;
      color: string;
      align: "left" | "center" | "right";
      maxWidth: number;
    };

export type Canvas2DLike = {
  fillStyle: string;
  font: string;
  textAlign: "left" | "center" | "right";
  textBaseline: "alphabetic" | "top" | "middle" | "bottom";
  save(): void;
  restore(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number, maxWidth?: number): void;
};

export type CanvasLike = {
  width: number;
  height: number;
  getContext(contextId: "2d"): Canvas2DLike | null;
};

function fontOf(weight: number, size: number, family: string): string {
  return `${weight} ${size}px ${family}`;
}

export function buildShareCardLayout(
  payload: ShareCardPayload,
  theme: RewindTheme,
): ShareCardDrawOp[] {
  const { card } = theme;
  const { left, right, top, bottom } = shareCardSafeArea;
  const contentWidth = right - left;
  const center = shareCardSize.width / 2;
  const ops: ShareCardDrawOp[] = [
    {
      type: "rect",
      x: 0,
      y: 0,
      width: shareCardSize.width,
      height: shareCardSize.height,
      color: card.background,
    },
    {
      type: "rect",
      x: left,
      y: top,
      width: 96,
      height: 8,
      color: card.accent,
      radius: 4,
    },
    {
      type: "text",
      text: payload.communityTitle,
      x: left,
      y: top + 68,
      font: fontOf(700, 44, card.fontFamily),
      color: card.foreground,
      align: "left",
      maxWidth: contentWidth,
    },
    {
      type: "text",
      text: `${payload.year}`,
      x: left,
      y: top + 124,
      font: fontOf(600, 32, card.fontFamily),
      color: card.accent,
      align: "left",
      maxWidth: contentWidth,
    },
  ];

  let cursorY = top + 190;
  if (payload.archetype !== null) {
    ops.push({
      type: "text",
      text: payload.archetype.title,
      x: left,
      y: cursorY + 72,
      font: fontOf(750, 78, card.fontFamily),
      color: card.foreground,
      align: "left",
      maxWidth: contentWidth,
    });
    cursorY += 108;
    ops.push({
      type: "text",
      text: payload.archetype.subtitle,
      x: left,
      y: cursorY + 38,
      font: fontOf(400, 34, card.fontFamily),
      color: card.muted,
      align: "left",
      maxWidth: contentWidth,
    });
    cursorY += 78;
  }

  const hasPledge = payload.pledge2027 !== null;
  const pledgeBlockHeight = hasPledge ? 150 : 0;
  const availableStatsHeight = Math.max(
    120,
    bottom - pledgeBlockHeight - cursorY - 24,
  );
  const stats = payload.stats;
  if (stats.length > 0) {
    const rowHeight = Math.min(122, availableStatsHeight / stats.length);
    const rowGap = Math.min(16, Math.max(4, rowHeight * 0.12));
    const cardHeight = Math.max(48, rowHeight - rowGap);
    for (const [index, stat] of stats.entries()) {
      const y = cursorY + index * rowHeight;
      if (y + cardHeight > bottom - pledgeBlockHeight) break;
      ops.push({
        type: "rect",
        x: left,
        y,
        width: contentWidth,
        height: cardHeight,
        color: "rgba(255, 255, 255, 0.06)",
        radius: 18,
      });
      ops.push({
        type: "text",
        text: stat.label,
        x: left + 24,
        y: y + cardHeight * 0.38,
        font: fontOf(500, Math.min(26, cardHeight * 0.26), card.fontFamily),
        color: card.muted,
        align: "left",
        maxWidth: contentWidth - 48,
      });
      ops.push({
        type: "text",
        text: stat.value,
        x: left + 24,
        y: y + cardHeight * 0.78,
        font: fontOf(700, Math.min(40, cardHeight * 0.38), card.fontFamily),
        color: card.foreground,
        align: "left",
        maxWidth: contentWidth - 48,
      });
    }
  }

  if (hasPledge && payload.pledge2027 !== null) {
    const y = bottom - 112;
    ops.push({
      type: "rect",
      x: left,
      y,
      width: contentWidth,
      height: 96,
      color: card.accent,
      radius: 22,
    });
    ops.push({
      type: "text",
      text: `Обещание на 2027: ${payload.pledge2027.label}`,
      x: center,
      y: y + 58,
      font: fontOf(700, 30, card.fontFamily),
      color: card.background,
      align: "center",
      maxWidth: contentWidth - 40,
    });
  }

  return ops;
}

export function drawShareCardOps(
  ctx: Canvas2DLike,
  ops: readonly ShareCardDrawOp[],
): void {
  ctx.save();
  for (const op of ops) {
    if (op.type === "rect") {
      ctx.fillStyle = op.color;
      ctx.fillRect(op.x, op.y, op.width, op.height);
    } else {
      ctx.fillStyle = op.color;
      ctx.font = op.font;
      ctx.textAlign = op.align;
      ctx.textBaseline = "alphabetic";
      ctx.fillText(op.text, op.x, op.y, op.maxWidth);
    }
  }
  ctx.restore();
}

export function renderShareCardToCanvas(
  canvas: CanvasLike,
  payload: ShareCardPayload,
  theme: RewindTheme,
): boolean {
  canvas.width = shareCardSize.width;
  canvas.height = shareCardSize.height;
  const ctx = canvas.getContext("2d");
  if (ctx === null) return false;
  drawShareCardOps(ctx, buildShareCardLayout(payload, theme));
  return true;
}
