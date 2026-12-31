import { describe, expect, it } from "vitest";
import type {
  AuctionStageView,
  AuctionSummaryView,
} from "../../../../auction-ui/index.js";
import type { MeetupSummary } from "../../meetups/port.js";
import { uuidToToken } from "../meetup-deep-link.js";
import { type MenuState, menuScreen, rewindScreen } from "./menu.js";

const uuid = (n: number) =>
  `0198f2a4-7c1e-7d3a-9b21-4f8e12ab34${n.toString(16).padStart(2, "0")}`;
const cardData = (id: string) => `v1:view:${uuidToToken(id)}`;

const today = { year: 2026, month: 12, day: 23 };
const timeZone = "Europe/Moscow";
const now = new Date("2026-12-23T12:00:00Z");
const member = { rights: ["access-hub"] as const };
const admin = {
  rights: [
    "access-hub",
    "place-bids",
    "manage-meetups",
    "manage-members",
    "admit-bidders",
  ] as const,
};
const auctionId = "daef05c7-cd68-5048-b03d-cb4860e8dc73";

function meetup(
  id: string,
  title: string,
  schedule?: { year: number; month: number; day: number },
  visibility: "visible" | "hidden" = "visible",
): MeetupSummary {
  return {
    id,
    title,
    visibility,
    ...(schedule === undefined ? {} : { schedule }),
  };
}

function summary(stage: AuctionStageView, id = auctionId): AuctionSummaryView {
  return {
    auctionId: id,
    stage,
    opensAt: "2026-12-20T09:00:00Z",
    closesAt: "2026-12-26T14:00:00Z",
    final: true,
  };
}

function event(stage: AuctionStageView, id = auctionId) {
  return {
    kind: "auction" as const,
    auctionId: id,
    auction: summary(stage, id),
  };
}

function state(overrides: Partial<MenuState> = {}): MenuState {
  return {
    meetups: { kind: "ok", meetups: [] },
    events: { kind: "ok", events: [] },
    timeZone,
    today,
    now,
    ...overrides,
  };
}

function rows(screen: ReturnType<typeof menuScreen>): {
  text: string;
  data?: string;
  webApp?: string;
  style?: string;
}[][] {
  return screen.keyboard.inline_keyboard.map((row) =>
    row.map((button) => ({
      text: button.text,
      ...("callback_data" in button ? { data: button.callback_data } : {}),
      ...("web_app" in button && button.web_app !== undefined
        ? { webApp: button.web_app.url }
        : {}),
      ...("style" in button && button.style !== undefined
        ? { style: button.style }
        : {}),
    })),
  );
}

describe("menuScreen", () => {
  // Состояние 1: ближайшая опубликованная сходка с датой по правилу /next.
  // Скрытая, прошедшая и сходка без даты ближайшей не становятся даже у
  // администратора; времени, которого нет в списке Meetups, меню не выдумывает.
  it.each([
    ["участник", member],
    ["администратор", admin],
  ])(
    "shows the nearest visible dated meetup without invented time for %s",
    (_, person) => {
      const screen = menuScreen(
        person,
        state({
          meetups: {
            kind: "ok",
            meetups: [
              meetup(
                uuid(1),
                "Репетиция финала",
                { year: 2026, month: 12, day: 24 },
                "hidden",
              ),
              meetup(uuid(2), "Прошедшая", {
                year: 2026,
                month: 12,
                day: 22,
              }),
              meetup(uuid(3), "Без даты"),
              meetup(uuid(4), "Позже", { year: 2026, month: 12, day: 28 }),
              meetup(
                uuid(5),
                "Новогодняя встреча сообщества солегуфиков 2026 — Москва",
                { year: 2026, month: 12, day: 26 },
              ),
            ],
          },
        }),
      );
      expect(screen.text).toBe(
        "<b>Меню</b>\n\n<b>Ближайшая сходка</b>\n📅 26 декабря, сб — Новогодняя встреча сообщества солегуфиков 2026 — Москва",
      );
      expect(rows(screen)[0]).toEqual([
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: cardData(uuid(5)) },
      ]);
      expect(
        rows(screen)
          .flat()
          .map(({ text }) => text),
      ).not.toContain("События");
      expect(screen.text).not.toContain("Репетиция финала");
      expect(screen.text).not.toContain("Прошедшая");
      expect(screen.text).not.toContain("Без даты");
      expect(screen.text).not.toContain("Позже");
      expect(screen.text).not.toMatch(/\d{2}:\d{2}/);
      expect(screen.text).not.toContain("Разделы бота");
      expect(screen.format).toBe("HTML");
    },
  );

  // Состояние 2: пустой список и отсутствие событий.
  it("says quietly that neither meetups nor events are there", () => {
    const screen = menuScreen(member, state());
    expect(screen.text).toBe(
      "<b>Меню</b>\n\nБлижайших сходок и активных событий сейчас нет.\n\nРазделы бота — ниже и в кнопке меню рядом с полем ввода.",
    );
    expect(rows(screen)).toEqual([
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
    ]);
  });

  // Состояние 3: только сходки без даты — счётчик видимых, без скрытых.
  it.each([
    [1, "сходка"],
    [2, "сходки"],
    [5, "сходок"],
  ])("counts %i visible dateless meetups as %s", (count, phrase) => {
    const screen = menuScreen(
      member,
      state({
        meetups: {
          kind: "ok",
          meetups: [
            ...Array.from({ length: count }, (_, index) =>
              meetup(uuid(index + 1), `Сходка ${index + 1}`),
            ),
            meetup(uuid(99), "Скрытая без даты", undefined, "hidden"),
          ],
        },
      }),
    );
    expect(screen.text).toBe(
      `<b>Меню</b>\n\nСходок с датой пока нет — в списке ${count} ${phrase} без даты.`,
    );
    expect(screen.text).not.toContain("Ближайшая сходка");
    expect(rows(screen)[0]).toEqual([
      { text: "Сходки", data: "v1:nav:hub" },
      { text: "Ближайшая", data: "v1:nav:next" },
    ]);
  });

  // Состояние 4: несколько событий и встреча; кнопка «События» ведёт в раздел.
  it("lists several going events under their heading and keeps the events button", () => {
    const screen = menuScreen(
      member,
      state({
        meetups: {
          kind: "ok",
          meetups: [
            meetup(uuid(1), "Новогодняя встреча", {
              year: 2026,
              month: 12,
              day: 26,
            }),
          ],
        },
        events: {
          kind: "ok",
          events: [event("prebidding"), event("scheduled", uuid(2))],
        },
      }),
    );
    expect(screen.text).toBe(
      [
        "<b>Меню</b>",
        "<b>Ближайшая сходка</b>\n📅 26 декабря, сб — Новогодняя встреча",
        [
          "<b>Идут события</b>",
          "🏷️ Аукцион: идут онлайн-торги до 26 декабря, сб, 17:00",
          "день 4 из 7",
          "🏷️ Аукцион: скоро старт",
        ].join("\n"),
      ].join("\n\n"),
    );
    expect(rows(screen)).toEqual([
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: cardData(uuid(1)) },
      ],
      [{ text: "События", data: "v1:nav:events" }],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
    ]);
  });

  // Состояние 5а: Meetups недоступен, события прочитаны.
  it("keeps events and navigation when Meetups is unavailable", () => {
    const screen = menuScreen(
      member,
      state({
        meetups: { kind: "unavailable" },
        events: { kind: "ok", events: [event("prebidding")] },
      }),
    );
    expect(screen.text).toContain(
      "<i>Ближайшую сходку сейчас не удалось загрузить — проверь позже. События, настройки и помощь доступны.</i>",
    );
    expect(screen.text).toContain("<b>Идут события</b>");
    expect(screen.text).toContain("🏷️ Аукцион: идут онлайн-торги до");
    expect(screen.text).not.toContain(
      "Ближайших сходок и активных событий сейчас нет.",
    );
    expect(screen.text).not.toContain("Сходок с датой пока нет");
    expect(
      rows(screen)
        .flat()
        .map(({ text }) => text),
    ).toContain("События");
  });

  // Состояние 5б: Auction недоступен, встреча прочитана.
  it("keeps the nearest meetup and navigation when Auction is unavailable", () => {
    const screen = menuScreen(
      member,
      state({
        meetups: {
          kind: "ok",
          meetups: [
            meetup(uuid(1), "Новогодняя встреча", {
              year: 2026,
              month: 12,
              day: 26,
            }),
          ],
        },
        events: { kind: "unavailable" },
      }),
    );
    expect(screen.text).toBe(
      [
        "<b>Меню</b>",
        "<b>Ближайшая сходка</b>\n📅 26 декабря, сб — Новогодняя встреча",
        "<i>Текущие события сейчас не загрузились — проверь раздел <code>/events</code> позже.</i>",
      ].join("\n\n"),
    );
    expect(rows(screen)[0]).toEqual([
      { text: "Сходки", data: "v1:nav:hub" },
      { text: "Ближайшая", data: cardData(uuid(1)) },
    ]);
    expect(screen.text).not.toContain(
      "Ближайших сходок и активных событий сейчас нет.",
    );
    expect(
      rows(screen)
        .flat()
        .map(({ text }) => text),
    ).not.toContain("События");
  });

  // Оба источника упали: обе строки сбоя, ни пустого списка, ни обещания,
  // что разделы работают.
  it("shows both failures without promising that the sections work", () => {
    const screen = menuScreen(
      member,
      state({
        meetups: { kind: "unavailable" },
        events: { kind: "unavailable" },
      }),
    );
    expect(screen.text).toBe(
      [
        "<b>Меню</b>",
        "<i>Ближайшую сходку сейчас не удалось загрузить — проверь позже.</i>",
        "<i>Текущие события сейчас не загрузились — проверь раздел <code>/events</code> позже.</i>",
      ].join("\n\n"),
    );
    expect(screen.text).not.toContain("доступны");
    expect(screen.text).not.toContain("сейчас нет");
    expect(rows(screen)).toEqual([
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
    ]);
  });

  // Сбой Meetups при пустых событиях — не тихое состояние и не «сходок нет».
  it("does not pass a Meetups failure off as no meetups", () => {
    const screen = menuScreen(
      member,
      state({ meetups: { kind: "unavailable" } }),
    );
    expect(screen.text).toContain(
      "Ближайшую сходку сейчас не удалось загрузить — проверь позже. События, настройки и помощь доступны.",
    );
    expect(screen.text).not.toContain("сейчас нет");
    expect(
      rows(screen)
        .flat()
        .map(({ text }) => text),
    ).not.toContain("События");
  });

  // Длинное название не ломает сводку: обрезается существующим titleHtml с «…».
  it("shortens a long title with an ellipsis and keeps the date line", () => {
    const long = "Очень длинное название встречи ".repeat(30);
    const screen = menuScreen(
      member,
      state({
        meetups: {
          kind: "ok",
          meetups: [meetup(uuid(1), long, { year: 2026, month: 12, day: 26 })],
        },
      }),
    );
    expect(screen.text).toContain("<b>Ближайшая сходка</b>");
    expect(screen.text).toContain("📅 26 декабря, сб — Очень длинное");
    expect(screen.text.endsWith("…")).toBe(true);
    expect(screen.text.length).toBeLessThan(600);
    expect(rows(screen)[0]?.[1]).toEqual({
      text: "Ближайшая",
      data: cardData(uuid(1)),
    });
  });

  // Права: «🛠 Управление» своим рядом, парные кнопки без пиктограмм.
  it("shows management only by right and keeps paired buttons plain", () => {
    const withEvents = state({
      events: { kind: "ok", events: [event("prebidding")] },
    });
    expect(rows(menuScreen(member, withEvents))).toEqual([
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [{ text: "События", data: "v1:nav:events" }],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
    ]);
    expect(rows(menuScreen(admin, withEvents))).toEqual([
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [{ text: "События", data: "v1:nav:events" }],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
      [{ text: "🛠 Управление", data: "v1:manage:menu" }],
    ]);
  });

  // PER-952: сезонный блок и кнопка Mini App — верхний акцент R-1; кнопка
  // открывает Telegram WebView по полному адресу из конфигурации.
  it("puts the Rewind block and Mini App button above the sections when configured", () => {
    const url = "https://app.example.org/app/rewind/";
    const withEvents = state({
      rewindUrl: url,
      events: { kind: "ok", events: [event("prebidding")] },
    });
    const memberScreen = menuScreen(member, withEvents);
    expect(memberScreen.text).toMatch(
      /^<b>Меню<\/b>\n\n<b>🎁 Распаковка 2026<\/b>\nИтоги года: собрали главное за 2026 год сообщества/,
    );
    expect(rows(memberScreen)).toEqual([
      [{ text: "🎁 Распаковка 2026", webApp: url, style: "primary" }],
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [{ text: "События", data: "v1:nav:events" }],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
    ]);
    expect(rows(menuScreen(admin, withEvents))).toEqual([
      [{ text: "🎁 Распаковка 2026", webApp: url, style: "primary" }],
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [{ text: "События", data: "v1:nav:events" }],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
      [{ text: "🛠 Управление", data: "v1:manage:menu" }],
    ]);
  });

  // PER-952: сезонный вход видят только держатели права access_hub.
  it("hides the Rewind entry from a person without access_hub", () => {
    const forGuest = menuScreen(
      { rights: [] },
      state({ rewindUrl: "https://app.example.org/app/rewind/" }),
    );
    expect(forGuest.text).not.toContain("Распаковка");
    expect(forGuest.text).not.toContain("Итоги года");
    expect(rows(forGuest)).toEqual([
      [
        { text: "Сходки", data: "v1:nav:hub" },
        { text: "Ближайшая", data: "v1:nav:next" },
      ],
      [
        { text: "Настройки", data: "v1:nav:settings" },
        { text: "Помощь", data: "v1:nav:help" },
      ],
    ]);
  });

  // PER-952: при выключенном адресе в конфигурации исчезают и блок, и кнопка.
  it("omits the Rewind entry entirely when the URL is not configured", () => {
    const screen = menuScreen(member, state());
    expect(screen.text).not.toContain("Распаковка");
    expect(screen.text).not.toContain("Итоги года");
    expect(JSON.stringify(rows(screen))).not.toContain("webApp");
    expect(rows(screen)[0]).toEqual([
      { text: "Сходки", data: "v1:nav:hub" },
      { text: "Ближайшая", data: "v1:nav:next" },
    ]);
  });

  it("renders the /rewind screen with the same seasonal block and Mini App button", () => {
    const url = "https://app.example.org/app/rewind/";
    const screen = rewindScreen(url);
    expect(screen.id).toBe("rewind");
    expect(screen.format).toBe("HTML");
    expect(screen.text).toBe(
      "<b>🎁 Распаковка 2026</b>\n\nИтоги года: собрали главное за 2026 год сообщества — твои сходки, аукцион и рекорды.",
    );
    expect(rows(screen)).toEqual([
      [{ text: "🎁 Распаковка 2026", webApp: url, style: "primary" }],
      [{ text: "‹ Меню", data: "v1:nav:start" }],
    ]);
  });
});
