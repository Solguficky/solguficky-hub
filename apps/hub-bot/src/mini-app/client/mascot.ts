// Общие векторные примитивы Гуфена для SVG-сторис и Canvas2D-карточки
// «Твой год» (PER-983 #12): контуры лица, монокля, усов, рук, ног,
// реквизита, всех пяти головных уборов и актёрских деталей. Модуль чистый:
// отдаёт геометрию, а SVG и Canvas рисуют её своими средствами (Path2D).

export const INK = "#142e57";
export const RED = "#e83b25";
export const PAPER = "#fff2d6";
export const GOLD = "#ffc947";
export const SKY = "#9fcde9";
export const PORCELAIN = "#fffdf5";
export const SHADOW = "#b4d7e9";
export const ROSE = "#ffac87";

export type Transform = {
  tx?: number;
  ty?: number;
  rotate?: number;
  scale?: number;
};

export type Shape = { transforms?: Transform[] } & (
  | {
      kind: "path";
      d: string;
      fill: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: "circle";
      cx: number;
      cy: number;
      r: number;
      fill: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: "ellipse";
      cx: number;
      cy: number;
      rx: number;
      ry: number;
      fill: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      radius?: number;
      fill: string;
      stroke?: string;
      strokeWidth?: number;
    }
  | {
      kind: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      stroke: string;
      strokeWidth?: number;
    }
  | {
      kind: "text";
      x: number;
      y: number;
      text: string;
      size: number;
      fill: string;
      anchor?: "start" | "middle" | "end";
      klass?: string;
    }
);

export function withTransform(
  shapes: readonly Shape[],
  transform: Transform,
): Shape[] {
  return shapes.map((shape) => ({
    ...shape,
    transforms: [transform, ...(shape.transforms ?? [])],
  }));
}

function P(d: string, fill = "none", strokeColor = INK, w = 3): Shape {
  return {
    kind: "path",
    d,
    fill,
    ...(strokeColor === "" ? {} : { stroke: strokeColor, strokeWidth: w }),
  };
}

function R(
  x: number,
  y: number,
  width: number,
  height: number,
  fill: string,
  radius = 0,
  strokeColor = "",
  strokeWidth = 2,
): Shape {
  return {
    kind: "rect",
    x,
    y,
    width,
    height,
    radius,
    fill,
    ...(strokeColor === "" ? {} : { stroke: strokeColor, strokeWidth }),
  };
}

function C(
  cx: number,
  cy: number,
  r: number,
  fill: string,
  strokeColor = "",
  strokeWidth = 2,
): Shape {
  return {
    kind: "circle",
    cx,
    cy,
    r,
    fill,
    ...(strokeColor === "" ? {} : { stroke: strokeColor, strokeWidth }),
  };
}

function E(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill: string,
  strokeColor = "",
  strokeWidth = 2,
): Shape {
  return {
    kind: "ellipse",
    cx,
    cy,
    rx,
    ry,
    fill,
    ...(strokeColor === "" ? {} : { stroke: strokeColor, strokeWidth }),
  };
}

function L(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  color: string,
  width = 1,
): Shape {
  return { kind: "line", x1, y1, x2, y2, stroke: color, strokeWidth: width };
}

function T(
  x: number,
  y: number,
  text: string,
  size: number,
  fill: string,
  anchor: "start" | "middle" | "end" = "start",
  klass = "strong",
): Shape {
  return { kind: "text", x, y, text, size, fill, anchor, klass };
}

function starShape(x: number, y: number, height: number, color: string): Shape {
  return {
    kind: "path",
    d: "M0 -1Q.1 -.08 .9 0Q.1 .08 0 1Q-.1 -.08 -.9 0Q-.1 -.08 0 -1",
    fill: color,
    transforms: [{ tx: x, ty: y, scale: height }],
  };
}

export const gloveShape = (): Shape[] => [
  P(
    "M-9 5Q-20 -7 -15 -10Q-13 -12 -8 -7Q-12 -21 -7 -21Q-4 -21 -3 -12Q-2 -26 3 -23Q7 -22 5 -11Q11 -20 14 -16Q17 -13 10 -5Q18 -8 16 -2Q15 3 8 8L-8 9Z",
    PORCELAIN,
    INK,
    2.4,
  ),
  R(-10, 6, 20, 7, PAPER, 3, INK, 2.4),
];

export const fistShape = (): Shape[] => [
  C(0, 0, 10, PORCELAIN, INK, 2.7),
  P("M-8 -3Q-2 -5 1 1", "none", INK, 1.8),
];

export const faceShapes = (): Shape[] => [
  C(0, 0, 51, INK),
  C(0, 0, 48.2, PORCELAIN),
  P("M-47 7Q-18 58 47 7A47 47 0 0 1 -47 7", SHADOW),
  P("M30 -1C61 -1 64 48 32 41", "none", INK, 1.7),
  ...[-37, 37].flatMap((x) => [
    E(x, 12, 6, 3.8, ROSE),
    ...[0, 1, 2].map((q) => L(x - 4 + q * 3, 11, x - 5 + q * 3, 13, RED, 0.8)),
  ]),
  C(0, -6, 32, GOLD, INK, 3),
  C(0, -6, 26, PORCELAIN, INK, 2),
  P("M-27 -12 Q-24 -26 -12 -31", "none", INK, 1.5),
];

export const irisShapes = (): Shape[] => [
  C(0, 0, 15.2, "#548ad3", INK, 1.7),
  C(0, 0, 9, INK),
  C(-4, -5, 4, PORCELAIN),
  C(5, 3, 1.6, GOLD),
];

export const smileEyeShape = (): Shape =>
  P("M-14 -3Q0 -18 14 -3", "none", INK, 4);

export const moustacheShapes = (): Shape[] => [
  P(
    "M0 29C-13 9 -34 39 -45 18Q-43 45 -10 36Q-3 34 0 30C9 42 39 40 45 18C33 38 14 8 0 29Z",
    INK,
    INK,
    2,
  ),
  L(-30, 30, -21, 28, "#4971a1", 1.4),
];

export const armLeftPath = (): Shape =>
  P("M0 0Q-25 16 -37 -11", "none", INK, 5);

export const armRightPath = (): Shape => P("M0 0Q23 19 34 -7", "none", INK, 5);

export function legShapes(
  side: 1 | -1,
  style: "kick" | "static" | "toe",
): Shape[] {
  const kick = style === "kick";
  return [
    P(`M0 0Q${side * 6} 15 ${side * 13} 24`, "none", INK, 5),
    ...withTransform([E(0, 0, 15, 7, INK), L(-5, -3, 3, -3, PAPER, 1.1)], {
      tx: side * 15,
      ty: 25,
      rotate: side * 10,
    }),
  ];
}

export const bowtieShapes = (color: string, centerColor: string): Shape[] => [
  P("M0 0L-17 -9Q-25 0 -18 10L0 3L17 10Q23 2 17 -9Z", color, INK, 2.5),
  C(0, 1, 5, centerColor, INK, 2),
];

export const scarfShapes = (): Shape[] => [
  P("M-19 6L-31 25L-19 28L-7 9Z", RED, INK, 2.2),
  P("M-27 -2Q0 9 26 -2L23 7Q0 17 -25 6Z", RED, INK, 2),
  L(-26, 18, -17, 21, PAPER, 3),
];

export function hatShapes(
  hatKey: string,
  opts: { summer?: boolean; actor?: string } = {},
): Shape[] {
  const { summer = false, actor = "" } = opts;
  const shapes: Shape[] = [];
  if (hatKey === "cap") {
    shapes.push(
      P("M-47 -40Q-31 -103 30 -80Q56 -73 63 -48Q34 -62 35 -42Z", RED, INK, 3),
      P(
        "M-48 -48Q-9 -60 40 -48Q55 -45 46 -30Q7 -40 -48 -30Q-56 -37 -48 -48Z",
        PORCELAIN,
        INK,
        3,
      ),
      P("M-20 -62Q-12 -73 2 -74", "none", INK, 2),
      ...withTransform(
        [C(0, 0, 13, PORCELAIN, INK, 2.8), starShape(-3, 0, 6, GOLD)],
        { tx: 59, ty: -50 },
      ),
    );
  } else if (hatKey === "hat") {
    if (summer) {
      shapes.push(
        P(
          "M-38 -43Q-38 -85 -25 -82Q-6 -75 18 -82Q38 -85 38 -43Z",
          PAPER,
          INK,
          3,
        ),
        R(-38, -60, 76, 15, RED, 2, INK, 2),
        E(0, -42, 60, 8, GOLD, INK, 3),
        P("M26 -57Q44 -93 48 -88Q47 -70 26 -57", RED, INK, 2),
      );
    } else {
      shapes.push(
        P("M-32 -42L-39 -92Q0 -99 38 -92L33 -42Z", INK, INK, 3),
        R(-35, -62, 70, 15, RED),
        E(0, -42, 59, 8, INK, INK, 3),
        L(-28, -83, -25, -67, PAPER, 2),
        starShape(23, -72, 8, GOLD),
      );
    }
  } else if (hatKey === "beret") {
    shapes.push(
      ...withTransform(
        [
          P(
            "M-46 6Q-75 -32 -12 -36L-14 -45L-5 -45L-3 -36C46 -43 65 -9 40 6Z",
            RED,
            INK,
            3,
          ),
          R(-43, -3, 85, 8, INK, 4),
          P("M-40 -15Q-34 -25 -15 -26", "none", PAPER, 2.5),
        ],
        { tx: -2, ty: -41, rotate: 12 },
      ),
    );
  } else if (hatKey === "phones") {
    shapes.push(
      P("M-53 -3V-20C-53 -91 53 -91 53 -20V-3", "none", INK, 8),
      ...[-53, 53].flatMap((x) =>
        withTransform(
          [R(-11, -20, 22, 40, RED, 9, INK, 3), L(-5, -10, -5, 9, GOLD, 2)],
          { tx: x, ty: -3 },
        ),
      ),
    );
  } else if (hatKey === "witch") {
    shapes.push(
      P("M-43 -45L23 -102L52 -80L28 -85L38 -41Z", INK, INK, 3),
      E(0, -42, 65, 10, INK, INK, 3),
      P("M-25 -53L31 -57", "none", INK, 7),
      L(-28, -53, 31, -57, RED, 6),
      starShape(14, -70, 10, GOLD),
    );
  }
  return shapes;
}

export function actorShapes(actor: string): Shape[] {
  if (actor === "books" || actor === "bookworm" || actor === "reader") {
    return withTransform(
      [
        P("M0 0Q-7 -34 26 -41Q31 -9 0 0", GOLD, INK, 2),
        L(-5, 5, 21, -33, INK, 2),
        L(9, -15, 19, -16, INK, 1.8),
      ],
      { tx: 22, ty: -54 },
    );
  }
  if (actor === "spooky") {
    return withTransform(
      [
        P(
          "M0 0Q-18 -14 -26 -4L-21 2L-15 1L-14 8L0 4L15 10L17 2L23 3L29 -4Q20 -12 0 0",
          RED,
          INK,
          2,
        ),
        C(1, 1, 5, INK),
      ],
      { tx: -39, ty: -58 },
    );
  }
  if (actor === "maker" || actor === "artisan") {
    return withTransform(
      [
        P("M-3 -38L4 -38L4 0L0 9L-3 0Z", GOLD, INK, 2),
        R(-3, -42, 7, 8, RED, 1, INK, 2),
      ],
      { tx: 18, ty: -56, rotate: 28 },
    );
  }
  if (actor === "oracle") {
    return withTransform(
      [
        P("M-3 -15Q-22 8 9 10Q-6 15 -13 3Q-18 -10 -3 -15Z", GOLD, INK, 3),
        starShape(6, -1, 6, PAPER),
      ],
      { tx: -2, ty: -69 },
    );
  }
  return [];
}

export function propShapes(key: string): Shape[] {
  const book: Shape[] = [
    R(-17, -42, 34, 41, "#ca3624", 3, INK, 2.4),
    R(-14, -38, 30, 6, PAPER, 2, INK, 1.3),
    R(-17, -31, 34, 31, "#ed5230", 2, INK, 2),
    L(-11, -31, -11, -1, INK, 1.4),
    starShape(3, -16, 9, GOLD),
    P("M3 -37H11V-23L7 -27L3 -23Z", GOLD, INK, 1.2),
  ];
  switch (key) {
    case "book":
      return book;
    case "bluebook":
      return [
        ...book.map((shape) => {
          if (shape.kind !== "rect" && shape.kind !== "path") return shape;
          if (shape.kind === "rect") {
            return {
              ...shape,
              fill:
                shape.fill === "#ed5230"
                  ? "#5bafba"
                  : shape.fill === "#ca3624"
                    ? "#437bd2"
                    : shape.fill,
            };
          }
          return shape;
        }),
      ];
    case "paddle":
      return [
        R(-3, -34, 6, 41, GOLD, 2, INK, 2),
        C(0, -39, 18, RED, INK, 2.3),
        C(0, -39, 14, "none", PAPER, 1.4),
        T(0, -34, "№7", 15, PAPER, "middle", "strong"),
      ];
    case "brush":
      return [
        R(-3, -32, 7, 44, GOLD, 3, INK, 2),
        R(-6, -38, 12, 10, SKY, 2, INK, 2),
        P("M-6 -38Q-17 -48 4 -61Q3 -53 8 -48Q11 -42 6 -38Z", RED, INK, 2.5),
      ];
    case "drink":
      return [
        P("M-18 -44H18L3 -22H-3Z", PAPER, INK, 2.4),
        P("M-12 -39H12L2 -24H-2Z", RED),
        L(0, -22, 0, -1, INK, 3),
        L(-10, 1, 10, 1, INK, 3),
        L(3, -32, 11, -54, INK, 2),
        C(7, -43, 5, "#91d777", INK, 1.5),
      ];
    case "die":
      return [
        P("M0 -47L20 -34L17 -13L0 -3L-18 -13L-20 -34Z", "#e05131", INK, 2.2),
        P(
          "M-20 -34L0 -28L20 -34M0 -28V-3M-18 -13L-10 -31L0 -47L10 -31L17 -13",
          "none",
          INK,
          1.4,
        ),
        T(0, -31, "20", 10, PAPER, "middle", "strong"),
      ];
    case "crystal":
      return [
        C(0, -27, 22, "#ac89eb", INK, 2.5),
        P("M-17 -32Q-16 -42 -7 -43", "none", PAPER, 2.4),
        starShape(3, -26, 12, PAPER),
        R(-16, -9, 32, 8, GOLD, 3, INK, 2.4),
      ];
    case "horn":
      return [
        P(
          "M-2 2Q-10 -13 -3 -20L-18 -39L4 -48L3 -25Q15 -16 7 -3Z",
          GOLD,
          INK,
          2,
        ),
        P("M-20 -40L7 -51", "none", INK, 5),
        C(3, -12, 3, INK),
      ];
    case "tree":
      return [
        P(
          "M-3 -5V-13H-21L-10 -30H-15L0 -56L16 -29H10L21 -13H3V-5Z",
          "#67c799",
          INK,
          2.4,
        ),
        L(0, -6, 0, -38, INK, 2),
      ];
    case "question":
      return [
        R(-15, -46, 30, 40, GOLD, 4, INK, 2.5),
        T(0, -17, "?", 27, INK, "middle", "print"),
      ];
    case "mug":
      return [
        P("M10 -31Q34 -32 23 -18L14 -15", PAPER, INK, 3),
        R(-16, -35, 31, 29, RED, 6, INK, 2.4),
        E(0, -34, 15, 4, "#814330", INK, 2),
        starShape(-1, -22, 7, PAPER),
        P("M-5 -41q-6 -4 0 -10M5 -42q-6 -4 0 -10", "none", PAPER, 2),
      ];
    case "bat":
      return [
        P(
          "M0 -32Q-16 -49 -25 -34L-20 -24L-14 -26L-8 -18L0 -25L8 -18L14 -26L22 -24L27 -35Q14 -47 0 -32Z",
          INK,
          INK,
          3,
        ),
        C(0, -31, 8, INK),
        C(-3, -32, 1.7, PAPER),
        C(3, -32, 1.7, PAPER),
        L(0, -22, 0, -3, INK, 3),
      ];
    case "ticket":
      return [
        R(-13, -49, 26, 44, GOLD, 3, INK, 2.4),
        R(-10, -45, 20, 23, RED, 2),
        starShape(0, -34, 8, PAPER),
        ...[0, 1, 2, 3].map((index) =>
          L(-9 + 5 * index, -18, -7 + 5 * index, -18, INK, 1.2),
        ),
      ];
    case "pad":
      return [
        P(
          "M-15 -39Q-25 -37 -24 -15Q-22 -8 -11 -19H11Q24 -7 24 -17Q24 -36 15 -39Z",
          SKY,
          INK,
          2.6,
        ),
        P("M-16 -29H-6M-11 -34V-24", "none", INK, 3),
        C(10, -30, 3, RED),
        C(16, -26, 2.5, INK),
        L(0, -18, 0, 1, INK, 3),
      ];
    case "hammer":
      return [
        R(-3, -37, 6, 40, GOLD, 2, INK, 2.2),
        R(-22, -45, 44, 19, RED, 4, INK, 2.6),
        R(-16, -47, 5, 23, PAPER, 2, INK, 1.6),
        R(11, -47, 5, 23, PAPER, 2, INK, 1.6),
      ];
    case "target":
      return [
        L(0, -1, 0, -30, INK, 4),
        C(0, -31, 20, RED, INK, 2.3),
        C(0, -31, 14, PAPER),
        C(0, -31, 9, RED),
        C(0, -31, 4, PAPER),
        P("M0 -31L20 -51M12 -51H20V-43", "none", INK, 3),
      ];
    case "box":
      return [
        R(-19, -38, 38, 33, "#f8a155", 2, INK, 2.5),
        R(-4, -38, 8, 14, PAPER, 1, INK, 1),
        P("M-12 -14H2M-12 -10H-4", "none", INK, 1.7),
      ];
    case "gift":
      return [
        R(-18, -35, 36, 29, RED, 2, INK, 2),
        R(-21, -40, 42, 10, GOLD, 2, INK, 2.3),
        R(-4, -39, 8, 33, GOLD, 0, INK, 1.5),
        P(
          "M0 -40Q-22 -44 -14 -51Q-8 -57 0 -40Q7 -58 14 -52Q22 -45 0 -40Z",
          RED,
          INK,
          2.2,
        ),
      ];
    case "key":
      return [
        C(0, -38, 11, GOLD, INK, 2.4),
        C(0, -38, 4, PAPER, INK, 1.4),
        P("M-3 -28V-5H11V-11H4V-17H10V-22H3V-28Z", GOLD, INK, 2.3),
      ];
    case "ribbon":
      return [
        P("M-9 -24L-17 -3L-6 -9L0 -2L7 -10L17 -3L9 -25Z", RED, INK, 2),
        C(0, -33, 17, GOLD, INK, 2.4),
        starShape(0, -33, 11, INK),
      ];
    case "map":
      return [
        P(
          "M-20 -38L-6 -45L7 -38L21 -45V-13L7 -6L-6 -13L-20 -6Z",
          PAPER,
          INK,
          2.4,
        ),
        P("M-6 -45V-13M7 -38V-6", "none", INK, 1.5),
        P("M-14 -17Q-5 -36 2 -25T15 -33", "none", RED, 3),
        C(14, -34, 3, RED),
      ];
    case "compass":
      return [
        C(0, -26, 20, GOLD, INK, 2.3),
        C(0, -26, 16, PAPER, INK, 1.5),
        P("M-9 -13L-4 -30L9 -39L4 -22Z", RED, INK, 2),
        C(0, -26, 2, INK),
      ];
    case "light":
      return [
        P("M-14 -6L-8 -42H8L14 -6Z", PAPER, INK, 2.5),
        R(-10, -47, 20, 11, GOLD, 1, INK, 2),
        P("M-14 -47H14L0 -56Z", RED, INK, 2),
        R(-9, -32, 18, 8, RED),
        R(-11, -18, 22, 8, RED),
      ];
    case "pumpkin":
      return [
        E(0, -24, 22, 17, "#f9802a", INK, 2.4),
        P(
          "M-15 -29L-5 -24L-13 -21ZM15 -29L5 -24L13 -21ZM-10 -18Q0 -7 10 -18Z",
          INK,
        ),
        P("M0 -41L6 -50", "none", INK, 4),
      ];
    case "tag":
      return [
        P("M-16 -13V-35L0 -49L16 -35V-8H-16Z", GOLD, INK, 2.4),
        C(0, -40, 2.6, INK),
        starShape(0, -24, 10, RED),
      ];
    case "calendar":
      return [
        R(-18, -42, 36, 36, PAPER, 4, INK, 2.4),
        R(-18, -42, 36, 11, RED, 2, INK, 2),
        T(0, -12, "21", 18, INK, "middle", "strong"),
      ];
    case "music":
      return [
        E(-6, -19, 10, 7, INK),
        P("M4 -18V-49Q20 -43 18 -33L6 -38V-18Z", INK),
      ];
    default:
      return [];
  }
}

export type GufenFigureOptions = {
  hatKey: string;
  actor?: string;
  leftItem?: string;
  rightItem?: string;
  mode?: "idle" | "jazz" | "greet" | "auction" | "cal";
  beat?: boolean;
};

// Полная статичная фигура Гуфена в локальных координатах лица (центр 0,0):
// лицо, монокль с одним глазом, усы, руки с реквизитом у кистей, ноги,
// галстук/шарф, шляпа и актёрская деталь. Используется Canvas2D-карточкой.
export function gufenFigureShapes(opts: GufenFigureOptions): Shape[] {
  const {
    hatKey,
    actor = "",
    leftItem = "-",
    rightItem = "-",
    mode = "idle",
    beat = false,
  } = opts;
  const jazz = mode === "jazz";
  const special = mode === "auction";
  const greeting = mode === "greet";
  const summer = jazz && beat;
  const shapes: Shape[] = [];
  const hat = hatShapes(hatKey, { summer });
  shapes.push(...actorShapes(actor));
  shapes.push(...hat);
  // Ноги и лапы.
  if (special) {
    // В аукционном режиме ноги скрыты столом.
  } else {
    shapes.push(
      ...withTransform(legShapes(-1, jazz ? "kick" : "static"), {
        tx: -20,
        ty: 34,
      }),
      ...withTransform(legShapes(1, jazz ? "kick" : "toe"), {
        tx: 20,
        ty: 34,
      }),
    );
  }
  // Руки: левая и правая с реквизитом в кистях (выравнивание по кистям).
  const leftProp = propShapes(leftItem);
  const rightProp = propShapes(rightItem);
  const leftArmShapes: Shape[] = [
    ...withTransform([armLeftPath()], { tx: -38, ty: 6 }),
  ];
  if (leftProp.length > 0) {
    leftArmShapes.push(
      ...withTransform(
        withTransform([...leftProp, ...fistShape()], {
          tx: -37,
          ty: -12,
          rotate: -17,
        }),
        { tx: -38, ty: 6 },
      ),
    );
  } else if (greeting) {
    leftArmShapes.push(
      ...withTransform(withTransform(gloveShape(), { tx: -37, ty: -12 }), {
        tx: -38,
        ty: 6,
      }),
    );
  } else {
    leftArmShapes.push(
      ...withTransform(
        withTransform(fistShape(), { tx: -37, ty: -12, rotate: -17 }),
        { tx: -38, ty: 6 },
      ),
    );
  }
  shapes.push(...leftArmShapes);
  const rightArmShapes: Shape[] = [
    ...withTransform([armRightPath()], { tx: 39, ty: 7 }),
  ];
  if (rightProp.length > 0) {
    rightArmShapes.push(
      ...withTransform(
        withTransform([...rightProp, ...fistShape()], {
          tx: 34,
          ty: -8,
          rotate: 12,
        }),
        { tx: 39, ty: 7 },
      ),
    );
  } else if (special) {
    rightArmShapes.push(
      ...withTransform(
        withTransform(
          [
            R(-5, -66, 10, 87, GOLD, 4, INK, 3),
            R(-29, -77, 58, 27, RED, 5, INK, 3),
            R(-24, -79, 6, 31, PAPER, 2, INK, 2.4),
            R(18, -79, 6, 31, PAPER, 2, INK, 2.4),
            ...fistShape(),
          ],
          { tx: 45, ty: 0, rotate: 18 },
        ),
        { tx: 40, ty: 8 },
      ),
    );
  } else {
    rightArmShapes.push(
      ...withTransform(
        withTransform(fistShape(), { tx: 34, ty: -8, rotate: 12 }),
        { tx: 39, ty: 7 },
      ),
    );
  }
  shapes.push(...rightArmShapes);
  // Лицо, монокль, глаз, усы.
  shapes.push(...faceShapes());
  shapes.push(...withTransform(irisShapes(), { tx: 0, ty: -6 }));
  shapes.push(...withTransform([smileEyeShape()], { tx: 0, ty: -6 }));
  shapes.push(...withTransform(moustacheShapes(), { tx: 0, ty: 0 }));
  if (jazz || hatKey === "hat") {
    shapes.push(
      ...withTransform(bowtieShapes(summer ? INK : RED, summer ? GOLD : RED), {
        tx: 0,
        ty: 46,
      }),
    );
  }
  if (greeting || hatKey === "cap") {
    shapes.push(...withTransform(scarfShapes(), { tx: 0, ty: 44 }));
  }
  return shapes;
}
