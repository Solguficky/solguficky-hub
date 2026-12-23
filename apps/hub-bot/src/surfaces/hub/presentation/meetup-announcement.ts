import { randomBytes } from "node:crypto";
import { GrammyError } from "grammy";
import { uuidV7Of } from "../../../core/uuid-v7.js";
import { checkBroadcastBody } from "../application/broadcasts.js";
import { fingerprint } from "../application/fingerprint.js";
import { type CommunityDay, communityLocalTime } from "../community-time.js";
import type { FormattedText } from "../meetups/text.js";
import {
  descriptionHtml,
  previewDescription,
  type TelegramMarkupEntity,
  visibleDescription,
} from "./description-markup.js";
import { telegramTextLimit } from "./notification-message.js";
import { dayLabel, escapeHtml } from "./screens/kit.js";

// Анонс сходки (PER-925, ADR-087): пост бота-участника в чате сообщества и
// материал сходки источником `message-link`. Telegram не идемпотентен, а пост
// и материал пишутся двумя шагами, поэтому повтор действия свершается по
// детерминированному id материала и номеру уже опубликованного поста, который
// бот запомнил между шагами (ADR-087, п. 4).

export type AnnouncementBodyCheck =
  | { kind: "ok"; html: string }
  | { kind: "empty" }
  | { kind: "too-long" }
  | { kind: "nul" };

/**
 * Текст ответа анонса с сущностями Telegram — в HTML того же набора, что у
 * описания сходки. Смещения сущностей — в единицах UTF-16, поэтому срез и
 * пересчёт идут по тем же индексам строки.
 */
export function announcementHtml(
  text: string,
  entities: readonly TelegramMarkupEntity[] = [],
): string {
  const lead = text.length - text.trimStart().length;
  const trail = text.length - text.trimEnd().length;
  const end = Math.max(lead, text.length - trail);
  const adjusted = entities.flatMap((entity) => {
    const start = Math.max(entity.offset, lead);
    const stop = Math.min(entity.offset + entity.length, end);
    return stop > start
      ? [{ ...entity, offset: start - lead, length: stop - start }]
      : [];
  });
  return descriptionHtml(text.slice(lead, end), adjusted, {
    customEmoji: true,
  });
}

/**
 * Проверка тела до предпросмотра: те же правила, что у рассылки (пусто,
 * предел, NUL), но результат — HTML, а не простой текст.
 */
export function announcementBodyCheck(
  text: string,
  entities: readonly TelegramMarkupEntity[] = [],
): AnnouncementBodyCheck {
  const checked = checkBroadcastBody(text);
  return checked.kind === "ok"
    ? { kind: "ok", html: announcementHtml(text, entities) }
    : checked;
}

/**
 * Свои эмодзи в HTML анонса — тег `<tg-emoji emoji-id="…">`. Фолбэк снимает
 * только эти теги: базовый символ и вся остальная разметка остаются.
 */
export function withoutCustomEmoji(html: string): string {
  return html.replace(/<tg-emoji[^>]*>|<\/tg-emoji>/g, "");
}

/**
 * Отказ Telegram по недоступности custom emoji: истёк Premium владельца,
 * ограничение целевого чата или недопустимый id. Коды в ответах разные
 * (`CUSTOM_EMOJI_INVALID`, `CUSTOM_EMOJIS_NOT_ALLOWED`,
 * `ENTITY_CUSTOM_EMOJI_INVALID`, `PREMIUM_ACCOUNT_REQUIRED`), поэтому смотрим
 * на описание, а не на одно значение.
 */
export function customEmojiRejected(description: string): boolean {
  return /(?:custom[ _-]?emoji|tg-emoji|tg:\/\/emoji|emoji-id|premium_account_required)/i.test(
    description,
  );
}
export function customEmojiError(cause: unknown): boolean {
  return cause instanceof GrammyError && customEmojiRejected(cause.description);
}

/**
 * Отправка с явным фолбэком: если Telegram отказал из-за custom emoji, тот же
 * текст уходит ещё раз без тегов `<tg-emoji>`, с базовыми символами. Отказ,
 * не связанный с custom emoji, и отказ повторной отправки пробрасываются.
 */
export async function withCustomEmojiFallback<T>(
  html: string,
  send: (html: string) => Promise<T>,
  onFallback?: (cause: unknown) => void,
): Promise<{ value: T; html: string }> {
  try {
    return { value: await send(html), html };
  } catch (cause) {
    const fallback = withoutCustomEmoji(html);
    if (!customEmojiError(cause) || fallback === html) throw cause;
    onFallback?.(cause);
    return { value: await send(fallback), html: fallback };
  }
}

/** Ключ действия: 12 знаков uuid — 72 бита, в кнопку укладывается с запасом. */
export function announcementKey(): string {
  return randomBytes(9).toString("base64url");
}

/**
 * Id материала выведен из сходки и ключа подтверждения: повтор того же
 * подтверждения не заведёт второй материал, а уже прикреплённый материал —
 * след того, что пост ушёл. Время не участвует: ключ рождается один раз на
 * кадр подтверждения.
 */
export function announcementMaterialId(meetupId: string, key: string): string {
  return uuidV7Of(`hub-bot:meetup-announcement:${meetupId}:${key}`, 0);
}

/** Номер чата в ссылке `t.me/c/…`: у супергруппы Bot API даёт `-100…`. */
export function communityChatPart(chatId: number): string {
  const supergroupFloor = -1000000000000;
  return chatId < supergroupFloor
    ? String(-chatId - 1000000000000)
    : String(Math.abs(chatId));
}

/**
 * Ссылка на пост собирается из id чата и номера сообщения (ADR-087, п. 4;
 * RFC-003, «Шёпот в группе»).
 */
export function communityMessageLink(
  chatId: number,
  messageId: number,
): string {
  return `https://t.me/c/${communityChatPart(chatId)}/${messageId}`;
}

/**
 * Обратный разбор ссылки, которую человек присылает после неопределённого
 * результата отправки. Источник и чат обязаны совпадать с настроенным чатом
 * сообщества: ссылка из другого чата не даёт права прикреплять её как анонс.
 */
export function parseCommunityPostLink(
  text: string,
  chatId: number,
): number | undefined {
  const part = communityChatPart(chatId);
  for (const word of text.trim().split(/\s+/)) {
    const matched =
      /^https:\/\/t\.me\/c\/([1-9]\d*)\/([1-9]\d*)(?:\?\S*)?$/.exec(word);
    if (matched?.[1] !== part) continue;
    const messageId = Number(matched[2]);
    if (Number.isSafeInteger(messageId)) return messageId;
  }
  return undefined;
}

/**
 * Разбор ссылки материала для правки поста (PER-926): `chat_id` и номер
 * сообщения едут в ссылке `message-link`, а чат обязан быть тем самым чатом
 * сообщества. Ссылка на другое сообщение или канал правке не подлежит.
 */
export function communityPostRef(
  url: string,
  chatId: number,
): { chatId: number; messageId: number } | undefined {
  const matched = /^https:\/\/t\.me\/c\/([1-9]\d*)\/([1-9]\d*)(?:\?\S*)?$/.exec(
    url.trim(),
  );
  if (matched?.[1] !== communityChatPart(chatId)) return undefined;
  const messageId = Number(matched[2]);
  return Number.isSafeInteger(messageId) ? { chatId, messageId } : undefined;
}

export type AnnouncementFooterOptions = {
  /** Момент подтверждённой правки; нет — пост ещё не правили. */
  editedAt?: number | undefined;
  timeZone?: string | undefined;
  today?: CommunityDay | undefined;
};

function padWithZero(part: number): string {
  return String(part).padStart(2, "0");
}

/**
 * Местные дата и время правки для пометки в футере: дата словом и время
 * ЧЧ:ММ в поясе сообщества (PER-958). Непонятный пояс или момент — пометки
 * нет, а не сбой публикации.
 */
export function announcementUpdatedLabel(
  editedAt: number,
  timeZone: string,
  today?: CommunityDay,
): string | undefined {
  try {
    const local = communityLocalTime(
      new Date(editedAt).toISOString(),
      timeZone,
    );
    const day = { year: local.year, month: local.month, day: local.day };
    return `${dayLabel(day, today ?? day)}, ${padWithZero(local.hours)}:${padWithZero(local.minutes)}`;
  } catch {
    return undefined;
  }
}

/**
 * Футер поста (PER-958): автор курсивом через пустую строку от текста; после
 * правки в тот же футер добавляется пометка обновления без имени редактора.
 * Автор экранируется, видимый текст совпадает с HTML после разбора entities.
 */
export function announcementFooter(
  organizer: string,
  options: AnnouncementFooterOptions = {},
): { html: string; visible: string } {
  const updated =
    options.editedAt === undefined
      ? undefined
      : announcementUpdatedLabel(
          options.editedAt,
          options.timeZone ?? "UTC",
          options.today,
        );
  const visible = `— ${organizer}${updated === undefined ? "" : ` · обновлено ${updated}`}`;
  return { html: `<i>${escapeHtml(visible)}</i>`, visible };
}

/**
 * Пост от бота: свободный текст и футер с автором (PER-958). Автор в футере
 * экранируется, тело уже пришло HTML из `announcementHtml`.
 */
export function announcementPostText(
  organizer: string,
  html: string,
  options: AnnouncementFooterOptions = {},
): string {
  return `${html}\n\n${announcementFooter(organizer, options).html}`;
}

/**
 * Telegram считает предел по тексту после разбора entities, а не по длине
 * HTML-строки: `<b>` и `&amp;` в счёт не идут, идёт видимый текст. Поэтому
 * проверяем видимый текст с футером и пометкой правки, а разметка остаётся в
 * посте.
 */
function plainBlocks(html: string) {
  return withoutCustomEmoji(html)
    .replace(/<pre><code class="language-[a-zA-Z0-9_+#.-]+">/g, "<pre>")
    .replaceAll("</code></pre>", "</pre>");
}
export function announcementFits(
  organizer: string,
  html: string,
  options: AnnouncementFooterOptions = {},
): boolean {
  const footer = announcementFooter(organizer, options).visible;
  return (
    `${visibleDescription(plainBlocks(html))}\n\n${footer}`.length <=
    telegramTextLimit
  );
}

/**
 * Превью анонса (PER-940, PER-958): первая непустая строка видимого текста
 * без разметки, около 45 знаков. Хранится в записи реестра рядом с моментом
 * публикации, попадает в название материала и список «Анонсы»; обновляется
 * при правке, старые записи его не несут.
 */
export const announcementPreviewLimit = 45;

export function announcementPreview(html: string): string | undefined {
  const line = previewDescription(plainBlocks(html))
    .split(/\r?\n/)
    .map((each) => each.replace(/\s+/g, " ").trim())
    .find((each) => each !== "");
  if (line === undefined) return undefined;
  const characters = Array.from(line);
  return characters.length <= announcementPreviewLimit
    ? line
    : `${characters.slice(0, announcementPreviewLimit).join("").trimEnd()}…`;
}

/**
 * Название авто-прикрепляемого материала анонса (PER-958): «Анонс от <дата> ·
 * «<превью…>»»; дата — в поясе сообщества, название самой сходки не входит.
 * Без превью — «Анонс от <дата>».
 */
export function announcementMaterialTitle(input: {
  publishedAt: number;
  preview?: string | undefined;
  timeZone: string;
  today: CommunityDay;
}): string {
  let date: string | undefined;
  try {
    const local = communityLocalTime(
      new Date(input.publishedAt).toISOString(),
      input.timeZone,
    );
    const day = { year: local.year, month: local.month, day: local.day };
    date = dayLabel(day, input.today);
  } catch {
    date = undefined;
  }
  const base = date === undefined ? "Анонс" : `Анонс от ${date}`;
  const preview = input.preview?.trim();
  return preview === undefined || preview === ""
    ? base
    : `${base} · «${preview}»`;
}

/** Пост старше предела Telegram: это Permanent-отказ, повтор его не исправит. */
export const tooLongDescription = "message is too long";

export function postTooLongError(cause: unknown): boolean {
  return (
    cause instanceof GrammyError &&
    cause.description.includes(tooLongDescription)
  );
}

/** Ссылка на пост есть только у супергруппы (ADR-087, п. «факты»). */
export function isCommunitySupergroup(chatId: number): boolean {
  return chatId < -1000000000000;
}

/** Отпечаток текста едет в кнопке подтверждения: текст в неё не помещается. */
export function announcementPrint(body: string): string {
  return fingerprint(body);
}

/**
 * Отпечаток подтверждения по фактическому сообщению предпросмотра, а не по
 * отправленному HTML: Telegram может молча снять `custom_emoji`, нормализовать
 * URL или порядок `entities`, и подтверждение не должно отказывать зря.
 * Текста в ответе нет — остаётся отправленный HTML.
 */
export function announcementPrintOfMessage(
  message: {
    text?: string | undefined;
    entities?: readonly TelegramMarkupEntity[] | undefined;
  },
  fallbackHtml: string,
): string {
  return announcementPrint(
    message.text === undefined
      ? fallbackHtml
      : announcementHtml(message.text, message.entities ?? []),
  );
}

/** Отказ Telegram, который ADR-087 называет текстом поста. */
export const noRightsDescription =
  "not enough rights to send text messages to the chat";

export function communityRightsError(cause: unknown): boolean {
  return (
    cause instanceof GrammyError &&
    cause.description.includes(noRightsDescription)
  );
}

/**
 * Память операции между шагами: номер отправленного поста или признак того,
 * что исход отправки неизвестен. Номер позволяет повторить только привязку
 * материала; неизвестный исход запрещает автоматическую повторную публикацию и
 * требует от человека проверки чата. Память процесса, без нового хранилища
 * (ADR-030): запись живёт до рестарта или вытеснения по лимиту.
 */
type AnnouncementRecord =
  | {
      kind: "posted";
      messageId: number;
      publishedAt?: number;
      preview?: string;
    }
  | {
      kind: "unknown";
      body: string;
      source?: FormattedText | undefined;
      version: number;
      publishedAt?: number;
      nonce?: string;
    };

export type UnknownAnnouncement = {
  body: string;
  source?: FormattedText | undefined;
  version: number;
  publishedAt?: number;
  nonce?: string;
};

export type PostedAnnouncement = {
  messageId: number;
  publishedAt?: number;
  preview?: string;
};

export type AnnouncementPostDetails = {
  publishedAt?: number;
  preview?: string;
};

export type AnnouncementPosts = {
  remember(
    key: string,
    messageId: number,
    details?: AnnouncementPostDetails,
  ): void;
  posted(key: string): number | undefined;
  /** Снимок поста с моментом публикации и превью для названия материала. */
  postedEntry(key: string): PostedAnnouncement | undefined;
  markUnknown(
    key: string,
    body: string,
    version: number,
    publishedAt?: number,
    source?: FormattedText,
  ): void;
  unknown(key: string): UnknownAnnouncement | undefined;
  setResendNonce(key: string, nonce: string): void;
  forget(key: string): void;
};

export function createAnnouncementPosts(limit = 1_000): AnnouncementPosts {
  const records = new Map<string, AnnouncementRecord>();
  const put = (key: string, record: AnnouncementRecord): void => {
    records.delete(key);
    records.set(key, record);
    while (records.size > limit) {
      const oldest = records.keys().next();
      if (oldest.done === true) break;
      records.delete(oldest.value);
    }
  };
  return {
    remember(key, messageId, details = {}) {
      put(key, {
        kind: "posted",
        messageId,
        ...(details.publishedAt === undefined
          ? {}
          : { publishedAt: details.publishedAt }),
        ...(details.preview === undefined ? {} : { preview: details.preview }),
      });
    },
    posted(key) {
      const record = records.get(key);
      return record?.kind === "posted" ? record.messageId : undefined;
    },
    postedEntry(key) {
      const record = records.get(key);
      if (record?.kind !== "posted") return undefined;
      return {
        messageId: record.messageId,
        ...(record.publishedAt === undefined
          ? {}
          : { publishedAt: record.publishedAt }),
        ...(record.preview === undefined ? {} : { preview: record.preview }),
      };
    },
    markUnknown(key, body, version, publishedAt, source) {
      put(key, {
        kind: "unknown",
        body,
        source,
        version,
        ...(publishedAt === undefined ? {} : { publishedAt }),
      });
    },
    unknown(key) {
      const record = records.get(key);
      return record?.kind === "unknown"
        ? {
            body: record.body,
            source: record.source,
            version: record.version,
            ...(record.publishedAt === undefined
              ? {}
              : { publishedAt: record.publishedAt }),
            ...(record.nonce === undefined ? {} : { nonce: record.nonce }),
          }
        : undefined;
    },
    setResendNonce(key, nonce) {
      const record = records.get(key);
      if (record?.kind === "unknown") {
        records.set(key, { ...record, nonce });
      }
    },
    forget(key) {
      records.delete(key);
    },
  };
}
