import { describe, expect, it } from "vitest";
import {
  descriptionEditText,
  descriptionHtml,
  descriptionSourceText,
  legacyDescription,
  plainDescription,
  richDescription,
  visibleDescription,
} from "./description-markup.js";

describe("description markup", () => {
  it("retains expandable quotes and code language in rich paragraphs", () => {
    const html = descriptionHtml("abc\ndef", [
      { type: "expandable_blockquote", offset: 0, length: 3 },
      { type: "pre", offset: 4, length: 3, language: "ts" },
    ]);
    expect(richDescription(html)).toContain(
      "<blockquote expandable>abc</blockquote>",
    );
    expect(richDescription(html)).toContain(
      '<pre><code class="language-ts">def</code></pre>',
    );
  });
  it("migrates a legacy answer without counting tags or encoded characters", () => {
    expect(
      legacyDescription('🎲 &amp; <a href="https://e.org">тут</a>'),
    ).toEqual({
      text: "🎲 & тут",
      entities: [
        { type: "text_link", url: "https://e.org", offset: 5, length: 3 },
      ],
    });
  });
  it("turns supported entities into Telegram HTML and drops the rest", () => {
    expect(
      descriptionHtml("жирно курсив @owl код", [
        { type: "bold", offset: 0, length: 5 },
        { type: "italic", offset: 6, length: 6 },
        { type: "mention", offset: 13, length: 4 },
        { type: "code", offset: 18, length: 3 },
      ]),
    ).toBe("<b>жирно</b> <i>курсив</i> @owl <code>код</code>");
  });

  it("nests entities and reopens the ones that cross", () => {
    expect(
      descriptionHtml("abcdef", [
        { type: "bold", offset: 0, length: 4 },
        { type: "italic", offset: 2, length: 4 },
      ]),
    ).toBe("<b>ab<i>cd</i></b><i>ef</i>");
    expect(
      descriptionHtml("abc", [
        { type: "underline", offset: 0, length: 3 },
        { type: "spoiler", offset: 1, length: 1 },
      ]),
    ).toBe("<u>a<tg-spoiler>b</tg-spoiler>c</u>");
  });

  it("counts offsets in UTF-16 units across emoji and Cyrillic", () => {
    // 🎲 — суррогатная пара: две единицы UTF-16.
    const text = "🎲 Игры 🎲 чай";
    expect(
      descriptionHtml(text, [
        { type: "bold", offset: 3, length: 4 },
        { type: "strikethrough", offset: 11, length: 3 },
      ]),
    ).toBe("🎲 <b>Игры</b> 🎲 <s>чай</s>");
  });

  it("escapes typed tags, so they stay text", () => {
    const stored = descriptionHtml("<b>текст</b> & ещё");
    expect(stored).toBe("&lt;b&gt;текст&lt;/b&gt; &amp; ещё");
    expect(plainDescription(stored)).toBe(stored);
    expect(visibleDescription(stored)).toBe("<b>текст</b> & ещё");
  });

  it("keeps a link only with a scheme Telegram shows", () => {
    expect(
      descriptionHtml("тут", [
        { type: "text_link", offset: 0, length: 3, url: "javascript:x" },
      ]),
    ).toBe("тут");
    expect(
      descriptionHtml("тут", [
        {
          type: "text_link",
          offset: 0,
          length: 3,
          url: 'https://e.org/?a="1"&b',
        },
      ]),
    ).toBe('<a href="https://e.org/?a=&quot;1&quot;&amp;b">тут</a>');
  });

  it("shows a legacy plain description as it was typed", () => {
    for (const legacy of [
      "5 < 7 & 8 > 3",
      "<b>не закрыт",
      "a <script>x</script>",
    ]) {
      expect(visibleDescription(legacy)).toBe(legacy);
      expect(plainDescription(legacy)).toBe(
        legacy
          .replaceAll("&", "&amp;")
          .replaceAll("<", "&lt;")
          .replaceAll(">", "&gt;"),
      );
    }
  });

  it("reads nesting Telegram refuses as a legacy plain description", () => {
    for (const legacy of [
      "<blockquote><blockquote>x</blockquote></blockquote>",
      "<code><b>x</b></code>",
      "<blockquote><pre>x</pre></blockquote>",
    ]) {
      expect(visibleDescription(legacy)).toBe(legacy);
      expect(richDescription(legacy)).not.toContain("<blockquote>");
    }
  });

  it("lays out lines and blocks for the rich card", () => {
    expect(richDescription("Первая\nвторая\n\nабзац")).toBe(
      "Первая<br>вторая<br><br>абзац",
    );
    expect(
      richDescription("до\n<blockquote>цитата\nдальше</blockquote>\nпосле"),
    ).toBe("до</p><blockquote>цитата<br>дальше</blockquote><p>после");
    expect(richDescription("<pre>a\n  b</pre>")).toBe(
      "</p><pre>a\n  b</pre><p>",
    );
    // Жирный, охвативший цитату, закрывается перед ней и открывается внутри.
    expect(richDescription("<b>x<blockquote>y</blockquote>z</b>")).toBe(
      "<b>x</b></p><blockquote><b>y</b></blockquote><p><b>z</b>",
    );
  });

  // PER-954: пустая строка перед блоком не теряется в rich-карточке — её
  // сохраняет перенос внутри закрытого абзаца (`<br>` на каждый лишний
  // перенос сверх того, что уходит краю блока).
  it("keeps the blank line before a blockquote or a code block", () => {
    expect(richDescription("до\n\n<blockquote>цитата</blockquote>")).toBe(
      "до<br></p><blockquote>цитата</blockquote><p>",
    );
    expect(richDescription("до\n\n\n<blockquote>цитата</blockquote>")).toBe(
      "до<br><br></p><blockquote>цитата</blockquote><p>",
    );
    expect(richDescription("до\n\n<pre>a\n  b</pre>")).toBe(
      "до<br></p><pre>a\n  b</pre><p>",
    );
    expect(
      richDescription("<b>Жирный</b>\n\n<blockquote>цитата</blockquote>"),
    ).toBe("<b>Жирный</b><br></p><blockquote>цитата</blockquote><p>");
    expect(
      richDescription("до\n\n<blockquote>цитата</blockquote>\n\nпосле"),
    ).toBe("до<br></p><blockquote>цитата</blockquote><p><br>после");
    // Перенос между соседними блоками тоже различает пустую строку и её
    // отсутствие — как в «Управлении».
    expect(richDescription("<blockquote>a</blockquote>\n\n<pre>b</pre>")).toBe(
      "</p><blockquote>a</blockquote><p><br></p><pre>b</pre><p>",
    );
    expect(richDescription("<blockquote>a</blockquote>\n<pre>b</pre>")).toBe(
      "</p><blockquote>a</blockquote><p></p><pre>b</pre><p>",
    );
  });

  it("keeps custom emoji as base text unless the caller asks for tg-emoji", () => {
    const entities = [
      {
        type: "custom_emoji",
        offset: 0,
        length: 2,
        custom_emoji_id: "5368324170671202286",
      },
    ];
    expect(descriptionHtml("🎲 Игры", entities)).toBe("🎲 Игры");
    expect(descriptionHtml("🎲 Игры", entities, { customEmoji: true })).toBe(
      '<tg-emoji emoji-id="5368324170671202286">🎲</tg-emoji> Игры',
    );
  });

  it("does not parse tg-emoji in a stored description", () => {
    const raw = '<tg-emoji emoji-id="1">🎲</tg-emoji>';
    expect(visibleDescription(raw)).toBe(raw);
    expect(plainDescription(raw)).toBe(
      "&lt;tg-emoji emoji-id=&quot;1&quot;&gt;🎲&lt;/tg-emoji&gt;",
    );
    // Ответ правки сохраняет ручной тег текстом, а не сырым HTML.
    expect(descriptionEditText(raw)).toBe(
      "&lt;tg-emoji emoji-id=&quot;1&quot;&gt;🎲&lt;/tg-emoji&gt;",
    );
  });

  it("orders tags with the same range deterministically", () => {
    const bold = { type: "bold", offset: 0, length: 1 };
    const italic = { type: "italic", offset: 0, length: 1 };
    const link = {
      type: "text_link",
      offset: 0,
      length: 1,
      url: "https://e.org",
    };
    const quote = { type: "blockquote", offset: 0, length: 1 };
    expect(descriptionHtml("x", [italic, bold])).toBe(
      descriptionHtml("x", [bold, italic]),
    );
    expect(descriptionHtml("x", [italic, bold])).toBe("<b><i>x</i></b>");
    expect(descriptionHtml("x", [bold, link])).toBe(
      descriptionHtml("x", [link, bold]),
    );
    expect(descriptionHtml("x", [bold, link])).toBe(
      '<a href="https://e.org"><b>x</b></a>',
    );
    expect(descriptionHtml("x", [bold, quote])).toBe(
      descriptionHtml("x", [quote, bold]),
    );
    expect(descriptionHtml("x", [bold, quote])).toBe(
      "<blockquote><b>x</b></blockquote>",
    );
  });

  it("opens a custom emoji after the emphasis with the same range", () => {
    const entities = [
      { type: "custom_emoji", offset: 0, length: 2, custom_emoji_id: "1" },
      { type: "bold", offset: 0, length: 2 },
    ];
    expect(descriptionHtml("🎲", entities, { customEmoji: true })).toBe(
      '<b><tg-emoji emoji-id="1">🎲</tg-emoji></b>',
    );
  });
});

describe("description source and edit answer (PER-935)", () => {
  it("shows the stored markup as it is and a legacy line as it was typed", () => {
    expect(descriptionSourceText("<b>Свои</b> игры")).toBe("<b>Свои</b> игры");
    // Старое описание простым текстом: `&amp;` вместо `&` человеку не
    // показывается — иначе правка вернула бы его двойным экранированием.
    expect(descriptionSourceText("5 < 7 & 8 > 3")).toBe("5 < 7 & 8 > 3");
  });

  it("takes an edited source back as markup, not as visible tags", () => {
    const edited = "<b>Свои</b> игры\n<blockquote>и чай</blockquote>";
    // Desktop копирует блок `<pre>` сообщением с сущностью `pre` на весь текст.
    expect(
      descriptionEditText(edited, [
        { type: "pre", offset: 0, length: edited.length },
      ]),
    ).toBe(edited);
  });

  it("keeps a pasted plain line plain without a code block", () => {
    const text = "Берём свои игры";
    expect(
      descriptionEditText(text, [
        { type: "pre", offset: 0, length: text.length },
      ]),
    ).toBe(text);
  });

  it("keeps rich formatting of a typed answer that carries no markup", () => {
    expect(
      descriptionEditText("Свои игры", [
        { type: "bold", offset: 0, length: 4 },
      ]),
    ).toBe("<b>Свои</b> игры");
  });

  it("escapes a line that does not fold into markup", () => {
    expect(descriptionEditText("<b>не закрыт", [])).toBe("&lt;b&gt;не закрыт");
    expect(descriptionEditText("5 < 7 & 8 > 3", [])).toBe(
      "5 &lt; 7 &amp; 8 &gt; 3",
    );
  });

  it("escapes a bare ampersand inside markup without losing its tags", () => {
    expect(descriptionEditText("<b>Свои</b> & чужие", [])).toBe(
      "<b>Свои</b> &amp; чужие",
    );
  });

  // Ревью Neon 1 и CodeRabbit: сохранённые сущности plain-описания не
  // экранируются второй раз при правке.
  it("keeps stored HTML entities of a plain description from double escaping", () => {
    expect(descriptionEditText("Чай &amp; кофе", [])).toBe("Чай &amp; кофе");
    expect(descriptionEditText("Клуб &quot;Игры&quot;", [])).toBe(
      "Клуб &quot;Игры&quot;",
    );
    expect(descriptionEditText("билет &lt; 500", [])).toBe("билет &lt; 500");
  });

  // Ревью Neon 3: нативное форматирование нового слова не теряется рядом с
  // тегами исходника. Смещения — по тексту ответа, включая символы тегов.
  it("overlays native entities on the source markup", () => {
    const source = "<b>Свои</b> игры и чай";
    expect(
      descriptionEditText(source, [
        { type: "italic", offset: source.indexOf("чай"), length: 3 },
      ]),
    ).toBe("<b>Свои</b> игры и <i>чай</i>");
  });

  it("keeps a native link on a new word of the source", () => {
    const source = "<b>Свои</b> игры";
    expect(
      descriptionEditText(source, [
        {
          type: "text_link",
          offset: source.indexOf("игры"),
          length: 4,
          url: "https://example.org/rules",
        },
      ]),
    ).toBe('<b>Свои</b> <a href="https://example.org/rules">игры</a>');
  });

  it("drops a native entity that covers source tag characters", () => {
    const source = "<b>Свои</b> игры";
    expect(
      descriptionEditText(source, [{ type: "bold", offset: 0, length: 6 }]),
    ).toBe(source);
  });

  it("does not put native tags inside a code block of the source", () => {
    const source = "<pre>код</pre>";
    expect(
      descriptionEditText(source, [{ type: "bold", offset: 5, length: 3 }]),
    ).toBe(source);
  });
});
