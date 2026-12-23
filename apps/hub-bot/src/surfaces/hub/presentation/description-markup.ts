import type { MessageEntity } from "grammy/types";
import { type FormattedText, formatting } from "../meetups/text.js";
import { escapeHtml } from "./escape-html.js";

// HTML остаётся форматом вывода и чтения старых описаний PER-902.

/** Предел видимого текста описания: запас под заголовок и статус плоской карточки. */
export const descriptionLimit = 3000;

type InlineTag = "b" | "i" | "u" | "s" | "tg-spoiler" | "code" | "tg-emoji";
type BlockTag = "pre" | "blockquote";
type Tag = InlineTag | BlockTag | "a";

type Token =
  | { kind: "text"; html: string }
  | { kind: "open"; tag: Tag; html: string }
  | { kind: "close"; tag: Tag };

// Структурный вид entity, которого достаточно переводу в HTML: так разбор
// предпросмотра может отдать сюда проверенные Zod поля, не притворяясь
// полным `MessageEntity` из Telegram.
export type TelegramMarkupEntity = {
  type: string;
  offset: number;
  length: number;
  language?: string | undefined;
  url?: string | undefined;
  custom_emoji_id?: string | undefined;
};

const entityTags: Partial<Record<string, InlineTag | BlockTag>> = {
  bold: "b",
  italic: "i",
  underline: "u",
  strikethrough: "s",
  spoiler: "tg-spoiler",
  code: "code",
  pre: "pre",
  blockquote: "blockquote",
  expandable_blockquote: "blockquote",
};

// Ссылка под текстом — только те схемы, которые Telegram показывает ссылкой:
// иная схема в `href` — отказ Bot API на всю карточку.
const linkSchemes = /^(https?|tg|mailto):/i;

type Opening = { tag: Tag; html: string; end: number };

// Порядок открытия тегов с одинаковыми `(offset, length)`: блочные снаружи,
// листья внутри. Иначе порядок `entities` от Telegram решал бы вложенность,
// ломал отпечаток предпросмотра и мог вложить `blockquote` в inline-тег.
const tagRank: Readonly<Record<Tag, number>> = {
  pre: 0,
  blockquote: 1,
  a: 2,
  b: 3,
  i: 4,
  u: 5,
  s: 6,
  "tg-spoiler": 7,
  code: 8,
  "tg-emoji": 9,
};

function opening(
  entity: TelegramMarkupEntity,
  customEmoji = false,
): Opening | undefined {
  const end = entity.offset + entity.length;
  if (entity.type === "text_link") {
    return entity.url !== undefined && linkSchemes.test(entity.url)
      ? { tag: "a", html: `<a href="${escapeHtml(entity.url)}">`, end }
      : undefined;
  }
  if (entity.type === "custom_emoji") {
    return customEmoji && entity.custom_emoji_id !== undefined
      ? {
          tag: "tg-emoji",
          html: `<tg-emoji emoji-id="${escapeHtml(entity.custom_emoji_id)}">`,
          end,
        }
      : undefined;
  }
  if (entity.type === "expandable_blockquote")
    return { tag: "blockquote", html: "<blockquote expandable>", end };
  if (
    entity.type === "pre" &&
    entity.language &&
    /^[a-z0-9_+#.-]+$/i.test(entity.language)
  )
    return {
      tag: "pre",
      html: `<pre><code class="language-${entity.language}">`,
      end,
    };
  const tag = entityTags[entity.type];
  return tag === undefined ? undefined : { tag, html: `<${tag}>`, end };
}

export type DescriptionMarkupOptions = {
  /**
   * Свои эмодзи — `<tg-emoji emoji-id="…">`. По умолчанию они остаются
   * обычным символом: так ведёт себя описание сходки (PER-902).
   */
  customEmoji?: boolean;
};

type PositionedOpening = { offset: number; open: Opening };

// Готовая разметка с открытиями в позициях `offset`: `escapeSlices` — текст
// между ними экранировать (ответ Telegram) или принять как уже готовый HTML
// (наложение сущностей на исходник описания).
function renderOpenings(
  text: string,
  openings: readonly PositionedOpening[],
  escapeSlices: boolean,
): string {
  const points = [
    ...new Set([
      0,
      text.length,
      ...openings.flatMap(({ offset, open }) => [offset, open.end]),
    ]),
  ].sort((a, b) => a - b);
  const stack: Opening[] = [];
  let html = "";
  let cursor = 0;
  let next = 0;
  for (const point of points) {
    const slice = text.slice(cursor, point);
    html += escapeSlices ? escapeHtml(slice) : slice;
    cursor = point;
    if (stack.some((open) => open.end === point)) {
      const reopen: Opening[] = [];
      while (stack.some((open) => open.end === point)) {
        const top = stack.pop() as Opening;
        html += top.html.startsWith("<pre><code")
          ? "</code></pre>"
          : `</${top.tag}>`;
        if (top.end !== point) reopen.unshift(top);
      }
      for (const open of reopen) {
        html += open.html;
        stack.push(open);
      }
    }
    while (next < openings.length && openings[next]?.offset === point) {
      const { open } = openings[next] as PositionedOpening;
      next += 1;
      html += open.html;
      stack.push(open);
    }
  }
  return html;
}

/**
 * Текст ответа с сущностями Telegram — в HTML Telegram. Смещения сущностей —
 * в единицах UTF-16, как индексы строки JavaScript. Сущности вне набора
 * остаются текстом; пересекающиеся — закрываются и открываются заново.
 */
export function descriptionHtml(
  text: string,
  entities: readonly TelegramMarkupEntity[] = [],
  options: DescriptionMarkupOptions = {},
): string {
  const openings = entities
    .filter(
      (entity) =>
        entity.length > 0 &&
        entity.offset >= 0 &&
        entity.offset + entity.length <= text.length,
    )
    .flatMap((entity) => {
      const open = opening(entity, options.customEmoji === true);
      return open === undefined ? [] : [{ offset: entity.offset, open }];
    })
    // Внешняя сущность открывается раньше вложенной: при общем начале — длинная,
    // при равных границах — по фиксированному рангу тега.
    .sort(
      (a, b) =>
        a.offset - b.offset ||
        b.open.end - a.open.end ||
        tagRank[a.open.tag] - tagRank[b.open.tag],
    );
  return renderOpenings(text, openings, true);
}

const tokenPattern =
  /<tg-emoji emoji-id="\d+">|<\/tg-emoji>|<blockquote expandable>|<pre><code class="language-[a-zA-Z0-9_+#.-]+">|<\/code><\/pre>|<(\/?)(b|i|u|s|tg-spoiler|code|pre|blockquote)>|<a href="([^"<>]*)">|<\/a>|&(?:lt|gt|amp|quot);|[<>&"]/g;

/**
 * Разбор строки как разметки из набора. `undefined` — теги не складываются:
 * незакрытый или чужой тег, перекрёст, недопустимая вложенность. `tolerateBare`
 * разрешает голые `<`, `>` и `&` в тексте: их он экранирует, а не отвергает
 * строку целиком (правка исходника описания, PER-935).
 */
function parseTokens(
  stored: string,
  tolerateBare: boolean,
  allowEmoji = false,
): Token[] | undefined {
  const result: Token[] = [];
  const stack: Tag[] = [];
  let cursor = 0;
  const text = (html: string) => {
    if (html === "") return;
    const last = result.at(-1);
    if (last?.kind === "text") last.html += html;
    else result.push({ kind: "text", html });
  };
  for (const match of stored.matchAll(tokenPattern)) {
    text(stored.slice(cursor, match.index));
    cursor = match.index + match[0].length;
    const [whole, slash, tag, href] = match;
    if (
      whole.startsWith("<tg-emoji ") ||
      whole.startsWith("<blockquote ") ||
      whole.startsWith("<pre><code ")
    ) {
      if (
        !allowEmoji &&
        (whole.startsWith("<tg-emoji") || whole.startsWith("<pre><code"))
      )
        return undefined;
      const name = whole.startsWith("<tg-emoji")
        ? "tg-emoji"
        : whole.startsWith("<pre>")
          ? "pre"
          : "blockquote";
      if (!nestable(stack, name)) return undefined;
      stack.push(name);
      result.push({ kind: "open", tag: name, html: whole });
    } else if (whole === "</tg-emoji>" || whole === "</code></pre>") {
      const name = whole === "</tg-emoji>" ? "tg-emoji" : "pre";
      if (stack.pop() !== name) return undefined;
      result.push({ kind: "close", tag: name });
    } else if (tag !== undefined) {
      const name = tag as Tag;
      if (slash === "/") {
        if (stack.pop() !== name) return undefined;
        result.push({ kind: "close", tag: name });
      } else {
        if (!nestable(stack, name)) return undefined;
        stack.push(name);
        result.push({ kind: "open", tag: name, html: whole });
      }
    } else if (href !== undefined) {
      if (!linkSchemes.test(href) || !nestable(stack, "a")) {
        return undefined;
      }
      stack.push("a");
      result.push({ kind: "open", tag: "a", html: whole });
    } else if (whole === "</a>") {
      if (stack.pop() !== "a") return undefined;
      result.push({ kind: "close", tag: "a" });
    } else if (whole.length > 1) {
      text(whole);
    } else if (tolerateBare) {
      text(escapeHtml(whole));
    } else {
      return undefined;
    }
  }
  if (stack.length > 0) return undefined;
  text(stored.slice(cursor));
  return result;
}

function strictTokens(stored: string): Token[] | undefined {
  return parseTokens(stored, false);
}

/** Разметка обратно в строку: теги как есть, текст уже экранирован. */
function serializeTokens(parsed: readonly Token[]): string {
  return parsed
    .map((token) => (token.kind === "close" ? `</${token.tag}>` : token.html))
    .join("");
}

/**
 * Разбор сохранённого описания. Строка, которая не складывается в разметку
 * из набора, читается целиком как старое описание простым текстом.
 */
function tokens(stored: string): Token[] {
  return strictTokens(stored) ?? legacy(stored);
}

// Вложенность, которую Telegram не принимает: внутри кода и блока кода тегов
// нет, блок в блоке — отказ Bot API. Сущности ответа такой не дают, она
// бывает только в старом описании простым текстом.
function nestable(stack: readonly Tag[], tag: Tag): boolean {
  if (stack.includes("code") || stack.includes("pre")) return false;
  return !(
    (tag === "pre" || tag === "blockquote") &&
    stack.includes("blockquote")
  );
}

function legacy(stored: string): Token[] {
  return stored === "" ? [] : [{ kind: "text", html: escapeHtml(stored) }];
}

/** Описание для сообщения с `parse_mode: HTML`: переносы строк — как есть. */
export function plainDescription(stored: string): string {
  return serializeTokens(tokens(stored));
}

/** Миграция ответа на оставшийся в чате вопрос с исходником PER-935.
 * Считаем смещения уже после снятия тегов и декодирования HTML. */
export function legacyDescription(stored: string): FormattedText {
  let text = "";
  const spans: TelegramMarkupEntity[] = [];
  const stack: TelegramMarkupEntity[] = [];
  for (const token of tokens(stored)) {
    if (token.kind === "text") {
      text += unescapeHtml(token.html);
      continue;
    }
    if (token.kind === "close") {
      const entity = stack.pop();
      if (entity) entity.length = text.length - entity.offset;
      continue;
    }
    const entity = {
      offset: text.length,
      length: 0,
      ...(token.tag === "a"
        ? { type: "text_link", url: unescapeHtml(token.html.slice(9, -2)) }
        : {
            type:
              Object.keys(entityTags).find(
                (type) => entityTags[type] === token.tag,
              ) ?? "",
          }),
    };
    spans.push(entity);
    stack.push(entity);
  }
  return { text, entities: formatting(spans) };
}

/** Видимый текст описания: без тегов, сущности HTML раскрыты. */
export function visibleDescription(stored: string): string {
  return tokens(stored)
    .map((token) => (token.kind === "text" ? unescapeHtml(token.html) : ""))
    .join("");
}

/**
 * Видимый текст для превью анонса: содержимое спойлера наружу не попадает и
 * заменяется одним многоточием (PER-958), остальной текст раскрывается как у
 * `visibleDescription`.
 */
export function previewDescription(stored: string): string {
  let spoilerDepth = 0;
  let markerShown = false;
  let visible = "";
  for (const token of tokens(stored)) {
    if (token.kind === "open" && token.tag === "tg-spoiler") {
      if (spoilerDepth === 0) markerShown = false;
      spoilerDepth += 1;
      continue;
    }
    if (token.kind === "close" && token.tag === "tg-spoiler") {
      spoilerDepth = Math.max(0, spoilerDepth - 1);
      continue;
    }
    if (token.kind !== "text") continue;
    if (spoilerDepth > 0) {
      if (!markerShown) {
        visible += "…";
        markerShown = true;
      }
      continue;
    }
    visible += unescapeHtml(token.html);
  }
  return visible;
}

/** Обратное `escapeHtml` преобразование для уже показанного исходника. */
export function unescapeHtml(html: string): string {
  return html
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

/**
 * Исходник описания для вопроса правки. Разметка из набора отдаётся как есть,
 * чтобы её можно было править и вернуть обратно; старое описание простым
 * текстом отдаётся так, как человек его набрал, без `&amp;` вместо `&`.
 */
export function descriptionSourceText(stored: string): string {
  const parsed = strictTokens(stored);
  return parsed === undefined ? stored : serializeTokens(parsed);
}

// Копия блока `<pre>` в Telegram Desktop приходит сообщением с сущностью `pre`
// (или `code`) на весь текст. Это обёртка вставки, а не оформление описания:
// она не должна ни превращать обычную строку в блок кода, ни прятать разметку.
const containerEntities = new Set<MessageEntity["type"]>(["pre", "code"]);

/**
 * Ответ на вопрос правки описания. Изменённый исходник, который складывается
 * в разметку из набора, принимается как разметка, а не экранируется: человек
 * правит блок из вопроса, и его теги — оформление, а не текст. Голые `<` и `&`
 * в нём экранируются, а не отменяют разметку целиком. Всё остальное — обычная
 * строка: текст с сущностями ответа, без обёртки вставки.
 */
const inlineTags = new Set<Tag>([
  "b",
  "i",
  "u",
  "s",
  "tg-spoiler",
  "code",
  "a",
]);

/**
 * Сущности Telegram поверх исходника описания: жирный, курсив, ссылка и другое
 * нативное форматирование нового слова сохраняются рядом с тегами исходника
 * (PER-935, ревью Neon 3). Смещения сущностей — по тексту ответа, поэтому
 * сущность, задевшая символы тегов, отбрасывается: привязать её к видимому
 * тексту нельзя. Внутри кода и блока кода тегов нет — там сущности не
 * накладываются. Блочные сущности (`pre`, `quote`) тоже не накладываются.
 */
function applyEntitiesToMarkup(
  parsed: readonly Token[],
  textLength: number,
  entities: readonly MessageEntity[],
): Token[] {
  const ranges: {
    token: Token;
    start: number;
    end: number;
    blocked: boolean;
  }[] = [];
  const stack: Tag[] = [];
  let cursor = 0;
  for (const token of parsed) {
    const length =
      token.kind === "close" ? token.tag.length + 3 : token.html.length;
    const blocked =
      token.kind === "text" &&
      (stack.includes("code") || stack.includes("pre"));
    ranges.push({ token, start: cursor, end: cursor + length, blocked });
    if (token.kind === "open") stack.push(token.tag);
    else if (token.kind === "close") stack.pop();
    cursor += length;
  }
  const accepted = entities.flatMap((entity) => {
    if (entity.length <= 0 || entity.offset < 0) return [];
    if (entity.offset + entity.length > textLength) return [];
    const open = opening(entity);
    if (open === undefined || !inlineTags.has(open.tag)) return [];
    const owner = ranges.find(
      ({ token, start, end }) =>
        token.kind === "text" &&
        entity.offset >= start &&
        entity.offset + entity.length <= end,
    );
    if (owner === undefined || owner.blocked) return [];
    return [{ offset: entity.offset, open }];
  });
  if (accepted.length === 0) return [...parsed];
  return ranges.map(({ token, start, end, blocked }) => {
    if (token.kind !== "text" || blocked) return token;
    const local = accepted
      .filter(({ offset, open }) => offset >= start && open.end <= end)
      .map(({ offset, open }) => ({
        offset: offset - start,
        open: { ...open, end: open.end - start },
      }));
    return local.length === 0
      ? token
      : {
          kind: "text" as const,
          html: renderOpenings(token.html, local, false),
        };
  });
}

/**
 * Ответ на вопрос правки описания. Изменённый исходник, который складывается
 * в разметку из набора, принимается как разметка, а не экранируется: человек
 * правит блок из вопроса, и его теги — оформление, а не текст. Уже
 * экранированные сущности сохраняются и без тегов, поэтому повторная отправка
 * не даёт `&amp;amp;`. Голые `<` и `&` экранируются, а нативное форматирование
 * нового слова накладывается на исходник. Обёртка вставки `pre`/`code` на всё
 * сообщение отбрасывается.
 */
export function descriptionEditText(
  text: string,
  entities: readonly MessageEntity[] = [],
): string {
  const rest = entities.filter(
    (entity) =>
      !(
        entity.offset === 0 &&
        entity.length === text.length &&
        containerEntities.has(entity.type)
      ),
  );
  const parsed = strictTokens(text);
  if (parsed !== undefined) {
    return serializeTokens(applyEntitiesToMarkup(parsed, text.length, rest));
  }
  // Строка с голыми `<` и `&`: теги целы, а спецсимволы экранируются.
  const tolerant = parseTokens(text, true);
  if (tolerant !== undefined) return serializeTokens(tolerant);
  return descriptionHtml(text, rest);
}

/**
 * Описание внутри абзаца `<p>` rich-карточки. Перенос строки в `html`
 * rich-сообщения не рисуется (дизайн-код, «Перенос строки»), поэтому строка —
 * `<br>`, а пустая строка между абзацами — две. Цитата и блок кода — блоки:
 * абзац закрывается перед ними и открывается после, а разметка строки,
 * которая их охватывает, закрывается и открывается заново.
 */
export function richDescription(stored: string): string {
  const inline: Extract<Token, { kind: "open" }>[] = [];
  let block: BlockTag | undefined;
  let blockClose = "";
  let html = "";
  let pending = 0;
  // У края блока перенос не рисуется: блок и так начинается с новой строки.
  let edge = false;
  // После закрытого блока его `<p>` уже открыт заново, и пустая строка
  // перед следующим блоком — переносы в этом абзаце, без краевого переноса.
  let afterBlock = false;
  const closeInline = () =>
    inline
      .slice()
      .reverse()
      .map((open) => `</${open.tag}>`)
      .join("");
  const reopenInline = () => inline.map((open) => open.html).join("");
  const flush = () => {
    if (pending > 0) {
      html +=
        block === "blockquote"
          ? "<br>".repeat(pending)
          : pending === 1
            ? "<br>"
            : "<br><br>";
    }
    pending = 0;
    edge = false;
    afterBlock = false;
  };
  for (const token of parseTokens(stored, false, true) ?? legacy(stored)) {
    if (token.kind === "text") {
      if (block === "pre") {
        html += token.html;
        continue;
      }
      token.html.split("\n").forEach((line, index) => {
        if (index > 0) {
          if (edge) edge = false;
          else pending += 1;
        }
        if (line !== "") {
          flush();
          html += line;
        }
      });
      continue;
    }
    if (token.tag === "pre" || token.tag === "blockquote") {
      if (token.kind === "open") {
        // Один перенос у края блока не рисуется: блок и так начинается с новой
        // строки. Оставшиеся переносы — пустые строки перед блоком: без них
        // rich-карточка теряла бы пустую строку, которую «Управление» хранит.
        const blankLines = afterBlock ? pending : Math.max(0, pending - 1);
        const blank = "<br>".repeat(blankLines);
        html += `${closeInline()}${blank}</p>${token.html}`;
        blockClose = token.html.startsWith("<pre><code")
          ? "</code></pre>"
          : `</${token.tag}>`;
        if (token.tag === "blockquote") html += reopenInline();
        block = token.tag;
        afterBlock = false;
      } else {
        if (token.tag === "blockquote") html += closeInline();
        html += `${blockClose}<p>${reopenInline()}`;
        block = undefined;
        afterBlock = true;
      }
      pending = 0;
      edge = true;
      continue;
    }
    if (token.kind === "open") {
      flush();
      html += token.html;
      inline.push(token);
    } else {
      html += `</${token.tag}>`;
      inline.pop();
    }
  }
  return html;
}
