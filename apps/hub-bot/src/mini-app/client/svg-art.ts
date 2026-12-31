import { type Slide, sanitizeStoryText } from "./deck.js";
import {
  portraitPalette,
  portraitSkinOf,
  portraitTitleLines,
} from "./portrait-catalog.js";
import type {
  CommunitySnapshot,
  PersonalSnapshot,
  Portrait,
} from "./schema.js";
import { isValidImageAsset } from "./schema.js";

// Финальный SVG-визуал Rewind 2026 (PER-977/PER-978): градиенты, бумажная
// фактура, маскот Гуфен в монокле, 40 портретов и все кадры монтажной.
// Чистые строки без DOM: ни одного inline-атрибута style="..." — задержки
// анимаций и режимы смешивания заданы классами style.css.

export const INK = "#142e57";
export const RED = "#e83b25";
export const PAPER = "#fff2d6";
export const GOLD = "#ffc947";
export const SKY = "#9fcde9";
export const PORCELAIN = "#fffdf5";
export const SHADOW = "#b4d7e9";
export const ROSE = "#ffac87";
export const FULL_TITLE = "Солегуфики: Распаковка 2026";

export type Tone = "Q" | "U" | "Y" | "R" | "I";

export const gradientByTone: Readonly<
  Record<Tone, readonly [string, string, string]>
> = {
  Q: ["#fff9db", "#ffdfb6", "#ffaf91"],
  U: ["#baf3db", "#a3d8fb", "#aeabff"],
  Y: ["#ffef9a", "#ffcd48", "#ff8a5d"],
  R: ["#f54c25", "#d62826", "#981644"],
  I: ["#285686", "#192a57", "#602954"],
};

export type SlideRenderView = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
  beat: number;
  barsAnswer: number | null;
  moviePick: string | null;
  portraitFlipped: boolean;
  portraits: readonly Portrait[];
};

export type SlideOverlay =
  | { kind: "bars"; answered: boolean; answer: number | null }
  | { kind: "cinema"; spun: boolean }
  | { kind: "portrait" };

export type RenderedSlide = {
  svg: string;
  tone: Tone;
  overlay: SlideOverlay | null;
};

export function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function clean(value: string): string {
  return sanitizeStoryText(value);
}

type Attr = { name: string; value: string };

function attrs(list: ReadonlyArray<Attr | false | null | undefined>): string {
  return list
    .filter(
      (entry): entry is Attr =>
        entry !== false && entry !== null && entry !== undefined,
    )
    .map((entry) => ` ${entry.name}="${esc(entry.value)}"`)
    .join("");
}

const delaySteps = 10;

function delayClass(step: number): string {
  const bounded = Math.max(0, Math.min(delaySteps, Math.round(step)));
  return bounded === 0 ? "" : ` ad${bounded}`;
}

function textEl(
  x: number,
  y: number,
  size: number,
  text: string,
  color: string,
  klass = "",
  anchor: "start" | "middle" | "end" = "start",
  textLength = 0,
): string {
  // Без DOM-измерения не ставим textLength на заведомо коротких строках:
  // они сохраняют естественную ширину, а длинные сжимает fitLabels.
  const estimatedWidth = text.length * size * 0.62;
  const cap = textLength > 0 && estimatedWidth > textLength ? textLength : 0;
  return `<text${attrs([
    { name: "x", value: String(x) },
    { name: "y", value: String(y) },
    { name: "font-size", value: String(size) },
    { name: "text-anchor", value: anchor },
    { name: "fill", value: color },
    klass === "" ? false : { name: "class", value: klass },
    cap === 0 ? false : { name: "textLength", value: String(cap) },
    cap === 0 ? false : { name: "lengthAdjust", value: "spacingAndGlyphs" },
  ])}>${esc(text)}</text>`;
}

function middle(
  y: number,
  size: number,
  text: string,
  color: string,
  klass = "",
  width = 0,
): string {
  return textEl(180, y, size, text, color, klass, "middle", width);
}

function lines(
  x: number,
  y: number,
  step: number,
  size: number,
  rows: readonly string[],
  color: string,
  klass = "",
  anchor: "start" | "middle" = "start",
): string {
  return rows
    .map((row, index) =>
      textEl(x, y + step * index, size, row, color, klass, anchor),
    )
    .join("");
}

function group(transform: string, content: string, klass = ""): string {
  return `<g${attrs([
    transform === "" ? false : { name: "transform", value: transform },
    klass === "" ? false : { name: "class", value: klass },
  ])}>${content}</g>`;
}

function at(
  x: number,
  y: number,
  content: string,
  scale = 1,
  rotate = 0,
): string {
  return group(
    `translate(${x} ${y}) rotate(${rotate}) scale(${scale})`,
    content,
  );
}

function node(kind: string, content: string, step = 0): string {
  const klass = `${kind}${delayClass(step)}`.trim();
  return group("", content, klass);
}

function stroke(color: string, width: number): string {
  if (color === "") return "";
  return attrs([
    { name: "stroke", value: color },
    { name: "stroke-width", value: String(width) },
    { name: "stroke-linecap", value: "round" },
    { name: "stroke-linejoin", value: "round" },
  ]);
}

function path(d: string, fill = "none", strokeColor = "", width = 2): string {
  return `<path${attrs([
    { name: "d", value: d },
    { name: "fill", value: fill },
  ])}${stroke(strokeColor, width)}/>`;
}

function line(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 1,
): string {
  return path(`M${x1} ${y1} L${x2} ${y2}`, "none", color, width);
}

function rect(
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  radius = 0,
  strokeColor = "",
  strokeWidth = 2,
): string {
  return `<rect${attrs([
    { name: "x", value: String(x) },
    { name: "y", value: String(y) },
    { name: "width", value: String(width) },
    { name: "height", value: String(height) },
    { name: "rx", value: String(radius) },
    { name: "fill", value: fill },
  ])}${stroke(strokeColor, strokeWidth)}/>`;
}

function ellipse(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: string,
  strokeColor = "",
  strokeWidth = 2,
): string {
  return `<ellipse${attrs([
    { name: "cx", value: String(cx) },
    { name: "cy", value: String(cy) },
    { name: "rx", value: String(rx) },
    { name: "ry", value: String(ry) },
    { name: "fill", value: fill },
  ])}${stroke(strokeColor, strokeWidth)}/>`;
}

function circle(
  cx: number,
  cy: number,
  radius: number,
  fill: string,
  strokeColor = "",
  strokeWidth = 2,
): string {
  return ellipse(cx, cy, radius, radius, fill, strokeColor, strokeWidth);
}

function star(x: number, y: number, height: number, color: string): string {
  return at(
    x,
    y,
    path("M0 -1Q.1 -.08 .9 0Q.1 .08 0 1Q-.1 -.08 -.9 0Q-.1 -.08 0 -1", color),
    height,
  );
}

function svgWrap(content: string, viewBox = "0 0 360 640"): string {
  return `<svg viewBox="${viewBox}" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">${content}</svg>`;
}

function background(color: string): string {
  return rect(0, 0, 360, 640, color);
}

function rep(count: number, fn: (index: number) => string): string {
  return Array.from({ length: count }, (_, index) => fn(index)).join("");
}

function rnd(index: number): number {
  return Math.abs(Math.sin(index * 12.971 + 86.73) * 43758.54) % 1;
}

function sparkles(
  points: ReadonlyArray<readonly [number, number, number, string]>,
): string {
  return points
    .map(([x, y, size, color], index) =>
      at(x, y, node("glint", star(0, 0, size, color), index * 0.15 + 1)),
    )
    .join("");
}

function note(x: number, y: number, scale = 1, rotate = -12): string {
  return at(
    x,
    y,
    node(
      "noteHop",
      ellipse(-6, 0, 7, 5, INK) +
        line(0, 0, 0, -20, INK, 3) +
        path("M0 -21 Q9 -20 11 -10 L0 -15Z", INK),
      Math.round(x % 7) + 1,
    ),
    scale,
    rotate,
  );
}

function arc(
  x: number,
  y: number,
  width: number,
  height: number,
  angle: number,
  color: string,
  text: string,
  size = 22,
): string {
  return at(
    x,
    y,
    rect(-width / 2, -height / 2 + 5, width, height, INK, 3) +
      rect(-width / 2, -height / 2, width, height, color, 3, INK, 2.4) +
      textEl(0, size * 0.32, size, text, INK, "strong", "middle", width - 26),
    1,
    angle,
  );
}

// --- Маскот Гуфен (PER-977 §3): круглый фарфоровый Гуфен в золотом монокле ---
export type GufenOptions = {
  look?: number;
  mode?: "idle" | "jazz" | "greet" | "auction" | "cal";
  beat?: boolean;
  actor?: string;
  leftItem?: string;
  rightItem?: string;
};

const propsMap: Readonly<Record<string, string>> = (() => {
  const P = (d: string, c = "none", w = 3) => path(d, c, INK, w);
  const glove =
    P(
      "M-9 5Q-20 -7 -15 -10Q-13 -12 -8 -7Q-12 -21 -7 -21Q-4 -21 -3 -12Q-2 -26 3 -23Q7 -22 5 -11Q11 -20 14 -16Q17 -13 10 -5Q18 -8 16 -2Q15 3 8 8L-8 9Z",
      PORCELAIN,
      2.4,
    ) + rect(-10, 6, 20, 7, PAPER, 3, INK, 2.4);
  const book =
    rect(-17, -42, 34, 41, "#ca3624", 3, INK, 2.4) +
    rect(-14, -38, 30, 6, PAPER, 2, INK, 1.3) +
    rect(-17, -31, 34, 31, "#ed5230", 2, INK, 2) +
    line(-11, -31, -11, -1, INK, 1.4) +
    star(3, -16, 9, GOLD) +
    path("M3 -37H11V-23L7 -27L3 -23Z", GOLD, INK, 1.2);
  const map: Record<string, string> = {
    book,
    bluebook: book
      .replaceAll("#ed5230", "#5bafba")
      .replaceAll("#ca3624", "#437bd2"),
    paddle:
      rect(-3, -34, 6, 41, GOLD, 2, INK, 2) +
      circle(0, -39, 18, RED, INK, 2.3) +
      circle(0, -39, 14, "none", PAPER, 1.4) +
      textEl(0, -34, 15, "№7", PAPER, "strong", "middle"),
    brush:
      rect(-3, -32, 7, 44, GOLD, 3, INK, 2) +
      rect(-6, -38, 12, 10, SKY, 2, INK, 2) +
      path("M-6 -38Q-17 -48 4 -61Q3 -53 8 -48Q11 -42 6 -38Z", RED, INK, 2.5),
    drink:
      P("M-18 -44H18L3 -22H-3Z", PAPER, 2.4) +
      path("M-12 -39H12L2 -24H-2Z", RED) +
      line(0, -22, 0, -1, INK, 3) +
      line(-10, 1, 10, 1, INK, 3) +
      line(3, -32, 11, -54, INK, 2) +
      circle(7, -43, 5, "#91d777", INK, 1.5),
    die:
      path("M0 -47L20 -34L17 -13L0 -3L-18 -13L-20 -34Z", "#e05131", INK, 2.2) +
      path(
        "M-20 -34L0 -28L20 -34M0 -28V-3M-18 -13L-10 -31L0 -47L10 -31L17 -13",
        "none",
        INK,
        1.4,
      ) +
      textEl(0, -31, 10, "20", PAPER, "strong", "middle"),
    crystal:
      circle(0, -27, 22, "#ac89eb", INK, 2.5) +
      path("M-17 -32Q-16 -42 -7 -43", "none", PAPER, 2.4) +
      star(3, -26, 12, PAPER) +
      rect(-16, -9, 32, 8, GOLD, 3, INK, 2.4),
    horn:
      path(
        "M-2 2Q-10 -13 -3 -20L-18 -39L4 -48L3 -25Q15 -16 7 -3Z",
        GOLD,
        INK,
        2,
      ) +
      path("M-20 -40L7 -51", "none", INK, 5) +
      circle(3, -12, 3, INK),
    tree:
      path(
        "M-3 -5V-13H-21L-10 -30H-15L0 -56L16 -29H10L21 -13H3V-5Z",
        "#67c799",
        INK,
        2.4,
      ) + line(0, -6, 0, -38, INK, 2),
    question:
      rect(-15, -46, 30, 40, GOLD, 4, INK, 2.5) +
      textEl(0, -17, 27, "?", INK, "print", "middle"),
    mug:
      path("M10 -31Q34 -32 23 -18L14 -15", PAPER, INK, 3) +
      rect(-16, -35, 31, 29, RED, 6, INK, 2.4) +
      ellipse(0, -34, 15, 4, "#814330", INK, 2) +
      star(-1, -22, 7, PAPER) +
      path("M-5 -41q-6 -4 0 -10M5 -42q-6 -4 0 -10", "none", PAPER, 2),
    bat:
      P(
        "M0 -32Q-16 -49 -25 -34L-20 -24L-14 -26L-8 -18L0 -25L8 -18L14 -26L22 -24L27 -35Q14 -47 0 -32Z",
        INK,
      ) +
      circle(0, -31, 8, INK) +
      circle(-3, -32, 1.7, PAPER) +
      circle(3, -32, 1.7, PAPER) +
      line(0, -22, 0, -3, INK, 3),
    ticket:
      rect(-13, -49, 26, 44, GOLD, 3, INK, 2.4) +
      rect(-10, -45, 20, 23, RED, 2) +
      star(0, -34, 8, PAPER) +
      rep(4, (index) =>
        line(-9 + 5 * index, -18, -7 + 5 * index, -18, INK, 1.2),
      ),
    pad:
      path(
        "M-15 -39Q-25 -37 -24 -15Q-22 -8 -11 -19H11Q24 -7 24 -17Q24 -36 15 -39Z",
        SKY,
        INK,
        2.6,
      ) +
      path("M-16 -29H-6M-11 -34V-24", "none", INK, 3) +
      circle(10, -30, 3, RED) +
      circle(16, -26, 2.5, INK) +
      line(0, -18, 0, 1, INK, 3),
    hammer:
      rect(-3, -37, 6, 40, GOLD, 2, INK, 2.2) +
      rect(-22, -45, 44, 19, RED, 4, INK, 2.6) +
      rep(2, (index) => rect(index ? 11 : -16, -47, 5, 23, PAPER, 2, INK, 1.6)),
    target:
      line(0, -1, 0, -30, INK, 4) +
      circle(0, -31, 20, RED, INK, 2.3) +
      circle(0, -31, 14, PAPER) +
      circle(0, -31, 9, RED) +
      circle(0, -31, 4, PAPER) +
      path("M0 -31L20 -51M12 -51H20V-43", "none", INK, 3),
    box:
      rect(-19, -38, 38, 33, "#f8a155", 2, INK, 2.5) +
      rect(-4, -38, 8, 14, PAPER, 1, INK, 1) +
      path("M-12 -14H2M-12 -10H-4", "none", INK, 1.7),
    gift:
      rect(-18, -35, 36, 29, RED, 2, INK, 2) +
      rect(-21, -40, 42, 10, GOLD, 2, INK, 2.3) +
      rect(-4, -39, 8, 33, GOLD, 0, INK, 1.5) +
      path(
        "M0 -40Q-22 -44 -14 -51Q-8 -57 0 -40Q7 -58 14 -52Q22 -45 0 -40Z",
        RED,
        INK,
        2.2,
      ),
    key:
      circle(0, -38, 11, GOLD, INK, 2.4) +
      circle(0, -38, 4, PAPER, INK, 1.4) +
      path("M-3 -28V-5H11V-11H4V-17H10V-22H3V-28Z", GOLD, INK, 2.3),
    ribbon:
      path("M-9 -24L-17 -3L-6 -9L0 -2L7 -10L17 -3L9 -25Z", RED, INK, 2) +
      circle(0, -33, 17, GOLD, INK, 2.4) +
      star(0, -33, 11, INK),
    map:
      path(
        "M-20 -38L-6 -45L7 -38L21 -45V-13L7 -6L-6 -13L-20 -6Z",
        PAPER,
        INK,
        2.4,
      ) +
      path("M-6 -45V-13M7 -38V-6", "none", INK, 1.5) +
      path("M-14 -17Q-5 -36 2 -25T15 -33", "none", RED, 3) +
      circle(14, -34, 3, RED),
    compass:
      circle(0, -26, 20, GOLD, INK, 2.3) +
      circle(0, -26, 16, PAPER, INK, 1.5) +
      path("M-9 -13L-4 -30L9 -39L4 -22Z", RED, INK, 2) +
      circle(0, -26, 2, INK),
    light:
      path("M-14 -6L-8 -42H8L14 -6Z", PAPER, INK, 2.5) +
      rect(-10, -47, 20, 11, GOLD, 1, INK, 2) +
      path("M-14 -47H14L0 -56Z", RED, INK, 2) +
      rect(-9, -32, 18, 8, RED) +
      rect(-11, -18, 22, 8, RED),
    pumpkin:
      ellipse(0, -24, 22, 17, "#f9802a", INK, 2.4) +
      path(
        "M-15 -29L-5 -24L-13 -21ZM15 -29L5 -24L13 -21ZM-10 -18Q0 -7 10 -18Z",
        INK,
      ) +
      path("M0 -41L6 -50", "none", INK, 4),
    tag:
      path("M-16 -13V-35L0 -49L16 -35V-8H-16Z", GOLD, INK, 2.4) +
      circle(0, -40, 2.6, INK) +
      star(0, -24, 10, RED),
    calendar:
      rect(-18, -42, 36, 36, PAPER, 4, INK, 2.4) +
      rect(-18, -42, 36, 11, RED, 2, INK, 2) +
      textEl(0, -12, 18, "21", INK, "strong", "middle"),
    music:
      ellipse(-6, -19, 10, 7, INK) +
      path("M4 -18V-49Q20 -43 18 -33L6 -38V-18Z", INK),
  };
  void glove;
  return map;
})();

export function renderGufen(
  x: number,
  y: number,
  size: number,
  rotate: number,
  hatKey: string,
  opts: GufenOptions = {},
): string {
  const {
    look = 0,
    mode = "idle",
    beat = false,
    actor = "",
    leftItem = "-",
    rightItem = "-",
  } = opts;
  const P = (d: string, c = "none", w = 3) => path(d, c, INK, w);
  const jazz = mode === "jazz";
  const summer = jazz && beat;
  const special = mode === "auction";
  const greeting = mode === "greet";
  const dj = hatKey === "phones";
  const cal = mode === "cal";
  const bow = summer ? INK : RED;

  const glove =
    P(
      "M-9 5Q-20 -7 -15 -10Q-13 -12 -8 -7Q-12 -21 -7 -21Q-4 -21 -3 -12Q-2 -26 3 -23Q7 -22 5 -11Q11 -20 14 -16Q17 -13 10 -5Q18 -8 16 -2Q15 3 8 8L-8 9Z",
      PORCELAIN,
      2.4,
    ) + rect(-10, 6, 20, 7, PAPER, 3, INK, 2.4);
  const fist =
    circle(0, 0, 10, PORCELAIN, INK, 2.7) +
    path("M-8 -3Q-2 -5 1 1", "none", INK, 1.8);

  let armL = at(
    -38,
    6,
    node(
      greeting ? "helloArm" : dj ? "cueArm" : jazz ? "tempoL" : "idleL",
      P("M0 0Q-25 16 -37 -11", "none", 5) +
        at(-37, -12, greeting ? node("helloWrist", glove) : fist, 1, -17),
    ),
  );
  let armR = at(
    39,
    7,
    node(
      jazz ? "tempoR" : "idleR",
      node(
        jazz ? "" : dj ? "nodHand" : "flick",
        P("M0 0Q23 19 34 -7", "none", 5) + at(34, -8, fist),
      ),
    ),
  );
  if (cal)
    armL =
      P("M-37 4Q-53 3 -60 -30", "none", 5) + at(-61, -32, glove, 0.88, -19);
  if (special) {
    armR = at(
      40,
      8,
      node(
        beat ? "knock" : "armed",
        P("M0 0Q20 21 44 1", "none", 6) +
          at(
            45,
            0,
            rect(-5, -66, 10, 87, GOLD, 4, INK, 3) +
              rect(-29, -77, 58, 27, RED, 5, INK, 3) +
              rect(-24, -79, 6, 31, PAPER, 2, INK, 2.4) +
              rect(18, -79, 6, 31, PAPER, 2, INK, 2.4) +
              fist,
            1,
            18,
          ),
      ),
    );
  }
  const LProp = propsMap[leftItem] ?? "";
  const RProp = propsMap[rightItem] ?? "";
  if (LProp !== "") {
    armL = at(
      -38,
      6,
      node(
        "idleL",
        P("M0 0Q-25 16 -37 -11", "none", 5) +
          at(-37, -12, LProp + fist, 1, -17),
      ),
    );
  }
  if (RProp !== "") {
    armR = at(
      39,
      7,
      node(
        "idleR",
        P("M0 0Q23 19 34 -7", "none", 5) + at(34, -8, RProp + fist, 1, 12),
      ),
    );
  }

  const feet = rep(2, (index) => {
    const side = index ? 1 : -1;
    return at(
      side * 20,
      34,
      node(
        jazz
          ? index
            ? "kickA"
            : "kickB"
          : special
            ? ""
            : index
              ? "toeR"
              : "toeL",
        P(`M0 0Q${side * 6} 15 ${side * 13} 24`, "none", 5) +
          at(
            side * 15,
            25,
            ellipse(0, 0, 15, 7, INK) + line(-5, -3, 3, -3, PAPER, 1.1),
            1,
            side * 10,
          ),
      ),
    );
  });

  const face =
    circle(0, 0, 51, INK) +
    circle(0, 0, 48.2, PORCELAIN) +
    path("M-47 7Q-18 58 47 7A47 47 0 0 1 -47 7", SHADOW) +
    P("M30 -1C61 -1 64 48 32 41", "none", 1.7) +
    rep(2, (index) =>
      at(
        index ? 37 : -37,
        12,
        ellipse(0, 0, 6, 3.8, ROSE) +
          rep(3, (q) => line(q * 3 - 4, -1, q * 3 - 5, 1, RED, 0.8)),
      ),
    ) +
    circle(0, -6, 32, GOLD, INK, 3) +
    circle(0, -6, 26, PORCELAIN, INK, 2) +
    P("M-27 -12 Q-24 -26 -12 -31", "none", 1.5);

  const iris =
    circle(0, 0, 15.2, "#548ad3", INK, 1.7) +
    circle(0, 0, 9, INK) +
    circle(-4, -5, 4, PORCELAIN) +
    circle(5, 3, 1.6, GOLD);
  const eye =
    at(
      0,
      -6,
      node(
        "lid",
        node(
          cal ? "scan" : special ? "watchTool" : jazz ? "sideEye" : "curious",
          at(look, 0, iris),
        ),
      ),
    ) + node("smileEye", P("M-14 -3Q0 -18 14 -3", "none", 4));
  const moustache = node(
    "whisk",
    P(
      "M0 29C-13 9 -34 39 -45 18Q-43 45 -10 36Q-3 34 0 30C9 42 39 40 45 18C33 38 14 8 0 29Z",
      INK,
      2,
    ) + line(-30, 30, -21, 28, "#4971a1", 1.4),
  );

  let trimmings = "";
  if (jazz || hatKey === "hat") {
    trimmings = at(
      0,
      46,
      node(
        "bowtie",
        P("M0 0L-17 -9Q-25 0 -18 10L0 3L17 10Q23 2 17 -9Z", bow, 2.5) +
          circle(0, 1, 5, summer ? GOLD : RED, INK, 2),
      ),
    );
  }
  if (greeting) {
    trimmings = at(
      0,
      44,
      node(
        "scarf",
        P("M-19 6L-31 25L-19 28L-7 9Z", RED, 2.2) +
          P("M-27 -2Q0 9 26 -2L23 7Q0 17 -25 6Z", RED, 2) +
          line(-26, 18, -17, 21, PAPER, 3),
      ),
    );
  }

  let hat = "";
  if (hatKey === "cap") {
    hat =
      P("M-47 -40Q-31 -103 30 -80Q56 -73 63 -48Q34 -62 35 -42Z", RED) +
      P(
        "M-48 -48Q-9 -60 40 -48Q55 -45 46 -30Q7 -40 -48 -30Q-56 -37 -48 -48",
        PORCELAIN,
      ) +
      P("M-20 -62Q-12 -73 2 -74", "none", 2) +
      at(
        59,
        -50,
        node(
          "tuft",
          circle(0, 0, 13, PORCELAIN, INK, 2.8) + star(-3, 0, 6, GOLD),
        ),
      );
  }
  if (hatKey === "hat") {
    hat = summer
      ? P("M-38 -43Q-38 -85 -25 -82Q-6 -75 18 -82Q38 -85 38 -43Z", PAPER) +
        rect(-38, -60, 76, 15, RED, 2, INK, 2) +
        ellipse(0, -42, 60, 8, GOLD, INK, 3) +
        path("M26 -57Q44 -93 48 -88Q47 -70 26 -57", RED, INK, 2)
      : P("M-32 -42L-39 -92Q0 -99 38 -92L33 -42Z", INK) +
        rect(-35, -62, 70, 15, RED) +
        ellipse(0, -42, 59, 8, INK) +
        line(-28, -83, -25, -67, PAPER, 2) +
        star(23, -72, 8, GOLD);
  }
  if (hatKey === "beret") {
    hat = at(
      -2,
      -41,
      P(
        "M-46 6Q-75 -32 -12 -36L-14 -45L-5 -45L-3 -36C46 -43 65 -9 40 6Z",
        RED,
      ) +
        rect(-43, -3, 85, 8, INK, 4) +
        pPath("M-40 -15Q-34 -25 -15 -26", "none", PAPER, 2.5),
      1,
      12,
    );
  }
  if (hatKey === "phones") {
    hat =
      P("M-53 -3V-20C-53 -91 53 -91 53 -20V-3", "none", 8) +
      rep(2, (index) =>
        at(
          index ? 53 : -53,
          -3,
          rect(-11, -20, 22, 40, RED, 9, INK, 3) +
            line(-5, -10, -5, 9, GOLD, 2),
        ),
      );
  }
  if (hatKey === "witch") {
    hat =
      P("M-43 -45L23 -102L52 -80L28 -85L38 -41Z", INK) +
      ellipse(0, -42, 65, 10, INK) +
      P("M-25 -53L31 -57", "none", 7) +
      line(-28, -53, 31, -57, RED, 6) +
      star(14, -70, 10, GOLD);
  }

  if (actor === "books" || actor === "bookworm") {
    hat += at(
      22,
      -54,
      P("M0 0Q-7 -34 26 -41Q31 -9 0 0", GOLD, 2) +
        line(-5, 5, 21, -33, INK, 2) +
        line(9, -15, 19, -16, INK, 1.8),
    );
  }
  if (actor === "spooky") {
    hat += at(
      -39,
      -58,
      P(
        "M0 0Q-18 -14 -26 -4L-21 2L-15 1L-14 8L0 4L15 10L17 2L23 3L29 -4Q20 -12 0 0",
        RED,
        2,
      ) + circle(1, 1, 5, INK),
    );
  }
  if (actor === "maker" || actor === "artisan") {
    hat += at(
      18,
      -56,
      P("M-3 -38L4 -38L4 0L0 9L-3 0Z", GOLD, 2) +
        rect(-3, -42, 7, 8, RED, 1, INK, 2),
      1,
      28,
    );
  }
  if (actor === "oracle") {
    hat += at(
      -2,
      -69,
      path("M-3 -15Q-22 8 9 10Q-6 15 -13 3Q-18 -10 -3 -15Z", GOLD) +
        star(6, -1, 6, PAPER),
    );
  }

  const crown = node(jazz ? "tipHat" : greeting ? "bobHat" : "lightHat", hat);
  const figure =
    feet + armL + armR + face + eye + moustache + trimmings + crown;
  const bodyAnim = jazz
    ? "swingBody"
    : dj
      ? "musicBody"
      : special
        ? beat
          ? "braced"
          : "still"
        : greeting
          ? "greetBody"
          : "still";
  return at(
    x,
    y,
    node(jazz || special || dj ? "" : "swayAll", node(bodyAnim, figure)),
    size,
    rotate,
  );
}

function pPath(
  d: string,
  fill: string,
  strokeColor: string,
  width: number,
): string {
  return path(d, fill, strokeColor, width);
}

// --- Карточка портрета (сторис, «Твой год», каталог) ---
function wrapQuote(text: string, maxChars: number, maxLines: number): string[] {
  const words = clean(text)
    .split(/\s+/)
    .filter((word) => word !== "");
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
  if (rows.length > maxLines) {
    const head = rows.slice(0, maxLines - 1);
    const rest = rows.slice(maxLines - 1).join(" ");
    return [
      ...head,
      rest.length > maxChars ? `${rest.slice(0, maxChars - 1)}…` : rest,
    ];
  }
  return rows;
}

export type PersonalFact = readonly [string, string, string];

export function renderPortraitSvg(
  portrait: Portrait,
  opts: {
    uid?: string;
    personalFacts?: readonly PersonalFact[] | null;
    showHeader?: boolean;
  } = {},
): string {
  const uid = opts.uid ?? "p0";
  const showHeader = opts.showHeader !== false;
  const skin = portraitSkinOf(portrait);
  const [c1, c2, c3] = portraitPalette(portrait);
  const [titleA, titleB] = portraitTitleLines(portrait.title);
  const caption = wrapQuote(portrait.subtitle, 26, 3);
  const tag = clean(portrait.tag);
  const gufMode =
    skin.actor === "gigs"
      ? "jazz"
      : skin.actor === "regular"
        ? "greet"
        : "idle";

  let v = `<defs>
    <linearGradient id="pg-${esc(uid)}" x1="0" x2=".35" y1="0" y2="1"><stop stop-color="${c1}"/><stop offset="1" stop-color="${c2}"/></linearGradient>
    <pattern id="pd-${esc(uid)}" width="5" height="5" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".9" fill="${INK}"/></pattern>
    <filter id="pf-${esc(uid)}"><feTurbulence type="fractalNoise" baseFrequency=".67" numOctaves="3"/></filter>
  </defs>`;
  v +=
    background(`url(#pg-${esc(uid)})`) +
    rect(10, 10, 340, 620, "none", 5, INK, 1.8);
  if (showHeader) {
    v +=
      middle(43, 14, FULL_TITLE.toUpperCase(), INK, "tiny", 268) +
      line(23, 58, 337, 58, INK, 1.5) +
      star(31, 37, 8, INK) +
      star(329, 37, 8, INK);
  }
  v +=
    middle(112, 50, titleA, INK, "print", 306) +
    middle(163, 54, titleB, INK, "print", 308);
  v +=
    circle(180, 311, 121, c3) +
    circle(180, 311, 115, "none", INK, 1.5) +
    path(
      "M62 337Q182 268 298 337A121 121 0 0 1 62 337Z",
      `url(#pd-${esc(uid)})`,
    );
  v += sparkles([
    [57, 222, 14, INK],
    [41, 246, 6, INK],
    [103, 199, 7, RED],
    [300, 221, 9, PAPER],
    [324, 273, 6, RED],
    [45, 347, 10, PAPER],
    [308, 373, 8, INK],
    [277, 188, 11, RED],
  ]);
  if (skin.actor === "gigs") {
    v += note(63, 272, 0.92, 14) + note(286, 240, 0.85, -14);
  }
  v += renderGufen(
    180,
    322,
    skin.actor === "gigs" ? 1.12 : 1.18,
    skin.actor === "books" ? -3 : skin.actor === "murino" ? 6 : -5,
    skin.hat,
    {
      mode: gufMode,
      actor: skin.actor,
      leftItem: skin.left,
      rightItem: skin.right,
    },
  );
  v +=
    path("M11 444Q178 411 349 444V629H11Z", PAPER) +
    path("M11 444Q178 411 349 444", "none", INK, 1.6);
  const badgeWidth = Math.min(300, Math.max(191, tag.length * 11.3 + 32));
  v += at(
    180,
    438,
    node(
      "ticketIn",
      rect(-badgeWidth / 2, -20, badgeWidth, 45, INK, 3) +
        rect(-badgeWidth / 2, -24, badgeWidth, 44, GOLD, 3, INK, 2.4) +
        textEl(0, 5, 20, tag, INK, "strong", "middle", badgeWidth - 22),
      Math.round(0.15 * 10) + 1,
    ),
    1,
    -4,
  );

  const facts = opts.personalFacts ?? null;
  if (facts !== null && facts.length > 0) {
    v += caption
      .map((row, index) =>
        middle(
          489 + index * 24,
          index === 2 ? 20 : 19,
          row,
          INK,
          index === 2 ? "strong" : "pen",
          308,
        ),
      )
      .join("");
    v += line(27, 551, 333, 551, INK, 1.2);
    v += facts
      .map(([value, unit1, unit2], index) => {
        const dx = 306 / facts.length;
        const x = 27 + dx * (index + 0.5);
        return (
          (index > 0 ? line(x - dx / 2, 560, x - dx / 2, 616, INK, 1.1) : "") +
          textEl(x, 588, 33, value, "#c42d22", "print", "middle") +
          textEl(x, 606, 13, unit1, INK, "strong", "middle", dx - 10) +
          (unit2 !== ""
            ? textEl(x, 620, 13, unit2, INK, "strong", "middle", dx - 10)
            : "")
        );
      })
      .join("");
  } else {
    v += caption
      .map((row, index) =>
        middle(
          508 + index * 35,
          index === 2 ? 26 : 23,
          row,
          INK,
          index === 2 ? "strong" : "pen",
          304,
        ),
      )
      .join("");
    v +=
      star(179, 607, 7, RED) +
      line(104, 607, 157, 607, INK, 1) +
      line(201, 607, 254, 607, INK, 1);
  }
  v += `<rect width="360" height="640" filter="url(#pf-${esc(uid)})" opacity=".16" class="paper-grain"/>`;
  return svgWrap(v);
}

// --- Иллюстрация коттеджа ---
function summerHouseSvg(uid: string): string {
  const fir = (x: number, y: number, scale: number, color: string): string =>
    at(
      x,
      y,
      path(
        "M-3 0V-21L-32 -17L-18 -44L-26 -40L-12 -67L-19 -63L0 -110L18 -64L11 -68L25 -40L17 -44L32 -17L3 -21V0Z",
        color,
      ),
      scale,
    );
  const win = (x: number, y: number, w: number, h: number): string =>
    at(
      x,
      y,
      rect(-3, -3, w + 6, h + 6, PAPER, 1, INK, 2) +
        rect(0, 0, w, h, GOLD, 0, INK, 2) +
        path(`M1 1H${w - 1}L1 ${h - 1}Z`, "#ffeaa4") +
        line(w / 2, 1, w / 2, h - 1, INK, 2) +
        line(0, h * 0.36, w, h * 0.36, INK, 1.8),
    );
  let a = `<defs><linearGradient id="sum-${esc(uid)}" x2="0" y2="1"><stop stop-color="#88cbd5"/><stop offset=".54" stop-color="#ffdeb4"/><stop offset="1" stop-color="#ff915b"/></linearGradient></defs>`;
  a += rect(16, 190, 328, 288, `url(#sum-${esc(uid)})`, 3, INK, 3);
  a +=
    circle(245, 253, 57, "#ffb04a") +
    rep(5, (index) =>
      line(
        202 - index * 4,
        275 + index * 6,
        293 + index * 3,
        275 + index * 6,
        "#ffe0ab",
        2.4,
      ),
    );
  a +=
    path("M17 337Q107 254 204 316Q281 263 343 297V477H17Z", "#7eac97") +
    rep(11, (index) =>
      fir(
        36 + index * 28,
        383 + 8 * Math.sin(index),
        0.55 + rnd(index) * 0.42,
        "#367678",
      ),
    ) +
    path("M17 389Q234 347 343 389V477H17Z", "#b7ce78") +
    path("M18 453Q159 412 342 427V477H18Z", "#639d76") +
    node("smoke", path("M180 268q-22 -13 0 -25t-3 -28", "none", PAPER, 5)) +
    rect(170, 258, 19, 66, "#914638", 1, INK, 2) +
    rect(167, 257, 25, 8, "#ec784b", 1, INK, 2) +
    path("M62 336L127 254L189 336V418H62Z", "#f29153", INK, 3) +
    rect(189, 336, 76, 82, "#a84334", 0, INK, 3) +
    rep(9, (index) =>
      line(64, 345 + index * 8, 263, 345 + index * 8, "#873f38", 1.2),
    ) +
    path("M127 254L211 254L278 338H191Z", RED, INK, 3) +
    rep(6, (index) =>
      line(144 + index * 12, 259, 201 + index * 12, 331, "#9b3336", 1.6),
    ) +
    path("M45 344L127 245L206 344H192L127 264L60 344Z", PAPER, INK, 3) +
    circle(126, 312, 15, PAPER, INK, 2) +
    circle(126, 312, 11, GOLD, INK, 2) +
    line(126, 301, 126, 323, INK, 2) +
    line(115, 312, 137, 312, INK, 2) +
    win(79, 354, 37, 35) +
    win(209, 354, 33, 30) +
    rect(137, 348, 34, 67, INK, 2, PAPER, 3) +
    win(144, 355, 20, 24) +
    circle(162, 394, 2.4, GOLD) +
    rect(53, 410, 222, 10, INK, 2) +
    rect(56, 409, 214, 5, PAPER, 1, INK, 1.6) +
    rep(3, (index) =>
      rect(
        131 - index * 5,
        415 + index * 7,
        48 + index * 10,
        8,
        "#f19554",
        1,
        INK,
        2,
      ),
    ) +
    fir(42, 443, 0.88, INK) +
    fir(309, 412, 1.11, INK) +
    fir(323, 433, 0.62, "#26665c") +
    path("M18 248Q89 313 171 281Q234 324 343 232", "none", INK, 1.8) +
    [
      [31, 259],
      [62, 275],
      [95, 283],
      [134, 289],
      [166, 284],
      [195, 293],
      [227, 293],
      [260, 286],
      [293, 270],
      [328, 245],
    ]
      .map(([x, y], index) =>
        at(
          x ?? 0,
          y ?? 0,
          line(0, 0, 0, 6, INK, 2) +
            node(
              "bulb",
              circle(0, 9, 5, index % 2 ? PAPER : GOLD, INK, 1.4),
              index + 1,
            ),
        ),
      )
      .join("") +
    path(
      "M58 226q6 -3 13 3q4 -9 13 -8M83 239q6 -3 10 2q4 -7 11 -6",
      "none",
      INK,
      2,
    ) +
    ellipse(260, 464, 61, 6, "#397062") +
    renderGufen(256, 409, 0.84, 6, "phones") +
    rep(8, (index) =>
      at(
        26 + index * 13,
        451 + rnd(index) * 18,
        star(0, 0, 6, index % 2 ? PAPER : GOLD),
      ),
    ) +
    rect(16, 190, 328, 288, "none", 3, INK, 3);
  return a;
}

function chatCounter(
  community: CommunitySnapshot,
  key: CommunitySnapshot["chat"]["counters"][number]["key"],
  fallbackCount: number,
  fallbackLabel: string,
): { count: number; label: string; note: string | null } {
  const found = community.chat.counters.find((counter) => counter.key === key);
  return found === undefined
    ? { count: fallbackCount, label: fallbackLabel, note: null }
    : { count: found.count, label: found.label, note: found.note };
}

function formatCount(value: number): string {
  return value.toLocaleString("ru-RU").replace(/\u00a0/g, " ");
}

function pluralMeetups(count: number): string {
  if (count % 10 === 1 && count % 100 !== 11) return "сходка";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) {
    return "сходки";
  }
  return "сходок";
}

function sharedMeetupsPhrase(count: number): string {
  if (count % 10 === 1 && count % 100 !== 11) return "общая сходка";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) {
    return "общие сходки";
  }
  return "общих сходок";
}

// --- SVG кадра истории ---
export function renderSlideSvg(
  slide: Slide,
  view: SlideRenderView,
): RenderedSlide {
  const community = view.community;
  const personal = view.personal;
  const tone = slide.tone ?? "Q";
  const [ga, gc, gd] = gradientByTone[tone] ?? gradientByTone.Q;
  const ink = tone === "I" ? PAPER : INK;
  const uid = `s-${slide.id}`;
  const beat = view.beat === 1;
  let extraDefs = "";
  let out = `<defs>
    <linearGradient id="wash-${esc(uid)}" x1="0" y1="0" x2=".66" y2="1"><stop stop-color="${ga}"/><stop offset=".59" stop-color="${gc}"/><stop offset="1" stop-color="${gd}"/></linearGradient>
    <radialGradient id="sun-${esc(uid)}" cx=".2" cy=".35" r=".61"><stop stop-color="#fff5c3" stop-opacity=".48"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></radialGradient>
    <pattern id="dots-${esc(uid)}" width="4" height="4" patternUnits="userSpaceOnUse"><circle cx="1" cy="1" r=".75" fill="${INK}"/></pattern>
    <filter id="fib-${esc(uid)}"><feTurbulence type="fractalNoise" baseFrequency=".67" numOctaves="3" stitchTiles="stitch"/></filter>
  </defs>`;
  out +=
    background(`url(#wash-${esc(uid)})`) +
    background(`url(#sun-${esc(uid)})`) +
    group(
      "",
      rep(7, (index) => circle(406, 657, 230 + 9 * index, "none", PAPER, 1.5)),
      "rings",
    );
  const header =
    line(18, 54, 342, 54, ink, 1.5) +
    textEl(
      19,
      43,
      12,
      slide.id === "cover" ? "ЯНВАРЬ — ДЕКАБРЬ" : "СОЛЕГУФИКИ",
      ink,
      "tiny",
    ) +
    textEl(342, 43, 12, `ВЫПУСК 26 / ${slide.index + 1}`, ink, "tiny", "end");
  const panel = (
    x: number,
    y: number,
    w: number,
    h: number,
    color: string,
  ): string => rect(x, y, w, h, color, 0, INK, 3);
  const lead = (text: string, size = 43): string =>
    middle(129, size, text, INK, "print", 306);
  const say = (rows: readonly string[], y = 507): string =>
    lines(180, y, 29, 22, rows, INK, "pen", "middle");
  let overlay: SlideOverlay | null = null;

  switch (slide.kind) {
    case "cover": {
      const yaNePridu = chatCounter(
        community,
        "ya_ne_pridu",
        36,
        "«Я не приду»",
      );
      const total = community.meetups.total_count;
      out +=
        middle(118, 56, "Солегуфики:", INK, "print", 313) +
        middle(163, 34, "Распаковка 2026", RED, "pen");
      out +=
        circle(180, 326, 143, GOLD) +
        circle(180, 326, 139, "none", INK, 1.3) +
        path(
          "M42 347Q175 243 318 348A140 140 0 0 1 42 347Z",
          `url(#dots-${esc(uid)})`,
        );
      out += sparkles([
        [57, 220, 15, RED],
        [96, 202, 7, INK],
        [306, 227, 12, INK],
        [317, 382, 11, RED],
        [42, 372, 9, INK],
        [297, 395, 6, INK],
      ]);
      out += renderGufen(180, 326, 1.46, -4, "cap", { mode: "greet" });
      out +=
        node(
          "stamp",
          arc(118, 436, 194, 44, -6, PAPER, yaNePridu.label, 23),
          3,
        ) +
        node(
          "stamp",
          arc(263, 453, 121, 47, 5, SKY, `${yaNePridu.count} раз`, 22),
          6,
        );
      out += node(
        "rise",
        middle(559, 62, `${total} ${pluralMeetups(total)}`, INK, "print", 286) +
          middle(599, 23, "А всё-таки собрались!", INK, "pen"),
        8,
      );
      break;
    }
    case "calendar": {
      const self =
        beat && personal !== null && personal.meetups.attended_count > 0;
      const monthsAll = monthCounts(community);
      const letters = "ЯФМАМИИАСОНД";
      let cells = "";
      monthsAll.forEach((count, index) => {
        const x = 43 + index * 25;
        cells += textEl(
          x,
          420,
          13,
          letters[index] ?? "",
          INK,
          "tiny",
          "middle",
        );
        for (let z = 0; z < count; z++) {
          const mineHere =
            self &&
            personal !== null &&
            z <
              (personal.meetups.by_month.find(
                (entry) => entry.month === index + 1,
              )?.count ?? 0);
          cells += at(
            x,
            385 - z * 30,
            circle(0, 0, 10, self ? PAPER : SKY, INK, 1.4) +
              (mineHere
                ? node(
                    "mark",
                    circle(0, 0, 10, RED, INK, 1.5) +
                      path("M-4 0L-1 4L5 -4", "none", PAPER, 2.2),
                    Math.round(1.2 + index * 0.7),
                  )
                : circle(0, 0, 2.7, INK)),
          );
        }
      });
      const total = community.meetups.total_count;
      const calSub =
        self && personal !== null
          ? [`${pluralMeetups(personal.meetups.attended_count)}`, "за год"]
          : ["сходок", "за год"];
      out +=
        rect(20, 88, 328, 400, INK, 6) +
        rect(15, 83, 328, 400, PAPER, 6, INK, 2.5) +
        rect(15, 83, 328, 58, INK, 5) +
        rep(7, (index) => rect(43 + index * 44, 71, 9, 27, PAPER, 4, INK, 2)) +
        middle(124, 23, "Календарь на 2026-й", PAPER, "print") +
        node(
          "mark",
          textEl(
            84,
            242,
            86,
            self && personal !== null
              ? String(personal.meetups.attended_count)
              : String(total),
            RED,
            "print",
            "middle",
          ),
        ) +
        lines(161, 202, 28, 23, calSub, INK, "strong") +
        cells +
        middle(
          459,
          14,
          self && personal !== null
            ? personal.meetups.attended_count === 1
              ? "Твоя встреча — красным"
              : "Твои встречи — красным"
            : "Февраль — четыре встречи",
          INK,
          "tiny",
        ) +
        renderGufen(278, 563, 0.73, -4, "beret", { mode: "cal", look: -3 }) +
        lines(
          22,
          542,
          26,
          20,
          ["С января по октябрь", "ни месяца без встреч."],
          INK,
          "pen",
        );
      break;
    }
    case "companions": {
      const companions = slide.companions ?? [];
      const first = companions[0];
      out += lead("С кем чаще");
      out +=
        circle(180, 282, 134, SKY, INK, 1.6) +
        path(
          "M52 308Q176 232 308 308A134 134 0 0 1 52 308Z",
          `url(#dots-${esc(uid)})`,
        );
      out +=
        renderGufen(104, 290, 0.86, -9, "beret", { look: 5 }) +
        renderGufen(254, 284, 0.88, 9, "hat", { look: -5 });
      if (first !== undefined) {
        out += arc(
          180,
          405,
          250,
          52,
          -4,
          GOLD,
          `${first.sharedMeetups} ${sharedMeetupsPhrase(first.sharedMeetups)}`,
          24,
        );
      }
      const rowsY = 444;
      companions.slice(0, 3).forEach((companion, index) => {
        const y = rowsY + index * 52;
        out += rect(28, y, 304, 46, PAPER, 14, INK, 2);
        const avatar = companion.avatarDataUrl;
        if (avatar !== null && avatar !== undefined) {
          out += `<defs><clipPath id="av-${index}-${esc(uid)}"><circle cx="58" cy="${y + 23}" r="17"/></clipPath></defs>`;
          out += `<image href="${esc(avatar)}" x="41" y="${y + 6}" width="34" height="34" clip-path="url(#av-${index}-${esc(uid)})"/>`;
          out += circle(58, y + 23, 17, "none", INK, 2);
        } else {
          out +=
            circle(58, y + 23, 17, SKY, INK, 2) +
            textEl(58, y + 29, 16, companion.initials, INK, "strong", "middle");
        }
        out +=
          textEl(90, y + 20, 18, companion.displayName, INK, "strong") +
          textEl(
            90,
            y + 37,
            12,
            `${companion.sharedMeetups} ${sharedMeetupsPhrase(companion.sharedMeetups)}`,
            "#496387",
            "pen",
          );
      });
      out += middle(
        618,
        13,
        "Напарники не попадают на экспортируемую карточку 9:16",
        INK,
        "tiny",
        316,
      );
      break;
    }
    case "memory_jazz": {
      const visits = personal?.memories.jazz_visits_count ?? 1;
      const both = visits === 2;
      const second = beat;
      out +=
        panel(16, 76, 328, 419, second ? SKY : GOLD) +
        path("M121 78L229 78L339 446L22 446Z", second ? "#ffd67d" : "#fff0c8") +
        ellipse(180, 450, 127, 11, second ? "#db995b" : "#e9b46b") +
        ellipse(180, 450, 127, 11, `url(#dots-${esc(uid)})`);
      out +=
        middle(112, 15, second ? "29 АВГУСТА" : "31 ЯНВАРЯ", INK, "tiny") +
        middle(
          173,
          second ? 49 : 55,
          second ? "Снова джаз." : "Джаз.",
          INK,
          "print",
        );
      out +=
        note(63, 327, 1.15, -7) +
        note(286, 263, 0.87, 16) +
        note(306, 324, 0.9, -17) +
        sparkles([
          [78, 242, 10, INK],
          [291, 392, 9, INK],
          [49, 277, 6, RED],
        ]);
      out += renderGufen(182, 350, 1.38, 0, "hat", {
        mode: "jazz",
        beat: second,
      });
      out +=
        rect(18, 462, 324, 31, PAPER, 0, INK, 2) +
        rep(17, (index) =>
          line(18 + index * 19, 462, 18 + index * 19, 493, INK, 1.25),
        ) +
        rep(16, (index) =>
          [0, 1, 3, 4, 5].includes(index % 7)
            ? rect(33 + index * 19, 463, 9, 17, INK, 1)
            : "",
        );
      out += node(
        "rise",
        middle(
          555,
          second ? 31 : 34,
          second ? "И снова приоделись." : "Приоделись.",
          INK,
          "pen",
        ),
        2,
      );
      if (second) {
        out += node(
          "stamp",
          middle(
            598,
            24,
            both ? "Оба раза с тобой." : "Тот самый джазовый вечер.",
            INK,
            "print",
          ),
          5,
        );
      }
      break;
    }
    case "memory_dnd": {
      const dnd = community.conditional_stories.dnd;
      const players = dnd.players_count;
      out +=
        lead("Бросай кубик!") +
        middle(167, 17, "D&D  /  28 ФЕВРАЛЯ", INK, "tiny") +
        renderGufen(198, 319, 1.3, 6, "witch", { leftItem: "die" }) +
        at(
          111,
          416,
          node(
            "stamp",
            rect(-52, -52, 104, 104, PAPER, 15, INK, 4) +
              rep(6, (index) =>
                circle(
                  index % 2 ? 22 : -22,
                  -28 + 28 * Math.floor(index / 2),
                  7.5,
                  INK,
                ),
              ),
            1,
          ),
          1,
          -16,
        ) +
        say(
          [
            dnd.has_gm
              ? `${players} игроков и один мастер.`
              : `${players} игроков за одним столом.`,
            "Вот так мы впервые за год",
            "сели играть в D&D.",
          ],
          536,
        );
      break;
    }
    case "memory_murino": {
      out +=
        lead("Заходи, разувайся") +
        middle(172, 17, "МУРИНО  /  1 МАРТА", INK, "tiny") +
        circle(180, 315, 129, SKY) +
        renderGufen(170, 305, 1.15, -4, "beret", { leftItem: "mug" }) +
        at(
          225,
          406,
          circle(33, 0, 27, GOLD, INK, 4) +
            circle(33, 0, 16, SKY, INK, 3) +
            rect(-41, -38, 83, 85, GOLD, 17, INK, 4) +
            ellipse(0, -32, 41, 12, PAPER, INK, 4) +
            ellipse(0, -30, 32, 8, INK),
          1,
          8,
        ) +
        say(
          [
            "У этой сходки есть один",
            "явный плюс. Можно весь вечер",
            "просидеть в тапочках.",
          ],
          521,
        );
      break;
    }
    case "memory_oprichnik": {
      const mentions =
        community.conditional_stories.oprichnik_goyda.chat_mentions;
      out +=
        lead("День опричника") +
        middle(174, 16, "КНИЖНЫЙ КЛУБ #2  /  15 АВГУСТА", INK, "tiny") +
        middle(203, 21, "А теперь хором…", INK, "pen") +
        renderGufen(178, 328, 1.2, -4, "beret", {
          actor: "books",
          leftItem: "book",
        }) +
        node("stamp", arc(177, 420, 239, 62, -7, GOLD, "Гойда!", 42), 4) +
        say(["В нашем чате за год", `прозвучало ${mentions} раз.`], 535);
      break;
    }
    case "community_barhopping": {
      const bars = community.highlights.barhopping;
      const answered = view.barsAnswer !== null;
      out += rep(22, (index) =>
        at(
          96,
          164 + index * 13,
          rect(0, 0, 264, 4, `url(#dots-${esc(uid)})`),
          1,
          -13,
        ),
      );
      out +=
        textEl(18, 120, 56, "Бар за баром", INK, "print", "start", 321) +
        path(
          "M40 190C133 127 323 166 311 225S59 224 54 287S222 334 308 311",
          "none",
          INK,
          7,
        );
      const points: ReadonlyArray<readonly [number, number]> = [
        [40, 190],
        [77, 173],
        [119, 164],
        [168, 162],
        [210, 164],
        [253, 171],
        [292, 186],
        [311, 222],
        [278, 247],
        [217, 251],
        [151, 251],
        [92, 257],
        [55, 279],
        [98, 326],
        [165, 335],
      ];
      out += rep(answered ? 15 : 8, (index) => {
        const point = points[index];
        if (point === undefined) return "";
        return at(
          point[0],
          point[1],
          node(
            "pop",
            circle(0, 0, 9, index < 8 ? PAPER : RED, INK, 2),
            index + 1,
          ),
        );
      });
      out += renderGufen(272, 321, 0.74, 12, "beret", { leftItem: "map" });
      out += arc(
        175,
        408,
        288,
        61,
        -4,
        PAPER,
        answered
          ? `${bars.bars_spring} весной, ${bars.bars_autumn} осенью`
          : "Сколько баров в сумме?",
        20,
      );
      out += middle(
        582,
        19,
        answered
          ? `Пешком около ${Math.ceil(bars.distance_km_min)}–${Math.floor(bars.distance_km_max)} км`
          : "За весенний и осенний бархоппинги.",
        INK,
        "pen",
        294,
      );
      overlay = { kind: "bars", answered, answer: view.barsAnswer };
      break;
    }
    case "memory_cottage": {
      out +=
        lead("Лето за городом") +
        middle(165, 16, "КОТТЕДЖ  /  18 ИЮЛЯ", INK, "tiny") +
        summerHouseSvg(uid) +
        middle(533, 26, "В этот раз я взял с собой", INK, "print", 292) +
        middle(566, 30, "зубную щётку.", INK, "print") +
        middle(605, 21, "Дом-то сняли на пару дней.", INK, "pen");
      break;
    }
    case "community_music": {
      const music = community.highlights.music;
      const topArtist = music.top_artists[0]?.name ?? "Enter Shikari";
      out +=
        panel(16, 71, 328, 293, PAPER) +
        textEl(33, 113, 22, "Коттедж × Хэллоуин", INK, "print") +
        circle(117, 236, 99, INK) +
        rep(15, (index) =>
          circle(117, 236, 35 + 4 * index, "none", "#526085", 0.72),
        ) +
        circle(117, 236, 31, GOLD) +
        circle(117, 236, 5, INK) +
        at(
          117,
          236,
          node(
            "spinVinyl",
            path(
              "M-65 -43A78 78 0 0 1 -31 -71 M31 71A78 78 0 0 1 65 43",
              "none",
              SKY,
              3,
            ) + circle(15, 9, 6, RED),
          ),
        ) +
        note(291, 143, 1, 16) +
        renderGufen(242, 246, 0.98, 7, "phones", { look: -6 }) +
        arc(187, 355, 190, 57, -6, SKY, `${music.total_tracks} трека`, 32) +
        lines(
          21,
          420,
          26,
          21,
          [
            `Чаще всех в подборках —`,
            `${topArtist}. А вот эта песня`,
            "попала в обе.",
          ],
          PAPER,
        ) +
        at(
          180,
          547,
          rect(-160, -39, 320, 78, PAPER, 4, INK, 2) +
            textEl(
              0,
              10,
              30,
              clean(music.crossover_track),
              INK,
              "print",
              "middle",
              284,
            ),
          1,
          -3,
        );
      break;
    }
    case "community_genres": {
      const genres = community.highlights.music.genres_overall.slice(0, 6);
      out +=
        lead("Поставь что-нибудь") +
        middle(174, 24, "Ну, на свой вкус.", INK, "pen");
      const maxPct = Math.max(1, ...genres.map((genre) => genre.share_pct));
      out += genres
        .map((genre, index) => {
          const barWidth = Math.round((genre.share_pct / maxPct) * 247);
          return at(
            22,
            209 + 51 * index,
            node(
              "fly",
              rect(0, 0, 316, 42, PAPER, 3, INK, 1.8) +
                rect(1, 1, barWidth, 40, GOLD, 2) +
                textEl(10, 27, 16, clean(genre.label), INK, "strong") +
                textEl(305, 27, 17, `${genre.share_pct}%`, INK, "tiny", "end"),
              index + 1,
            ),
          );
        })
        .join("");
      out += say(["И это мы ещё только", "два плейлиста послушали!"], 556);
      break;
    }
    case "community_cinema": {
      const cinema = community.highlights.cinema;
      const spun = view.moviePick !== null && view.moviePick !== "";
      out += lead("Кинорулетка");
      out += at(
        180,
        294,
        node(
          spun ? "filmSpin" : "filmWait",
          circle(0, 0, 133, INK) +
            circle(0, 0, 127, "none", SKY, 1) +
            rep(36, (index) =>
              at(
                0,
                0,
                rect(-2, -125, 4, 8, index % 6 ? PAPER : RED, 1),
                1,
                index * 10,
              ),
            ) +
            rep(6, (index) =>
              at(
                0,
                0,
                circle(0, -88, 23, PAPER) +
                  circle(0, -88, 17, "none", SKY, 1.5),
                1,
                index * 60,
              ),
            ) +
            circle(0, -88, 17, RED) +
            star(0, -88, 11, GOLD),
        ),
      );
      out +=
        circle(180, 294, 61, GOLD, PAPER, 4) +
        renderGufen(180, 301, 0.62, -3, "beret") +
        path("M164 151H196L180 180Z", RED, INK, 2) +
        arc(
          180,
          432,
          249,
          50,
          -4,
          GOLD,
          `${cinema.total_films} фильма в заявках`,
          22,
        );
      if (spun && view.moviePick !== null) {
        const pick = clean(view.moviePick);
        out += node(
          "filmResult",
          middle(503, 15, "ИЗ ПРЕДЛОЖЕННЫХ", INK, "tiny") +
            middle(
              546,
              28,
              pick,
              INK,
              "print",
              Math.min(311, pick.length * 16.5),
            ),
          2,
        );
      }
      overlay = { kind: "cinema", spun };
      break;
    }
    case "memory_halloween": {
      const halloween = community.conditional_stories.halloween;
      out +=
        lead("Хэллоуин") +
        middle(164, 15, "31 ОКТЯБРЯ  ·  ЛЕКТОРИЙ", INK, "tiny") +
        panel(20, 180, 320, 246, SKY) +
        renderGufen(179, 314, 1.12, 8, "witch", { look: 4, actor: "spooky" }) +
        arc(176, 424, 248, 56, -5, GOLD, "Четыре доклада", 25) +
        say(
          [
            "В одной квартире в этот вечер",
            "говорили про биологию, ИИ,",
            "аукционы и ужасы на VHS.",
          ],
          505,
        );
      break;
    }
    case "community_auction_totals": {
      const auction = community.auction;
      const struck = beat;
      out +=
        middle(96, 19, "31 октября  ·  Хэллоуин", INK, "pen") +
        panel(16, 185, 328, 241, SKY) +
        circle(128, 304, 104, "#d7e8ef") +
        rect(18, 390, 324, 34, "#f8aa66", 1, INK, 3) +
        rect(232, 379, 93, 11, INK, 4) +
        rect(239, 374, 79, 6, GOLD, 2, INK, 2) +
        renderGufen(128, 316, 1.05, 0, "witch", {
          mode: "auction",
          beat: struck,
          look: 5,
        });
      if (!struck) {
        out +=
          middle(159, 57, "Аукцион", INK, "print") +
          arc(180, 500, 266, 56, -4, GOLD, "Ударить молотком", 23) +
          middle(584, 23, "Раз, два…", INK, "pen");
      } else {
        out +=
          node(
            "impactLines",
            path(
              "M294 338L312 316M299 349L327 342M267 329L268 314",
              "none",
              RED,
              4,
            ),
            4,
          ) +
          node("stamp", middle(161, 61, "Продано!", RED, "print", 281), 4) +
          node(
            "stamp",
            arc(
              178,
              456,
              249,
              63,
              -5,
              GOLD,
              `${formatCount(auction.revenue_rub)} ₽`,
              44,
            ),
            5,
          ) +
          node(
            "rise",
            middle(
              532,
              24,
              `${auction.lots_sold} лота обрели хозяев.`,
              INK,
              "print",
            ) +
              middle(
                563,
                15,
                `${auction.participants_count} участников · ${auction.buyers_count} покупателей · ${auction.bids_total} ставки`,
                INK,
                "",
                308,
              ) +
              middle(604, 21, "Спасибо тем, кто их сделал.", INK, "pen"),
            6,
          );
      }
      break;
    }
    case "personal_auction": {
      const auction = personal?.auction ?? null;
      const creator = auction?.creator ?? null;
      const bidding = auction?.bidding ?? null;
      const predictions = auction?.predictions ?? null;
      const raffle = auction?.raffle ?? null;
      const sets = auction?.lot_sets_collected ?? [];
      const hasBids =
        (bidding !== null && bidding.bids_count > 0) ||
        (bidding !== null && bidding.purchases.length > 0);
      const isWorksOnly = creator !== null && !hasBids;
      out += lead(isWorksOnly ? "Твои работы" : "Твой аукцион");
      if (!isWorksOnly) out += middle(176, 21, "Ставки сделаны!", INK, "pen");
      out += circle(180, 314, 122, PAPER, INK, 1.6);
      out += renderGufen(180, 326, 1.18, -6, isWorksOnly ? "beret" : "hat", {
        actor: isWorksOnly ? "artisan" : "",
        leftItem: isWorksOnly ? "brush" : "-",
        rightItem: isWorksOnly ? "-" : "paddle",
      });
      const badges: string[] = [];
      const lines: string[] = [];
      if (creator !== null) {
        badges.push(`${creator.lots_count} ${pluralLots(creator.lots_count)}`);
        lines.push(
          `Лотов: ${creator.lots_count} · ставок на лоты: ${creator.bids_count}`,
        );
        lines.push(`выручка: ${formatCount(creator.sold_revenue_rub)} ₽`);
      }
      if (
        bidding !== null &&
        (bidding.bids_count > 0 || bidding.purchases.length > 0)
      ) {
        badges.push(`${bidding.bids_count} ставок`);
        lines.push(
          `Ставок: ${bidding.bids_count} · лотов в борьбе: ${bidding.lots_bid_on_count}`,
        );
        if (bidding.purchases.length > 0) {
          lines.push(`покупок: ${bidding.purchases.length}`);
        }
      }
      if (predictions !== null && predictions.guessed_count > 0) {
        badges.push(
          `${predictions.guessed_count} ${pluralHits(predictions.guessed_count)}`,
        );
        if (predictions.is_prophet) {
          lines.push("Максимум попаданий —");
          lines.push("номинация «Пророк Аукциона»");
        } else {
          lines.push(`Точных прогнозов: ${predictions.guessed_count}`);
        }
      }
      if (raffle !== null) {
        badges.push(
          raffle.won ? "Победа в розыгрыше" : `Билет №${raffle.ticket_number}`,
        );
        lines.push(
          raffle.won
            ? `Билет №${raffle.ticket_number} — счастливый`
            : `Билет розыгрыша №${raffle.ticket_number}`,
        );
      }
      if (sets.length > 0) {
        badges.push(`Сетов: ${sets.length}`);
        lines.push(`Собрано сетов: ${sets.length}`);
      }
      const creatorAsset =
        creator?.lots.find(
          (lot) => isValidImageAsset(lot.image_asset) && lot.sold,
        ) ?? creator?.lots.find((lot) => isValidImageAsset(lot.image_asset));
      const purchaseAsset = bidding?.purchases.find((lot) =>
        isValidImageAsset(lot.image_asset),
      );
      const imageAsset =
        creatorAsset?.image_asset ?? purchaseAsset?.image_asset ?? null;
      const imageBox = { x: 268, y: 474, size: 76, radius: 12 } as const;
      if (imageAsset !== null) {
        extraDefs += `<clipPath id="auc-pic-${esc(uid)}"><rect x="${imageBox.x}" y="${imageBox.y}" width="${imageBox.size}" height="${imageBox.size}" rx="${imageBox.radius}"/></clipPath>`;
        out += `<image href="${esc(imageAsset)}" x="${imageBox.x}" y="${imageBox.y}" width="${imageBox.size}" height="${imageBox.size}" preserveAspectRatio="xMidYMid slice" clip-path="url(#auc-pic-${esc(uid)})"/>`;
      }
      const badge = badges[0] ?? "Участник аукциона";
      out += arc(184, 436, 240, 56, -4, SKY, clean(badge), 24);
      const metricRows = lines.slice(0, 6).map((row) => clean(row));
      const metricX = imageAsset === null ? 180 : 16;
      const metricWidth = imageAsset === null ? 312 : 232;
      const metricAnchor = imageAsset === null ? "middle" : "start";
      metricRows.forEach((row, index) => {
        out += textEl(
          metricX,
          492 + index * 24,
          22,
          row,
          INK,
          "pen",
          metricAnchor,
          metricWidth,
        );
      });
      break;
    }
    case "community_chat": {
      if (beat) {
        const advance = chatCounter(
          community,
          "do_in_advance",
          13,
          "«Делай всё заранее»",
        );
        out +=
          middle(114, 39, "«Делай всё", INK, "print") +
          middle(163, 48, "заранее»", INK, "print") +
          renderGufen(184, 299, 1.08, -7, "beret") +
          node(
            "stamp",
            arc(
              174,
              414,
              270,
              57,
              -4,
              GOLD,
              `${advance.count} сообщений за год`,
              22,
            ),
            2,
          ) +
          middle(
            507,
            20,
            advance.note !== null && advance.note !== ""
              ? clean(
                  `Последнее — ${advance.note.replace(/^Последнее\s*—\s*/u, "")}`,
                )
              : "Последнее — 25 декабря.",
            INK,
            "strong",
            271,
          ) +
          node("rise", say(["До Нового года ещё", "целая неделя!"], 557), 6);
      } else {
        const beglov = chatCounter(community, "beglov", 39, "Беглов");
        const topDrop = chatCounter(community, "top_drop", 9, "«Топ дроп»");
        const iBezNas = chatCounter(community, "i_bez_nas", 33, "«И без нас»");
        out +=
          lead("А в чате…") +
          renderGufen(185, 268, 1.12, -12, "phones") +
          rep(3, (index) =>
            node(
              "stamp",
              arc(
                161 + (index % 2) * 37,
                381 + index * 65,
                256,
                51,
                index % 2 ? 4 : -4,
                index === 1 ? GOLD : PAPER,
                [
                  `${topDrop.label}   × ${topDrop.count}`,
                  `${beglov.label}      × ${beglov.count}`,
                  `${iBezNas.label}      × ${iBezNas.count}`,
                ][index] ?? "",
                22,
              ),
              index * 2 + 1,
            ),
          ) +
          middle(
            584,
            18,
            "Столько совпадений нашёл поиск по чату.",
            INK,
            "pen",
            312,
          );
      }
      break;
    }
    case "community_dates": {
      out +=
        lead("Вопрос года") +
        panel(20, 164, 320, 296, PAPER) +
        middle(219, 35, "А свидания", INK, "print") +
        middle(263, 40, "существуют?", RED, "print") +
        renderGufen(174, 392, 0.88, -9, "hat", { look: 6 }) +
        node(
          "answerPause",
          middle(525, 32, "Узнаем", INK, "print") +
            middle(569, 33, "в следующем году.", INK, "print", 301) +
            path("M98 584Q205 578 309 584", "none", RED, 4),
          3,
        );
      break;
    }
    case "community_secret_santa": {
      const participants = community.highlights.secret_santa.participants_count;
      out +=
        lead("Тайный Санта") +
        renderGufen(174, 280, 1.32, -5, "cap", { mode: "greet" }) +
        rep(3, (index) =>
          at(
            89 + index * 91,
            404 + (index % 2) * 18,
            rect(-39, -42, 78, 73, index === 1 ? RED : SKY, 3, INK, 3) +
              rect(-44, -52, 88, 16, PAPER, 3, INK, 3) +
              rect(-6, -52, 12, 83, INK),
            1,
            index * 8 - 8,
          ),
        ) +
        say(
          [
            `${participants} участников. А 26 декабря`,
            "на стрим можно было прийти",
            "и без жеребьёвки.",
          ],
          512,
        );
      break;
    }
    case "personal_archetype": {
      const mainPortrait = view.portraits[0];
      if (!view.portraitFlipped || mainPortrait === undefined) {
        out +=
          middle(135, 45, "Узнаёшь себя?", INK, "print", 298) +
          renderGufen(180, 302, 1.36, -5, "beret") +
          arc(181, 312, 217, 58, -9, RED, "? ? ?", 31) +
          middle(456, 20, "Твой главный портрет 2026 года", INK, "pen", 305);
        overlay = { kind: "portrait" };
        break;
      }
      return {
        svg: renderPortraitSvg(mainPortrait, {
          uid: "story-portrait",
          showHeader: true,
        }),
        tone,
        overlay: null,
      };
    }
    case "closing": {
      const hasMeetups = (personal?.meetups.attended_count ?? 0) >= 1;
      out +=
        middle(122, 46, "С Новым годом!", RED, "print", 311) +
        circle(180, 301, 145, "#6088ad") +
        rep(29, (index) =>
          star(
            177 + (rnd(index) - 0.5) * 213,
            302 + (rnd(index + 51) - 0.5) * 198,
            rnd(index) * 8,
            PAPER,
          ),
        ) +
        sparkles([
          [63, 255, 11, GOLD],
          [235, 204, 9, PAPER],
          [284, 350, 13, GOLD],
          [123, 386, 7, GOLD],
        ]) +
        renderGufen(177, 319, 1.32, 8, "cap", { mode: "greet" }) +
        arc(188, 439, 168, 48, 5, GOLD, "2027", 30) +
        lines(
          180,
          520,
          31,
          24,
          hasMeetups
            ? ["Спасибо за этот год.", "А куда ты нас позовёшь", "в следующем?"]
            : ["Спасибо за этот год.", "Увидимся на сходках", "в следующем?"],
          INK,
          "pen",
          "middle",
        );
      break;
    }
    default:
      break;
  }
  if (extraDefs !== "") {
    out = out.replace("</defs>", () => `${extraDefs}</defs>`);
  }
  out += header;
  out += `<rect width="360" height="640" filter="url(#fib-${esc(uid)})" opacity=".21" class="paper-grain"/>`;
  return { svg: svgWrap(out), tone, overlay };
}

function pluralLots(count: number): string {
  if (count % 10 === 1 && count % 100 !== 11) return "лот";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) {
    return "лота";
  }
  return "лотов";
}

function pluralHits(count: number): string {
  if (count % 10 === 1 && count % 100 !== 11) return "точный прогноз";
  if ([2, 3, 4].includes(count % 10) && ![12, 13, 14].includes(count % 100)) {
    return "точных прогноза";
  }
  return "точных прогнозов";
}

function monthCounts(community: CommunitySnapshot): number[] {
  const counts: number[] = [];
  for (let month = 1; month <= 12; month++) {
    counts.push(
      community.meetups.by_month.find((entry) => entry.month === month)
        ?.count ?? 0,
    );
  }
  return counts;
}
