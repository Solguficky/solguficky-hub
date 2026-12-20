import { GrammyError } from "grammy";
import { describe, expect, it } from "vitest";
import {
  announcementBodyCheck,
  announcementFits,
  announcementFooter,
  announcementHtml,
  announcementKey,
  announcementMaterialId,
  announcementMaterialTitle,
  announcementPostText,
  announcementPreview,
  announcementPrint,
  announcementPrintOfMessage,
  announcementUpdatedLabel,
  communityMessageLink,
  communityRightsError,
  createAnnouncementPosts,
  customEmojiError,
  isCommunitySupergroup,
  parseCommunityPostLink,
  postTooLongError,
  withCustomEmojiFallback,
  withoutCustomEmoji,
} from "./meetup-announcement.js";

const meetupId = "01800000-0000-7000-8000-000000000001";

function tooLong(): GrammyError {
  return new GrammyError(
    "Bad Request: message is too long",
    { ok: false, error_code: 400, description: "message is too long" },
    "sendMessage",
    {},
  );
}

function refusal(description: string): GrammyError {
  return new GrammyError(
    `Bad Request: ${description}`,
    { ok: false, error_code: 400, description },
    "sendMessage",
    {},
  );
}

describe("анонс сходки в чат сообщества", () => {
  it("ссылка на пост собирается из супергруппы и номера сообщения", () => {
    expect(communityMessageLink(-1001234567890, 42)).toBe(
      "https://t.me/c/1234567890/42",
    );
    expect(isCommunitySupergroup(-1001234567890)).toBe(true);
    expect(isCommunitySupergroup(-12345)).toBe(false);
  });

  it("id материала детерминирован и различает ключи", () => {
    const first = announcementMaterialId(meetupId, "key000000001");
    expect(announcementMaterialId(meetupId, "key000000001")).toBe(first);
    expect(announcementMaterialId(meetupId, "key000000002")).not.toBe(first);
    expect(announcementMaterialId("other", "key000000001")).not.toBe(first);
  });

  it("пост несёт подпись организатора курсивным футером снизу, а тело уже HTML", () => {
    expect(
      announcementPostText("Иван <Иванов>", "Сходка &amp; &lt;друзья&gt;"),
    ).toBe("Сходка &amp; &lt;друзья&gt;\n\n<i>— Иван &lt;Иванов&gt;</i>");
    expect(announcementFooter("Анна")).toEqual({
      html: "<i>— Анна</i>",
      visible: "— Анна",
    });
  });

  it("футер после правки добавляет дату и время в поясе сообщества", () => {
    const editedAt = Date.UTC(2026, 11, 11, 11, 30);
    const today = { year: 2026, month: 12, day: 11 };
    expect(
      announcementPostText("Анна", "Сходка", {
        editedAt,
        timeZone: "Europe/Moscow",
        today,
      }),
    ).toBe("Сходка\n\n<i>— Анна · обновлено 11 декабря, 14:30</i>");
    expect(announcementUpdatedLabel(editedAt, "Europe/Moscow", today)).toBe(
      "11 декабря, 14:30",
    );
    expect(
      announcementUpdatedLabel(editedAt, "Europe/Moscow", {
        year: 2027,
        month: 1,
        day: 1,
      }),
    ).toBe("11 декабря 2026, 14:30");
    expect(
      announcementFits("Анна", "Сходка", {
        editedAt,
        timeZone: "Europe/Moscow",
        today,
      }),
    ).toBe(true);
  });

  it("превью берёт первую непустую строку до 45 знаков и скрывает спойлер", () => {
    expect(announcementPreview("<b>Первая</b> строка\nВторая строка")).toBe(
      "Первая строка",
    );
    expect(announcementPreview("\n  \n  Вторая  ")).toBe("Вторая");
    expect(announcementPreview("   \n ")).toBeUndefined();
    expect(announcementPreview("а".repeat(45))).toBe("а".repeat(45));
    expect(announcementPreview("а".repeat(60))).toBe(`${"а".repeat(45)}…`);
    expect(
      announcementPreview("<b>Ответ:</b> <tg-spoiler>Вася</tg-spoiler> и ещё"),
    ).toBe("Ответ: … и ещё");
  });

  it("название материала собирает дату, превью и фолбэк без превью", () => {
    const publishedAt = Date.UTC(2026, 11, 11, 9, 0);
    const today = { year: 2026, month: 12, day: 11 };
    expect(
      announcementMaterialTitle({
        publishedAt,
        preview: "Начало анонса",
        timeZone: "Europe/Moscow",
        today,
      }),
    ).toBe("Анонс от 11 декабря · «Начало анонса»");
    expect(
      announcementMaterialTitle({
        publishedAt,
        timeZone: "Europe/Moscow",
        today,
      }),
    ).toBe("Анонс от 11 декабря");
  });

  it("предел считается по видимому тексту, а не по длине HTML", () => {
    expect(announcementFits("Иван", "анонс")).toBe(true);
    expect(announcementFits("Иван", "x".repeat(4096))).toBe(false);
    expect(announcementFits("Иван", `<b>${"x".repeat(4000)}</b>`)).toBe(true);
    // Telegram считает длину после разбора entities: `&amp;` в счёт не идёт.
    expect(announcementFits("Иван", "&amp;".repeat(2040))).toBe(true);
    // 🎲 — суррогатная пара: две единицы UTF-16, как считает Telegram.
    expect(announcementFits("Иван", "🎲".repeat(2044))).toBe(true);
    expect(announcementFits("Иван", "🎲".repeat(2045))).toBe(false);
  });

  it("отпечаток текста короток и следует за текстом", () => {
    expect(announcementPrint("привет")).toMatch(/^[0-9a-z]{5}$/);
    expect(announcementPrint("привет")).toBe(announcementPrint("привет"));
  });

  it("ключ подтверждения короток", () => {
    expect(announcementKey()).toMatch(/^[A-Za-z0-9_-]{12}$/);
  });

  it("отказы Telegram распознаются по описанию", () => {
    const refusal = new GrammyError(
      "Bad Request: not enough rights to send text messages to the chat",
      {
        ok: false,
        error_code: 400,
        description: "not enough rights to send text messages to the chat",
      },
      "sendMessage",
      {},
    );
    expect(communityRightsError(refusal)).toBe(true);
    expect(communityRightsError(new Error("network"))).toBe(false);
    expect(postTooLongError(tooLong())).toBe(true);
    expect(postTooLongError(refusal)).toBe(false);
  });

  it("ссылка на пост принимается только из чата сообщества", () => {
    const chatId = -1001234567890;
    expect(parseCommunityPostLink("https://t.me/c/1234567890/42", chatId)).toBe(
      42,
    );
    expect(
      parseCommunityPostLink(
        "вот https://t.me/c/1234567890/77?comment=1",
        chatId,
      ),
    ).toBe(77);
    expect(
      parseCommunityPostLink("https://t.me/c/999/42", chatId),
    ).toBeUndefined();
    expect(parseCommunityPostLink("42", chatId)).toBeUndefined();
  });

  it("память различает опубликованный пост и неизвестный исход", () => {
    const posts = createAnnouncementPosts();
    expect(posts.unknown("a")).toBeUndefined();
    posts.markUnknown("a", "текст", 3);
    expect(posts.unknown("a")).toEqual({ body: "текст", version: 3 });
    expect(posts.posted("a")).toBeUndefined();
    posts.remember("a", 55);
    expect(posts.posted("a")).toBe(55);
    expect(posts.unknown("a")).toBeUndefined();
    posts.markUnknown("b", "другой", 1);
    posts.markUnknown("c", "третий", 2, 123);
    expect(posts.unknown("c")).toEqual({
      body: "третий",
      version: 2,
      publishedAt: 123,
    });
    posts.forget("b");
    expect(posts.unknown("b")).toBeUndefined();
  });

  it("память поста хранит номер по ключу и имеет предел", () => {
    const posts = createAnnouncementPosts(2);
    expect(posts.posted("a")).toBeUndefined();
    posts.remember("a", 101, { publishedAt: 99, preview: "Начало" });
    expect(posts.posted("a")).toBe(101);
    expect(posts.postedEntry("a")).toEqual({
      messageId: 101,
      publishedAt: 99,
      preview: "Начало",
    });
    posts.remember("a", 102);
    expect(posts.posted("a")).toBe(102);
    posts.remember("b", 103);
    posts.remember("c", 104);
    expect(posts.posted("a")).toBeUndefined();
    expect(posts.posted("c")).toBe(104);
  });

  it("текст анонса проверяется теми же пределами, что и рассылка", () => {
    expect(announcementBodyCheck("  анонс  ")).toEqual({
      kind: "ok",
      html: "анонс",
    });
    expect(announcementBodyCheck("   ")).toEqual({ kind: "empty" });
    expect(announcementBodyCheck("x".repeat(4097))).toEqual({
      kind: "too-long",
    });
  });

  it("переводит поддерживаемые сущности в HTML и сохраняет перенос", () => {
    expect(
      announcementBodyCheck("жирный\nцитата", [
        { type: "bold", offset: 0, length: 6 },
        { type: "blockquote", offset: 7, length: 6 },
      ]),
    ).toEqual({
      kind: "ok",
      html: "<b>жирный</b>\n<blockquote>цитата</blockquote>",
    });
    expect(
      announcementBodyCheck("ссылка", [
        {
          type: "text_link",
          offset: 0,
          length: 6,
          url: "https://e.org/?a=1&b",
        },
      ]),
    ).toEqual({
      kind: "ok",
      html: '<a href="https://e.org/?a=1&amp;b">ссылка</a>',
    });
  });

  it("экранирует набранные символы разметки", () => {
    expect(announcementBodyCheck("5 < 7 & 8 > 3")).toEqual({
      kind: "ok",
      html: "5 &lt; 7 &amp; 8 &gt; 3",
    });
  });

  it("считает смещения в UTF-16 и обрезает пробелы вместе с сущностями", () => {
    expect(
      announcementBodyCheck("🎲 Игры", [
        { type: "bold", offset: 3, length: 4 },
      ]),
    ).toEqual({ kind: "ok", html: "🎲 <b>Игры</b>" });
    expect(
      announcementBodyCheck("  жирно  ", [
        { type: "bold", offset: 2, length: 5 },
      ]),
    ).toEqual({ kind: "ok", html: "<b>жирно</b>" });
  });

  it("custom emoji идёт через tg-emoji, сохраняя базовый символ", () => {
    expect(
      announcementBodyCheck("🎲 Игры", [
        {
          type: "custom_emoji",
          offset: 0,
          length: 2,
          custom_emoji_id: "5368324170671202286",
        },
        { type: "bold", offset: 3, length: 4 },
      ]),
    ).toEqual({
      kind: "ok",
      html: '<tg-emoji emoji-id="5368324170671202286">🎲</tg-emoji> <b>Игры</b>',
    });
  });

  it("custom emoji без id остаётся обычным символом", () => {
    expect(
      announcementBodyCheck("🎲 Игры", [
        { type: "custom_emoji", offset: 0, length: 2 },
        { type: "bold", offset: 3, length: 4 },
      ]),
    ).toEqual({ kind: "ok", html: "🎲 <b>Игры</b>" });
  });

  it("предел считает видимый текст без tg-emoji", () => {
    expect(
      announcementFits(
        "Иван",
        '<tg-emoji emoji-id="1">🎲</tg-emoji>'.repeat(2044),
      ),
    ).toBe(true);
    expect(
      announcementFits(
        "Иван",
        '<tg-emoji emoji-id="1">🎲</tg-emoji>'.repeat(2045),
      ),
    ).toBe(false);
  });

  it("считает отпечаток по фактическому сообщению, а не по отправленному HTML", () => {
    const sent = '<b>Игры</b> <tg-emoji emoji-id="1">🎲</tg-emoji>';
    const returned = {
      text: "Игры 🎲",
      entities: [{ type: "bold", offset: 0, length: 4 }],
    };
    expect(announcementPrintOfMessage(returned, sent)).toBe(
      announcementPrint(announcementHtml(returned.text, returned.entities)),
    );
    expect(announcementPrintOfMessage(returned, sent)).not.toBe(
      announcementPrint(sent),
    );
    // Telegram нормализовал URL: отпечаток следует за ответом.
    const normalized = {
      text: "тут",
      entities: [
        { type: "text_link", offset: 0, length: 3, url: "https://e.org/" },
      ],
    };
    expect(
      announcementPrintOfMessage(normalized, '<a href="https://e.org">тут</a>'),
    ).toBe(announcementPrint('<a href="https://e.org/">тут</a>'));
    // Порядок entities другой, а разметка та же: отпечаток не меняется.
    const reordered = {
      text: "x",
      entities: [
        { type: "italic", offset: 0, length: 1 },
        { type: "bold", offset: 0, length: 1 },
      ],
    };
    expect(announcementPrintOfMessage(reordered, "<b><i>x</i></b>")).toBe(
      announcementPrint("<b><i>x</i></b>"),
    );
    // Текста нет — остаётся отправленный HTML.
    expect(announcementPrintOfMessage({}, sent)).toBe(announcementPrint(sent));
  });

  it("узнаёт отказ Telegram по custom emoji и снимает только его теги", () => {
    for (const description of [
      "CUSTOM_EMOJI_INVALID",
      "CUSTOM_EMOJI_NOT_ALLOWED",
      "CUSTOM_EMOJIS_NOT_ALLOWED",
      "ENTITY_CUSTOM_EMOJI_INVALID",
      "PREMIUM_ACCOUNT_REQUIRED",
      "Bad Request: can't parse entities: custom emoji is not allowed",
    ]) {
      expect(customEmojiError(refusal(description))).toBe(true);
    }
    expect(customEmojiError(tooLong())).toBe(false);
    expect(customEmojiError(new Error("CUSTOM_EMOJI_INVALID"))).toBe(false);
    expect(
      withoutCustomEmoji(
        '<b>до</b> <tg-emoji emoji-id="1">🎲</tg-emoji> <i>после</i>',
      ),
    ).toBe("<b>до</b> 🎲 <i>после</i>");
  });

  it("повторяет отправку без custom emoji только на его отказе", async () => {
    const sent: string[] = [];
    const fallback = await withCustomEmojiFallback(
      '<tg-emoji emoji-id="1">🎲</tg-emoji>',
      async (html) => {
        sent.push(html);
        if (sent.length === 1) throw refusal("CUSTOM_EMOJI_NOT_ALLOWED");
        return "ok";
      },
    );
    expect(fallback.html).toBe("🎲");
    expect(sent).toEqual(['<tg-emoji emoji-id="1">🎲</tg-emoji>', "🎲"]);
    await expect(
      withCustomEmojiFallback("простой", async () => {
        throw refusal("CUSTOM_EMOJI_NOT_ALLOWED");
      }),
    ).rejects.toBeInstanceOf(GrammyError);
  });
});
