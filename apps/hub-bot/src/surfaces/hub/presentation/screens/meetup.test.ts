import { describe, expect, it } from "vitest";
import type { AuctionSummaryView } from "../../../../auction-ui/index.js";
import type { MeetupPeople } from "../../application/types.js";
import type {
  ArchivedMeetupSummary,
  MeetupMaterial,
  MeetupSnapshot,
  MeetupSummary,
} from "../../meetups/port.js";
import { uuidToToken } from "../meetup-deep-link.js";
import { parseCallback } from "../parse-callback.js";
import {
  archiveScreen,
  cardScreen,
  draftScreen,
  hiddenScreen,
  materialsOrderScreen,
  materialsScreen,
  meetupEditScreen,
  meetupManageScreen,
  meetupParent,
  meetupStatusScreen,
  meetupsScreen,
  publishConfirmScreen,
} from "./meetup.js";

// L0: сборщики экранов сходки на данных, без бота и Telegram. Что экран
// проходит правила дизайн-кода, держит линтер test kit; здесь — то, чего он не
// видит: что именно попало на страницу и куда ведёт возврат.

const today = { year: 2026, month: 8, day: 1 };

it("moves materials across page boundaries with stable ids and the shown version", () => {
  const materials = Array.from({ length: 10 }, (_, index) => ({
    id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    title: `Material ${index + 1}`,
    source: {
      kind: "file" as const,
      fileKind: "photo" as const,
      fileId: `photo-${index + 1}`,
    },
  }));
  const value = meetup({ materials, version: 999999999 });
  // Перестановка живёт в отдельном экране «Материалы · порядок» (PER-972).
  const rows = materialsOrderScreen(value, true, 0, "card").keyboard
    .inline_keyboard;
  const eighth = rows[7] ?? [];
  const down = eighth.find((button) => button.text === "↓");
  expect(down).toHaveProperty("callback_data");
  if (down && "callback_data" in down) {
    expect(Buffer.byteLength(down.callback_data)).toBeLessThanOrEqual(64);
    expect(parseCallback(down.callback_data)).toEqual({
      kind: "move-material",
      token: uuidToToken(value.id),
      materialToken: uuidToToken(materials[7]?.id ?? ""),
      origin: "card",
      direction: "down",
      version: 999999999,
    });
    expect(
      parseCallback(down.callback_data.replace(":999999999", ":0")),
    ).toEqual({ kind: "malformed" });
  }
  const firstUp = rows[0]?.find((button) => button.text === "↑");
  expect(firstUp).toHaveProperty("callback_data");
  if (firstUp && "callback_data" in firstUp) {
    expect(parseCallback(firstUp.callback_data)).toEqual({
      kind: "material-edge",
      token: uuidToToken(value.id),
      origin: "card",
    });
  }
  expect(
    rows.every((row) =>
      row.some((button) => button.text !== "↑" && button.text !== "↓"),
    ),
  ).toBe(true);
  expect(rows.length).toBeLessThanOrEqual(12);
  const lastDown = materialsOrderScreen(
    value,
    true,
    1,
    "card",
  ).keyboard.inline_keyboard[1]?.find((button) => button.text === "↓");
  expect(lastDown).toHaveProperty("callback_data");
  if (lastDown && "callback_data" in lastDown) {
    expect(parseCallback(lastDown.callback_data)).toEqual({
      kind: "material-edge",
      token: uuidToToken(value.id),
      origin: "card",
    });
  }
  expect(
    materialsOrderScreen(value, false, 0, "card")
      .keyboard.inline_keyboard.flat()
      .some((button) => button.text === "↓"),
  ).toBe(false);
  const reordered = meetup({
    materials: [
      ...materials.slice(1, 2),
      ...materials.slice(0, 1),
      ...materials.slice(2),
    ],
  });
  expect(
    cardScreen({
      meetup: reordered,
      manageable: false,
      subscribed: true,
      presentation: "rich",
      today,
    }).media?.slice(0, 2),
  ).toEqual([
    { id: "p1", fileId: "photo-2" },
    { id: "p2", fileId: "photo-1" },
  ]);
});

function meetup(overrides: Partial<MeetupSnapshot> = {}): MeetupSnapshot {
  return {
    id: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
    author: "0192f0a0-0000-7000-8000-00000000a001",
    organizers: [],
    title: "Настолки",
    description: "Берём свои игры",
    venue: "Циферблат",
    schedule: { year: 2026, month: 8, day: 15, hours: 19, minutes: 0 },
    lifecycle: "planned",
    visibility: "visible",
    version: 1,
    materials: [],
    ...overrides,
  };
}

function summaries(count: number): MeetupSummary[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `0198f2a4-7c1e-7d3a-9b21-${(index + 1).toString(16).padStart(12, "0")}`,
    title: `Сходка ${index + 1}`,
    schedule: { year: 2026, month: 8, day: index + 1 },
    visibility: "visible" as const,
  }));
}

const rows = (screen: {
  keyboard: { inline_keyboard: { text: string }[][] };
}) =>
  screen.keyboard.inline_keyboard.map((row) =>
    row.map((button) => button.text),
  );

const callbackOf = (button: unknown): string | undefined =>
  typeof button === "object" &&
  button !== null &&
  "callback_data" in button &&
  typeof button.callback_data === "string"
    ? button.callback_data
    : undefined;

function visibleLength(html: string): number {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, "x").length;
}

// Решение владельца 10 октября 2026 года: «видна» или «скрыта» в статусе
// видит только тот, кто управляет сходкой.
describe("card status", () => {
  const statusOf = (manageable: boolean, visibility: "visible" | "hidden") =>
    cardScreen({
      meetup: meetup({ visibility }),
      manageable,
      subscribed: true,
      presentation: "plain",
      today,
    })
      .text.split("\n")
      .find((line) => line.startsWith("Статус:"));

  it("shows visibility to whoever manages the meetup", () => {
    expect(statusOf(true, "visible")).toBe("Статус: запланирована, видна");
    expect(statusOf(true, "hidden")).toBe("Статус: запланирована, скрыта");
  });

  it("shows only the lifecycle to everyone else", () => {
    expect(statusOf(false, "visible")).toBe("Статус: запланирована");
    expect(statusOf(false, "hidden")).toBe("Статус: запланирована");
  });
});

describe("card posters", () => {
  const photo = (index: number) => ({
    id: `0199c0de-0000-7000-8000-00000000000${index}`,
    title: `Афиша ${index}`,
    source: {
      kind: "file" as const,
      fileId: `photo-${index}`,
      fileKind: "photo" as const,
    },
  });
  const cardOf = (
    materials: MeetupSnapshot["materials"],
    overrides: { presentation?: "rich" | "plain"; posters?: boolean } = {},
  ) =>
    cardScreen({
      meetup: meetup({ materials }),
      manageable: false,
      subscribed: true,
      presentation: "rich",
      today,
      ...overrides,
    });

  // Решение владельца 10 октября 2026 года: фото — первым блоком, над
  // заголовком.
  it("shows several photos as a slideshow in the collection order", () => {
    const screen = cardOf([
      photo(1),
      {
        id: "0199c0de-0000-7000-8000-000000000009",
        title: "Программа",
        source: { kind: "file", fileId: "pdf", fileKind: "document" },
      },
      {
        id: "0199c0de-0000-7000-8000-000000000008",
        title: "Опрос",
        source: { kind: "message-link", url: "https://t.me/c/1/2" },
      },
      photo(2),
    ]);

    expect(screen.media).toEqual([
      { id: "p1", fileId: "photo-1" },
      { id: "p2", fileId: "photo-2" },
    ]);
    expect(
      screen.text.startsWith(
        '<tg-slideshow><img src="tg://photo?id=p1"/><img src="tg://photo?id=p2"/></tg-slideshow><h1>',
      ),
    ).toBe(true);
    expect(screen.text).not.toContain("pdf");
  });

  it("shows a single photo without a slideshow", () => {
    const screen = cardOf([photo(1)]);

    expect(screen.media).toEqual([{ id: "p1", fileId: "photo-1" }]);
    expect(screen.text.startsWith('<img src="tg://photo?id=p1"/><h1>')).toBe(
      true,
    );
    expect(screen.text).not.toContain("tg-slideshow");
  });

  it("carries no media without photos, in the plain card and when posters are off", () => {
    const document = {
      id: "0199c0de-0000-7000-8000-000000000009",
      title: "Программа",
      source: {
        kind: "file" as const,
        fileId: "pdf",
        fileKind: "document" as const,
      },
    };

    for (const screen of [
      cardOf([document]),
      cardOf([photo(1), photo(2)], { presentation: "plain" }),
      cardOf([photo(1), photo(2)], { posters: false }),
    ]) {
      expect(screen.media).toBeUndefined();
      expect(screen.text).not.toContain("tg://photo");
    }
  });

  it("stops at ten posters", () => {
    const screen = cardOf(
      Array.from({ length: 12 }, (_, index) => ({
        ...photo(1),
        id: `0199c0de-0000-7000-8000-0000000000${(index + 16).toString(16)}`,
        source: {
          kind: "file" as const,
          fileId: `photo-${index}`,
          fileKind: "photo" as const,
        },
      })),
    );

    expect(screen.media).toHaveLength(10);
  });
});

describe("meetupParent", () => {
  it("returns a planned visible meetup to the meetups list", () => {
    expect(meetupParent(meetup(), today).name).toBe("Сходки");
  });

  it("returns a hidden planned meetup to the hidden section", () => {
    expect(meetupParent(meetup({ visibility: "hidden" }), today).name).toBe(
      "Скрытые",
    );
  });

  // «Скрытые сходки» живут в «Управлении» администратора; организатор видит
  // свои черновики в «Сходках» (ADR-076, п. 9; PER-748).
  it("returns an organizer's hidden planned meetup to the meetups list", () => {
    expect(
      meetupParent(meetup({ visibility: "hidden" }), today, false).name,
    ).toBe("Сходки");
  });

  it("returns a cancelled, held or past meetup to the archive even when hidden", () => {
    expect(meetupParent(meetup({ lifecycle: "cancelled" }), today).name).toBe(
      "Архив",
    );
    expect(
      meetupParent(meetup({ lifecycle: "held", visibility: "hidden" }), today)
        .name,
    ).toBe("Архив");
    expect(
      meetupParent(
        meetup({
          schedule: { year: 2026, month: 7, day: 31, hours: 19, minutes: 0 },
        }),
        today,
      ).name,
    ).toBe("Архив");
  });

  it("keeps a meetup of today in the meetups list", () => {
    expect(
      meetupParent(
        meetup({
          schedule: { year: 2026, month: 8, day: 1, hours: 0, minutes: 0 },
        }),
        today,
      ).name,
    ).toBe("Сходки");
  });
});

describe("meetupsScreen", () => {
  it("cuts the list into pages of eight with a pager and the page in the title", () => {
    const first = meetupsScreen(summaries(17), 0, today);
    const last = meetupsScreen(summaries(17), 2, today);

    expect(first.text).toContain("<b>Сходки · 1 из 3</b>");
    // «Сходки» — раздел под меню (PER-592, PER-957): первым рядом действия
    // раздела, затем сходки, листание и последним — «‹ Меню».
    expect(rows(first)).toHaveLength(8 + 3);
    expect(rows(first)[0]).toEqual(["🗂 Архив"]);
    expect(rows(first).at(-3)).toEqual(["8 · 8 авг · Сходка 8"]);
    expect(rows(first).at(-2)).toEqual(["→"]);
    expect(rows(first).at(-1)).toEqual(["‹ Меню"]);
    expect(first.keyboard.inline_keyboard.at(-2)?.[0]).toMatchObject({
      callback_data: "v1:nav:hub:1",
    });
    expect(last.text).toContain("· 3 из 3");
    expect(rows(last)).toEqual([
      ["🗂 Архив"],
      ["17 · 17 авг · Сходка 17"],
      ["←"],
      ["‹ Меню"],
    ]);
  });

  // «Создать» и «Архив» не смешиваются со списком (PER-900): одним рядом
  // первым, над сходками (PER-957); подпись короче прежней, чтобы пара не
  // обрезалась на телефоне (PER-907). Данные кнопки создания прежние, поэтому
  // старая кнопка без знака работает как раньше.
  it("puts the create and archive buttons into one row above the list", () => {
    const screen = meetupsScreen(summaries(9), 0, today, "token");

    expect(rows(screen)[0]).toEqual(["✨ Создать", "🗂 Архив"]);
    expect(rows(screen)[1]).toEqual(["1 · 1 авг · Сходка 1"]);
    expect(screen.keyboard.inline_keyboard[0]).toEqual([
      { text: "✨ Создать", callback_data: "v1:manage:new:token:s" },
      { text: "🗂 Архив", callback_data: "v1:nav:archive" },
    ]);
    expect(rows(screen).at(-2)).toEqual(["→"]);
    expect(rows(screen).at(-1)).toEqual(["‹ Меню"]);
    expect(rows(meetupsScreen([], 0, today, "token"))).toEqual([
      ["✨ Создать", "🗂 Архив"],
      ["‹ Меню"],
    ]);
    expect(rows(meetupsScreen([], 0, today))).toEqual([
      ["🗂 Архив"],
      ["‹ Меню"],
    ]);
  });

  it("lists dated meetups by date and undated ones below with «Без даты»", () => {
    const screen = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-000000000003",
          title: "Без даты",
          visibility: "visible",
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-000000000002",
          title: "Позже",
          schedule: { year: 2026, month: 8, day: 20 },
          visibility: "visible",
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-000000000001",
          title: "Раньше",
          schedule: { year: 2026, month: 8, day: 15 },
          visibility: "visible",
        },
      ],
      0,
      today,
    );

    expect(screen.text).toBe(
      "<b>Сходки</b>\n\n1. 15 августа, сб — Раньше\n2. 20 августа, чт — Позже\n3. Без даты (Без даты)",
    );
  });

  it("opens the last page for a page beyond the list", () => {
    expect(meetupsScreen(summaries(9), 7, today).text).toContain("· 2 из 2");
  });

  it("names the year of a date outside the current one", () => {
    const next = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-000000000001",
          title: "Новогодняя",
          schedule: { year: 2027, month: 1, day: 3 },
          visibility: "visible",
        },
      ],
      0,
      today,
    );

    expect(next.text).toContain("1. 3 января 2027, вс — Новогодняя");
    expect(rows(next)[1]).toEqual(["1 · 3 янв 2027 · Новогодняя"]);
  });

  it("escapes a title in the text and leaves it as is on the button", () => {
    const screen = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-000000000001",
          title: "<b>Жирная</b>",
          visibility: "visible",
        },
      ],
      0,
      today,
    );

    expect(screen.text).toContain("1. &lt;b&gt;Жирная&lt;/b&gt; (Без даты)");
    expect(rows(screen)[1]).toEqual(["1 · <b>Жирная</b>"]);
  });
});

describe("archiveScreen", () => {
  it("names how each meetup ended and returns to the meetups", () => {
    const archived: ArchivedMeetupSummary[] = [
      { ...summaries(1)[0], status: "held" } as ArchivedMeetupSummary,
    ];
    const screen = archiveScreen(archived, 0, today);

    expect(screen.text).toBe(
      "<b>Архив</b>\n\n1. 1 августа, сб — Сходка 1 (состоялась)",
    );
    expect(rows(screen)).toEqual([["1 · 1 авг · Сходка 1"], ["‹ Сходки"]]);
  });
});

describe("lists of meetups (С-1А)", () => {
  const moscow: MeetupSummary = {
    id: "0198f2a4-7c1e-7d3a-9b21-0000000000a1",
    title: "Новогодняя встреча сообщества солегуфиков 2026 — Москва",
    schedule: { year: 2026, month: 12, day: 26 },
    visibility: "visible",
  };
  const petersburg: MeetupSummary = {
    ...moscow,
    id: "0198f2a4-7c1e-7d3a-9b21-0000000000a2",
    title: "Новогодняя встреча сообщества солегуфиков 2026 — Санкт-Петербург",
    schedule: { year: 2026, month: 12, day: 27 },
  };

  it("keeps full titles numbered in the body and cities visible on short buttons", () => {
    const screen = meetupsScreen([moscow, petersburg], 0, today);

    expect(screen.text).toBe(
      "<b>Сходки</b>\n\n1. 26 декабря, сб — Новогодняя встреча сообщества солегуфиков 2026 — Москва\n2. 27 декабря, вс — Новогодняя встреча сообщества солегуфиков 2026 — Санкт-Петербург",
    );
    expect(rows(screen).slice(0, 3)).toEqual([
      ["🗂 Архив"],
      ["1 · 26 дек · Новогодняя…Москва"],
      ["2 · 27 дек · Новогодняя…Петербург"],
    ]);
  });

  it("numbers the archive as S-1A and keeps statuses in full lines", () => {
    const archived: ArchivedMeetupSummary[] = [
      {
        ...moscow,
        title: "Осенний аукцион и встреча сообщества — Москва",
        schedule: { year: 2026, month: 12, day: 12 },
        status: "held",
      },
      {
        ...petersburg,
        title: "Осенний аукцион и встреча сообщества — Санкт-Петербург",
        schedule: { year: 2026, month: 12, day: 12 },
        status: "cancelled",
      },
      {
        ...moscow,
        id: "0198f2a4-7c1e-7d3a-9b21-0000000000a3",
        title: "Прогулка по парку",
        schedule: { year: 2026, month: 12, day: 5 },
        status: "past",
      },
    ];

    const screen = archiveScreen(archived, 0, today);

    expect(screen.text).toBe(
      "<b>Архив</b>\n\n1. 12 декабря, сб — Осенний аукцион и встреча сообщества — Москва (состоялась)\n2. 12 декабря, сб — Осенний аукцион и встреча сообщества — Санкт-Петербург (отменена)\n3. 5 декабря, сб — Прогулка по парку (прошла)",
    );
    expect(rows(screen)).toEqual([
      ["1 · 12 дек · Осенний…Москва"],
      ["2 · 12 дек · Осенний…Петербург"],
      ["3 · 5 дек · Прогулка по парку"],
      ["‹ Сходки"],
    ]);
  });

  it("shortens an undated hidden meetup by words with the end intact", () => {
    const screen = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-0000000000a4",
          title: "Зимние настолки и обмен книгами в центре",
          visibility: "hidden",
        },
      ],
      0,
      today,
    );

    expect(screen.text).toBe(
      "<b>Сходки</b>\n\n1. Зимние настолки и обмен книгами в центре (скрыта, Без даты)",
    );
    expect(rows(screen).slice(0, 2)).toEqual([
      ["🗂 Архив"],
      ["1 · Зимние настолки…в центре"],
    ]);
  });

  it("keeps continuous numbering and only existing controls on the second page", () => {
    const ten = summaries(10);
    const second = meetupsScreen(ten, 1, today);

    expect(second.text).toBe(
      "<b>Сходки · 2 из 2</b>\n\n9. 9 августа, вс — Сходка 9\n10. 10 августа, пн — Сходка 10",
    );
    expect(rows(second)).toEqual([
      ["🗂 Архив"],
      ["9 · 9 авг · Сходка 9"],
      ["10 · 10 авг · Сходка 10"],
      ["←"],
      ["‹ Меню"],
    ]);
    const ninth = second.keyboard.inline_keyboard[1]?.[0];
    expect(ninth).toMatchObject({
      text: "9 · 9 авг · Сходка 9",
      callback_data: `v1:view:${uuidToToken(ten[8]?.id ?? "")}`,
    });
    if (ninth && "callback_data" in ninth) {
      expect(parseCallback(ninth.callback_data)).toEqual({
        kind: "view-meetup",
        token: uuidToToken(ten[8]?.id ?? ""),
      });
    }

    const nine = meetupsScreen(summaries(9), 1, today);
    expect(rows(nine)).toEqual([
      ["🗂 Архив"],
      ["9 · 9 авг · Сходка 9"],
      ["←"],
      ["‹ Меню"],
    ]);
  });

  it("binds identical titles by number while callback data stays the meetup UUID", () => {
    const first: MeetupSummary = {
      id: "0198f2a4-7c1e-7d3a-9b21-0000000000b1",
      title: "Новогодняя встреча",
      schedule: { year: 2026, month: 12, day: 26 },
      visibility: "visible",
    };
    const second: MeetupSummary = {
      ...first,
      id: "0198f2a4-7c1e-7d3a-9b21-0000000000b2",
    };

    const screen = meetupsScreen([first, second], 0, today);

    expect(screen.text).toBe(
      "<b>Сходки</b>\n\n1. 26 декабря, сб — Новогодняя встреча\n2. 26 декабря, сб — Новогодняя встреча",
    );
    expect(rows(screen).slice(1, 3)).toEqual([
      ["1 · 26 дек · Новогодняя встреча"],
      ["2 · 26 дек · Новогодняя встреча"],
    ]);
    const [one, two] = screen.keyboard.inline_keyboard
      .slice(1, 3)
      .map((row) => row[0]);
    const oneData =
      one !== undefined && "callback_data" in one
        ? one.callback_data
        : undefined;
    const twoData =
      two !== undefined && "callback_data" in two
        ? two.callback_data
        : undefined;
    expect(oneData).toBe(`v1:view:${uuidToToken(first.id)}`);
    expect(twoData).toBe(`v1:view:${uuidToToken(second.id)}`);
    expect(oneData).not.toBe(twoData);

    // Старая кнопка после смены порядка несёт тот же UUID, а не номер строки.
    expect(twoData).toBeDefined();
    if (twoData !== undefined) {
      expect(parseCallback(twoData)).toEqual({
        kind: "view-meetup",
        token: uuidToToken(second.id),
      });
    }
    const reordered = meetupsScreen([second, first], 0, today);
    expect(rows(reordered).slice(1, 3)).toEqual([
      ["1 · 26 дек · Новогодняя встреча"],
      ["2 · 26 дек · Новогодняя встреча"],
    ]);
    expect(reordered.keyboard.inline_keyboard[1]?.[0]).toMatchObject({
      callback_data: `v1:view:${uuidToToken(second.id)}`,
    });
  });

  it("leaves only the archive action without the create right", () => {
    const screen = meetupsScreen(summaries(2), 0, today);

    expect(rows(screen)[0]).toEqual(["🗂 Архив"]);
    expect(
      rows(screen)
        .flat()
        .some((label) => label.includes("Создать")),
    ).toBe(false);
  });

  it("adds no item or pager buttons to an empty archive", () => {
    expect(rows(archiveScreen([], 0, today))).toEqual([["‹ Сходки"]]);
    expect(rows(meetupsScreen([], 0, today))).toEqual([
      ["🗂 Архив"],
      ["‹ Меню"],
    ]);
  });

  it("keeps organizer emoji and formatting in the full body title", () => {
    const title = "🎄 Ёлка сообщества — Москва";
    const screen = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-0000000000c1",
          title,
          titleEntities: [
            { type: "bold", offset: 3, length: "Ёлка сообщества".length },
          ],
          schedule: { year: 2026, month: 12, day: 26 },
          visibility: "visible",
        },
      ],
      0,
      today,
    );

    expect(screen.text).toContain(
      "1. 26 декабря, сб — 🎄 <b>Ёлка сообщества</b> — Москва",
    );
    expect(rows(screen)[1]).toEqual(["1 · 26 дек · 🎄 Ёлка…Москва"]);
  });

  it.each([1, 10, 100])(
    "keeps both capitals whole on a next-year button №%i",
    (number) => {
      for (const city of ["Москва", "Петербург"]) {
        const title = city === "Москва" ? moscow.title : petersburg.title;
        const items: MeetupSummary[] = Array.from(
          { length: number },
          (_, index) => ({
            id: `0198f2a4-7c1e-7d3a-9b21-${(index + 1).toString(16).padStart(12, "0")}`,
            title: index === number - 1 ? title : `Сходка ${index + 1}`,
            schedule: { year: 2027, month: 6, day: 12 },
            visibility: "visible",
          }),
        );
        const screen = meetupsScreen(
          items,
          Math.floor((number - 1) / 8),
          today,
        );
        const label =
          rows(screen).find((row) => row[0]?.startsWith(`${number} · `))?.[0] ??
          "";
        expect(label.startsWith(`${number} · 12 июн 2027 · `)).toBe(true);
        expect(label.endsWith(city)).toBe(true);
        expect(label).toContain("…");
        expect([...label].length).toBeLessThanOrEqual(33);
      }
    },
  );

  it("keeps the city when the title ends with a separator", () => {
    const screen = meetupsScreen(
      [
        {
          ...moscow,
          title: "Новогодняя встреча сообщества — Москва —",
        },
      ],
      0,
      today,
    );

    expect(rows(screen)[1]).toEqual(["1 · 26 дек · Новогодняя…Москва"]);
  });

  it("collapses whitespace before checking the button limit", () => {
    const spaced = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-0000000000d1",
          title: `А${" ".repeat(13)}Б${" ".repeat(6)}В`,
          visibility: "visible",
        },
      ],
      0,
      today,
    );
    expect(rows(spaced)[1]).toEqual(["1 · А Б В"]);

    const lined = meetupsScreen(
      [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-0000000000d2",
          title: "Клуб\nдрузей",
          visibility: "visible",
        },
      ],
      0,
      today,
    );
    expect(rows(lined)[1]).toEqual(["1 · Клуб друзей"]);
  });

  it.each([
    [
      "ZWJ",
      "1234567👩‍💻праздниквзале1234567890",
      "1 · 26 дек · 1234567…1234567890",
    ],
    [
      "flag",
      "12345678🇷🇺праздниквзале1234567890",
      "1 · 26 дек · 12345678…1234567890",
    ],
    [
      "skin tone",
      "1234567890123456👍🏽123456789",
      "1 · 26 дек · 1234567890…123456789",
    ],
    [
      "variation selector",
      "1234567890123456❤️123456789",
      "1 · 26 дек · 1234567890…123456789",
    ],
  ])("cuts long titles by whole graphemes (%s)", (_, title, expected) => {
    const screen = meetupsScreen([{ ...moscow, title }], 0, today);
    const label = rows(screen)[1]?.[0] ?? "";

    expect(label).toBe(expected);
    expect([...label].length).toBeLessThanOrEqual(33);
    expect(label).not.toContain("\u200d");
    expect(label).not.toContain("\ufe0f");
    expect(label).not.toMatch(/[\u{1F1E6}-\u{1F1FF}]/u);
    expect(label).not.toContain("🏽");
  });
});

describe("hiddenScreen", () => {
  it("lists only hidden meetups and returns to management", () => {
    const screen = hiddenScreen(
      [
        { ...summaries(1)[0], visibility: "hidden" } as MeetupSummary,
        ...summaries(3).slice(1),
      ],
      0,
      today,
    );

    expect(screen.text).toBe(
      "<b>Скрытые сходки</b>\n\n• 1 августа, сб — Сходка 1",
    );
    expect(rows(screen)).toEqual([["1 августа · Сходка 1"], ["‹ Управление"]]);
  });
});

describe("cardScreen", () => {
  const view = { manageable: true, presentation: "plain" as const, today };

  it.each(["rich", "plain"] as const)(
    "renders custom emoji on a %s card without treating user text as HTML",
    (presentation) => {
      const entities = [
        {
          type: "custom_emoji" as const,
          offset: 0,
          length: 2,
          custom_emoji_id: "123",
        },
      ];
      const screen = cardScreen({
        ...view,
        presentation,
        subscribed: true,
        meetup: {
          ...meetup(),
          title: "🎲 <b>",
          titleEntities: entities,
          description: "🎲 &",
          descriptionEntities: entities,
        },
      });
      expect(screen.text).toContain(
        '<tg-emoji emoji-id="123">🎲</tg-emoji> &lt;b&gt;',
      );
      expect(screen.text).toContain(
        '<tg-emoji emoji-id="123">🎲</tg-emoji> &amp;',
      );
    },
  );

  it("fits an organizer's card into four rows", () => {
    const screen = cardScreen({ ...view, meetup: meetup(), subscribed: true });

    expect(rows(screen)).toEqual([
      ["📎 Материалы (0)", "🧩 Расширения"],
      ["🔕 Отписаться", "⚙️ Уведомления"],
      ["🛠 Управление"],
      ["‹ Сходки"],
    ]);
  });

  it("shows a participant the subscription and materials only when there are any", () => {
    const participant = { ...view, manageable: false, subscribed: false };

    // «Расширения» — у всех: что за ними, говорит меню (PER-605).
    expect(rows(cardScreen({ ...participant, meetup: meetup() }))).toEqual([
      ["🧩 Расширения"],
      ["🔔 Подписаться на сходку"],
      ["‹ Сходки"],
    ]);
    expect(
      rows(
        cardScreen({
          ...participant,
          meetup: meetup({
            materials: [
              {
                id: "0199c0de-0000-7000-8000-000000000002",
                title: "Афиша",
                source: {
                  kind: "file",
                  fileId: "bot-file-id",
                  fileKind: "document",
                },
              },
            ],
          }),
        }),
      ),
    ).toEqual([
      ["📎 Материалы (1)", "🧩 Расширения"],
      ["🔔 Подписаться на сходку"],
      ["‹ Сходки"],
    ]);
  });

  // Исход действия на карточку не ложится: он свой экран, а карточка
  // всегда несёт подсказку о подписке под собой.
  it("keeps the card free of an outcome and puts the subscription hint below it", () => {
    const hinted = cardScreen({ ...view, meetup: meetup(), subscribed: false });

    expect(hinted.text.startsWith("<b>Настолки</b>")).toBe(true);
    expect(hinted.text).not.toContain("Изменение сохранено");
    expect(hinted.text.endsWith("сообщения организатора этой сходки.")).toBe(
      true,
    );
  });

  it("reads the date in words and addresses the author informally", () => {
    const screen = cardScreen({
      ...view,
      meetup: meetup(),
      people: { author: { kind: "self" }, organizers: [] },
    });

    expect(screen.text).toContain("Когда: 15 августа, сб, 19:00");
    expect(screen.text).toContain("Ты автор этой сходки");
  });

  // Люди карточки (ADR-076, п. 10): организаторы в порядке состава и
  // отдельной строкой автор; кого назвать нечем, того нет.
  it.each([
    [
      "names several organizers and the author apart",
      {
        author: { kind: "username" as const, telegramUsername: "lesha" },
        organizers: [
          { kind: "username" as const, telegramUsername: "lesha" },
          { kind: "username" as const, telegramUsername: "masha" },
        ],
      },
      ["Организаторы: @lesha, @masha", "Автор: @lesha"],
    ],
    [
      "names a single organizer in the singular",
      {
        organizers: [{ kind: "username" as const, telegramUsername: "masha" }],
      },
      ["Организатор: @masha"],
    ],
    [
      "addresses the viewer among other organizers",
      {
        author: { kind: "self" as const },
        organizers: [
          { kind: "self" as const },
          { kind: "username" as const, telegramUsername: "masha" },
        ],
      },
      ["Организаторы: ты, @masha", "Ты автор этой сходки"],
    ],
    [
      "addresses the only organizer",
      { organizers: [{ kind: "self" as const }] },
      ["Ты организатор этой сходки"],
    ],
  ])("%s", (_, people, lines) => {
    const screen = cardScreen({ ...view, meetup: meetup(), people });

    for (const line of lines) expect(screen.text).toContain(line);
  });

  it("draws no people lines when nobody can be named", () => {
    const screen = cardScreen({
      ...view,
      meetup: meetup(),
      people: { organizers: [] },
    });

    expect(screen.text).not.toContain("Организатор");
    expect(screen.text).not.toContain("Автор");
  });

  it("escapes a username in the people lines", () => {
    const screen = cardScreen({
      ...view,
      meetup: meetup(),
      people: {
        organizers: [{ kind: "username", telegramUsername: "a<b" }],
      },
    });

    expect(screen.text).toContain("Организатор: @a&lt;b");
  });

  it("returns an organizer's hidden card to the meetups list", () => {
    const screen = cardScreen({
      ...view,
      meetup: meetup({ visibility: "hidden" }),
      administrator: false,
    });

    expect(rows(screen).at(-1)).toEqual(["‹ Сходки"]);
  });

  // Пустое описание — заглушка, одна у карточек сходки и лота (PER-594).
  it("shows the placeholder for an empty description without photos", () => {
    const screen = cardScreen({
      ...view,
      meetup: meetup({ description: "" }),
      subscribed: true,
    });

    expect(screen.media).toBeUndefined();
    expect(screen.text).toContain("\n\nОписание пока не добавлено.");
  });

  // Строка аукциона — свой блок после «Когда» и «Где» (PER-594): стадия
  // словом, у онлайн-торгов со сроком — срок в поясе сообщества.
  describe("auction line", () => {
    const withAuction = (auction?: AuctionSummaryView) =>
      cardScreen({
        ...view,
        meetup: meetup(),
        subscribed: true,
        timeZone: "Europe/Moscow",
        ...(auction === undefined ? {} : { auction }),
      }).text;
    const auctionId = "daef05c7-cd68-5048-b03d-cb4860e8dc73";

    it("names the deadline of online trading", () => {
      expect(
        withAuction({
          auctionId,
          stage: "prebidding",
          opensAt: "2026-08-10T09:00:00Z",
          closesAt: "2026-08-20T16:00:00Z",
          final: true,
        }),
      ).toContain(
        "📍 Где: Циферблат\n\n🏷️ Аукцион: идут онлайн-торги до 20 августа, чт, 19:00\n\nБерём свои игры",
      );
    });

    // Скрытый аукцион (PER-673) отдают только держателю `run_auctions`.
    it("names an auction hidden from participants", () => {
      expect(
        withAuction({ auctionId, stage: "draft", final: false, hidden: true }),
      ).toContain("\n\n🏷️ Аукцион: готовится, скрыт от участников\n\n");
    });

    it("names a finished auction by its stage", () => {
      expect(
        withAuction({ auctionId, stage: "finished", final: false }),
      ).toContain("\n\n🏷️ Аукцион: завершён\n\n");
    });

    it("leaves the line out without an auction", () => {
      const text = withAuction();
      expect(text).not.toContain("Аукцион:");
      expect(text).toContain("📍 Где: Циферблат\n\nБерём свои игры");
    });
  });

  // Фото, которое стоит постером над заголовком, пометки не несёт; фото без
  // постера — в обычной карточке — «(фото)», документ — «(файл)» (PER-594).
  const photoAndDocument = meetup({
    materials: [
      {
        id: "0199c0de-0000-7000-8000-000000000001",
        title: "Афиша",
        source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
      },
      {
        id: "0199c0de-0000-7000-8000-000000000002",
        title: "Регламент",
        source: { kind: "file", fileId: "doc-2", fileKind: "document" },
      },
    ],
  });

  it("marks a document as a file in the material list and a poster photo not", () => {
    const screen = cardScreen({
      ...view,
      presentation: "rich",
      meetup: photoAndDocument,
      subscribed: true,
    });

    expect(screen.text).toContain(
      "📎 Материалы:<br>1. Афиша<br>2. Регламент (файл)",
    );
  });

  it("marks a photo without a poster as a photo", () => {
    const screen = cardScreen({
      ...view,
      presentation: "plain",
      meetup: photoAndDocument,
      subscribed: true,
    });

    expect(screen.text).toContain(
      "📎 Материалы:\n1. Афиша (фото)\n2. Регламент (файл)",
    );
  });

  it("keeps a cancelled meetup readable with the single management entry", () => {
    const screen = cardScreen({
      ...view,
      meetup: meetup({ lifecycle: "cancelled" }),
    });

    expect(rows(screen)).toEqual([
      ["🧩 Расширения"],
      ["⚙️ Уведомления"],
      ["🛠 Управление"],
      ["‹ Архив"],
    ]);
  });
});

describe("publishConfirmScreen", () => {
  it("offers both publication choices and returns to the draft", () => {
    const screen = publishConfirmScreen({
      meetup: meetup({ visibility: "hidden" }),
      origin: "draft",
    });
    const token = uuidToToken(meetup().id);

    expect(screen.id).toBe("publish-confirm");
    expect(screen.text).toContain("Опубликовать сходку?");
    expect(screen.text).toContain(
      "Оповещение о новой сходке уходит только по первой кнопке",
    );
    expect(rows(screen)).toEqual([
      ["Опубликовать и оповестить"],
      ["Опубликовать без оповещения"],
      ["Отмена"],
    ]);
    expect(screen.keyboard.inline_keyboard).toEqual([
      [
        {
          text: "Опубликовать и оповестить",
          callback_data: `v1:manage:publish:${token}:1`,
        },
      ],
      [
        {
          text: "Опубликовать без оповещения",
          callback_data: `v1:manage:publish:${token}:1:s`,
        },
      ],
      [{ text: "Отмена", callback_data: `v1:manage:draft:${token}` }],
    ]);
  });

  it("returns a publication confirmation to the publication screen", () => {
    const screen = publishConfirmScreen({
      meetup: meetup({ visibility: "hidden" }),
      origin: "publication",
    });
    const token = uuidToToken(meetup().id);

    expect(rows(screen)).toEqual([
      ["Опубликовать и оповестить"],
      ["Опубликовать без оповещения"],
      ["Отмена"],
    ]);
    expect(screen.keyboard.inline_keyboard).toEqual([
      [
        {
          text: "Опубликовать и оповестить",
          callback_data: `v1:manage:confirm-publish:${token}:1`,
        },
      ],
      [
        {
          text: "Опубликовать без оповещения",
          callback_data: `v1:manage:confirm-publish:${token}:1:s`,
        },
      ],
      [{ text: "Отмена", callback_data: `v1:manage:publication:${token}` }],
    ]);
  });
});

describe("draftScreen", () => {
  const draft = (
    overrides: Partial<MeetupSnapshot> = {},
    extra: {
      presentation?: "rich" | "plain";
      people?: MeetupPeople;
      administrator?: boolean;
    } = {},
  ) =>
    draftScreen({
      meetup: meetup({ title: "", ...overrides }),
      presentation: extra.presentation ?? "plain",
      today,
      ...(extra.people === undefined ? {} : { people: extra.people }),
      ...(extra.administrator === undefined
        ? {}
        : { administrator: extra.administrator }),
    });

  it("groups the fields in pairs with icons and publishes in one row", () => {
    const screen = draft();

    expect(rows(screen)).toEqual([
      ["🔖 Название", "📝 Описание"],
      ["📅 Дата и время", "📍 Место"],
      ["📎 Материалы (0)"],
      ["🌐 Опубликовать", "⏰ Отложить"],
      ["‹ Скрытые"],
    ]);
    expect(screen.id).toBe("draft");
  });

  it("returns an organizer without manage_meetups to the meetups list", () => {
    expect(rows(draft({}, { administrator: false }))).toEqual([
      ["🔖 Название", "📝 Описание"],
      ["📅 Дата и время", "📍 Место"],
      ["📎 Материалы (0)"],
      ["🌐 Опубликовать", "⏰ Отложить"],
      ["‹ Сходки"],
    ]);
  });

  const emptyDraftMeetup = (): MeetupSnapshot => {
    const { schedule: _schedule, ...rest } = meetup({
      title: "",
      venue: "",
      description: "",
    });
    return rest;
  };
  const emptyDraft = (presentation: "rich" | "plain", administrator: boolean) =>
    draftScreen({
      meetup: emptyDraftMeetup(),
      presentation,
      today,
      people: { author: { kind: "self" }, organizers: [{ kind: "self" }] },
      administrator,
    });

  it("shows the empty draft header and the empty description", () => {
    const screen = emptyDraft("plain", false);

    expect(screen.text).toContain("Черновик · скрыта");
    expect(screen.text).toContain("📅 Когда: дата не задана");
    expect(screen.text).toContain("📍 Где: не указано");
    expect(screen.text).toContain("Организатор: ты · Автор: ты");
    expect(screen.text).toContain("Описание пока не добавлено.");
    expect(screen.text).not.toContain("<details>");
    expect(screen.text).not.toContain("📎 Материалы (0):");
  });

  it("renders an empty rich draft without empty collapsible sections", () => {
    const screen = emptyDraft("rich", false);

    expect(screen.format).toBe("rich");
    expect(screen.text.startsWith("<h1>Без названия</h1>")).toBe(true);
    expect(screen.text).toContain("<em>Описание пока не добавлено.</em>");
    expect(screen.text).toContain("📅 Когда: дата не задана");
    expect(screen.text).toContain("📍 Где: не указано");
    expect(screen.text).not.toContain("<details>");
    expect(rows(screen).at(-1)).toEqual(["‹ Сходки"]);
  });

  it("shows material titles with their kind signs in the draft text", () => {
    const screen = draft({
      materials: [
        {
          id: "0199c0de-0000-7000-8000-000000000002",
          title: "Афиша",
          source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
        },
        {
          id: "0199c0de-0000-7000-8000-000000000003",
          title: "Ссылка",
          source: { kind: "message-link", url: "https://t.me/c/1/2" },
        },
      ],
    });

    expect(screen.text).toContain(
      '📎 Материалы (2):\n1. 🖼 Афиша\n2. 🔗 <a href="https://t.me/c/1/2">Ссылка</a>',
    );
    expect(rows(screen)[2]).toEqual(["📎 Материалы (2)"]);
  });

  it("names the transfer with the publication moment", () => {
    const screen = draft({
      publishAt: { year: 2026, month: 8, day: 10, hours: 9, minutes: 30 },
    });

    expect(rows(screen)[3]).toEqual(["🌐 Опубликовать", "⏰ Перенести"]);
    expect(screen.text).toContain("⏰ Публикация: 10 августа, пн, 09:30");
  });

  it("renders rich with collapsible description and materials sections", () => {
    const description =
      "<b>Жирный</b>\n\n<blockquote>цитата</blockquote>\n<pre>код</pre> 🎲";
    const materials = Array.from({ length: 22 }, (_, index) => ({
      id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      title: `${index + 1}-${"м".repeat(190)}`,
      source: {
        kind: "file" as const,
        fileId: `photo-${index}`,
        fileKind: "photo" as const,
      },
    }));
    const screen = draft(
      {
        description,
        materials,
        publishAt: { year: 2026, month: 8, day: 10, hours: 9, minutes: 30 },
      },
      {
        presentation: "rich",
        people: { author: { kind: "self" }, organizers: [{ kind: "self" }] },
        administrator: false,
      },
    );

    expect(screen.format).toBe("rich");
    expect(screen.text.startsWith("<h1>Без названия</h1>")).toBe(true);
    expect(screen.text).toContain("Черновик · скрыта<br>");
    expect(screen.text).toContain("⏰ Публикация: 10 августа, пн, 09:30");
    expect(screen.text).toContain(
      "<details><summary>📝 Описание (развернуть)</summary>",
    );
    expect(screen.text).toContain("<b>Жирный</b>");
    expect(screen.text).toContain("<blockquote>цитата</blockquote>");
    expect(screen.text).toContain("<pre>код</pre>");
    expect(screen.text).toContain("🎲");
    expect(screen.text).toContain(
      "<details><summary>📎 Материалы (22)</summary>",
    );
    expect(screen.text).toContain(`1. 🖼 1-${"м".repeat(190)}`);
    expect(screen.text).toContain(`22. 🖼 22-${"м".repeat(190)}`);
    expect(rows(screen).at(-1)).toEqual(["‹ Сходки"]);
  });

  it("renders plain without details and keeps full titles and description", () => {
    const description =
      "<b>Жирный</b>\n\n<blockquote>цитата</blockquote>\n<pre>код</pre> 🎲";
    const longTitle = `1-${"м".repeat(190)}`;
    const screen = draft(
      {
        description,
        materials: [
          {
            id: "0199c0de-0000-7000-8000-000000000002",
            title: longTitle,
            source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
          },
        ],
      },
      { presentation: "plain" },
    );

    expect(screen.format).toBe("HTML");
    expect(screen.text).not.toContain("<details>");
    expect(screen.text).toContain("<b>Жирный</b>");
    expect(screen.text).toContain("<blockquote>цитата</blockquote>");
    expect(screen.text).toContain("<pre>код</pre>");
    expect(screen.text).toContain("🎲");
    expect(screen.text).toContain(`1. 🖼 ${longTitle}`);
    expect(visibleLength(screen.text)).toBeLessThanOrEqual(4096);
  });

  it("turns line breaks of venue and material title into <br> only in rich", () => {
    const venue = "Подъезд 1\n2 этаж <&>";
    const title = "Афиша\nвторая строка <&>";
    const value = meetup({
      venue,
      materials: [
        {
          id: "0199c0de-0000-7000-8000-000000000002",
          title,
          source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
        },
      ],
    });
    const richDraft = draftScreen({
      meetup: value,
      presentation: "rich",
      today,
    });
    const richManage = meetupManageScreen({
      meetup: value,
      presentation: "rich",
      today,
      announce: true,
    });
    for (const screen of [richDraft, richManage]) {
      expect(screen.text).toContain("Где: Подъезд 1<br>2 этаж &lt;&amp;&gt;");
      expect(screen.text).toContain(
        "1. 🖼 Афиша<br>вторая строка &lt;&amp;&gt;",
      );
    }

    const plainDraft = draftScreen({
      meetup: value,
      presentation: "plain",
      today,
    });
    const plainManage = meetupManageScreen({
      meetup: value,
      presentation: "plain",
      today,
      announce: true,
    });
    for (const screen of [plainDraft, plainManage]) {
      expect(screen.text).toContain("Где: Подъезд 1\n2 этаж &lt;&amp;&gt;");
      expect(screen.text).toContain("1. 🖼 Афиша\nвторая строка &lt;&amp;&gt;");
    }
  });
});

describe("description blank line before a block (PER-954)", () => {
  const description = "<b>Жирный текст</b>\n\n<blockquote>цитата</blockquote>";

  it("keeps the blank line on the rich card and draft", () => {
    for (const screen of [
      cardScreen({
        meetup: meetup({ description }),
        manageable: true,
        subscribed: true,
        presentation: "rich",
        today,
      }),
      draftScreen({
        meetup: meetup({ description }),
        presentation: "rich",
        today,
      }),
    ]) {
      expect(screen.text).toContain(
        "<b>Жирный текст</b><br></p><blockquote>цитата</blockquote>",
      );
    }
  });

  it("keeps the blank line in the plain management text", () => {
    const screen = meetupManageScreen({
      meetup: meetup({ description }),
      today,
      announce: true,
    });

    expect(screen.text).toContain(
      "<b>Жирный текст</b>\n\n<blockquote>цитата</blockquote>",
    );
  });

  it("keeps a blank line between blocks on the rich card", () => {
    const screen = cardScreen({
      meetup: meetup({
        description: "<blockquote>цитата</blockquote>\n\n<pre>код</pre>",
      }),
      manageable: true,
      subscribed: true,
      presentation: "rich",
      today,
    });

    expect(screen.text).toContain(
      "<blockquote>цитата</blockquote><p><br></p><pre>код</pre>",
    );
  });
});

describe("long description and materials stay within the message limit", () => {
  const longDescription = "а".repeat(3000);
  const longMaterials = Array.from({ length: 20 }, (_, index) => ({
    id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    title: `${index + 1}-`.padEnd(200, "м"),
    source: {
      kind: "file" as const,
      fileId: `doc-${index}`,
      fileKind: "document" as const,
    },
  }));

  it("cuts the draft material list by the remaining budget", () => {
    const screen = draftScreen({
      meetup: meetup({
        title: "",
        description: longDescription,
        materials: longMaterials,
      }),
      presentation: "plain",
      today,
    });

    expect(visibleLength(screen.text)).toBeLessThanOrEqual(4096);
    expect(screen.text).toContain("…и ещё");
  });

  it("cuts the management material list by the remaining budget", () => {
    const screen = meetupManageScreen({
      meetup: meetup({
        description: longDescription,
        materials: longMaterials,
      }),
      today,
      announce: false,
    });

    expect(visibleLength(screen.text)).toBeLessThanOrEqual(4096);
    expect(screen.text).toContain("…и ещё");
  });

  it("leaves the material block out when the budget is spent before it", () => {
    const screen = meetupManageScreen({
      meetup: meetup({
        description: longDescription,
        venue: "м".repeat(900),
        materials: longMaterials,
      }),
      today,
      announce: false,
    });

    expect(visibleLength(screen.text)).toBeLessThanOrEqual(4096);
    // Заголовок и хвост ещё влезают, а ни одна строка материала — уже нет.
    expect(screen.text).toContain("…и ещё");
    expect(screen.text).not.toContain("1. ");
  });

  it("cuts the card material list by the remaining budget", () => {
    const screen = cardScreen({
      meetup: meetup({
        description: longDescription,
        materials: longMaterials,
      }),
      manageable: false,
      subscribed: true,
      presentation: "plain",
      today,
    });

    expect(screen.text.length).toBeLessThanOrEqual(4096);
    expect(screen.text).toContain("…и ещё");
  });
});

describe("visible-text material budget (PER-971, ревью F-2)", () => {
  const hiddenMeetup = (
    materials: MeetupSnapshot["materials"],
    description: string,
  ): MeetupSnapshot => {
    const { schedule: _schedule, ...rest } = meetup({
      title: "Игра",
      venue: "",
      description,
      materials,
    });
    return rest;
  };
  const selfPeople: MeetupPeople = {
    author: { kind: "self" },
    organizers: [{ kind: "self" }],
  };
  const plainScreens = (value: MeetupSnapshot) => [
    draftScreen({ meetup: value, presentation: "plain", today }),
    meetupManageScreen({
      meetup: value,
      presentation: "plain",
      today,
      announce: true,
      people: selfPeople,
      attendees: { count: 0, viewerState: "none" },
    }),
  ];

  it("keeps four long links in plain when the visible text fits 4096", () => {
    const title = "а".repeat(200);
    const materials = Array.from({ length: 4 }, (_, index) => ({
      id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      title,
      source: {
        kind: "message-link" as const,
        url: `https://t.me/solguficky_community/${1000 + index}`,
      },
    }));
    for (const screen of plainScreens(
      hiddenMeetup(materials, "а".repeat(3000)),
    )) {
      expect(screen.text).not.toContain("…и ещё");
      for (let index = 0; index < 4; index++) {
        expect(screen.text).toContain(
          `${index + 1}. 🔗 <a href="https://t.me/solguficky_community/${1000 + index}">${title}</a>`,
        );
      }
      expect(visibleLength(screen.text)).toBeLessThanOrEqual(4096);
    }
  });

  it("keeps a single material when the description is escaped ampersands", () => {
    const materials = [
      {
        id: "0199c0de-0000-7000-8000-000000000002",
        title: "Регламент",
        source: {
          kind: "file" as const,
          fileId: "doc-2",
          fileKind: "document" as const,
        },
      },
    ];
    for (const screen of plainScreens(
      hiddenMeetup(materials, "&".repeat(810)),
    )) {
      expect(screen.text).toContain("📎 Материалы (1):");
      expect(screen.text).toContain("1. 📄 Регламент");
      expect(screen.text).not.toContain("…и ещё");
      expect(visibleLength(screen.text)).toBeLessThanOrEqual(4096);
    }
  });

  it("keeps the full rich material list near the rich limit without a tail", () => {
    const materials = Array.from({ length: 40 }, (_, index) => ({
      id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      title: index === 39 ? "Конец" : `${index + 1}-${"м".repeat(190)}`,
      source: {
        kind: "file" as const,
        fileId: `doc-${index}`,
        fileKind: "document" as const,
      },
    }));
    const withVenue = (venue: string) =>
      meetup({ description: "а".repeat(3000), venue, materials });
    const probe = draftScreen({
      meetup: withVenue(""),
      presentation: "rich",
      today,
    });
    expect(probe.text).not.toContain("…и ещё");
    expect(probe.text).toContain("40. 📄 Конец");
    const venue = "м".repeat(32768 - probe.text.length);
    const screen = draftScreen({
      meetup: withVenue(venue),
      presentation: "rich",
      today,
    });
    expect(screen.text.length).toBeGreaterThan(32768 - 60);
    expect(screen.text.length).toBeLessThanOrEqual(32768);
    expect(screen.text).not.toContain("…и ещё");
    expect(screen.text).toContain("40. 📄 Конец");
  });
});

describe("meetupManageScreen", () => {
  const manage = (
    value: MeetupSnapshot,
    extra: { announce?: boolean; auction?: AuctionSummaryView } = {},
  ) =>
    meetupManageScreen({
      meetup: value,
      today,
      announce: extra.announce ?? true,
      ...(extra.auction === undefined ? {} : { auction: extra.auction }),
    });

  // PER-937: экран показывает полный текст карточки без постеров и пять рядов.
  it("shows the full card text and five rows of a visible planned meetup", () => {
    const screen = manage(meetup());
    const token = uuidToToken(meetup().id);

    expect(rows(screen)).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["📣 Анонсы", "✉️ Рассылка"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
    expect(screen.id).toBe("meetup-manage");
    expect(screen.text).toContain("<b>Управление</b>");
    expect(screen.text).toContain("Запланирована · видна в списке");
    expect(screen.text).toContain("Когда: 15 августа, сб, 19:00");
    expect(screen.text).toContain("Берём свои игры");
    expect(JSON.stringify(screen.keyboard)).toContain(
      `v1:manage:fields:${token}`,
    );
  });

  it("lists the materials in the management text", () => {
    const screen = manage(
      meetup({
        materials: [
          {
            id: "0199c0de-0000-7000-8000-000000000002",
            title: "Регламент",
            source: {
              kind: "file",
              fileId: "doc-2",
              fileKind: "document",
            },
          },
        ],
      }),
    );

    expect(screen.text).toContain("📎 Материалы (1):\n1. 📄 Регламент");
  });

  it("names a hidden meetup and its scheduled publication", () => {
    const screen = manage(
      meetup({
        visibility: "hidden",
        publishAt: { year: 2026, month: 8, day: 10, hours: 9, minutes: 30 },
      }),
    );

    expect(screen.text).toContain("Запланирована · скрыта");
    expect(screen.text).toContain("⏰ Публикация: 10 августа, пн, 09:30");
  });

  it("shows the compact header with people and the attendees count", () => {
    const screen = meetupManageScreen({
      meetup: meetup(),
      today,
      announce: true,
      people: {
        author: { kind: "self" },
        organizers: [{ kind: "self" }],
      },
      attendees: { count: 4, viewerState: "none" },
    });

    expect(screen.text).toContain("Организатор: ты · Автор: ты · Были: 4");
    expect(screen.text).toContain("📅 Когда: 15 августа, сб, 19:00");
    expect(screen.text).toContain("📍 Где: Циферблат");
    expect(rows(screen)).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["📣 Анонсы", "✉️ Рассылка"],
      ["👥 Организаторы"],
      ["Пришедшие (4)"],
      ["‹ Сходка"],
    ]);
  });

  it("shows zero attendees in the header and keeps the plain button label", () => {
    const screen = meetupManageScreen({
      meetup: meetup({ visibility: "hidden" }),
      today,
      announce: true,
      attendees: { count: 0, viewerState: "none" },
    });

    expect(screen.text).toContain("Были: 0");
    expect(rows(screen)).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
  });

  it("renders rich with collapsible description and materials without changing actions", () => {
    const description =
      "<b>Жирный</b>\n\n<blockquote>цитата</blockquote>\n<pre>код</pre> 🎲";
    const rich = meetupManageScreen({
      meetup: meetup({
        description,
        materials: [
          {
            id: "0199c0de-0000-7000-8000-000000000002",
            title: "Регламент",
            source: { kind: "file", fileId: "doc-2", fileKind: "document" },
          },
          {
            id: "0199c0de-0000-7000-8000-000000000003",
            title: "Афиша",
            source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
          },
          {
            id: "0199c0de-0000-7000-8000-000000000004",
            title: "Ссылка",
            source: { kind: "message-link", url: "https://t.me/c/1/2" },
          },
        ],
      }),
      today,
      announce: true,
      presentation: "rich",
    });
    const plain = meetupManageScreen({
      meetup: meetup({
        description,
        materials: [
          {
            id: "0199c0de-0000-7000-8000-000000000002",
            title: "Регламент",
            source: { kind: "file", fileId: "doc-2", fileKind: "document" },
          },
          {
            id: "0199c0de-0000-7000-8000-000000000003",
            title: "Афиша",
            source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
          },
          {
            id: "0199c0de-0000-7000-8000-000000000004",
            title: "Ссылка",
            source: { kind: "message-link", url: "https://t.me/c/1/2" },
          },
        ],
      }),
      today,
      announce: true,
      presentation: "plain",
    });

    expect(rich.format).toBe("rich");
    expect(rich.text.startsWith("<h1>Управление</h1>")).toBe(true);
    expect(rich.text).toContain("<i>Настолки</i>");
    expect(rich.text).toContain(
      "<details><summary>📝 Описание (развернуть)</summary>",
    );
    expect(rich.text).toContain("<blockquote>цитата</blockquote>");
    expect(rich.text).toContain("<pre>код</pre>");
    expect(rich.text).toContain("🎲");
    expect(rich.text).toContain("<details><summary>📎 Материалы (3)</summary>");
    expect(rich.text).toContain("1. 📄 Регламент");
    expect(rich.text).toContain("2. 🖼 Афиша");
    expect(rich.text).toContain(
      '3. 🔗 <a href="https://t.me/c/1/2">Ссылка</a>',
    );
    expect(plain.format).toBe("HTML");
    expect(plain.text).not.toContain("<details>");
    expect(plain.text).toContain("<b>Жирный</b>");
    expect(plain.text).toContain("<blockquote>цитата</blockquote>");
    expect(plain.text).toContain("<pre>код</pre>");
    expect(plain.text).toContain("🎲");
    expect(plain.text).toContain(
      '📎 Материалы (3):\n1. 📄 Регламент\n2. 🖼 Афиша\n3. 🔗 <a href="https://t.me/c/1/2">Ссылка</a>',
    );
    expect(JSON.stringify(rich.keyboard)).toBe(JSON.stringify(plain.keyboard));
  });

  it("hides the new announcement and mailing of a hidden meetup", () => {
    expect(rows(manage(meetup({ visibility: "hidden" })))).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
    expect(
      rows(manage(meetup({ visibility: "hidden" }), { announce: false })),
    ).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
  });

  it("keeps editing and hide actions of a held meetup in management", () => {
    const screen = manage(meetup({ lifecycle: "held" }));

    expect(screen.text).toContain("Состоялась · видна в списке");
    expect(rows(screen)).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["📣 Анонсы", "✉️ Рассылка"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
  });

  it("keeps the announcements and mailing of a cancelled meetup without editing", () => {
    const screen = manage(meetup({ lifecycle: "cancelled" }));

    expect(rows(screen)).toEqual([
      ["📣 Анонсы", "✉️ Рассылка"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
    expect(screen.text).toContain("Отменена");
  });

  it("hides the announcement row without the community chat", () => {
    expect(rows(manage(meetup(), { announce: false }))).toEqual([
      ["✏️ Изменить", "📌 Статус"],
      ["✉️ Рассылка"],
      ["👥 Организаторы"],
      ["Пришедшие"],
      ["‹ Сходка"],
    ]);
  });

  it("carries the auction line from the same card body", () => {
    const screen = manage(meetup(), {
      auction: {
        auctionId: "daef05c7-cd68-5048-b03d-cb4860e8dc73",
        stage: "finished",
        final: false,
      },
    });

    expect(screen.text).toContain("🏷️ Аукцион: завершён");
  });

  it("shows attendees count line when attendees summary is non-empty", () => {
    const screen = meetupManageScreen({
      meetup: meetup(),
      today,
      announce: true,
      attendees: { count: 4, viewerState: "none" },
    });

    expect(screen.text).toContain("Были: 4");
  });
});

describe("cardScreen attendees (D-4)", () => {
  it("shows counter line and attendees button within five rows when attendees exist", () => {
    const screen = cardScreen({
      meetup: meetup({
        materials: [
          {
            id: "0199c0de-0000-7000-8000-000000000010",
            title: "Схема",
            source: { kind: "message-link", url: "https://t.me/c/123456/7" },
          },
        ],
      }),
      attendees: { count: 3, viewerState: "attending" },
      manageable: true,
      subscribed: true,
      presentation: "plain",
      today,
    });

    expect(screen.text).toContain("Были: 3");
    const buttonRows = rows(screen);
    expect(buttonRows).toHaveLength(5);
    expect(buttonRows[1]).toEqual(["Пришедшие (3)"]);
  });

  it("keeps the attendees button without count when viewer declined an empty list", () => {
    const screen = cardScreen({
      meetup: meetup(),
      attendees: { count: 0, viewerState: "declined" },
      manageable: false,
      subscribed: false,
      presentation: "plain",
      today,
    });

    expect(screen.text).not.toContain("Были:");
    expect(rows(screen)).toContainEqual(["Пришедшие"]);
  });

  it("hides both line and button when attendees list is empty and viewer has no declined mark", () => {
    const screen = cardScreen({
      meetup: meetup(),
      attendees: { count: 0, viewerState: "none" },
      manageable: false,
      subscribed: false,
      presentation: "plain",
      today,
    });

    expect(screen.text).not.toContain("Были:");
    expect(rows(screen).flat()).not.toContain("Пришедшие");
  });
});

describe("meetupEditScreen", () => {
  it("puts the four fields in pairs and returns to management", () => {
    const screen = meetupEditScreen(meetup());

    expect(screen.id).toBe("meetup-edit");
    expect(rows(screen)).toEqual([
      ["🔖 Название", "📝 Описание"],
      ["📅 Дата и время", "📍 Место"],
      ["‹ Управление"],
    ]);
  });
});

describe("meetupStatusScreen", () => {
  it("keeps publication above and the irreversible finish below", () => {
    const screen = meetupStatusScreen(meetup(), today);

    expect(screen.id).toBe("meetup-status");
    expect(rows(screen)).toEqual([
      ["🙈 Скрыть"],
      ["🏁 Состоялась", "🚫 Отменить"],
      ["‹ Управление"],
    ]);
    expect(screen.text).toContain("Запланирована · видна в списке");
    expect(screen.text).not.toContain("необратимы");
  });

  it("keeps the publication actions of a planned hidden meetup with a moment", () => {
    const screen = meetupStatusScreen(
      meetup({
        visibility: "hidden",
        publishAt: { year: 2026, month: 8, day: 10, hours: 9, minutes: 30 },
      }),
      today,
    );

    expect(rows(screen)).toEqual([
      ["🌐 Опубликовать", "⏰ Перенести"],
      ["✖️ Снять отложенную"],
      ["🏁 Состоялась", "🚫 Отменить"],
      ["‹ Управление"],
    ]);
    expect(screen.text).toContain(
      "Публикация назначена на 10 августа, пн, 09:30",
    );
  });

  it("offers to postpone a hidden meetup without a scheduled moment", () => {
    const screen = meetupStatusScreen(meetup({ visibility: "hidden" }), today);

    expect(rows(screen)[0]).toEqual(["🌐 Опубликовать", "⏰ Отложить"]);
    expect(screen.text).toContain("Запланирована · скрыта");
  });

  it("leaves only the publication of a held meetup", () => {
    const screen = meetupStatusScreen(meetup({ lifecycle: "held" }), today);

    expect(rows(screen)).toEqual([["🙈 Скрыть"], ["‹ Управление"]]);
    expect(screen.text).toContain("Состоялась · видна в списке");
  });
});

describe("materialsScreen", () => {
  const materials = Array.from({ length: 9 }, (_, index) => ({
    id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
    title: `Материал ${index + 1}`,
    source:
      index === 0
        ? {
            kind: "file" as const,
            fileId: "bot-file-id",
            fileKind: "document" as const,
          }
        : { kind: "message-link" as const, url: `https://t.me/c/1/${index}` },
  }));
  // Пример владельца: ссылка, два фото и документ (4 материала).
  const four: MeetupMaterial[] = [
    {
      id: "0199c0de-0000-7000-8000-000000000001",
      title: "Анонс от 21 декабря",
      source: {
        kind: "message-link",
        url: "https://t.me/c/1234567890/77",
      },
    },
    {
      id: "0199c0de-0000-7000-8000-000000000002",
      title: "Афиша встречи (Москва)",
      source: { kind: "file", fileId: "photo-1", fileKind: "photo" },
    },
    {
      id: "0199c0de-0000-7000-8000-000000000003",
      title: "Схема прохода от метро",
      source: { kind: "file", fileId: "photo-2", fileKind: "photo" },
    },
    {
      id: "0199c0de-0000-7000-8000-000000000004",
      title: "Программа и правила.pdf",
      source: {
        kind: "file",
        fileId: "document-1",
        fileKind: "document",
      },
    },
  ];
  const token = uuidToToken(meetup().id);

  it("opens a file by a full-width numbered button and marks a link, with typed full titles in body", () => {
    const withPhoto = [
      ...materials.slice(0, 1),
      {
        id: "0199c0de-0000-7000-8000-000000000002",
        title:
          "Очень длинное название фотографии со сходки которое не должно резаться в теле экрана",
        source: {
          kind: "file" as const,
          fileId: "photo-file-id",
          fileKind: "photo" as const,
        },
      },
      ...materials.slice(2),
    ];
    const screen = materialsScreen(
      meetup({ materials: withPhoto }),
      true,
      0,
      "card",
    );

    expect(rows(screen)[0]).toEqual(["1 · 📄 Материал 1"]);
    expect(rows(screen)[1]?.[0]).toMatch(/^2 · 🖼 Очень длинное/);
    expect(rows(screen)[1]?.[0]).toHaveLength(62);
    expect(rows(screen)[7]).toEqual(["8 · 🔗 Материал 8"]);
    expect(screen.text).toContain("1. 📄 Материал 1");
    expect(screen.text).toContain(
      "2. 🖼 Очень длинное название фотографии со сходки которое не должно резаться в теле экрана",
    );
    expect(screen.text).toContain("3. 🔗 Материал 3");
    expect(screen.text).not.toContain("(файл)");
    expect(screen.text).not.toContain("(фото)");
    expect(screen.text).not.toContain("(ссылка)");
    expect(rows(screen).slice(-3)).toEqual([
      ["→"],
      ["📎 Прикрепить", "↕️ Порядок"],
      ["‹ Сходка"],
    ]);
    expect(
      rows(materialsScreen(meetup({ materials }), true, 1, "card"))[0],
    ).toEqual(["9 · 🔗 Материал 9"]);
  });

  it("shows a participant the materials without management", () => {
    const screen = materialsScreen(meetup({ materials }), false, 1, "card");

    expect(rows(screen)).toEqual([["9 · 🔗 Материал 9"], ["←"], ["‹ Сходка"]]);
    expect(screen.text).toContain("<b>Материалы · 2 из 2</b>\n<i>Настолки</i>");
    expect(screen.text).toContain("9. 🔗 Материал 9");
  });

  it("hides management on a cancelled meetup", () => {
    const screen = materialsScreen(
      meetup({ materials: materials.slice(0, 2), lifecycle: "cancelled" }),
      true,
      0,
      "card",
    );

    expect(rows(screen)).toEqual([
      ["1 · 📄 Материал 1"],
      ["2 · 🔗 Материал 2"],
      ["‹ Сходка"],
    ]);
  });

  it("opens the selected material from its numbered button before and after reorder", () => {
    const view = materialsScreen(meetup({ materials: four }), true, 0, "card");
    const viewRows = view.keyboard.inline_keyboard;
    // 6 рядов на 4 материалах: 4 открытия, пара действий, возврат.
    expect(rows(view)).toHaveLength(6);
    expect(rows(view).slice(0, 4)).toEqual([
      ["1 · 🔗 Анонс от 21 декабря"],
      ["2 · 🖼 Афиша встречи (Москва)"],
      ["3 · 🖼 Схема прохода от метро"],
      ["4 · 📄 Программа и правила.pdf"],
    ]);
    expect(viewRows[0]?.[0]).toMatchObject({
      url: "https://t.me/c/1234567890/77",
    });
    const firstPhotoData = callbackOf(viewRows[1]?.[0]);
    expect(firstPhotoData).toBeDefined();
    expect(parseCallback(firstPhotoData)).toEqual({
      kind: "open-material-file",
      token,
      origin: "card",
      materialToken: uuidToToken(four[1]?.id ?? ""),
    });
    const orderButton = viewRows[4]?.[1];
    expect(parseCallback(callbackOf(orderButton))).toEqual({
      kind: "manage-material-order",
      token,
      origin: "card",
    });
    expect(parseCallback(callbackOf(viewRows[4]?.[0]))).toEqual({
      kind: "begin-attach-material",
      token,
      origin: "card",
    });

    const reordered = [four[1], four[0], four[2], four[3]].filter(
      (material): material is MeetupMaterial => material !== undefined,
    );
    const after = materialsScreen(
      meetup({ materials: reordered }),
      true,
      0,
      "card",
    );
    const afterRows = after.keyboard.inline_keyboard;
    expect(rows(after).slice(0, 4)).toEqual([
      ["1 · 🖼 Афиша встречи (Москва)"],
      ["2 · 🔗 Анонс от 21 декабря"],
      ["3 · 🖼 Схема прохода от метро"],
      ["4 · 📄 Программа и правила.pdf"],
    ]);
    expect(parseCallback(callbackOf(afterRows[0]?.[0]))).toEqual({
      kind: "open-material-file",
      token,
      origin: "card",
      materialToken: uuidToToken(four[1]?.id ?? ""),
    });
    expect(afterRows[1]?.[0]).toMatchObject({
      url: "https://t.me/c/1234567890/77",
    });
  });

  it("orders materials in a separate screen with compact rows and canonical return", () => {
    const screen = materialsOrderScreen(
      meetup({ materials: four }),
      true,
      0,
      "card",
    );

    expect(rows(screen)).toEqual([
      ["1", "↑", "↓", "🗑"],
      ["2", "↑", "↓", "🗑"],
      ["3", "↑", "↓", "🗑"],
      ["4", "↑", "↓", "🗑"],
      ["‹ Материалы"],
    ]);
    expect(screen.text).toContain(
      "<b>Материалы · порядок</b>\n<i>Настолки</i>",
    );
    expect(screen.text).toContain("1. 🔗 Анонс от 21 декабря");
    expect(screen.text).toContain("4. 📄 Программа и правила.pdf");
    const board = screen.keyboard.inline_keyboard;
    expect(parseCallback(callbackOf(board[0]?.[1]))).toEqual({
      kind: "material-edge",
      token,
      origin: "card",
    });
    expect(parseCallback(callbackOf(board[1]?.[1]))).toEqual({
      kind: "move-material",
      token,
      origin: "card",
      materialToken: uuidToToken(four[1]?.id ?? ""),
      direction: "up",
      version: 1,
    });
    expect(parseCallback(callbackOf(board[3]?.[2]))).toEqual({
      kind: "material-edge",
      token,
      origin: "card",
    });
    expect(parseCallback(callbackOf(board[1]?.[0]))).toEqual({
      kind: "open-material-file",
      token,
      origin: "card",
      materialToken: uuidToToken(four[1]?.id ?? ""),
    });
    expect(parseCallback(callbackOf(board[1]?.[3]))).toEqual({
      kind: "remove-material",
      token,
      origin: "card",
      materialToken: uuidToToken(four[1]?.id ?? ""),
    });
    expect(parseCallback(callbackOf(board[4]?.[0]))).toEqual({
      kind: "manage-materials",
      token,
      origin: "card",
    });

    const draft = materialsOrderScreen(
      meetup({ materials: four, visibility: "hidden" }),
      true,
      0,
      "draft",
    );
    expect(
      parseCallback(callbackOf(draft.keyboard.inline_keyboard.at(-1)?.[0])),
    ).toEqual({
      kind: "manage-materials",
      token,
      origin: "draft",
    });
  });

  it("hides the order entry at zero materials and leaves only attach", () => {
    const screen = materialsScreen(meetup(), true, 0, "card");

    expect(rows(screen)).toEqual([["📎 Прикрепить"], ["‹ Сходка"]]);
    expect(screen.text).toContain("Пока ничего не прикреплено.");
    expect(
      rows(materialsScreen(meetup({ visibility: "hidden" }), true, 0, "draft")),
    ).toEqual([["📎 Прикрепить"], ["‹ Черновик"]]);
    expect(rows(materialsScreen(meetup(), false, 0, "card"))).toEqual([
      ["‹ Сходка"],
    ]);
  });

  it("keeps the page in the order screen request and its return", () => {
    const screen = materialsOrderScreen(meetup({ materials }), true, 1, "card");

    expect(rows(screen)).toEqual([
      ["9", "↑", "↓", "🗑"],
      ["←"],
      ["‹ Материалы"],
    ]);
    expect(screen.text).toContain(
      "<b>Материалы · порядок · 2 из 2</b>\n<i>Настолки</i>",
    );
    const board = screen.keyboard.inline_keyboard;
    expect(parseCallback(callbackOf(board[0]?.[3]))).toEqual({
      kind: "remove-material",
      token,
      origin: "card",
      materialToken: uuidToToken(materials[8]?.id ?? ""),
      page: 1,
    });
    expect(parseCallback(callbackOf(board[1]?.[0]))).toEqual({
      kind: "manage-material-order",
      token,
      origin: "card",
      page: 0,
    });
    expect(parseCallback(callbackOf(board[2]?.[0]))).toEqual({
      kind: "manage-materials",
      token,
      origin: "card",
      page: 1,
    });
  });

  // PER-940: правка текста анонса переехала в «Анонсы», и даже у ссылки на
  // пост чата сообщества кнопки здесь больше нет.
  it("has no text edit button for a community post link", () => {
    const screen = materialsScreen(meetup({ materials }), true, 0, "card");
    expect(rows(screen).flat()).not.toContain("✏️ Изменить текст");
    expect(rows(screen).flat()).not.toContain("Изменить текст");
  });
});
