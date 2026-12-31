import { InlineKeyboard } from "grammy";
import { describe, expect, it } from "vitest";
import type { IdentityResolver } from "../src/surfaces/hub/identity/port.js";
import {
  screenMark,
  screenTag,
} from "../src/surfaces/hub/presentation/screens/show.js";
import { createHarness } from "./harness.js";
import { inspectCatalog as inspectGraph } from "./lint/index.js";
import {
  inspectCall,
  inspectCatalog,
  type ScreenEntry,
  takeViolations,
} from "./screen-lint.js";

// L0: правила дизайн-кода на записи одного вызова Bot API. Каталог здесь свой,
// маленький: правило проверяется само по себе, а не состоянием перевёрстки.

const catalog: Record<string, ScreenEntry> = {
  menu: {
    class: "screen",
    nav: "root",
    title: "Меню",
    backName: "Меню",
    maxRows: 5,
  },
  meetups: {
    class: "screen",
    nav: "root",
    title: "Сходки",
    backName: "Сходки",
  },
  archive: {
    class: "screen",
    nav: "tree",
    title: "Архив",
    parent: "meetups",
    backName: "Архив",
  },
  hidden: {
    class: "screen",
    nav: "tree",
    title: "Скрытые сходки",
    parent: "meetups",
    backName: "Скрытые",
  },
  card: {
    class: "screen",
    nav: "tree",
    parent: "meetup-list",
    backName: "Сходка",
    maxRows: 5,
  },
  status: { class: "screen", nav: "tree", title: "Статус", parent: "card" },
  floor: {
    class: "screen",
    nav: "tree",
    title: "Ставки зала",
    parent: "meetups",
    pairedContent: true,
  },
  community: {
    class: "screen",
    nav: "tree",
    title: "Состав сообщества",
    parent: "meetups",
    refresh: true,
  },
  confirm: { class: "screen", nav: "confirm" },
  bid: { class: "screen", nav: "confirm", title: "Ставка", irreversible: true },
  question: { class: "question", nav: "question" },
  "date-presets": { class: "screen", nav: "choice" },
  refusal: { class: "screen", nav: "exit" },
  "no-access": { class: "screen", nav: "none" },
  "no-access-link": { class: "screen", nav: "links" },
  welcome: { class: "screen", nav: "apply" },
  notification: { class: "trace", nav: "free" },
  old: {
    class: "screen",
    nav: "tree",
    title: "Архив",
    parent: "meetups",
    legacy: true,
  },
  // Шёпот `/attach` (PER-957): номерные кнопки выбора идут компактным рядом.
  attach: {
    class: "screen",
    nav: "whisper",
    title: "Прикрепить материал",
    numberedChoices: true,
  },
};

type Key = {
  text: string;
  callback_data?: string;
  url?: string;
  web_app?: { url: string };
  style?: string;
};

function screen(
  id: string,
  text: string,
  rows: Key[][],
  extra: Record<string, unknown> = {},
) {
  return {
    chat_id: 42,
    text,
    parse_mode: "HTML",
    reply_markup: { inline_keyboard: rows },
    [screenTag]: id,
    ...extra,
  };
}

const key = (text: string, style?: string): Key => ({
  text,
  callback_data: `v1:${text.length}`,
  ...(style === undefined ? {} : { style }),
});

function rulesOf(method: string, payload: unknown): string[] {
  return inspectCall("hub", method, payload, catalog).map(({ rule }) => rule);
}

describe("inspectCall", () => {
  it("flags a keyboard sent without a screen mark", () => {
    const found = inspectCall(
      "hub",
      "sendMessage",
      {
        chat_id: 42,
        text: "Привет",
        reply_markup: { inline_keyboard: [[key("🗂 Архив")]] },
      },
      catalog,
    );

    expect(found).toMatchObject([{ screen: "—", rule: "untagged" }]);
  });

  it("flags an unmarked question", () => {
    expect(
      rulesOf("sendMessage", {
        chat_id: 42,
        text: "Где встречаемся?",
        reply_markup: { force_reply: true },
      }),
    ).toEqual(["untagged"]);
  });

  it("ignores a message without a keyboard and a method that carries none", () => {
    expect(
      rulesOf("sendMessage", { chat_id: 42, text: "Изменение сохранено." }),
    ).toEqual([]);
    expect(rulesOf("answerCallbackQuery", { callback_query_id: "1" })).toEqual(
      [],
    );
    expect(
      rulesOf("editMessageReplyMarkup", {
        chat_id: 42,
        message_id: 9,
        reply_markup: { inline_keyboard: [] },
      }),
    ).toEqual([]);
  });

  it("flags a mark the catalog does not know", () => {
    expect(
      rulesOf("sendMessage", screen("nowhere", "<b>Экран</b>", [])),
    ).toEqual(["unknown-screen"]);
  });

  // Решение владельца 10 октября 2026 года: корень раздела ряда навигации не
  // несёт, ряд навигации ребёнка — одна кнопка возврата, «Меню» нет нигде.
  it("accepts a section root without a navigation row", () => {
    expect(
      rulesOf(
        "editMessageText",
        screen("meetups", "<b>Сходки</b>\n\nПока пусто.", [
          [key("12 июня · Настолки")],
          [key("🗂 Архив")],
        ]),
      ),
    ).toEqual([]);
    expect(
      rulesOf(
        "editMessageText",
        screen("meetups", "<b>Сходки</b>", [
          [key("🗂 Архив")],
          [key("‹ Сходки")],
        ]),
      ),
    ).toEqual(["nav"]);
  });

  // PER-970, F-1: «📅» перед датой разрешён только в строках тела меню
  // (форма readableDay с необязательным годом и названием), не в кнопках и не
  // на других экранах; «📅 99 билетов» и «📅 завтра» — нарушения.
  it("allows the calendar sign only before a menu date and refuses it elsewhere", () => {
    const menuLine = (line: string) =>
      rulesOf(
        "sendMessage",
        screen("menu", `<b>Меню</b>\n\n${line}`, [
          [key("Сходки"), key("Ближайшая")],
        ]),
      );
    const menu = (line: string) =>
      screen("menu", `<b>Меню</b>\n\n${line}`, [
        [key("Сходки"), key("Ближайшая")],
      ]);
    expect(menuLine("📅 26 декабря, сб — Название")).toEqual([]);
    expect(menuLine("📅 26 декабря 2027, сб — Название")).toEqual([]);
    expect(menuLine("📅 99 билетов")).toEqual(["emoji"]);
    expect(menuLine("📅 завтра — Название")).toEqual(["emoji"]);
    const detail = inspectCall(
      "hub",
      "sendMessage",
      menu("📅 завтра — Название"),
      catalog,
    )
      .map(({ detail: text }) => text)
      .join(" ");
    expect(detail).toContain("датой ближайшей сходки");
    expect(
      rulesOf(
        "editMessageText",
        screen("archive", "<b>Архив</b>\n\n📅 26 декабря, сб — Название", [
          [key("‹ Сходки")],
        ]),
      ),
    ).toEqual(["emoji"]);
    expect(
      rulesOf(
        "sendMessage",
        screen("menu", "<b>Меню</b>\n\nБлижайшая", [
          [key("📅 26 декабря, сб — Название")],
        ]),
      ),
    ).toEqual(["emoji"]);
    expect(
      rulesOf(
        "sendMessage",
        screen("menu", "<b>Меню</b>\n\nГости", [[key("📅 7 гостей")]]),
      ),
    ).toEqual(["emoji"]);
  });

  // PER-952: «🎁» перед «Распаковка» — словарь Rewind; знак вне словаря и
  // подпись Mini App-кнопки с `web_app` проходят линтер экрана меню.
  it("allows the gift sign and a web_app button for the Rewind entry in the menu", () => {
    const rewindUrl = "https://app.example.org/app/rewind/";
    const rows = [
      [{ text: "🎁 Распаковка 2026", web_app: { url: rewindUrl } }],
      [key("Сходки"), key("Ближайшая")],
      [key("События")],
      [key("Настройки"), key("Помощь")],
      [key("🛠 Управление")],
    ];
    expect(
      rulesOf(
        "sendMessage",
        screen(
          "menu",
          "<b>Меню</b>\n\n<b>🎁 Распаковка 2026</b>\nИтоги года: собрали главное.",
          rows,
        ),
      ),
    ).toEqual([]);
    expect(
      rulesOf(
        "sendMessage",
        screen("menu", "<b>Меню</b>\n\n🎁 Итоги года", [
          [key("Сходки"), key("Ближайшая")],
        ]),
      ),
    ).toEqual(["emoji"]);
    expect(
      rulesOf(
        "sendMessage",
        screen("archive", "<b>Архив</b>\n\n🎁 Другое", [[key("‹ Сходки")]]),
      ),
    ).toEqual(["emoji"]);
  });

  it("requires the parent's name alone in the navigation row", () => {
    const nav = (row: Key[]) =>
      rulesOf("editMessageText", screen("status", "<b>Статус</b>", [row]));

    expect(nav([key("‹ Сходка")])).toEqual([]);
    expect(nav([key("‹ Сходка"), key("Меню")])).toEqual(["nav", "vocabulary"]);
    expect(nav([key("‹ Архив")])).toEqual(["nav"]);
    expect(nav([key("Назад")])).toEqual(["nav", "vocabulary"]);
  });

  it("lets a meetup card return to any list a meetup can stand in", () => {
    const card = (back: string) =>
      rulesOf("editMessageText", {
        chat_id: 42,
        message_id: 9,
        rich_message: { html: "<h1>Настолки</h1><p>Когда: завтра</p>" },
        reply_markup: { inline_keyboard: [[key(back)]] },
        [screenTag]: "card",
      });

    expect(card("‹ Сходки")).toEqual([]);
    expect(card("‹ Архив")).toEqual([]);
    expect(card("‹ Скрытые")).toEqual([]);
    expect(card("‹ Управление")).toEqual(["nav"]);
  });

  // Над заголовком ничего: исход действия — свой экран (PER-472).
  it("requires a bold title first, with nothing above it", () => {
    const titled = (text: string, extra?: Record<string, unknown>) =>
      rulesOf(
        "sendMessage",
        screen("archive", text, [[key("‹ Сходки")]], extra),
      );

    expect(titled("Изменение сохранено.\n\n<b>Архив</b>")).toEqual(["body"]);
    expect(titled("Архив")).toEqual(["title"]);
    expect(titled("<b>Сходки</b>")).toEqual(["title"]);
    expect(titled("<b>Архив</b>", { parse_mode: undefined })).toEqual([
      "title",
    ]);
  });

  it("holds a confirmation to a verb answer and a plain no", () => {
    const confirm = (rows: Key[][]) =>
      rulesOf(
        "editMessageText",
        screen("confirm", "<b>Отменить сходку?</b>", rows),
      );

    expect(confirm([[key("✔️ Да, отменить сходку"), key("✖️ Нет")]])).toEqual([]);
    expect(
      confirm([
        [{ text: "Открыть источник", url: "https://t.me/c/1/2" }],
        [key("✔️ Да, прикрепить"), key("✖️ Нет")],
      ]),
    ).toEqual([]);
    expect(confirm([[key("✔️ Да, продолжить"), key("✖️ Нет")]])).toEqual([
      "vocabulary",
    ]);
    expect(confirm([[key("✔️ Да, отменить сходку")], [key("✖️ Нет")]])).toEqual([
      "nav",
    ]);
    expect(confirm([[key("Отправить"), key("Не отправлять")]])).toEqual([
      "nav",
    ]);
  });

  it("allows primary only for the seasonal Rewind web_app button in the menu", () => {
    const rewindUrl = "https://app.example.org/app/rewind/";
    const menu = (firstRow: Key[]) =>
      rulesOf(
        "sendMessage",
        screen(
          "menu",
          "<b>Меню</b>\n\n<b>🎁 Распаковка 2026</b>\nИтоги года.",
          [
            firstRow,
            [key("Сходки"), key("Ближайшая")],
            [key("События")],
            [key("Настройки"), key("Помощь")],
          ],
        ),
      );
    expect(
      menu([
        {
          text: "🎁 Распаковка 2026",
          web_app: { url: rewindUrl },
          style: "primary",
        },
      ]),
    ).toEqual([]);
    expect(
      menu([
        {
          text: "🎁 Распаковка 2026",
          web_app: { url: rewindUrl },
          style: "danger",
        },
      ]),
    ).toEqual(["style"]);
    expect(
      menu([
        {
          text: "Другое приложение",
          web_app: { url: "https://app.example.org/app/other/" },
          style: "primary",
        },
      ]),
    ).toEqual(["style"]);
    expect(
      menu([
        {
          text: "🎁 Распаковка 2026",
          callback_data: "v1:nav:rewind",
          style: "primary",
        },
      ]),
    ).toContain("style");
  });

  // Решение владельца 10 октября 2026 года: красное — только «Да»
  // необратимого подтверждения, и там оно обязательно.
  it("colours only the irreversible confirmation, and only its answer as danger", () => {
    const styled = (rows: Key[][]) =>
      rulesOf(
        "editMessageText",
        screen("confirm", "<b>Скрыть сходку?</b>", rows),
      );
    const final = (rows: Key[][]) =>
      rulesOf("editMessageText", screen("bid", "<b>Ставка</b>", rows));

    expect(styled([[key("✔️ Да, скрыть", "danger"), key("✖️ Нет")]])).toEqual([
      "style",
    ]);
    expect(styled([[key("✔️ Да, скрыть", "primary"), key("✖️ Нет")]])).toEqual([
      "style",
    ]);
    expect(
      final([[key("✔️ Да, поставить 1 300 ₽", "danger"), key("✖️ Нет")]]),
    ).toEqual([]);
    expect(final([[key("✔️ Да, поставить 1 300 ₽"), key("✖️ Нет")]])).toEqual([
      "style",
    ]);
    expect(
      final([
        [key("✔️ Да, поставить 1 300 ₽", "danger"), key("✖️ Нет", "danger")],
      ]),
    ).toEqual(["style"]);
  });

  it("allows two buttons in a row only for the pairs the design code names", () => {
    const tree = (rows: unknown[][]) =>
      rulesOf("sendMessage", {
        text: "<b>Архив</b>",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [...rows, [key("‹ Сходки")]],
        },
        [screenTag]: "archive",
      });

    expect(tree([[key("Место"), key("Описание")]])).toEqual(["rows"]);
    expect(tree([[key("Название"), key("Описание")]])).toEqual(["rows"]);
    // PER-971: поля черновика и редактора стоят парами со своими пиктограммами.
    expect(tree([[key("🔖 Название"), key("📝 Описание")]])).toEqual([]);
    expect(tree([[key("📅 Дата и время"), key("📍 Место")]])).toEqual([]);
    expect(tree([[key("🌐 Опубликовать"), key("⏰ Перенести")]])).toEqual([]);
    // Кнопка управления не делит ряд с кнопкой участника (PER-669), даже в
    // паре, которую дизайн-код называет.
    expect(tree([[key("🛠 Пульт"), key("Розыгрыш")]])).toEqual(["rows", "rows"]);
    // Листание лотов — ряд из трёх, который дизайн-код называет (PER-669).
    expect(tree([[key("◀️"), key("🔄 Обновить"), key("▶️")]])).toEqual([
      "vocabulary",
    ]);
    expect(tree([[key("◀️"), key("🔄 Обновить"), key("Ставки")]])).toEqual([
      "rows",
      "vocabulary",
    ]);
    expect(tree([[key("Программа вечера"), key("🗑")]])).toEqual([]);
    expect(
      tree([[key("Программа вечера"), key("↑"), key("↓"), key("🗑")]]),
    ).toEqual([]);
    expect(tree([[key("Программа вечера"), key("↑"), key("🗑")]])).toEqual([
      "rows",
    ]);
    expect(tree([[key("М1"), key("↑"), key("🗑")]])).toEqual(["rows"]);
    expect(tree([[key("Программа вечера"), key("Место"), key("🗑")]])).toEqual([
      "rows",
    ]);
    expect(tree([[key("✔️ Допустить"), key("✖️ Отказать")]])).toEqual([]);
    expect(tree([[key("✔️ Допустить"), key("Закрыть")]])).toEqual(["rows"]);
    expect(tree([[key("• Участники"), key("Гости")]])).toEqual([]);
    expect(tree([[key("Модераторы"), key("Разрешённые ники")]])).toEqual([]);
    expect(tree([[key("←"), key("→")]])).toEqual([]);
    // PER-957: пары смысловых пиктограмм админки сходки названы поимённо.
    expect(tree([[key("✏️ Изменить"), key("📌 Статус")]])).toEqual([]);
    expect(tree([[key("📣 Анонсы"), key("✉️ Рассылка")]])).toEqual([]);
    expect(tree([[key("🌐 Опубликовать"), key("⏰ Отложить")]])).toEqual([]);
    expect(tree([[key("🏁 Состоялась"), key("🚫 Отменить")]])).toEqual([]);
    // Номерной ряд шёпота `/attach`: до пяти кнопок-чисел в одном ряду.
    const attach = (rows: Key[][]) =>
      rulesOf(
        "sendMessage",
        screen("attach", "<b>Прикрепить материал</b>", [
          ...rows,
          [{ text: "Сходки в боте", url: "https://t.me/x_bot" }],
        ]),
      );
    expect(
      attach([[key("1"), key("2"), key("3"), key("4"), key("5")]]),
    ).toEqual([]);
    expect(
      attach([[key("1"), key("2"), key("3"), key("4"), key("5"), key("6")]]),
    ).toEqual(["nav", "rows"]);
    expect(attach([[key("1"), key("2")]])).toEqual([]);
  });

  // Предел подписи в ряду из двух (PER-907): выведен из двух подписей прогона
  // 20.11, которые обрезались на телефоне, — «Создать сходку» и «Ближайшая
  // сходка» по 16 знаков. Пара, названная дизайн-кодом поимённо, и содержимое
  // парами решают ширину своим экраном, и предел на них не действует.
  it("flags a caption longer than the pair limit on a tree screen", () => {
    const root = (rows: unknown[][]) =>
      rulesOf("editMessageText", {
        text: "<b>Сходки</b>\n\nРазделы бота.",
        parse_mode: "HTML",
        reply_markup: { inline_keyboard: rows },
        [screenTag]: "meetups",
      });

    expect(root([[key("Сходки"), key("Ближайшая сходка")]])).toEqual(["rows"]);
    // В своём ряду та же подпись проходит: ряд из одной кнопки шириной не
    // делится.
    expect(root([[key("Сходки")], [key("Ближайшая сходка")]])).toEqual([]);
    // Знак с селектором начертания считается за один: пятнадцать видимых
    // знаков проходят, хотя кодовых точек в подписи шестнадцать.
    expect(root([[key("🗂 Архив за день"), key("Ещё")]])).toEqual([]);
    // Пара, названная поимённо, держит подписи сама: у карточки текст широкий.
    expect(
      rulesOf("editMessageText", {
        text: "<b>Архив</b>",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [key("🔕 Отписаться"), key("⚙️ Уведомления сходки")],
            [key("‹ Сходки")],
          ],
        },
        [screenTag]: "archive",
      }),
    ).toEqual([]);
    // Содержимое парами — тоже решение экрана: люди зала стоят по два в ряд.
    expect(
      rulesOf("editMessageText", {
        text: "<b>Ставки зала</b>\n\nЛюди зала.",
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            [key("Гость 01 — 1 300 ₽"), key("Гость 02 — 1 300 ₽")],
            [key("‹ Сходки")],
          ],
        },
        [screenTag]: "floor",
      }),
    ).toEqual([]);
  });

  it("holds a question to the reply mode and a cancel button", () => {
    const question = (markup: Record<string, unknown>) =>
      rulesOf("sendMessage", {
        chat_id: 42,
        text: "Где встречаемся?",
        reply_markup: markup,
        [screenTag]: "question",
      });

    expect(
      question({ force_reply: true, inline_keyboard: [[key("Отмена")]] }),
    ).toEqual([]);
    expect(question({ force_reply: true })).toEqual(["nav"]);
    expect(question({ inline_keyboard: [[key("Отмена")]] })).toEqual(["nav"]);
    // Правка вопроса на месте режима ответа не несёт: его поставила отправка.
    expect(
      rulesOf("editMessageText", {
        text: "Где встречаемся?",
        reply_markup: { inline_keyboard: [[key("Отмена")]] },
        [screenTag]: "question",
      }),
    ).toEqual([]);
  });

  it("holds the date choice to a cancel row and no reply mode", () => {
    const choice = (markup: Record<string, unknown>) =>
      rulesOf("editMessageText", {
        text: "<b>Дата и время</b>\n\nКогда встречаемся? Выбери день.",
        parse_mode: "HTML",
        reply_markup: markup,
        [screenTag]: "date-presets",
      });
    const rows = [
      [key("чт 1"), key("пт 2"), key("сб 3"), key("вс 4")],
      [key("Ввести дату")],
    ];

    expect(choice({ inline_keyboard: [...rows, [key("Отмена")]] })).toEqual([]);
    // Режим ответа остался бы висеть в клиенте после выбора кнопкой.
    expect(
      choice({
        force_reply: true,
        inline_keyboard: [...rows, [key("Отмена")]],
      }),
    ).toEqual(["nav"]);
    expect(choice({ inline_keyboard: rows })).toEqual(["nav"]);
  });

  it("keeps the cancel and refresh words where they belong", () => {
    expect(
      rulesOf(
        "editMessageText",
        screen("archive", "<b>Архив</b>", [
          [key("🔄 Обновить")],
          [key("‹ Сходки")],
        ]),
      ),
    ).toEqual(["vocabulary"]);
    expect(
      rulesOf(
        "editMessageText",
        screen("community", "<b>Состав сообщества</b>", [
          [key("🔄 Обновить")],
          [key("‹ Сходки")],
        ]),
      ),
    ).toEqual([]);
    expect(
      rulesOf(
        "editMessageText",
        screen("archive", "<b>Архив</b>", [[key("Отмена")], [key("‹ Сходки")]]),
      ),
    ).toEqual(["vocabulary"]);
    expect(
      rulesOf(
        "editMessageText",
        screen("archive", "<b>Архив</b>", [
          [key("[x] Новые сходки")],
          [key("‹ Сходки")],
        ]),
      ),
    ).toEqual(["vocabulary"]);
  });

  // RFC-007, инвариант 8: язык — «розыгрыш среди участников». Основа слова
  // ловит формы в тексте и в подписи; слово внутри другого слова — нет.
  it("flags the words a raffle among the participants never uses", () => {
    for (const [text, label] of [
      ["<b>Архив</b>\n\nПовысь шансы на приз.", "‹ Сходки"],
      ["<b>Архив</b>\n\nТвои крутки.", "‹ Сходки"],
      ["<b>Архив</b>", "Гача"],
      ["<b>Архив</b>\n\nДонаты организатору.", "‹ Сходки"],
    ] as const) {
      expect(
        rulesOf(
          "editMessageText",
          screen("archive", text, [[key(label)], [key("‹ Сходки")]]),
        ),
        text,
      ).toContain("forbidden-word");
    }
    // Пометка `legacy` снимает остальные правила, но не это.
    expect(
      rulesOf(
        "editMessageText",
        screen("old", "Повысь шансы", [[key("Назад")]]),
      ),
    ).toEqual(["forbidden-word"]);
    expect(
      rulesOf(
        "editMessageText",
        screen(
          "archive",
          "<b>Архив</b>\n\nРозыгрыш среди участников: один билет за регистрацию. Ставки не влияют.",
          [[key("‹ Сходки")]],
        ),
      ),
    ).toEqual([]);
  });

  it("requires a way out of a refusal and none under a no-access frame", () => {
    const refusal = (rows: Key[][]) =>
      rulesOf(
        "editMessageText",
        screen("refusal", "<b>Не получилось</b>", rows),
      );

    expect(refusal([[key("Повторить")], [key("‹ Сходки")]])).toEqual([]);
    expect(refusal([[key("‹ Сходка")]])).toEqual([]);
    expect(refusal([[key("К лоту")]])).toEqual([]);
    expect(refusal([])).toEqual(["nav"]);
    expect(refusal([[key("Меню")]])).toEqual(["nav", "vocabulary"]);
    expect(
      rulesOf(
        "sendMessage",
        screen("no-access", "<b>Заявка ждёт проверки</b>", [[key("‹ Сходки")]]),
      ),
    ).toEqual(["nav"]);
  });

  it("requires links without the manual sign under a no-access frame with a way out", () => {
    const link = (text: string): Key => ({ text, url: "https://t.me/x_bot" });
    const linked = (rows: Key[][]) =>
      rulesOf(
        "sendMessage",
        screen("no-access-link", "<b>Заявка ждёт проверки</b>", rows),
      );

    expect(linked([[link("Бот аукциона")]])).toEqual([]);
    // Кадр со ссылкой, потерявший её, не проходит за кадр без выхода.
    expect(linked([])).toEqual(["nav"]);
    expect(linked([[link("Бот аукциона ↗")]])).toEqual(["nav"]);
    expect(linked([[link("Бот аукциона")], [key("‹ Сходки")]])).toEqual([
      "nav",
    ]);
    // Под кадром без выхода ссылка по-прежнему нарушение.
    expect(
      rulesOf(
        "sendMessage",
        screen("no-access", "<b>Доступ закрыт</b>", [[link("Бот аукциона")]]),
      ),
    ).toEqual(["nav"]);
  });

  it("caps rows and row width, sparing a row of short presets", () => {
    const rows = (keyboard: Key[][]) =>
      rulesOf("editMessageText", {
        chat_id: 42,
        message_id: 9,
        rich_message: { html: "<h1>Настолки</h1>" },
        reply_markup: {
          inline_keyboard: [...keyboard, [key("‹ Архив")]],
        },
        [screenTag]: "card",
      });

    expect(rows([[key("🔖 Название"), key("📝 Описание")]])).toEqual([]);
    expect(
      rows([[key("18:00"), key("19:00"), key("20:00"), key("21:00")]]),
    ).toEqual([]);
    expect(
      rows([[key("🔖 Название"), key("📝 Описание"), key("Материалы")]]),
    ).toEqual(["rows"]);
    expect(
      rows([[key("1")], [key("2")], [key("3")], [key("4")], [key("5")]]),
    ).toEqual(["rows"]);
  });

  it("flags callback data over the telegram limit", () => {
    expect(
      rulesOf(
        "editMessageText",
        screen("archive", "<b>Архив</b>", [
          [{ text: "Сходка", callback_data: "v".repeat(65) }],
          [key("‹ Сходки")],
        ]),
      ),
    ).toEqual(["callback-data"]);
  });

  // Приветствие без права (PER-592): последним рядом одна кнопка «Подать
  // заявку», возврата нет — дерева за приветствием нет.
  it("holds a welcome to the one apply button and no way back", () => {
    const text = "<b>Привет!</b> Это бот.";
    expect(
      rulesOf("sendMessage", screen("welcome", text, [[key("Подать заявку")]])),
    ).toEqual([]);
    expect(
      rulesOf(
        "sendMessage",
        screen("welcome", text, [[key("Подать заявку")], [key("‹ Сходки")]]),
      ),
    ).toEqual(["nav", "nav"]);
    expect(rulesOf("sendMessage", screen("welcome", text, []))).toEqual([
      "nav",
    ]);
  });

  it("leaves a trace free to keep its own keyboard", () => {
    expect(
      rulesOf("sendMessage", {
        chat_id: 42,
        text: "Новая сходка: Настолки",
        reply_markup: {
          inline_keyboard: [
            [key("Открыть сходку")],
            [key("Не присылать новые сходки")],
          ],
        },
        [screenTag]: "notification",
      }),
    ).toEqual([]);
  });

  it("stays silent on a legacy screen until it passes the rules", () => {
    expect(
      rulesOf(
        "editMessageText",
        screen("old", "Архив сходок", [[key("🔄 Обновить")]], {
          parse_mode: undefined,
        }),
      ),
    ).toEqual([]);
    expect(
      rulesOf(
        "editMessageText",
        screen("old", "<b>Архив</b>", [[key("‹ Сходки")]]),
      ),
    ).toEqual(["legacy-outlived"]);
  });
});

describe("harness recorder", () => {
  const identity: IdentityResolver = {
    resolve: async () => ({
      kind: "resolved",
      identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
      rights: ["access-hub", "place-bids"],
      blocked: false,
    }),
  };

  it("reports a keyboard that bypassed the single sender", async () => {
    const { bot } = createHarness(identity);
    await bot.init();

    await bot.api.sendMessage(42, "Привет", {
      reply_markup: new InlineKeyboard().text("Сходки", "v1:nav:hub"),
    });

    expect(takeViolations()).toMatchObject([
      { rule: "untagged", method: "sendMessage" },
    ]);
  });

  it("reports nothing for a marked trace", async () => {
    const { bot } = createHarness(identity);
    await bot.init();

    await bot.api.sendMessage(42, "Доступ открыт.", {
      ...screenMark("access-opened"),
      reply_markup: new InlineKeyboard().text("Сходки", "v1:nav:hub"),
    });

    expect(takeViolations()).toEqual([]);
  });
});

// Граф дерева по каталогу (PER-592): «‹» за конечное число шагов приводит в
// корень. Каталоги здесь свои и маленькие: правило проверяется само по себе.
describe("inspectCatalog", () => {
  const menu: ScreenEntry = {
    class: "screen",
    nav: "root",
    title: "Меню",
    backName: "Меню",
  };
  const section = (parent: string, backName?: string): ScreenEntry => ({
    class: "screen",
    nav: "tree",
    title: "Раздел",
    parent,
    ...(backName === undefined ? {} : { backName }),
  });
  const detailsOf = (graph: Record<string, ScreenEntry>) =>
    inspectCatalog("hub", graph).map(({ screen, detail }) => [screen, detail]);

  it("accepts one root and chains that reach it", () => {
    expect(
      inspectCatalog("hub", {
        menu,
        meetups: section("menu", "Сходки"),
        archive: section("meetups"),
        refusal: { class: "screen", nav: "exit" },
        "no-access": { class: "screen", nav: "none" },
        question: { class: "question", nav: "question" },
      }),
    ).toEqual([]);
  });

  it("flags a catalog with more than one root or none", () => {
    expect(detailsOf({ menu, meetups: { ...menu, title: "Сходки" } })).toEqual([
      ["menu, meetups", "корень в каталоге один — корневое меню, а их 2"],
    ]);
    expect(detailsOf({ meetups: section("meetups", "Сходки") })).toEqual([
      ["—", "корень в каталоге один — корневое меню, а их 0"],
      ["meetups", "цепочка родителей не доходит до корня"],
    ]);
  });

  it("flags a missing parent, a parent without a name and a cycle", () => {
    expect(
      detailsOf({
        menu,
        lost: section("nowhere"),
        nameless: section("quiet"),
        quiet: section("menu"),
        first: section("second", "Первый"),
        second: section("first", "Второй"),
      }),
    ).toEqual([
      ["lost", "родителя nowhere в каталоге нет"],
      ["nameless", "у родителя quiet нет имени для «‹ …»"],
      ["first", "цепочка родителей не доходит до корня"],
      ["second", "цепочка родителей не доходит до корня"],
    ]);
  });

  // Группа без единого экрана — не «все родители дошли до корня», а обрыв.
  it("flags an empty parent group", () => {
    expect(
      inspectGraph({
        tag: Symbol("screen"),
        catalog: { menu, card: section("lists") },
        parentGroups: { lists: [] },
      }).map(({ screen, detail }) => [screen, detail]),
    ).toEqual([["card", "группа родителей lists пуста"]]);
  });

  it("flags a tree screen without a parent", () => {
    expect(
      detailsOf({ menu, orphan: { class: "screen", nav: "tree" } }),
    ).toEqual([["orphan", "у экрана дерева нет родителя"]]);
  });
});
