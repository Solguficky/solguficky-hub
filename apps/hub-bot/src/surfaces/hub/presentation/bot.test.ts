import { Code, ConnectError } from "@connectrpc/connect";
import { Api, BotError, Context, GrammyError, type Transformer } from "grammy";
import type { Update } from "grammy/types";
import { afterEach, describe, expect, it, type Mock, vi } from "vitest";
import {
  botInfo,
  createCapturingLogger,
  createHarness,
  type LogRecord,
  type RecordedCall,
  withEntry,
} from "../../../../testkit/harness.js";
import {
  type AccessRequestOutcome,
  type AccessRight,
  encodeAuctionCallback,
} from "../../../auction-ui/index.js";
import type { TelegramEnvironment } from "../../../core/config.js";
import { strayHintText } from "../../../core/entry.js";
import * as failures from "../../../core/failures.js";
import { createChatCommandsSync } from "../../../core/menu-commands.js";
import { noopTracing } from "../../../core/tracing.js";
import type { Dispatcher } from "../application/dispatcher.js";
import { createDispatcher } from "../application/dispatcher.js";
import {
  blockedHubAccessText,
  declinedHubAccessText,
  hubWelcome,
  invitationOnlyHub,
  pendingHubAccessText,
} from "../application/hub-access.js";
import { rejectedValueText } from "../application/meetup-form.js";
import { createIdentityResolver } from "../identity/client.js";
import type {
  AccessRequester,
  ApplicationAdministrator,
  ApplicationCard,
  ApplicationModerator,
  ApplicationQueueRead,
  CommunityAdministrator,
  CommunityMemberResult,
  IdentityResolver,
  OrganizerResolver,
  OrganizerUsernameResult,
  RefusedApplication,
  RightRecordAdministrator,
  SourceChannel,
  SourceChannelAdministrator,
} from "../identity/port.js";
import type { MeetupSnapshot, Meetups } from "../meetups/port.js";
import type { Notifications } from "../notifications/port.js";
import { createBot } from "./bot.js";
import { hubCommands, managerCommands } from "./commands.js";
import { tokenToUuid, uuidToToken } from "./meetup-deep-link.js";
import { createNotificationSender } from "./notification-message.js";
import { auctionFaqData } from "./parse-callback.js";
import { escapeHtml, refusalText, screenText } from "./screens/kit.js";

function messageUpdate(text = "/start"): Update {
  return {
    update_id: 1,
    message: {
      message_id: 7,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: 42, is_bot: false, first_name: "tester" },
      text,
    },
  };
}

function ignoredUpdate(): Update {
  return {
    update_id: 2,
    message: {
      message_id: 8,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: 42, is_bot: true, first_name: "otherbot" },
    },
  };
}

function labelsOf(payload: unknown): string[] {
  const markup = (
    payload as {
      reply_markup?: { inline_keyboard: { text: string }[][] };
    }
  ).reply_markup;
  return (markup?.inline_keyboard ?? []).flat().map((button) => button.text);
}

function callbackUpdate(data: string, fromId = 42): Update {
  return {
    update_id: 3,
    callback_query: {
      id: "callback-1",
      chat_instance: "chat-1",
      from: { id: fromId, is_bot: false, first_name: "tester" },
      data,
      message: {
        message_id: 9,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
      },
    },
  };
}

function callbackMessageUpdate(
  data: string,
  message: Record<string, unknown>,
  fromId = 42,
): Update {
  const update = callbackUpdate(data, fromId);
  if (update.callback_query === undefined) return update;
  return {
    ...update,
    callback_query: {
      ...update.callback_query,
      message: {
        message_id: 9,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        ...message,
      },
    },
  };
}

function forwardedReplyUpdate(replyMessageId: number): Update {
  return {
    update_id: 5,
    message: {
      message_id: 11,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: 42, is_bot: false, first_name: "tester" },
      forward_origin: {
        type: "channel",
        date: 0,
        chat: { id: -1001234567890, type: "channel", title: "Сообщество" },
        message_id: 77,
      },
      reply_to_message: {
        message_id: replyMessageId,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: 1, is_bot: true, first_name: "stub" },
        text: "Пришли материал",
        // grammY's ReplyMessage intersects Message with a required `undefined`
        // property, which is uninhabitable under exactOptionalPropertyTypes.
      } as never,
    },
  };
}

// Пересылка так, как её шлёт клиент: ответом на вопрос она прийти не может.
function forwardedUpdate(): Update {
  const update = forwardedReplyUpdate(0);
  const { reply_to_message: _reply, ...message } = update.message ?? {};
  return { ...update, message } as Update;
}

// Клавиатура вопроса: режим ответа и «Отмена» с его шагом.
function cancel(data: string) {
  return {
    force_reply: true,
    inline_keyboard: [[{ text: "Отмена", callback_data: data }]],
  };
}

function replyUpdate(options: {
  text: string;
  fromId: number;
  replyMessageId: number;
  replyFromId: number;
  replyText?: string | undefined;
  replyEntities?: unknown;
  // Разметка самого ответа: Telegram отдаёт её сущностями (PER-902).
  entities?: unknown;
  // Клавиатура вопроса: Telegram возвращает её в ответе, и по кнопке «Отмена»
  // бот читает шаг вопроса.
  replyMarkup?: unknown;
}): Update {
  return {
    update_id: 4,
    message: {
      message_id: 10,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: options.fromId, is_bot: false, first_name: "tester" },
      text: options.text,
      ...(options.entities === undefined
        ? {}
        : { entities: options.entities as never }),
      reply_to_message: {
        message_id: options.replyMessageId,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: {
          id: options.replyFromId,
          is_bot: options.replyFromId === 1,
          first_name: "sender",
        },
        text: options.replyText,
        entities: options.replyEntities,
        ...(options.replyMarkup === undefined
          ? {}
          : { reply_markup: options.replyMarkup }),
      } as never,
    },
  };
}

// Фотография как источник материала: подпись приходит в этом же сообщении (PER-912).
function photoReplyUpdate(options: {
  caption?: string | undefined;
  fromId: number;
  replyMessageId: number;
  replyFromId: number;
  group?: string;
  photoId?: string;
  messageId?: number;
  replyMarkup?: unknown;
}): Update {
  return {
    update_id: 6,
    message: {
      message_id: options.messageId ?? 12,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: options.fromId, is_bot: false, first_name: "tester" },
      photo: [
        { file_id: "small", file_unique_id: "small", width: 1, height: 1 },
        {
          file_id: options.photoId ?? "large",
          file_unique_id: options.photoId ?? "large",
          width: 2,
          height: 2,
        },
      ],
      ...(options.group === undefined ? {} : { media_group_id: options.group }),
      ...(options.caption === undefined ? {} : { caption: options.caption }),
      reply_to_message: {
        message_id: options.replyMessageId,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: {
          id: options.replyFromId,
          is_bot: options.replyFromId === 1,
          first_name: "sender",
        },
        text: "Пришли материал",
        ...(options.replyMarkup === undefined
          ? {}
          : { reply_markup: options.replyMarkup }),
      } as never,
    },
  };
}

// Документ и пересланное медиа с подписью — те же источники материала (PER-912).
function documentReplyUpdate(options: {
  caption: string;
  replyMessageId: number;
}): Update {
  return {
    update_id: 7,
    message: {
      message_id: 14,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: 42, is_bot: false, first_name: "tester" },
      document: { file_id: "paper", file_unique_id: "paper" },
      caption: options.caption,
      reply_to_message: {
        message_id: options.replyMessageId,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: 1, is_bot: true, first_name: "stub" },
        text: "Пришли материал",
      } as never,
    },
  };
}

function forwardedPhotoReplyUpdate(options: {
  caption: string;
  replyMessageId: number;
}): Update {
  return {
    update_id: 8,
    message: {
      message_id: 15,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: 42, is_bot: false, first_name: "tester" },
      photo: [{ file_id: "post", file_unique_id: "post", width: 1, height: 1 }],
      media_group_id: "forwarded-channel-album",
      caption: options.caption,
      forward_origin: {
        type: "channel",
        date: 0,
        chat: { id: -1001234567890, type: "channel", title: "Сообщество" },
        message_id: 77,
      },
      reply_to_message: {
        message_id: options.replyMessageId,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: 1, is_bot: true, first_name: "stub" },
        text: "Пришли материал",
      } as never,
    },
  };
}

function publishedMeetup() {
  return {
    id: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
    title: "Настолки",
    description: "Берём свои игры",
    venue: "Циферблат",
    lifecycle: "planned" as const,
    visibility: "visible" as const,
    author: "0192f0a0-0000-7000-8000-00000000a001",
    organizers: [],
    version: 1,
    materials: [],
  };
}

function draftMeetup() {
  return {
    ...publishedMeetup(),
    title: "",
    description: "",
    venue: "",
    visibility: "hidden" as const,
  };
}

const resolvedId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd";

// Права участника — по умолчанию у любого незаблокированного: роль нужна
// только «Управлению» до PER-534, а пускает право. Право заводить сходки идёт
// с кругом участника (ADR-076, п. 1). Гостю и постороннему тест передаёт права
// явно.
const MEMBER_RIGHTS: readonly AccessRight[] = [
  "access-hub",
  "place-bids",
  "organize-meetups",
];
// Участник с набором `admin` (RFC-016): права круга и набора, как их отдаёт
// Identity, и «Управление» бот показывает по ним.
const ADMIN_RIGHTS: readonly AccessRight[] = [
  "access-hub",
  "place-bids",
  "organize-meetups",
  "manage-members",
  "admit-bidders",
  "manage-meetups",
];

// Кого тест разрешает: участника, участника с набором `admin`, гостя или
// человека без круга. Права по умолчанию — те, что Identity вывел бы для него.
type Holder = "member" | "admin" | "guest" | "none";

function resolvedIdentity(
  holder: Holder = "member",
  blocked = false,
  rights: readonly AccessRight[] = blocked
    ? []
    : holder === "admin"
      ? ADMIN_RIGHTS
      : holder === "member"
        ? MEMBER_RIGHTS
        : [],
): IdentityResolver {
  return {
    resolve: async () => ({
      kind: "resolved",
      identityId: resolvedId,
      rights,
      blocked,
    }),
  };
}

// Telegram возвращает в нажатии видимый текст сообщения, а не его разметку:
// так тест отдаёт боту то, что тот получил бы на самом деле.
function visible(text: string): string {
  return text
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");
}

// Номер последнего сообщения бота: фикстура отвечает на sendMessage
// идентификатором `100 + номер вызова`. Вопрос — всегда новое сообщение, и
// ответ на него адресуется этим номером.
function lastQuestionId(calls: readonly RecordedCall[]): number {
  const index = calls.findLastIndex((call) => call.method === "sendMessage");
  return 100 + index + 1;
}

function _sendMessageEntities(call: RecordedCall | undefined): unknown {
  if (call === undefined || call.method !== "sendMessage") return undefined;
  return "entities" in call.payload ? call.payload.entities : undefined;
}

// Сообщения, которые бот отправил, по порядку. Последним вызовом после ответа
// на вопрос идёт снятие его клавиатуры, поэтому «последнее сообщение» ищется
// среди отправок, а не среди всех вызовов.
function sentMessages(calls: readonly RecordedCall[]): RecordedCall[] {
  return calls.filter((call) => call.method === "sendMessage");
}

function sendMessageText(call: RecordedCall | undefined): string | undefined {
  if (call === undefined || call.method !== "sendMessage") {
    return undefined;
  }
  if (!("text" in call.payload)) {
    return undefined;
  }
  const text = call.payload.text;
  return typeof text === "string" ? text : undefined;
}

// Допущенный вход открывает «Сходки» (решение владельца 10 октября 2026
// года): диспетчер с пустым списком, остальное — без соседей.
const bareDispatcher = createDispatcher();
function listing(): Dispatcher {
  return {
    execute: async (request) =>
      request.intent === "list-visible-meetups"
        ? { kind: "meetup-list", meetups: [] }
        : bareDispatcher.execute(request),
  };
}
// Корневое меню (PER-592, сводка PER-970) и приветствие человека без права
// хаба (дополнение ADR-060 от 2026-10-12). Пустой список и отсутствие событий
// дают тихое состояние меню.
const menuText =
  "<b>Меню</b>\n\nБлижайших сходок и активных событий сейчас нет.\n\nРазделы бота — ниже и в кнопке меню рядом с полем ввода.";
const welcomeText = screenText(
  hubWelcome.title,
  ...hubWelcome.paragraphs.map(escapeHtml),
);

// Подписи кнопок экрана подряд, без рядов.
function buttonLabels(call: RecordedCall | undefined): string[] {
  const markup = (
    call?.payload as
      | { reply_markup?: { inline_keyboard?: { text: string }[][] } }
      | undefined
  )?.reply_markup;
  return (markup?.inline_keyboard ?? []).flat().map((button) => button.text);
}

function buttonData(
  call: RecordedCall | undefined,
  label: string,
): string | undefined {
  const markup = (
    call?.payload as
      | {
          reply_markup?: {
            inline_keyboard?: { text: string; callback_data?: string }[][];
          };
        }
      | undefined
  )?.reply_markup;
  return (markup?.inline_keyboard ?? [])
    .flat()
    .find((button) => button.text === label)?.callback_data;
}

// Подсказка на сообщение, которое бот не читает (PER-592).
const strayText = (() => {
  const hint = strayHintText(false);
  return `<b>${hint.lead}</b> ${escapeHtml(hint.rest)}`;
})();
const strayAnswerText = (() => {
  const hint = strayHintText(true);
  return `<b>${hint.lead}</b> ${escapeHtml(hint.rest)}`;
})();

// Участник держит право заводить сходки (ADR-076, п. 1), и пустые «Сходки»
// зовут его создать первую.
const emptyMeetupsText =
  "<b>Сходки</b>\n\nПока ни одной запланированной сходки нет.\n\nНовую создаёт кнопка «✨ Создать»: сначала это черновик, участники увидят сходку после публикации.";
// Ряд действий «Сходок» (PER-900, PER-907, PER-957): «✨ Создать» несёт id
// будущей сходки, рождённый при отрисовке, и стоит одним рядом с «🗂 Архив»
// первым рядом, над списком.
const meetupActionsRow = [
  {
    text: "✨ Создать",
    callback_data: expect.stringMatching(/^v1:manage:new:[\w-]{22}:s$/),
  },
  { text: "🗂 Архив", callback_data: "v1:nav:archive" },
];

function expectBoundary(
  record: LogRecord | undefined,
  expected: {
    level: LogRecord["level"];
    result: "ok" | "error";
    error_category?: string;
    operation?: "message" | "callback_query";
    use_case?: string;
  },
): void {
  expect(record).toBeDefined();
  if (record === undefined) {
    return;
  }
  expect(record.level).toBe(expected.level);
  expect(record.fields.operation).toBe(expected.operation ?? "message");
  expect(record.fields.result).toBe(expected.result);
  expect(typeof record.fields.request_id).toBe("string");
  expect(record.fields.request_id).not.toBe("");
  expect(typeof record.fields.duration_us).toBe("number");
  if (expected.use_case !== undefined) {
    expect(record.fields.use_case).toBe(expected.use_case);
  }
  if (expected.result === "error") {
    expect(record.fields.error_category).toBe(expected.error_category);
    expect(typeof record.fields.error).toBe("string");
    expect(record.fields.error).not.toBe("");
  } else {
    expect(record.fields.error_category).toBeUndefined();
    expect(record.fields.error).toBeUndefined();
  }
}

function refusedIdentity(): IdentityResolver {
  return createIdentityResolver({
    resolveIdentity: () =>
      Promise.reject(
        new ConnectError(
          "telegram_user_id must be positive",
          Code.InvalidArgument,
        ),
      ),
  });
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("presentation adapter", () => {
  it("renders materials in collection order and gives files an open action", async () => {
    const meetup = {
      ...publishedMeetup(),
      materials: [
        {
          id: "0199c0de-0000-7000-8000-000000000001",
          title: "Опрос: кто идёт",
          source: {
            kind: "message-link" as const,
            url: "https://t.me/c/1234567890/77",
          },
        },
        {
          id: "0199c0de-0000-7000-8000-000000000002",
          title: "Афиша",
          source: {
            kind: "file" as const,
            fileId: "bot-file-id",
            fileKind: "document" as const,
          },
        },
      ],
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));

    const rich = calls.find((call) => call.method === "editMessageText");
    const serialized = JSON.stringify(rich?.payload);
    expect(serialized).toContain(
      '1. <a href=\\"https://t.me/c/1234567890/77\\">Опрос: кто идёт</a>',
    );
    expect(serialized).toContain("2. Афиша (файл)");
    expect(serialized.indexOf("Опрос: кто идёт")).toBeLessThan(
      serialized.indexOf("Афиша"),
    );
    // Кнопок файлов на карточке нет: файл открывается из «Материалов».
    expect(serialized).not.toContain("v1:mm:file:");
    expect(serialized).toContain("v1:mm:list:AZLzpLXGfY6fChssPU5fYA");
  });

  describe("card posters", () => {
    const poster = (index: number) => ({
      id: `0199c0de-0000-7000-8000-00000000000${index}`,
      title: `Афиша ${index}`,
      source: {
        kind: "file" as const,
        fileId: `photo-${index}`,
        fileKind: "photo" as const,
      },
    });
    const cardWith = (materials: ReturnType<typeof poster>[]) =>
      vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup: { ...publishedMeetup(), materials },
      });
    const view = "v1:view:AZLzpLXGfY6fChssPU5fYA";

    it("edits the pressed message into a rich card with the photos as media", async () => {
      const { bot, calls } = createHarness(resolvedIdentity(), {
        execute: cardWith([poster(1), poster(2)]),
      });
      await bot.init();

      await bot.handleUpdate(callbackUpdate(view));

      const edit = calls.find((call) => call.method === "editMessageText");
      expect(edit?.payload).toMatchObject({
        rich_message: {
          media: [
            { id: "p1", media: { type: "photo", media: "photo-1" } },
            { id: "p2", media: { type: "photo", media: "photo-2" } },
          ],
        },
      });
      expect(JSON.stringify(edit?.payload)).toContain("tg-slideshow");
      expect(calls.map((call) => call.method)).not.toContain("sendPhoto");
    });

    it("sends the plain card without media", async () => {
      const { bot, calls } = createHarness(
        resolvedIdentity(),
        { execute: cardWith([poster(1), poster(2)]) },
        [],
        undefined,
        "plain",
      );
      await bot.init();

      await bot.handleUpdate(callbackUpdate(view));

      const shown = JSON.stringify(calls.at(-1)?.payload);
      expect(shown).not.toContain("tg://photo");
      expect(shown).not.toContain("rich_message");
      // В обычной карточке постеров нет: фото помечено «(фото)», а не
      // «(файл)» (PER-594).
      expect(shown).toContain("1. Афиша 1 (фото)\\n2. Афиша 2 (фото)");
      expect(shown).not.toContain("(файл)");
    });

    // Пометка «(файл)» остаётся у документа, фото без постера — «(фото)»
    // (PER-594).
    it("marks a document as a file and a photo without a poster as a photo", async () => {
      const document = {
        id: "0199c0de-0000-7000-8000-000000000009",
        title: "Регламент",
        source: {
          kind: "file" as const,
          fileId: "doc-9",
          fileKind: "document" as const,
        },
      };
      const { bot, calls } = createHarness(
        resolvedIdentity(),
        {
          execute: vi.fn<Dispatcher["execute"]>().mockResolvedValue({
            kind: "meetup-card",
            meetup: { ...publishedMeetup(), materials: [poster(1), document] },
          }),
        },
        [],
        undefined,
        "plain",
      );
      await bot.init();

      await bot.handleUpdate(callbackUpdate(view));

      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        "📎 Материалы:\\n1. Афиша 1 (фото)\\n2. Регламент (файл)",
      );
    });

    it("falls back to the card without posters when Telegram rejects the photos", async () => {
      const { bot, calls, records } = createHarness(resolvedIdentity(), {
        execute: cardWith([poster(1), poster(2)]),
      });
      bot.api.config.use((prev, method, payload, signal) =>
        JSON.stringify(payload).includes("tg://photo")
          ? Promise.reject(
              new GrammyError(
                "rejected",
                {
                  ok: false,
                  error_code: 400,
                  description: "Bad Request: wrong file identifier",
                },
                method,
                payload,
              ),
            )
          : prev(method, payload, signal),
      );
      await bot.init();

      await bot.handleUpdate(callbackUpdate(view));

      const last = calls.at(-1);
      expect(last?.method).toBe("sendRichMessage");
      expect(JSON.stringify(last?.payload)).not.toContain("tg://photo");
      expect(JSON.stringify(last?.payload)).toContain(
        "1. Афиша 1 (фото)<br>2. Афиша 2 (фото)",
      );
      // Деградация видна оператору: причина едет в запись границы.
      expect(JSON.stringify(records)).toContain(
        "Bad Request: wrong file identifier",
      );
    });

    it("does not resend the card when the failure is not about the photos", async () => {
      const { bot, calls } = createHarness(resolvedIdentity(), {
        execute: cardWith([poster(1), poster(2)]),
      });
      bot.api.config.use((prev, method, payload, signal) =>
        JSON.stringify(payload).includes("tg://photo")
          ? Promise.reject(new Error("socket hang up"))
          : prev(method, payload, signal),
      );
      await bot.init();

      await bot.handleUpdate(callbackUpdate(view));

      expect(
        calls.filter(
          (call) =>
            call.method === "sendRichMessage" &&
            !JSON.stringify(call.payload).includes("tg://photo"),
        ),
      ).toEqual([]);
    });

    it("opens a stored photo as a photo", async () => {
      const meetup = { ...publishedMeetup(), materials: [poster(1)] };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(
          `v1:mm:file:AZLzpLXGfY6fChssPU5fYA:${uuidToToken(meetup.materials[0]?.id ?? "")}`,
        ),
      );

      const methods = calls.map((call) => call.method);
      expect(methods).toContain("sendPhoto");
      expect(methods).not.toContain("sendDocument");
    });

    // Под файлом материала — одна кнопка «‹ Материалы» (PER-644): список
    // остаётся выше в чате. Нажатие под файлом снимает с него кнопку и
    // присылает «Материалы» новым сообщением.
    it("puts one way back to the materials under a material file", async () => {
      const meetup = { ...publishedMeetup(), materials: [poster(1)] };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      const materials = "v1:mm:list:AZLzpLXGfY6fChssPU5fYA";

      await bot.handleUpdate(
        callbackUpdate(
          `v1:mm:file:AZLzpLXGfY6fChssPU5fYA:${uuidToToken(meetup.materials[0]?.id ?? "")}`,
        ),
      );
      const file = calls.find((call) => call.method === "sendPhoto");
      expect(file?.payload).toMatchObject({
        reply_markup: {
          inline_keyboard: [
            [{ text: "‹ Материалы", callback_data: materials }],
          ],
        },
      });

      await bot.handleUpdate(
        callbackMessageUpdate(materials, { photo: [{ file_id: "photo-1" }] }),
      );
      const methods = calls.map((call) => call.method);
      expect(methods).toContain("editMessageReplyMarkup");
      expect(calls.at(-1)?.method).toBe("sendMessage");
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        "<b>Материалы</b>",
      );
    });
  });

  // Материалы черновика (PER-913): тот же экран, что с карточки, но возврат
  // «‹ Черновик», а вход — домен `md`. Вход живёт в `callback_data`, поэтому
  // переживает рестарт процесса.
  describe("draft materials", () => {
    const draft = (): MeetupSnapshot => ({
      ...draftMeetup(),
      title: "Настолки",
      description: "Берём свои игры",
      venue: "Циферблат",
    });
    const attached = (title: string) => ({
      id: "0199c0de-0000-7000-8000-00000000aa01",
      title,
      source: {
        kind: "file" as const,
        fileId: "photo-1",
        fileKind: "photo" as const,
      },
    });

    it("opens the materials from the draft and returns to it", async () => {
      const meetup = { ...draft(), materials: [attached("Афиша")] };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:md:list:${uuidToToken(meetup.id)}`),
      );

      const shown = calls.at(-1);
      expect(shown?.method).toBe("editMessageText");
      const payload = JSON.stringify(shown?.payload);
      expect(payload).toContain('"text":"‹ Черновик"');
      expect(payload).toContain(`v1:manage:draft:${uuidToToken(meetup.id)}`);
      expect(payload).toContain("v1:md:add:");
    });

    it("leads back to the draft with the counted materials after attaching", async () => {
      let meetup = draft();
      const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
        if (request.intent === "view-meetup") {
          return { kind: "meetup-card", meetup };
        }
        if (request.intent === "attach-material") {
          meetup = { ...meetup, materials: [request.material] };
          return { kind: "material-attached", meetup };
        }
        return { kind: "rejected", reason: "unexpected" };
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();
      const token = uuidToToken(meetup.id);

      await bot.handleUpdate(callbackUpdate(`v1:md:add:${token}`));
      await bot.handleUpdate(forwardedReplyUpdate(lastQuestionId(calls)));
      await bot.handleUpdate(
        replyUpdate({
          text: "Афиша",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      const confirmation = calls.at(-1);
      if (
        confirmation?.method !== "sendMessage" ||
        !("text" in confirmation.payload) ||
        !("reply_markup" in confirmation.payload)
      ) {
        throw new Error("подтверждение прикрепления не пришло");
      }
      const confirmData = JSON.stringify(
        confirmation.payload.reply_markup,
      ).match(/v1:md:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/)?.[0];
      expect(confirmData).toBeDefined();
      if (confirmData === undefined) return;
      expect(Buffer.byteLength(confirmData)).toBeLessThanOrEqual(64);

      await bot.handleUpdate(
        callbackMessageUpdate(confirmData, {
          text: visible(String(confirmation.payload.text)),
          reply_markup: confirmation.payload.reply_markup,
        }),
      );

      const materials = calls.findLast((call) =>
        JSON.stringify(call.payload ?? "").includes('"text":"‹ Черновик"'),
      );
      expect(materials).toBeDefined();

      await bot.handleUpdate(callbackUpdate(`v1:manage:draft:${token}`));
      const back = calls.findLast((call) =>
        JSON.stringify(call.payload ?? "").includes("📎 Материалы (1)"),
      );
      expect(back).toBeDefined();
      expect(JSON.stringify(back?.payload)).toContain(
        `v1:manage:draft:${token}`,
      );
    });

    it("refuses a forged draft action without the right", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup: publishedMeetup(),
      });
      const { bot, calls } = createHarness(resolvedIdentity("member"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:md:add:AZLzpLXGfY6fChssPU5fYA"),
      );

      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: refusalText("Это действие доступно организатору сходки."),
        },
      });
    });

    it("names the card as the way back from a stale draft entry", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup: publishedMeetup(),
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:md:list:AZLzpLXGfY6fChssPU5fYA"),
      );

      const payload = JSON.stringify(calls.at(-1)?.payload);
      expect(payload).toContain('"text":"‹ Сходка"');
      expect(payload).not.toContain('"text":"‹ Черновик"');
    });

    it("names the card as the way back from a cancelled draft", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup: {
          ...draftMeetup(),
          lifecycle: "cancelled" as const,
          title: "Отменённая",
        },
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:md:list:AZLzpLXGfY6fChssPU5fYA"),
      );

      const payload = JSON.stringify(calls.at(-1)?.payload);
      expect(payload).toContain('"text":"‹ Сходка"');
    });
  });

  it("paginates a long material collection for every meetup viewer", async () => {
    const materials = Array.from({ length: 25 }, (_, index) => ({
      id: `0199c0de-0000-7000-8000-${(index + 1).toString(16).padStart(12, "0")}`,
      title: `Материал ${index + 1} ${"подробности ".repeat(12)}`,
      source: {
        kind: "message-link" as const,
        url: `https://t.me/community/${index + 1}`,
      },
    }));
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), materials },
    });
    const { bot, calls } = createHarness(resolvedIdentity("member"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));

    const card = calls.find((call) => call.method === "editMessageText");
    const cardPayload = JSON.stringify(card?.payload);
    expect(cardPayload.length).toBeLessThan(4_096);
    expect(cardPayload).toContain("…и ещё 5");
    expect(cardPayload).toContain("v1:mm:list:");

    await bot.handleUpdate(callbackUpdate("v1:mm:list:AZLzpLXGfY6fChssPU5fYA"));

    const page = calls
      .filter((call) => call.method === "editMessageText")
      .at(-1);
    expect(page).toMatchObject({
      payload: {
        text: expect.stringContaining(
          "<b>Материалы · 1 из 4</b>\n<i>Настолки</i>",
        ),
      },
    });
    expect(JSON.stringify(page?.payload)).toContain(
      "v1:mm:list:AZLzpLXGfY6fChssPU5fYA:1",
    );
  });

  // Участник вне состава сходку читает, но не ведёт (ADR-076, п. 4): отказ
  // решается по снимку, который Meetups ему отдал.
  it("does not open material attachment for a member outside the roster", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: publishedMeetup(),
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("member"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));

    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText("Это действие доступно организатору сходки."),
      },
    });
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "authorization",
      use_case: "update_meetup",
    });
  });

  it("attaches a forwarded message only after title and confirmation", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup") {
        return { kind: "meetup-card", meetup };
      }
      if (request.intent === "attach-material") {
        return {
          kind: "material-attached",
          meetup: { ...meetup, materials: [request.material] },
        };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(forwardedReplyUpdate(lastQuestionId(calls)));
    await bot.handleUpdate(
      replyUpdate({
        text: "Опрос: кто идёт",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "attach-material",
      ),
    ).toBe(false);
    const confirmation = calls.at(-1);
    expect(confirmation?.method).toBe("sendMessage");
    if (
      confirmation?.method !== "sendMessage" ||
      !("reply_markup" in confirmation.payload) ||
      !("text" in confirmation.payload)
    )
      return;
    const keyboard = confirmation.payload.reply_markup;
    const callbackData = JSON.stringify(keyboard).match(
      /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    expect(callbackData).toBeDefined();
    if (callbackData === undefined) return;
    // Версия — та карточка, с которой начато прикрепление, а не чтение при
    // подтверждении.
    expect(callbackData.endsWith(`:${meetup.version}`)).toBe(true);
    await bot.handleUpdate(
      callbackMessageUpdate(callbackData, {
        text: visible(String(confirmation.payload.text)),
        reply_markup: keyboard,
      }),
    );

    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "attach-material",
        meetupId: meetup.id,
        expectedVersion: meetup.version,
        material: expect.objectContaining({
          title: "Опрос: кто идёт",
          source: {
            kind: "message-link",
            url: "https://t.me/c/1234567890/77",
          },
        }),
      }),
    );
  });

  it("takes a photo caption as the title and skips the title question", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup") {
        return { kind: "meetup-card", meetup };
      }
      if (request.intent === "attach-material") {
        return {
          kind: "material-attached",
          meetup: { ...meetup, materials: [request.material] },
        };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(
      photoReplyUpdate({
        caption: "Афиша",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(
      sentMessages(calls).some((call) =>
        sendMessageText(call)?.includes("Как назвать материал"),
      ),
    ).toBe(false);
    const confirmation = calls.at(-1);
    expect(confirmation?.method).toBe("sendPhoto");
    if (
      confirmation?.method !== "sendPhoto" ||
      !("reply_markup" in confirmation.payload) ||
      !("caption" in confirmation.payload)
    )
      return;
    expect(String(confirmation.payload.caption)).toContain("Название: Афиша");
    const callbackData = JSON.stringify(
      confirmation.payload.reply_markup,
    ).match(/v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/)?.[0];
    expect(callbackData).toBeDefined();
    if (callbackData === undefined) return;
    await bot.handleUpdate(
      callbackMessageUpdate(callbackData, {
        photo: [{ file_id: "large", file_unique_id: "large" }],
        caption: visible(String(confirmation.payload.caption)),
        reply_markup: confirmation.payload.reply_markup,
      }),
    );
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "attach-material",
        material: expect.objectContaining({
          title: "Афиша",
          source: {
            kind: "file",
            fileId: "large",
            fileKind: "photo",
          },
        }),
      }),
    );
  });

  it.each([
    ["документа", documentReplyUpdate],
    ["пересланной фотографии", forwardedPhotoReplyUpdate],
  ])("takes the caption of %s as the title", async (_label, updateOf) => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(
      updateOf({
        caption: "Афиша",
        replyMessageId: lastQuestionId(calls),
      }),
    );

    expect(
      sentMessages(calls).some((call) =>
        sendMessageText(call)?.includes("Как назвать материал"),
      ),
    ).toBe(false);
    const confirmation = calls.at(-1);
    const label =
      confirmation?.method === "sendDocument" &&
      "caption" in confirmation.payload
        ? String(confirmation.payload.caption)
        : sendMessageText(confirmation);
    expect(label).toContain("Название: Афиша");
  });

  it.each([undefined, "я".repeat(250)])(
    "confirms a photo without asking for a title",
    async (caption) => {
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup: publishedMeetup() }
          : { kind: "rejected", reason: "unexpected" },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      await bot.handleUpdate(
        photoReplyUpdate({
          caption,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      const confirmation = calls.findLast(
        (call) => call.method === "sendPhoto",
      );
      expect(confirmation?.payload).toMatchObject({
        caption: expect.stringContaining(
          caption === undefined ? "Фото 1" : "я".repeat(200),
        ),
      });
      expect(
        sentMessages(calls).some((call) =>
          sendMessageText(call)?.includes("Как назвать материал"),
        ),
      ).toBe(false);
    },
  );

  it("continues photo numbering from materials already attached", async () => {
    const meetup: MeetupSnapshot = {
      ...publishedMeetup(),
      materials: [
        {
          id: "previous",
          title: "Фото 1",
          source: { kind: "file", fileId: "previous", fileKind: "photo" },
        },
      ],
    };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? {
            kind: "meetup-card",
            meetup,
            viewer: { manages: true, administrator: true },
          }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(
      photoReplyUpdate({
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    expect(
      calls.findLast((call) => call.method === "sendPhoto")?.payload,
    ).toMatchObject({ caption: expect.stringContaining("Фото 2") });
  });

  it("confirms an album once and attaches each photo with its title", async () => {
    let meetup: MeetupSnapshot = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup")
        return {
          kind: "meetup-card",
          meetup,
          viewer: { manages: true, administrator: true },
        };
      if (request.intent === "attach-material") {
        meetup = {
          ...meetup,
          version: meetup.version + 1,
          materials: [...meetup.materials, request.material],
        };
        return { kind: "material-attached", meetup };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    const questionId = lastQuestionId(calls);
    for (const [index, photoId] of ["one", "two", "three"].entries()) {
      await bot.handleUpdate(
        photoReplyUpdate({
          fromId: 42,
          replyMessageId: questionId,
          replyFromId: 1,
          group: "group",
          photoId,
          messageId: 12 + index,
          ...(index === 0 ? { caption: "Афиша" } : {}),
        }),
      );
    }
    await vi.waitFor(
      () =>
        expect(
          sentMessages(calls).some((call) =>
            sendMessageText(call)?.includes("Прикрепить альбом?"),
          ),
        ).toBe(true),
      { timeout: 5000 },
    );
    const confirmation = sentMessages(calls).findLast((call) =>
      sendMessageText(call)?.includes("Прикрепить альбом?"),
    );
    if (
      confirmation === undefined ||
      !("reply_markup" in confirmation.payload) ||
      !("text" in confirmation.payload)
    )
      throw new Error("album confirmation missing");
    const keyboard = confirmation.payload.reply_markup;
    const callback = JSON.stringify(keyboard).match(
      /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    if (callback === undefined) throw new Error("album callback missing");
    expect(String(confirmation.payload.text)).toContain(
      "<pre>Афиша (1)\nАфиша (2)\nАфиша (3)</pre>",
    );
    expect(meetup.materials).toHaveLength(0);
    await bot.handleUpdate(
      callbackMessageUpdate(callback, {
        text: visible(String(confirmation.payload.text)),
        reply_markup: keyboard,
      }),
    );
    expect(meetup.materials.map((material) => material.title)).toEqual([
      "Афиша (1)",
      "Афиша (2)",
      "Афиша (3)",
    ]);
  });

  it("renames a single photo before confirmation and supports retry on empty input", async () => {
    let meetup: MeetupSnapshot = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup") {
        return {
          kind: "meetup-card",
          meetup,
          viewer: { manages: true, administrator: true },
        };
      }
      if (request.intent === "attach-material") {
        meetup = {
          ...meetup,
          version: meetup.version + 1,
          materials: [...meetup.materials, request.material],
        };
        return { kind: "material-attached", meetup };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    const questionId = lastQuestionId(calls);
    await bot.handleUpdate(
      photoReplyUpdate({
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
        photoId: "single-1",
        messageId: 20,
      }),
    );
    const confirmCall = calls.findLast((call) => call.method === "sendPhoto");
    expect(confirmCall?.payload).toMatchObject({
      caption: expect.stringContaining("Название: Фото 1"),
    });
    const confirmMarkup = (
      confirmCall?.payload as { reply_markup?: unknown; caption?: string }
    )?.reply_markup;
    const renameData = JSON.stringify(confirmMarkup).match(
      /v1:mm:rn:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    expect(renameData).toBeDefined();
    expect(JSON.stringify(confirmMarkup)).toContain("Изменить название");

    await bot.handleUpdate(
      callbackMessageUpdate(renameData ?? "", {
        caption: visible(
          String((confirmCall?.payload as { caption?: string })?.caption ?? ""),
        ),
        photo: [{ file_id: "single-1" }],
        reply_markup: confirmMarkup,
      }),
    );
    const renameQ1 = lastQuestionId(calls);
    // Пустой ввод даёт отказ с «Ввести заново» и «‹ Материалы».
    await bot.handleUpdate(
      replyUpdate({
        text: "   ",
        fromId: 42,
        replyMessageId: renameQ1,
        replyFromId: 1,
      }),
    );
    const refusalCall = sentMessages(calls).at(-1);
    expect(JSON.stringify(refusalCall?.payload)).toContain("Ввести заново");
    expect(JSON.stringify(refusalCall?.payload)).toContain("‹ Материалы");
    const retryData = JSON.stringify(refusalCall?.payload).match(
      /v1:mm:rn:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    expect(retryData).toBe(renameData);

    await bot.handleUpdate(callbackUpdate(retryData ?? ""));
    const renameQ2 = lastQuestionId(calls);
    await bot.handleUpdate(
      replyUpdate({
        text: "Схема проезда",
        fromId: 42,
        replyMessageId: renameQ2,
        replyFromId: 1,
      }),
    );
    const updatedCall = calls.findLast((call) => call.method === "sendPhoto");
    expect(updatedCall?.payload).toMatchObject({
      caption: expect.stringContaining("Название: Схема проезда"),
    });
    const updatedMarkup = (
      updatedCall?.payload as { reply_markup?: unknown; caption?: string }
    )?.reply_markup;
    const yesData = JSON.stringify(updatedMarkup).match(
      /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    await bot.handleUpdate(
      callbackMessageUpdate(yesData ?? "", {
        caption: visible(
          String((updatedCall?.payload as { caption?: string })?.caption ?? ""),
        ),
        photo: [{ file_id: "single-1" }],
        reply_markup: updatedMarkup,
      }),
    );
    expect(meetup.materials.map((m) => m.title)).toEqual(["Схема проезда"]);
  });

  it("renames an album before confirmation with 1-line base, N lines, and rejects wrong line count", async () => {
    let meetup: MeetupSnapshot = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup") {
        return {
          kind: "meetup-card",
          meetup,
          viewer: { manages: true, administrator: true },
        };
      }
      if (request.intent === "attach-material") {
        meetup = {
          ...meetup,
          version: meetup.version + 1,
          materials: [...meetup.materials, request.material],
        };
        return { kind: "material-attached", meetup };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    let rights: readonly AccessRight[] = ADMIN_RIGHTS;
    const { bot, calls } = createHarness(
      {
        resolve: async () => ({
          kind: "resolved" as const,
          identityId: resolvedId,
          rights,
          blocked: false,
        }),
      },
      { execute },
    );
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:md:add:AZLzpLXGfY6fChssPU5fYA"));
    const questionId = lastQuestionId(calls);
    for (const [index, photoId] of ["a1", "a2", "a3"].entries()) {
      await bot.handleUpdate(
        photoReplyUpdate({
          fromId: 42,
          replyMessageId: questionId,
          replyFromId: 1,
          group: "rename-album",
          photoId,
          messageId: 30 + index,
        }),
      );
    }
    await vi.waitFor(
      () =>
        expect(
          sentMessages(calls).some((call) =>
            sendMessageText(call)?.includes("Прикрепить альбом?"),
          ),
        ).toBe(true),
      { timeout: 5000 },
    );
    const firstConfirm = sentMessages(calls).findLast((call) =>
      sendMessageText(call)?.includes("Прикрепить альбом?"),
    );
    expect(sendMessageText(firstConfirm)).toContain(
      "<pre>Фото 1\nФото 2\nФото 3</pre>",
    );
    const renameData = JSON.stringify(firstConfirm?.payload).match(
      /v1:md:rn:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    expect(renameData).toBeDefined();

    // 1. Неверное число строк -> отказ с «Ввести заново» и возврат к
    // подтверждению этого же альбома (`ac`), а не сброс в «Материалы»
    // (PER-954).
    await bot.handleUpdate(callbackUpdate(renameData ?? ""));
    await bot.handleUpdate(
      replyUpdate({
        text: "Только раз\nТолько два",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    const badCount = sentMessages(calls).at(-1);
    expect(sendMessageText(badCount)).toContain("ровно 3");
    const badCountPayload = JSON.stringify(badCount?.payload);
    expect(badCountPayload).toContain("Ввести заново");
    expect(badCountPayload).toContain("‹ Альбом");
    expect(badCountPayload).toContain(renameData);
    expect(badCountPayload).not.toContain("v1:md:list:");
    const albumConfirmData = badCountPayload.match(
      /v1:md:ac:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    expect(albumConfirmData).toBeDefined();
    // Право вести сходку отозвали до нажатия «‹ Альбом» — отказ до показа
    // подтверждения, с возвратом в «‹ Материалы».
    rights = ["access-hub", "place-bids"];
    await bot.handleUpdate(callbackUpdate(albumConfirmData ?? ""));
    const forbiddenPayload = JSON.stringify(calls.at(-1)?.payload);
    expect(forbiddenPayload).toContain(
      "Это действие доступно организатору сходки.",
    );
    expect(forbiddenPayload).toContain("v1:md:list:AZLzpLXGfY6fChssPU5fYA");
    expect(forbiddenPayload).not.toContain("Прикрепить альбом?");
    rights = ADMIN_RIGHTS;
    await bot.handleUpdate(callbackUpdate(albumConfirmData ?? ""));
    const restored = calls.at(-1);
    expect(restored?.method).toBe("editMessageText");
    const restoredPayload = restored?.payload as {
      text?: string;
      reply_markup?: unknown;
    };
    expect(restoredPayload.text).toContain("Прикрепить альбом?");
    expect(restoredPayload.text).toContain("<pre>Фото 1\nФото 2\nФото 3</pre>");
    expect(JSON.stringify(restoredPayload.reply_markup)).toContain("v1:md:ca:");
    expect(JSON.stringify(restoredPayload.reply_markup)).toContain(
      "Изменить названия",
    );

    // 2. Одна строка -> общая основа `S (1)`, `S (2)`, `S (3)`.
    await bot.handleUpdate(callbackUpdate(renameData ?? ""));
    await bot.handleUpdate(
      replyUpdate({
        text: "Зал",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    const baseConfirm = sentMessages(calls).findLast((call) =>
      sendMessageText(call)?.includes("Прикрепить альбом?"),
    );
    expect(sendMessageText(baseConfirm)).toContain(
      "<pre>Зал (1)\nЗал (2)\nЗал (3)</pre>",
    );

    // 3. Ровно N строк -> индивидуальные имена по порядку и сохранение 1-в-1.
    // Кнопка правки берётся уже с обновлённого подтверждения (старый токен отозван).
    const baseRenameData = JSON.stringify(baseConfirm?.payload).match(
      /v1:md:rn:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    expect(baseRenameData).toBeDefined();
    expect(baseRenameData).not.toBe(renameData);
    await bot.handleUpdate(callbackUpdate(baseRenameData ?? ""));
    await bot.handleUpdate(
      replyUpdate({
        text: "Вход\nСцена\nБар",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    const finalConfirm = sentMessages(calls).findLast((call) =>
      sendMessageText(call)?.includes("Прикрепить альбом?"),
    );
    expect(sendMessageText(finalConfirm)).toContain(
      "<pre>Вход\nСцена\nБар</pre>",
    );
    const finalPayload = finalConfirm?.payload as {
      text: string;
      reply_markup: unknown;
    };
    const yesData = JSON.stringify(finalPayload.reply_markup).match(
      /v1:md:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    await bot.handleUpdate(
      callbackMessageUpdate(yesData ?? "", {
        text: visible(finalPayload.text),
        reply_markup: finalPayload.reply_markup,
      }),
    );
    expect(meetup.materials.map((m) => m.title)).toEqual([
      "Вход",
      "Сцена",
      "Бар",
    ]);

    // Устаревший токен альбома (альбом уже прикреплён) даёт отказ с
    // возвратом в «‹ Материалы» (PER-954).
    calls.length = 0;
    await bot.handleUpdate(callbackUpdate(albumConfirmData ?? ""));
    const stalePayload = JSON.stringify(calls.at(-1)?.payload);
    expect(stalePayload).toContain("Этот альбом устарел");
    expect(stalePayload).toContain("v1:md:list:AZLzpLXGfY6fChssPU5fYA");
  }, 15000);

  it("returns strictly to Materials of the same origin on card and draft refusals", async () => {
    const cancelledMeetup = {
      ...publishedMeetup(),
      lifecycle: "cancelled" as const,
    };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? {
            kind: "meetup-card",
            meetup: cancelledMeetup,
            viewer: { manages: true, administrator: true },
          }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    // Отсутствующий файл с карточки -> `[‹ Материалы]` домена `mm`.
    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:file:AZLzpLXGfY6fChssPU5fYA:AZLzpLXGfY6fChssPU5fYA",
      ),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"‹ Материалы","callback_data":"v1:mm:list:AZLzpLXGfY6fChssPU5fYA"',
    );

    // Отменённая сходка с черновика -> `[‹ Материалы]` домена `md`.
    await bot.handleUpdate(callbackUpdate("v1:md:add:AZLzpLXGfY6fChssPU5fYA"));
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"‹ Материалы","callback_data":"v1:md:list:AZLzpLXGfY6fChssPU5fYA"',
    );

    // Старая кнопка правки текста с карточки -> `[‹ Материалы]` домена `mm`.
    await bot.handleUpdate(
      callbackUpdate("v1:mm:et:AZLzpLXGfY6fChssPU5fYA:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"‹ Материалы","callback_data":"v1:mm:list:AZLzpLXGfY6fChssPU5fYA"',
    );
  });

  it("rejects an entire album when Identity fails on one item", async () => {
    const base = resolvedIdentity("admin");
    let resolutions = 0;
    const identity: IdentityResolver = {
      resolve: async (input, meta) => {
        resolutions += 1;
        return resolutions === 3
          ? { kind: "unavailable", cause: new Error("unavailable") }
          : base.resolve(input, meta);
      },
    };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? {
            kind: "meetup-card",
            meetup: publishedMeetup(),
            viewer: { manages: true, administrator: true },
          }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    const questionId = lastQuestionId(calls);
    for (const [index, photoId] of ["one", "two", "three"].entries()) {
      await bot.handleUpdate(
        photoReplyUpdate({
          fromId: 42,
          replyMessageId: questionId,
          replyFromId: 1,
          group: "failed",
          photoId,
          messageId: 12 + index,
        }),
      );
    }
    await new Promise((resolve) => setTimeout(resolve, 2200));
    expect(JSON.stringify(calls)).toContain("Альбом не принят целиком");
    expect(JSON.stringify(calls)).not.toContain("Прикрепить альбом?");
    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "attach-material",
      ),
    ).toBe(false);
  });

  it("invalidates a confirmation when an album item arrives late", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? {
            kind: "meetup-card",
            meetup,
            viewer: { manages: true, administrator: true },
          }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    const questionId = lastQuestionId(calls);
    await bot.handleUpdate(
      photoReplyUpdate({
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
        group: "late",
        photoId: "one",
      }),
    );
    await vi.waitFor(
      () => expect(JSON.stringify(calls)).toContain("Прикрепить альбом?"),
      { timeout: 5000 },
    );
    const confirmation = sentMessages(calls).findLast((call) =>
      sendMessageText(call)?.includes("Прикрепить альбом?"),
    );
    if (
      confirmation === undefined ||
      !("reply_markup" in confirmation.payload) ||
      !("text" in confirmation.payload)
    )
      throw new Error("album confirmation missing");
    const keyboard = confirmation.payload.reply_markup;
    const yes = JSON.stringify(keyboard).match(
      /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    if (yes === undefined) throw new Error("album button missing");
    await bot.handleUpdate(
      photoReplyUpdate({
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
        group: "late",
        photoId: "two",
        messageId: 13,
      }),
    );
    expect(JSON.stringify(calls)).toContain("пришли альбом заново целиком");
    await bot.handleUpdate(
      callbackMessageUpdate(yes, {
        text: visible(String(confirmation.payload.text)),
        reply_markup: keyboard,
      }),
    );
    expect(JSON.stringify(calls)).toContain("Этот альбом устарел");
    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "attach-material",
      ),
    ).toBe(false);
  });

  it("asks to resend an album when its question was opened before restart", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? {
            kind: "meetup-card",
            meetup: publishedMeetup(),
            viewer: { manages: true, administrator: true },
          }
        : { kind: "rejected", reason: "unexpected" },
    );
    const first = createHarness(resolvedIdentity("admin"), { execute });
    await first.bot.init();
    await first.bot.handleUpdate(
      callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
    );
    const question = first.calls.findLast(
      (call) => call.method === "sendMessage",
    );
    const markup = question?.payload as { reply_markup?: unknown } | undefined;
    const restarted = createHarness(resolvedIdentity("admin"), { execute });
    await restarted.bot.init();
    await restarted.bot.handleUpdate(
      photoReplyUpdate({
        fromId: 42,
        replyMessageId: lastQuestionId(first.calls),
        replyFromId: 1,
        group: "restart",
        replyMarkup: markup?.reply_markup,
      }),
    );
    expect(JSON.stringify(restarted.calls)).toContain(
      "Этот вопрос устарел после перезапуска",
    );
  });

  it("reads the saved result when an album write reply is lost", async () => {
    let meetup: MeetupSnapshot = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup")
        return {
          kind: "meetup-card",
          meetup,
          viewer: { manages: true, administrator: true },
        };
      if (request.intent === "attach-material") {
        meetup = {
          ...meetup,
          version: meetup.version + 1,
          materials: [...meetup.materials, request.material],
        };
        return { kind: "dependency-rejected", reason: "unavailable" };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    const questionId = lastQuestionId(calls);
    await bot.handleUpdate(
      photoReplyUpdate({
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
        group: "lost",
        photoId: "one",
      }),
    );
    await vi.waitFor(
      () => expect(JSON.stringify(calls)).toContain("Прикрепить альбом?"),
      { timeout: 5000 },
    );
    const confirmation = sentMessages(calls).findLast((call) =>
      sendMessageText(call)?.includes("Прикрепить альбом?"),
    );
    if (
      confirmation === undefined ||
      !("reply_markup" in confirmation.payload) ||
      !("text" in confirmation.payload)
    )
      throw new Error("album confirmation missing");
    const keyboard = confirmation.payload.reply_markup;
    const yes = JSON.stringify(keyboard).match(
      /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
    )?.[0];
    if (yes === undefined) throw new Error("album button missing");
    await bot.handleUpdate(
      callbackMessageUpdate(yes, {
        text: visible(String(confirmation.payload.text)),
        reply_markup: keyboard,
      }),
    );
    expect(JSON.stringify(calls)).toContain("Фото 1");
    expect(JSON.stringify(calls)).not.toContain("Прикреплено 1 из 1");
  });

  it("leaves an album untouched on no and skips already attached photos after a partial failure", async () => {
    let meetup: MeetupSnapshot = publishedMeetup();
    let failSecond = true;
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup")
        return {
          kind: "meetup-card",
          meetup,
          viewer: { manages: true, administrator: true },
        };
      if (request.intent === "attach-material") {
        if (
          request.material.source.kind === "file" &&
          request.material.source.fileId === "two" &&
          failSecond
        ) {
          failSecond = false;
          return { kind: "dependency-rejected", reason: "unavailable" };
        }
        meetup = {
          ...meetup,
          version: meetup.version + 1,
          materials: [...meetup.materials, request.material],
        };
        return { kind: "material-attached", meetup };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    async function sendAlbum(group: string) {
      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      const questionId = lastQuestionId(calls);
      const before = sentMessages(calls).length;
      for (const [index, photoId] of ["one", "two"].entries()) {
        await bot.handleUpdate(
          photoReplyUpdate({
            fromId: 42,
            replyMessageId: questionId,
            replyFromId: 1,
            group,
            photoId,
            messageId: 12 + index,
          }),
        );
      }
      await vi.waitFor(
        () =>
          expect(
            sentMessages(calls)
              .slice(before)
              .some((call) =>
                sendMessageText(call)?.includes("Прикрепить альбом?"),
              ),
          ).toBe(true),
        { timeout: 5000 },
      );
      const confirmation = sentMessages(calls)
        .slice(before)
        .findLast((call) =>
          sendMessageText(call)?.includes("Прикрепить альбом?"),
        );
      if (
        confirmation === undefined ||
        !("reply_markup" in confirmation.payload) ||
        !("text" in confirmation.payload)
      )
        throw new Error("album confirmation missing");
      const keyboard = confirmation.payload.reply_markup;
      const yes = JSON.stringify(keyboard).match(
        /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
      )?.[0];
      const no = JSON.stringify(keyboard).match(/v1:mm:no:[A-Za-z0-9_-]+/)?.[0];
      if (yes === undefined || no === undefined)
        throw new Error("album buttons missing");
      return {
        yes,
        no,
        message: {
          text: visible(String(confirmation.payload.text)),
          reply_markup: keyboard,
        },
      };
    }
    const cancelled = await sendAlbum("cancelled");
    await bot.handleUpdate(
      callbackMessageUpdate(cancelled.no, cancelled.message),
    );
    expect(meetup.materials).toHaveLength(0);
    const first = await sendAlbum("first");
    await bot.handleUpdate(callbackMessageUpdate(first.yes, first.message));
    expect(meetup.materials).toHaveLength(1);
    expect(JSON.stringify(calls)).toContain("Прикреплено 1 из 2");
    const retry = await sendAlbum("retry");
    await bot.handleUpdate(callbackMessageUpdate(retry.yes, retry.message));
    expect(meetup.materials.map((material) => material.title)).toEqual([
      "Фото 1",
      "Фото 2",
    ]);
  }, 15000);

  // Источник принимается только ответом на вопрос. Отказ — своё сообщение
  // исхода с «Ввести заново», а новый вопрос задаёт эта кнопка: фотография
  // после отказа не остаётся вне формы (прогон PER-395).
  it("refuses the source with an outcome and asks again on re-entry", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(
      replyUpdate({
        text: "document link",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const rejection = sentMessages(calls).at(-1);
    expect(rejection?.method).toBe("sendMessage");
    // Прежний вопрос снимается после того, как ушёл новый.
    expect(calls.at(-1)?.method).toBe("editMessageReplyMarkup");
    expect(JSON.stringify(rejection?.payload)).toContain(
      "Текст сам по себе не материал",
    );
    expect(JSON.stringify(rejection?.payload)).not.toContain("force_reply");
    expect(JSON.stringify(rejection?.payload)).toContain(
      '"text":"Ввести заново","callback_data":"v1:mm:add:AZLzpLXGfY6fChssPU5fYA"',
    );
    expect(JSON.stringify(rejection?.payload)).toContain(
      '"text":"‹ Материалы"',
    );

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(forwardedReplyUpdate(lastQuestionId(calls)));

    expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).toContain(
      "Как назвать материал",
    );
  });

  // Клиент Telegram не умеет переслать сообщение ответом на вопрос: пересылка
  // без ответа идёт ответом на открытый вопрос об источнике.
  it("takes a forward without reply as the material source", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(forwardedUpdate());

    expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).toContain(
      "Как назвать материал",
    );
  });

  // Подпись к пересылке клиент шлёт отдельным сообщением перед ней: набранный
  // текст без ответа вопрос не снимает, и пересылка следом его находит.
  it("keeps the source question open for a typed text without reply", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(messageUpdate("вот афиша"));
    expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).not.toContain(
      "Текст сам по себе не материал",
    );
    await bot.handleUpdate(forwardedUpdate());

    expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).toContain(
      "Как назвать материал",
    );
  });

  // Пересылка из группы чат и номер сообщения не несёт: сообщение чата
  // приходит ссылкой «Копировать ссылку» (PER-762).
  describe("message link as the material source", () => {
    function materialHarness() {
      const meetup = publishedMeetup();
      const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
        if (request.intent === "view-meetup") {
          return { kind: "meetup-card", meetup };
        }
        if (request.intent === "attach-material") {
          return {
            kind: "material-attached",
            meetup: { ...meetup, materials: [request.material] },
          };
        }
        return { kind: "rejected", reason: "unexpected" };
      });
      return {
        execute,
        ...createHarness(resolvedIdentity("admin"), { execute }),
      };
    }

    function chatForward(extra: Record<string, unknown> = {}): Update {
      return {
        update_id: 6,
        message: {
          message_id: 12,
          date: 0,
          chat: { id: 42, type: "private", first_name: "tester" },
          from: { id: 42, is_bot: false, first_name: "tester" },
          forward_origin: {
            type: "user",
            date: 0,
            sender_user: { id: 7, is_bot: false, first_name: "автор" },
          },
          text: "пост из чата",
          ...extra,
        } as never,
      };
    }

    it.each([
      [
        "https://t.me/c/1234567890/4321/77",
        "https://t.me/c/1234567890/4321/77",
      ],
      ["https://t.me/solguficky/77?single", "https://t.me/solguficky/77"],
      ["t.me/solguficky/77", "https://t.me/solguficky/77"],
    ])("attaches %s and opens it from the materials", async (typed, url) => {
      const { bot, calls, execute } = materialHarness();
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: typed,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: "Пост в чате",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      const confirmation = calls.at(-1);
      if (
        confirmation?.method !== "sendMessage" ||
        !("reply_markup" in confirmation.payload) ||
        !("text" in confirmation.payload)
      ) {
        throw new Error("no confirmation");
      }
      const keyboard = confirmation.payload.reply_markup;
      const callbackData = JSON.stringify(keyboard).match(
        /v1:mm:ca:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+:\d+/,
      )?.[0];
      await bot.handleUpdate(
        callbackMessageUpdate(callbackData ?? "", {
          text: visible(String(confirmation.payload.text)),
          reply_markup: keyboard,
        }),
      );

      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "attach-material",
          material: expect.objectContaining({
            title: "Пост в чате",
            source: { kind: "message-link", url },
          }),
        }),
      );
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(`"url":"${url}"`);
    });

    it("takes a typed link without reply as the source", async () => {
      const { bot, calls } = materialHarness();
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      await bot.handleUpdate(messageUpdate("https://t.me/solguficky/77"));

      expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).toContain(
        "Как назвать материал",
      );
    });

    it.each([
      ["https://example.com/solguficky/77", "Текст сам по себе не материал"],
      ["https://t.me/solguficky", "Текст сам по себе не материал"],
      // Фраза со ссылкой — не текст без ссылки (PER-793).
      [
        "посмотри t.me/solguficky/77",
        "Ссылку на сообщение пришли отдельно, без другого текста",
      ],
    ])("refuses %s without a material", async (typed, refusal) => {
      const { bot, calls, execute, records } = materialHarness();
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: typed,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      const rejection = JSON.stringify(sentMessages(calls).at(-1)?.payload);
      expect(rejection).toContain(refusal);
      // Пересылку из чата бот не принимает и не предлагает (PER-793).
      expect(rejection).not.toContain("из канала или чата");
      expect(
        execute.mock.calls.some(
          ([request]) => request.intent === "attach-material",
        ),
      ).toBe(false);
      const rejected = records.find(
        (record) => record.message === "material source rejected",
      );
      expect(rejected?.fields.message_kind).toBe("text");
    });

    it("refuses a forward from a group with the copy-link hint", async () => {
      const { bot, calls, records } = materialHarness();
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      await bot.handleUpdate(chatForward());

      const rejection = JSON.stringify(sentMessages(calls).at(-1)?.payload);
      expect(rejection).toContain("из пересылки ссылку не собрать");
      expect(rejection).toContain("Копировать ссылку");
      expect(rejection).not.toContain("Источник скрыт");
      const rejected = records.find(
        (record) => record.message === "material source rejected",
      );
      expect(rejected?.fields.message_kind).toBe("forward:user");
      // Ни текста, ни ссылки в записи нет: только вид.
      expect(JSON.stringify(rejected)).not.toContain("пост из чата");
    });

    it("names the kind of a forwarded video", async () => {
      const { bot, calls, records } = materialHarness();
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"),
      );
      await bot.handleUpdate(
        chatForward({
          text: undefined,
          video: {
            file_id: "video",
            file_unique_id: "video-unique",
            width: 1,
            height: 1,
            duration: 1,
          },
        }),
      );

      expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).toContain(
        "Видео не принимается материалом",
      );
      expect(
        records.find((record) => record.message === "material source rejected")
          ?.fields.message_kind,
      ).toBe("forward:user,video");
    });
  });

  // PER-957: инструкция прикрепления — одна строка и не повторяет название
  // сходки.
  it("asks for a material under the meetup title", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    const question = calls.find((call) => call.method === "sendMessage");
    const text = String(
      (question?.payload as { text?: string } | undefined)?.text,
    );
    expect(text).toBe(
      "<b>Добавить материал</b>\n<i>Настолки</i>\n\nПришли фото или документ, ссылку на сообщение чата или пересылку из канала — название можно написать подписью.",
    );
    expect(text).toContain(meetup.title);
  });

  it("passes a confirmed file id to Meetups", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "material-attached",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        "v1:mm:ca:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw:4",
        {
          caption: "Прикрепить материал?\n\nНазвание: Афиша",
          document: {
            file_id: "bot-file-id",
            file_unique_id: "unique",
            file_name: "poster.pdf",
          },
        },
      ),
    );

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "attach-material",
        expectedVersion: 4,
        material: expect.objectContaining({
          title: "Афиша",
          source: { kind: "file", fileId: "bot-file-id", fileKind: "document" },
        }),
      }),
    );
    // Экран в сообщении с файлом не живёт: оно остаётся следом без кнопок,
    // а материалы приходят новым сообщением.
    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageCaption",
      "sendMessage",
    ]);
    expect(calls[1]?.payload).toMatchObject({ caption: "Прикреплено: Афиша" });
    expect(JSON.stringify(calls[1]?.payload)).not.toContain("callback_data");
    expect(sendMessageText(calls[2])).toContain("<b>Материалы</b>");
  });

  it("dispatches a single material move with the version shown on the keyboard", async () => {
    const ids = ["90", "91", "92", "93", "94", "95", "96", "9a", "9b"];
    const material = (suffix: string) => ({
      id: `0199c0de-0000-7000-8000-0000000000${suffix}`,
      title: suffix,
      source: {
        kind: "message-link" as const,
        url: `https://t.me/c/1234567890/${suffix}`,
      },
    });
    const meetup = {
      ...publishedMeetup(),
      version: 6,
      materials: [
        ...ids.slice(0, 7).map(material),
        material("9b"),
        material("9a"),
      ],
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "materials-reordered",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:mm:d:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg:6"),
    );
    expect(execute).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        intent: "move-material",
        meetupId: publishedMeetup().id,
        materialId: "0199c0de-0000-7000-8000-00000000009a",
        direction: "down",
        expectedVersion: 6,
      }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Материалы · порядок · 2 из 2"),
      },
    });
  });

  it("answers an edge arrow without reordering", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:e:AZLzpLXGfY6fChssPU5fYA"));
    expect(execute).not.toHaveBeenCalled();
    expect(calls.map((call) => call.method)).toEqual(["answerCallbackQuery"]);
    expect(calls[0]?.payload).toMatchObject({ text: "Уже край." });
  });

  it("removes a material only after confirming that the original stays", async () => {
    const material = {
      id: "0199c0de-0000-7000-8000-00000000009a",
      title: "Уточнение по времени",
      source: {
        kind: "message-link" as const,
        url: "https://t.me/c/1234567890/78",
      },
    };
    const meetup = { ...publishedMeetup(), version: 6, materials: [material] };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : { kind: "material-removed", meetup: publishedMeetup() },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    const data = "v1:mm:rm:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg";

    await bot.handleUpdate(callbackUpdate(data));

    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "remove-material",
      ),
    ).toBe(false);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Оригинал в Telegram останется на месте"),
      },
    });
    // «Нет» на подтверждении возвращает в «Материалы · порядок», откуда оно
    // открыто (PER-972), а не в список просмотра.
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"✖️ Нет","callback_data":"v1:mm:ord:AZLzpLXGfY6fChssPU5fYA"',
    );
    const confirm = `${data.replace("v1:mm:rm:", "v1:mm:cr:")}:6`;
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(confirm);
    await bot.handleUpdate(callbackUpdate(confirm));

    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "remove-material",
        meetupId: meetup.id,
        materialId: material.id,
        expectedVersion: 6,
      }),
    );
  });

  it("opens a forged order button for a participant as read-only materials", async () => {
    const material = {
      id: "0199c0de-0000-7000-8000-00000000009a",
      title: "Афиша",
      source: {
        kind: "file" as const,
        fileId: "photo-1",
        fileKind: "photo" as const,
      },
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), materials: [material] },
    });
    const { bot, calls } = createHarness(resolvedIdentity("member"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:mm:ord:AZLzpLXGfY6fChssPU5fYA"));

    const payload = JSON.stringify(calls.at(-1)?.payload);
    expect(payload).toContain("Материалы");
    expect(payload).toContain("1 · 🖼 Афиша");
    expect(payload).not.toContain("Материалы · порядок");
    expect(payload).not.toContain("📎 Прикрепить");
    expect(payload).not.toContain("↕️ Порядок");
    expect(payload).not.toContain("↑");
    expect(payload).not.toContain("🗑");
  });

  it("keeps the material order screen after a removal and shows actual numbering", async () => {
    const materials = [
      {
        id: "0199c0de-0000-7000-8000-000000000001",
        title: "Анонс",
        source: {
          kind: "message-link" as const,
          url: "https://t.me/c/1234567890/77",
        },
      },
      {
        id: "0199c0de-0000-7000-8000-000000000002",
        title: "Афиша",
        source: {
          kind: "file" as const,
          fileId: "photo-1",
          fileKind: "photo" as const,
        },
      },
      {
        id: "0199c0de-0000-7000-8000-000000000003",
        title: "Программа",
        source: {
          kind: "file" as const,
          fileId: "doc-1",
          fileKind: "document" as const,
        },
      },
    ];
    const removed = {
      ...publishedMeetup(),
      version: 7,
      materials: materials.slice(1),
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "material-removed",
      meetup: removed,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:cr:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAAE:6",
      ),
    );

    const screen = calls.at(-1);
    expect(screen).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining(
          "<b>Материалы · порядок</b>\n<i>Настолки</i>",
        ),
      },
    });
    const payload = JSON.stringify(screen?.payload);
    expect(payload).toContain("1. 🖼 Афиша");
    expect(payload).toContain("2. 📄 Программа");
    expect(payload).not.toContain("Анонс");
    expect(payload).toContain('"text":"1"');
    expect(payload).toContain('"text":"2"');
    expect(payload).toContain('"text":"‹ Материалы"');
  });

  it("restores the material order page after removal and clamps it to the last page", async () => {
    const token = uuidToToken(publishedMeetup().id);
    const materialsOf = (count: number) =>
      Array.from({ length: count }, (_, index) => ({
        id: `0199c0de-0000-7000-8000-${String(index + 1).padStart(12, "0")}`,
        title: `Материал ${index + 1}`,
        source: {
          kind: "message-link" as const,
          url: `https://t.me/c/1234567890/${index + 1}`,
        },
      }));
    const run = async (options: {
      domain: "mm" | "md";
      count: number;
      removeIndex: number;
      page?: number;
    }) => {
      const materials = materialsOf(options.count);
      const remaining = materials.filter(
        (_, index) => index !== options.removeIndex,
      );
      const meetup = {
        ...(options.domain === "md" ? draftMeetup() : publishedMeetup()),
        version: 6,
        materials,
      };
      const removed = materials[options.removeIndex];
      if (removed === undefined) throw new Error("removed material missing");
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "material-removed",
        meetup: { ...meetup, version: 7, materials: remaining },
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      const prefix = `v1:${options.domain}:`;
      const confirm = `${prefix}cr:${token}:${uuidToToken(removed.id)}:6`;
      const update =
        options.page === undefined
          ? callbackUpdate(confirm)
          : callbackMessageUpdate(confirm, {
              reply_markup: {
                inline_keyboard: [
                  [
                    { text: "✔️ Да, убрать", callback_data: confirm },
                    {
                      text: "✖️ Нет",
                      callback_data:
                        options.page === 0
                          ? `${prefix}ord:${token}`
                          : `${prefix}ord:${token}:${options.page}`,
                    },
                  ],
                ],
              },
            });
      await bot.handleUpdate(update);
      return calls.at(-1);
    };

    const secondPage = await run({
      domain: "mm",
      count: 10,
      removeIndex: 8,
      page: 1,
    });
    expect(secondPage).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Материалы · порядок · 2 из 2"),
      },
    });
    const secondPagePayload = JSON.stringify(secondPage?.payload);
    expect(secondPagePayload).toContain("9. 🔗 Материал 10");
    expect(secondPagePayload).toContain(
      `"callback_data":"v1:mm:list:${token}:1"`,
    );

    const draftSecondPage = await run({
      domain: "md",
      count: 10,
      removeIndex: 8,
      page: 1,
    });
    expect(draftSecondPage).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Материалы · порядок · 2 из 2"),
      },
    });
    expect(JSON.stringify(draftSecondPage?.payload)).toContain(
      `"callback_data":"v1:md:list:${token}:1"`,
    );

    const clamped = await run({
      domain: "mm",
      count: 17,
      removeIndex: 16,
      page: 2,
    });
    expect(clamped).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Материалы · порядок · 2 из 2"),
      },
    });
    const clampedPayload = JSON.stringify(clamped?.payload);
    expect(clampedPayload).toContain("16. 🔗 Материал 16");
    expect(clampedPayload).toContain(`"callback_data":"v1:mm:list:${token}:1"`);
    expect(clampedPayload).not.toContain(`v1:mm:list:${token}:2`);

    const lastPageGone = await run({
      domain: "md",
      count: 9,
      removeIndex: 8,
      page: 1,
    });
    expect(lastPageGone).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("<b>Материалы · порядок</b>"),
      },
    });
    const lastPageGonePayload = JSON.stringify(lastPageGone?.payload);
    expect(lastPageGonePayload).not.toContain("из 2");
    expect(lastPageGonePayload).toContain(
      `"callback_data":"v1:md:list:${token}"`,
    );

    const noMarkup = await run({
      domain: "mm",
      count: 10,
      removeIndex: 8,
    });
    expect(noMarkup).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Материалы · порядок · 1 из 2"),
      },
    });
    expect(JSON.stringify(noMarkup?.payload)).toContain(
      `"callback_data":"v1:mm:list:${token}"`,
    );

    const emptied = await run({
      domain: "md",
      count: 1,
      removeIndex: 0,
      page: 1,
    });
    expect(emptied).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Пока ничего не прикреплено."),
      },
    });
    const emptiedPayload = JSON.stringify(emptied?.payload);
    expect(emptiedPayload).toContain("📎 Прикрепить");
    expect(emptiedPayload).not.toContain("↕️ Порядок");
  });

  it("offers only attach when the order screen loses its last material", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "material-removed",
      meetup: { ...publishedMeetup(), version: 7 },
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:cr:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAAE:6",
      ),
    );

    const payload = JSON.stringify(calls.at(-1)?.payload);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Пока ничего не прикреплено."),
      },
    });
    expect(payload).toContain("📎 Прикрепить");
    expect(payload).not.toContain("↕️ Порядок");
  });

  it("refuses stale move and remove buttons after the organizer right is revoked", async () => {
    const material = {
      id: "0199c0de-0000-7000-8000-00000000009a",
      title: "Афиша",
      source: {
        kind: "message-link" as const,
        url: "https://t.me/c/1234567890/78",
      },
    };
    const meetup = {
      ...publishedMeetup(),
      version: 6,
      materials: [material],
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
    });
    const { bot, calls } = createHarness(
      resolvedIdentity("member", false, ["access-hub", "place-bids"]),
      { execute },
    );
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:mm:u:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg:6"),
    );
    expect(execute).not.toHaveBeenCalled();
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText("Это действие доступно организатору сходки."),
      },
    });

    await bot.handleUpdate(
      callbackUpdate("v1:mm:rm:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg"),
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText("Это действие доступно организатору сходки."),
      },
    });

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:cr:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg:6",
      ),
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "remove-material",
      ),
    ).toBe(false);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText("Это действие доступно организатору сходки."),
      },
    });
  });

  it("opens the numbered material from the order screen before and after reorder", async () => {
    const materials = [
      {
        id: "0199c0de-0000-7000-8000-000000000001",
        title: "Анонс",
        source: {
          kind: "message-link" as const,
          url: "https://t.me/c/1234567890/77",
        },
      },
      {
        id: "0199c0de-0000-7000-8000-000000000002",
        title: "Афиша",
        source: {
          kind: "file" as const,
          fileId: "photo-1",
          fileKind: "photo" as const,
        },
      },
    ];
    const reordered = [materials[1], materials[0]].filter(
      (material): material is (typeof materials)[number] =>
        material !== undefined,
    );
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup") {
        return {
          kind: "meetup-card",
          meetup: { ...publishedMeetup(), version: 6, materials },
        };
      }
      if (request.intent === "move-material") {
        return {
          kind: "materials-reordered",
          meetup: {
            ...publishedMeetup(),
            version: 7,
            materials: reordered,
          },
        };
      }
      return { kind: "rejected", reason: "unexpected" };
    });
    const token = uuidToToken(publishedMeetup().id);
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:mm:ord:${token}`));
    const ordered = calls.at(-1);
    expect(ordered).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining(
          "<b>Материалы · порядок</b>\n<i>Настолки</i>",
        ),
      },
    });
    const board = JSON.stringify(ordered?.payload);
    expect(board).toContain(`"text":"1","url":"https://t.me/c/1234567890/77"`);
    expect(board).toContain(
      `"text":"2","callback_data":"v1:mm:file:${token}:${uuidToToken(materials[1]?.id ?? "")}"`,
    );
    expect(board).toContain('"text":"‹ Материалы"');

    await bot.handleUpdate(
      callbackUpdate(
        `v1:mm:d:${token}:${uuidToToken(materials[0]?.id ?? "")}:6`,
      ),
    );
    const after = calls.at(-1);
    expect(after).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("1. 🖼 Афиша\n2. 🔗 Анонс"),
      },
    });
    const afterBoard = JSON.stringify(after?.payload);
    expect(afterBoard).toContain(
      `"text":"1","callback_data":"v1:mm:file:${token}:${uuidToToken(reordered[0]?.id ?? "")}"`,
    );
    expect(afterBoard).toContain(
      `"text":"2","url":"https://t.me/c/1234567890/77"`,
    );
    expect(afterBoard).toContain('"text":"‹ Материалы"');
  });

  it("returns to the material order page from the removal confirmation", async () => {
    const material = {
      id: "0199c0de-0000-7000-8000-00000000009a",
      title: "Афиша",
      source: {
        kind: "message-link" as const,
        url: "https://t.me/c/1234567890/78",
      },
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: {
        ...publishedMeetup(),
        version: 6,
        materials: [material],
      },
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:rm:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg:1",
      ),
    );

    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"✖️ Нет","callback_data":"v1:mm:ord:AZLzpLXGfY6fChssPU5fYA:1"',
    );
  });

  it("keeps the attach confirmation and renews its version on a version conflict", async () => {
    const fresh = {
      ...publishedMeetup(),
      title: "Настолки в субботу",
      version: 5,
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "conflict",
      meetup: fresh,
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        "v1:mm:ca:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw:4",
        {
          caption: "Прикрепить материал?\n\nНазвание: Афиша",
          document: {
            file_id: "bot-file-id",
            file_unique_id: "unique",
            file_name: "poster.pdf",
          },
        },
      ),
    );

    // Подпись с названием и файлом не переписывается: по ней бот читает
    // материал при повторном нажатии.
    expect(calls.some((call) => call.method === "editMessageCaption")).toBe(
      false,
    );
    const markup = calls.find(
      (call) => call.method === "editMessageReplyMarkup",
    );
    expect(JSON.stringify(markup?.payload)).toContain(
      "v1:mm:ca:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw:5",
    );
    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: { text: expect.stringContaining("Сходка уже изменилась.") },
    });
    expect(records.at(-1)?.fields.error).toBe("version_conflict");
  });

  it.each([
    [
      "attach",
      "v1:mm:confirm-add:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw",
      ["v1:mm:ca:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw:3"],
      ["Сходка уже изменилась."],
    ],
    [
      "remove",
      "v1:mm:confirm-rm:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg",
      // Снятие отвечает экраном исхода: предмет — материал, возврат — список.
      ["v1:mm:list:AZLzpLXGfY6fChssPU5fYA", "<b>Уточнение по времени</b>"],
      ["<b>Сходка уже изменилась</b>", "Твои изменения не сохранены."],
    ],
  ])(
    "answers a %s confirmation without a version by the current card instead of a command",
    async (_, data, renewed, texts) => {
      // Материал кнопки снятия ещё на месте, а материала кнопки прикрепления
      // ещё нет: ни одна цель не достигнута, и ответом остаётся кадр конфликта.
      const current = {
        ...publishedMeetup(),
        version: 3,
        materials: [
          {
            id: "0199c0de-0000-7000-8000-00000000009a",
            title: "Уточнение по времени",
            source: {
              kind: "message-link" as const,
              url: "https://t.me/c/1234567890/78",
            },
          },
        ],
      };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup: current,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackMessageUpdate(data, {
          caption: "Прикрепить материал?\n\nНазвание: Афиша",
          document: {
            file_id: "bot-file-id",
            file_unique_id: "unique",
            file_name: "poster.pdf",
          },
        }),
      );

      expect(execute).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ intent: "view-meetup" }),
      );
      for (const part of [...renewed, ...texts]) {
        expect(JSON.stringify(calls)).toContain(part);
      }
    },
  );

  it("answers a confirmation without a version for an already removed material as done", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), version: 3 },
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:confirm-rm:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg",
      ),
    );

    expect(execute).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(calls)).not.toContain("Сходка уже изменилась.");
    expect(JSON.stringify(calls)).toContain("Пока ничего не прикреплено.");
  });

  it("refuses a confirmation without a version from a person without the organizer right without reading the meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls } = createHarness(
      resolvedIdentity("member", false, ["access-hub", "place-bids"]),
      { execute },
    );
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:confirm-rm:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg",
      ),
    );

    expect(execute).not.toHaveBeenCalled();
    expect(JSON.stringify(calls)).toContain(
      "Это действие доступно организатору сходки.",
    );
  });

  it("still tells about the conflict when the attach confirmation cannot be edited", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "conflict",
      meetup: { ...publishedMeetup(), version: 5 },
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    bot.api.config.use((prev, method, payload, signal) =>
      method === "editMessageReplyMarkup"
        ? Promise.reject(new Error("Bad Request: message to edit not found"))
        : prev(method, payload, signal),
    );
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        "v1:mm:ca:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw:4",
        {
          caption: "Прикрепить материал?\n\nНазвание: Афиша",
          document: {
            file_id: "bot-file-id",
            file_unique_id: "unique",
            file_name: "poster.pdf",
          },
        },
      ),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining(
          "Начни прикрепление заново из материалов сходки.",
        ),
      },
    });
    expect(records.at(-1)?.fields.error).toBe("version_conflict");
  });

  // Конфликт версии при снятии материала — экран исхода с возвратом к списку,
  // а не повторное подтверждение: изменения не сохранены, данные надо перечитать.
  it("answers a material removal version conflict with an outcome screen", async () => {
    const fresh = { ...publishedMeetup(), version: 7 };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "conflict",
      meetup: fresh,
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        "v1:mm:cr:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAcACAAAAAAAAAmg:6",
      ),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("<b>Сходка уже изменилась</b>"),
      },
    });
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Твои изменения не сохранены. Проверь актуальные данные и повтори.",
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"‹ Материалы","callback_data":"v1:mm:list:AZLzpLXGfY6fChssPU5fYA"',
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain("v1:mm:cr:");
    expect(records.at(-1)?.fields.error).toBe("version_conflict");
  });
  it("does not treat a command replying to a user as a stale form answer", async () => {
    const { bot, calls } = createHarness(resolvedIdentity(), listing());
    await bot.init();
    await bot.handleUpdate(
      replyUpdate({
        text: "/start",
        fromId: 42,
        replyMessageId: 8,
        replyFromId: 42,
      }),
    );
    expect(
      sendMessageText(calls.find((call) => call.method === "sendMessage")),
    ).toBe(menuText);
  });

  // «Создать сходку» только задаёт вопрос о названии (прогон 14.10, №14):
  // Meetups не зовётся ни нажатием, ни чужим ответом.
  it("does not dispatch another user's answer to a pending question", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:new:AZLzpLXGfY6fChssPU5fYA"),
    );
    await bot.handleUpdate(
      replyUpdate({
        text: "Чужое название",
        fromId: 43,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    expect(execute).not.toHaveBeenCalled();
  });
  // Вход открывает корневое меню (PER-592): из него видно всё, что доступно
  // человеку, а у участника без права управления списка команд чата нет, и
  // бот его не трогает.
  it("resolves identity and opens the menu on /start", async () => {
    const { bot, calls, records, commands } = createHarness(
      resolvedIdentity(),
      listing(),
    );
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toBe(menuText);
    expect(records).toHaveLength(1);
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "message",
      use_case: "find_meetup",
    });
    expect(buttonLabels(calls[0])).toEqual([
      "Сходки",
      "Ближайшая",
      "Настройки",
      "Помощь",
    ]);
    expect(commands).toEqual([]);
    expect(JSON.stringify(calls)).not.toContain("v1:manage:menu");
  });

  it("puts /manage into the chat commands of an admin on /start", async () => {
    const { bot, calls, commands } = createHarness(
      resolvedIdentity("admin"),
      listing(),
    );
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(buttonLabels(calls[0])).toContain("🛠 Управление");
    expect(commands).toEqual([
      {
        method: "setMyCommands",
        payload: {
          commands: managerCommands,
          scope: { type: "chat", chat_id: 42 },
        },
      },
    ]);
  });

  // Права, выданные до выкладки или без `/start`, доходят до кнопки меню
  // клиента на первом же действии, где личность разрешена, а снятые уходят
  // на следующем (PER-592). Вызов уходит, только когда список меняется.
  it("syncs the chat commands with the rights on any action", async () => {
    let rights: readonly AccessRight[] = ADMIN_RIGHTS;
    const identity: IdentityResolver = {
      resolve: async () => ({
        kind: "resolved",
        identityId: resolvedId,
        rights,
        blocked: false,
      }),
    };
    const first = createHarness(identity, listing());
    await first.bot.init();
    await first.bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    await first.bot.handleUpdate(callbackUpdate("v1:nav:settings"));
    expect(first.commands.map((call) => call.method)).toEqual([
      "setMyCommands",
    ]);
    rights = MEMBER_RIGHTS;
    await first.bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(first.commands.map((call) => call.method)).toEqual([
      "setMyCommands",
      "deleteMyCommands",
    ]);
    // Новый процесс памяти не несёт: держателю права список пишется снова.
    rights = ADMIN_RIGHTS;
    const restarted = createHarness(identity, listing());
    await restarted.bot.init();
    await restarted.bot.handleUpdate(messageUpdate("/settings"));
    expect(restarted.commands.map((call) => call.method)).toEqual([
      "setMyCommands",
    ]);
  });

  // `/start` заявку не ставит (PER-592, дополнение ADR-060): человеку без
  // права хаба — приветствие с кнопкой «Подать заявку», и код канала из
  // ссылки едет в её данных.
  it.each([
    ["/start s_tg_ads", "v1:apply:tg_ads"],
    ["/start s_", "v1:apply:"],
    ["/start m_AZLzpLXGfY6fChssPU5fYA", "v1:apply"],
    ["/start meetups", "v1:apply"],
    ["/start events", "v1:apply"],
    ["/start", "v1:apply"],
  ])("welcomes on %s without an application", async (text, data) => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const identity = {
      ...resolvedIdentity("none", false, []),
      requestAccess: vi.fn<AccessRequester["requestAccess"]>(),
    };
    const { bot, calls, records } = createHarness(identity, { execute });
    await bot.init();
    await bot.handleUpdate(messageUpdate(text));
    expect(identity.requestAccess).not.toHaveBeenCalled();
    expect(sendMessageText(calls[0])).toBe(welcomeText);
    expect(calls[0]?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [[{ text: "Подать заявку", callback_data: data }]],
      },
    });
    expect(execute).not.toHaveBeenCalled();
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "authorization",
      use_case: text.includes("m_") ? "view_meetup" : "find_meetup",
    });
    expect(records[0]?.fields.error).toBe("hub_access_not_requested");
    expect(records[0]?.fields.identity_id).toBe(resolvedId);
  });

  it("keeps a long channel code out of the button within 64 bytes", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("none", false, []));
    await bot.init();
    await bot.handleUpdate(messageUpdate(`/start s_${"a".repeat(62)}`));
    expect(calls[0]?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [[{ callback_data: "v1:apply" }]],
      },
    });
  });

  // Вход в «Сходки» из шёпота чата сообщества (PER-683): `/start meetups`
  // открывает раздел, как команда `/meetups`, новым сообщением.
  it("opens the meetups section from the /start meetups link", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(listing().execute);
    const { bot, calls, records } = createHarness(resolvedIdentity(), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start meetups"));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "list-visible-meetups",
        useCase: "find_meetup",
      }),
    );
    expect(sentMessages(calls)).toHaveLength(1);
    expect(sendMessageText(calls[0])).toMatch(/^<b>Сходки<\/b>/);
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      use_case: "find_meetup",
    });
  });

  // Вход в «События» из шёпота `/events` (PER-884): `/start events`
  // открывает раздел, как команда `/events`, новым сообщением. Бот без
  // Auction событий не знает — раздел с пустым состоянием.
  it("opens the events section from the /start events link", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "claim-pending-attendance"
        ? { kind: "attendance-claims", claims: [] }
        : { kind: "rejected", reason: "meetups-not-configured" },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity(), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start events"));
    expect(sentMessages(calls)).toHaveLength(1);
    expect(sendMessageText(calls[0])).toBe(
      "<b>События</b>\n\nСейчас не идут события, привязанные к сходкам.",
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "claim-pending-attendance",
        normalizedUsername: "",
      }),
    );
    expect(records[0]?.message).toBe("events sent");
  });

  it("shows the closed frame on /start meetups when the person is blocked", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls } = createHarness(resolvedIdentity("member", true), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start meetups"));
    expect(sendMessageText(calls[0])).toBe(refusalText(blockedHubAccessText));
    expect(execute).not.toHaveBeenCalled();
  });

  it("shows the closed frame on /start when the person is blocked", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      resolvedIdentity("member", true),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toBe(refusalText(blockedHubAccessText));
    expect(execute).not.toHaveBeenCalled();
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "authorization",
      use_case: "find_meetup",
    });
    expect(records[0]?.fields.error).toBe("hub_access_blocked");
  });

  // «Подать заявку» — вход (ADR-060): вместо разрешения личности бот зовёт
  // `RequestAccess` с очередью сообщества, и Identity ставит заявку или
  // гасит белый список. Фейк с явным `requestAccess` показывает сам вход, а
  // не вывод харнесса из `resolve`.
  function entering(
    answer: Awaited<ReturnType<AccessRequester["requestAccess"]>>,
  ): IdentityResolver & {
    requestAccess: Mock<AccessRequester["requestAccess"]>;
  } {
    return {
      resolve: vi.fn<IdentityResolver["resolve"]>(),
      requestAccess: vi.fn<AccessRequester["requestAccess"]>(
        async () => answer,
      ),
    };
  }
  const answered = (
    outcome: AccessRequestOutcome,
    rights: readonly AccessRight[] = [],
  ) =>
    ({
      kind: "answered",
      identityId: resolvedId,
      rights,
      outcome,
    }) as const;

  it.each([
    ["v1:apply:tg_ads", { sourceCode: "tg_ads" }],
    ["v1:apply:", { sourceCode: "" }],
    ["v1:apply", {}],
  ])("applies on %s into the community queue", async (data, code) => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const identity = entering(answered("pending"));
    const { bot, calls, records } = createHarness(identity, { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(data));
    expect(identity.requestAccess).toHaveBeenCalledExactlyOnceWith(
      {
        telegramUserId: 42n,
        queue: "community",
        firstName: "tester",
        ...code,
      },
      expect.objectContaining({ requestId: expect.any(String) }),
    );
    // Личность разрешается один раз на update: заявка её и устанавливает.
    expect(identity.resolve).not.toHaveBeenCalled();
    // Кадр ожидания встаёт на место приветствия и называет, кто даёт допуск.
    const waiting = calls.find((call) => call.method === "editMessageText");
    expect(screen(waiting).text).toBe(
      refusalText(pendingHubAccessText(resolvedId, undefined)),
    );
    expect(screen(waiting).text).toContain(
      "Доступ выдаёт администратор или мейнтейнер.",
    );
    expect(execute).not.toHaveBeenCalled();
    expect(records[0]?.fields.error).toBe("hub_access_pending");
  });

  // Кадр ожидания допуска несёт вход в бот поддержки, когда её адрес задан
  // (PER-625, ADR-068): «?start=hub» говорит боту поддержки, откуда человек.
  // Отказ и блокировка кнопки не несут.
  it("offers the support bot on the waiting frame when its address is set", async () => {
    const support = {
      supportBotUsername: "solguficky_support_bot",
    };
    const pending = createHarness(
      entering(answered("pending")),
      undefined,
      [],
      undefined,
      undefined,
      undefined,
      support,
    );
    await pending.bot.init();
    await pending.bot.handleUpdate(callbackUpdate("v1:apply"));
    const waiting = pending.calls.find(
      (call) => call.method === "editMessageText",
    );
    expect(waiting?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "Написать в поддержку",
              url: "https://t.me/solguficky_support_bot?start=hub",
            },
          ],
        ],
      },
    });

    for (const outcome of ["declined", "blocked"] as const) {
      const { bot, calls } = createHarness(
        entering(answered(outcome)),
        undefined,
        [],
        undefined,
        undefined,
        undefined,
        support,
      );
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:apply"));
      expect(JSON.stringify(calls)).not.toContain("t.me");
    }
  });

  it("opens the menu for a person the allowlist has just admitted", async () => {
    const identity = entering(answered("granted-by-allowlist", MEMBER_RIGHTS));
    const { bot, calls } = createHarness(identity, listing());
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:apply"));
    const shown = calls.find((call) => call.method === "editMessageText");
    expect(screen(shown).text).toBe(menuText);
    expect(identity.resolve).not.toHaveBeenCalled();
  });

  it("answers a declined application with a refusal of its own", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      entering(answered("declined", ["place-bids"])),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:apply"));
    const shown = calls.find((call) => call.method === "editMessageText");
    expect(screen(shown).text).toBe(refusalText(declinedHubAccessText));
    expect(JSON.stringify(shown?.payload)).not.toContain("callback_data");
    expect(execute).not.toHaveBeenCalled();
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "authorization",
      operation: "callback_query",
      use_case: "find_meetup",
    });
    expect(records[0]?.fields.error).toBe("hub_access_declined");
    expect(records[0]?.fields.identity_id).toBe(resolvedId);
  });

  // Закрытая очередь сообщества (дополнение ADR-060 от 2026-10-25): заявки
  // нет, кадр «только по приглашению» с той же кнопкой и тем же кодом канала —
  // ник, добавленный в список позже, она пропустит.
  it("answers a closed community queue with the invitation-only frame", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      entering(answered("invitation-only", ["place-bids"])),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:apply:tg_ads"));
    const shown = calls.find((call) => call.method === "editMessageText");
    expect(screen(shown).text).toBe(
      screenText(
        invitationOnlyHub.title,
        ...invitationOnlyHub.paragraphs.map(escapeHtml),
      ),
    );
    expect(buttonLabels(shown)).toEqual(["Подать заявку"]);
    expect(JSON.stringify(shown?.payload)).toContain('"v1:apply:tg_ads"');
    expect(execute).not.toHaveBeenCalled();
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "authorization",
      operation: "callback_query",
      use_case: "find_meetup",
    });
    expect(records[0]?.fields.error).toBe("hub_access_invitation_only");
    expect(records[0]?.fields.identity_id).toBe(resolvedId);
  });

  it("shows the closed frame by the blocked outcome of an application", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      entering(answered("blocked")),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:apply"));
    const shown = calls.find((call) => call.method === "editMessageText");
    expect(screen(shown).text).toBe(refusalText(blockedHubAccessText));
    expect(execute).not.toHaveBeenCalled();
    expect(records[0]?.fields.error).toBe("hub_access_blocked");
  });

  // Гостю и постороннему хаб отвечает приветствием с заявкой: ни сходок, ни
  // аукциона, ни намёка на бот аукциона, даже когда имя бота настроено
  // (RFC-015, С-4; ADR-064, пункт 5).
  describe("no hint of the auction bot", () => {
    const withAuctionBot = (identity: Parameters<typeof createHarness>[0]) =>
      createHarness(identity, undefined, [], undefined, undefined, undefined, {
        auctionBotUsername: "solguficky_auction_bot",
      });

    it("gives a guest only the welcome on /start and on a press", async () => {
      const execute = vi.fn<Dispatcher["execute"]>();
      const { bot, calls } = createHarness(
        resolvedIdentity("guest", false, ["place-bids"]),
        { execute },
        [],
        undefined,
        undefined,
        undefined,
        { auctionBotUsername: "solguficky_auction_bot" },
      );
      await bot.init();
      await bot.handleUpdate(messageUpdate());
      await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
      expect(execute).not.toHaveBeenCalled();
      expect(calls[0]).toMatchObject({
        method: "sendMessage",
        payload: {
          text: welcomeText,
          reply_markup: {
            inline_keyboard: [[{ text: "Подать заявку" }]],
          },
        },
      });
      expect(calls[2]).toMatchObject({
        method: "editMessageText",
        payload: { text: welcomeText },
      });
      expect(JSON.stringify(calls)).not.toContain("t.me");
    });

    it.each([
      [
        "a guest after a member decline",
        entering(answered("declined", ["place-bids"])),
        "v1:apply",
      ],
      [
        "a person without rights",
        resolvedIdentity("none", false, []),
        "/start",
      ],
      ["a blocked person", resolvedIdentity("guest", true, []), "/start"],
    ])("gives no link to %s", async (_name, identity, action) => {
      const { bot, calls } = withAuctionBot(identity);
      await bot.init();
      await bot.handleUpdate(
        action === "/start" ? messageUpdate() : callbackUpdate(action),
      );
      expect(JSON.stringify(calls)).not.toContain("t.me");
    });
  });

  // Незнакомый исход по контракту — отказ, но не ответ о заявке: человек
  // получает кадр недоступности, какие бы права ни пришли рядом.
  it("fails closed on an application when Identity answers an unknown outcome", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      entering(answered("unspecified", MEMBER_RIGHTS)),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:apply"));
    expect(execute).not.toHaveBeenCalled();
    expect(JSON.stringify(calls)).toContain("Не получилось");
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
      use_case: "find_meetup",
    });
    expect(records[0]?.fields.error).toBe("access_request_outcome_unspecified");
    expect(records[0]?.fields.identity_id).toBe(resolvedId);
  });

  // Повтор несёт ту же кнопку с тем же кодом канала: заявка идемпотентна.
  it("offers to apply again with the same button when Identity is unavailable", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      entering({ kind: "unavailable", cause: new Error("down") }),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:apply:tg_ads"));
    expect(execute).not.toHaveBeenCalled();
    const shown = calls.find((call) => call.method === "editMessageText");
    expect(screen(shown).text).toContain("Не получилось");
    expect(shown?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [
          [{ text: "Повторить", callback_data: "v1:apply:tg_ads" }],
        ],
      },
    });
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "dependency_unavailable",
      operation: "callback_query",
      use_case: "find_meetup",
    });
  });

  // Заявку ставит только «Подать заявку»: остальные кнопки лишь проверяют
  // право и без него показывают приветствие.
  it("does not request access on a button", async () => {
    const identity = {
      ...resolvedIdentity("guest", false, ["place-bids"]),
      requestAccess: vi.fn<AccessRequester["requestAccess"]>(),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(identity.requestAccess).not.toHaveBeenCalled();
    expect(screen(calls[1]).text).toBe(welcomeText);
  });

  it("does not show meetups to a person without the right by list or deep link", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      resolvedIdentity("guest", false, ["place-bids"]),
      {
        execute,
      },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expect(execute).not.toHaveBeenCalled();
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: { text: welcomeText },
    });
    expect(JSON.stringify(calls[1]?.payload)).not.toContain("v1:nav:hub");
    expect(sendMessageText(calls[2])).toBe(welcomeText);
    expect(records.map((record) => record.fields.error)).toEqual([
      "hub_access_not_requested",
      "hub_access_not_requested",
    ]);
  });

  it("does not open management for a person outside the member circle", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls } = createHarness(
      resolvedIdentity("guest", false, ["place-bids"]),
      {
        execute,
      },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));
    expect(execute).not.toHaveBeenCalled();
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: { text: welcomeText },
    });
  });

  it("opens /start for an admin without a stored member row", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"), listing());
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toBe(menuText);
  });

  // Состав полный (PER-618): смотрящий администратор в нём и помечен «(ты)».
  it("renders the community list from current Identity state", async () => {
    const community = vi
      .fn<CommunityAdministrator["community"]>()
      .mockResolvedValue({
        kind: "ok",
        value: {
          members: [
            {
              identityId: resolvedId,
              telegramUsername: "admin",
              circle: "member",
              auctionModeration: false,
              auctionRunning: false,
            },
            {
              identityId: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
              telegramUsername: "member",
              circle: "member",
              auctionModeration: false,
              auctionRunning: false,
            },
          ],
          allowedUsernames: ["invited"],
        },
      });
    const identity = { ...resolvedIdentity("admin"), community };
    const { bot, calls } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:community:list"));

    expect(community).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: resolvedId }),
      "members",
      expect.objectContaining({ useCase: "manage_community" }),
    );
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Состав сообщества</b>\n\nУчастники: 2",
      },
    });
    expect(labelsOf(calls[1]?.payload)).toEqual([
      "• Участники",
      "Гости",
      "Модераторы",
      "Разрешённые ники",
      "@admin (ты)",
      "@member",
      "‹ Участники",
    ]);
  });

  // Фильтр по кругу (PER-547): гости — отдельным списком, и фильтр уходит в
  // Identity, а не только режет ответ в боте.
  it("lists the guests apart from the members", async () => {
    const community = vi
      .fn<CommunityAdministrator["community"]>()
      .mockResolvedValue({
        kind: "ok",
        value: {
          members: [
            {
              identityId: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
              telegramUsername: "member",
              circle: "member",
              auctionModeration: false,
              auctionRunning: false,
            },
            {
              identityId: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f61",
              telegramUsername: "guest",
              circle: "guest",
              auctionModeration: false,
              auctionRunning: false,
            },
          ],
          allowedUsernames: [],
        },
      });
    const identity = { ...resolvedIdentity("admin"), community };
    const { bot, calls } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:cm:l:g0"));

    expect(community).toHaveBeenCalledWith(
      expect.anything(),
      "guests",
      expect.anything(),
    );
    expect(calls.at(-1)?.payload).toMatchObject({
      text: "<b>Состав сообщества</b>\n\nГости: 1",
    });
    expect(labelsOf(calls.at(-1)?.payload)).toContain("@guest");
  });

  describe("closing access", () => {
    const memberId = "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60";
    const memberToken = uuidToToken(memberId);

    function closing(read: CommunityMemberResult) {
      const communityMember = vi
        .fn<CommunityAdministrator["communityMember"]>()
        .mockResolvedValue(read);
      const community = vi
        .fn<CommunityAdministrator["community"]>()
        .mockResolvedValue({
          kind: "ok",
          value: { members: [], allowedUsernames: [] },
        });
      const block = vi
        .fn<CommunityAdministrator["block"]>()
        .mockResolvedValue({ kind: "ok", value: true });
      return {
        ...resolvedIdentity("admin"),
        community,
        communityMember,
        block,
      };
    }
    const leaving: CommunityMemberResult = {
      kind: "ok",
      value: {
        identityId: memberId,
        telegramUsername: "leaving",
        circle: "member",
        auctionModeration: false,
        auctionRunning: false,
      },
    };

    it("asks before closing and does not call Identity to block", async () => {
      const identity = closing(leaving);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:bq:${memberToken}:m1`));

      expect(identity.block).not.toHaveBeenCalled();
      expect(identity.communityMember).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        memberId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: expect.stringContaining("<b>Закрыть доступ?</b>\n\n@leaving"),
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "✔️ Да, закрыть доступ",
                  callback_data: `v1:cm:by:${memberToken}:m1`,
                },
                {
                  text: "✖️ Нет",
                  callback_data: `v1:cm:v:${memberToken}:m1`,
                },
              ],
            ],
          },
        },
      });
    });

    // Экран прошлого релиза закрывал доступ одним нажатием: его кнопка, всё
    // ещё стоящая в чате, теперь тоже спрашивает.
    it("asks under a button of the previous release too", async () => {
      const identity = closing(leaving);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:community:block:${memberToken}`),
      );

      expect(identity.block).not.toHaveBeenCalled();
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        "✔️ Да, закрыть доступ",
      );
    });

    // Администратор в составе есть (PER-618), но его карточка — отказ
    // Identity: кнопок закрытия и модерации нет, а «Администраторы» видит
    // тот, кто их ведёт.
    it.each([
      [ADMIN_RIGHTS, ["‹ Состав"]],
      [
        [...ADMIN_RIGHTS, "grant-admins"] as const,
        ["Администраторы", "‹ Состав"],
      ],
    ])(
      "answers an administrator's card without its buttons",
      async (rights, labels) => {
        const identity = {
          ...closing({ kind: "holds-preset" }),
          ...resolvedIdentity("admin", false, rights),
        };
        const { bot, calls } = createHarness(identity);
        await bot.init();

        await bot.handleUpdate(callbackUpdate(`v1:cm:v:${memberToken}:m0`));

        expect(identity.block).not.toHaveBeenCalled();
        expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
          "Правами администратора управляет мейнтейнер в «Участники → Администраторы».",
        );
        expect(labelsOf(calls.at(-1)?.payload)).toEqual(labels);
      },
    );

    it("closes access on the confirmation and returns to the same page", async () => {
      const identity = closing(leaving);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:by:${memberToken}:g0`));

      expect(identity.block).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        memberId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "editMessageText",
      ]);
      expect(calls[0]?.payload).toMatchObject({ text: "Доступ закрыт." });
      expect(identity.community).toHaveBeenCalledWith(
        expect.anything(),
        "guests",
        expect.anything(),
      );
      expect(calls[1]?.payload).toMatchObject({
        text: "<b>Состав сообщества</b>\n\nГости: 0\n\nГостей пока нет.",
      });
    });

    it("keeps the card when closing is not saved", async () => {
      const identity = closing(leaving);
      identity.block.mockResolvedValue({
        kind: "unavailable",
        cause: new Error("deadline exceeded"),
      });
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:by:${memberToken}:m0`));

      expect(calls[0]?.payload).toMatchObject({
        text: "Не получилось сохранить. Попробуй ещё раз.",
      });
      expect(calls[1]?.payload).toMatchObject({
        text: expect.stringContaining("<b>Карточка человека</b>"),
      });
    });

    it("says so when the person's access is already closed", async () => {
      const identity = closing({ kind: "blocked" });
      const { bot, calls, records } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:bq:${memberToken}:m0`));

      expect(calls.at(-1)?.payload).toMatchObject({
        text: refusalText("Доступ этому человеку уже закрыт."),
      });
      expect(labelsOf(calls.at(-1)?.payload)).toEqual(["‹ Состав"]);
      expectBoundary(records[0], {
        level: "info",
        result: "ok",
        operation: "callback_query",
        use_case: "manage_community",
      });
    });
  });

  // Понижение до гостя (PER-642): кнопка только у участника, подтверждение
  // обязательно, а карточка после него показывает то, что сохранил Identity.
  describe("demoting to guest", () => {
    const memberId = "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f61";
    const memberToken = uuidToToken(memberId);
    const memberCard: CommunityMemberResult = {
      kind: "ok",
      value: {
        identityId: memberId,
        telegramUsername: "lowered",
        circle: "member",
        auctionModeration: false,
        auctionRunning: false,
      },
    };
    const guestCard: CommunityMemberResult = {
      kind: "ok",
      value: {
        identityId: memberId,
        telegramUsername: "lowered",
        circle: "guest",
        auctionModeration: false,
        auctionRunning: false,
      },
    };

    function demoting(read: CommunityMemberResult) {
      return {
        ...resolvedIdentity("admin"),
        communityMember: vi
          .fn<CommunityAdministrator["communityMember"]>()
          .mockResolvedValue(read),
        demote: vi
          .fn<CommunityAdministrator["demote"]>()
          .mockResolvedValue({ kind: "ok", value: true }),
      };
    }

    it("asks before demoting and does not call Identity to demote", async () => {
      const identity = demoting(memberCard);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:dq:${memberToken}:m1`));

      expect(identity.demote).not.toHaveBeenCalled();
      expect(identity.communityMember).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        memberId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: expect.stringContaining(
            "<b>Понизить до гостя?</b>\n\n@lowered",
          ),
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "✔️ Да, понизить в гостя",
                  callback_data: `v1:cm:dy:${memberToken}:m1`,
                },
                {
                  text: "✖️ Нет",
                  callback_data: `v1:cm:v:${memberToken}:m1`,
                },
              ],
            ],
          },
        },
      });
    });

    it("demotes on the confirmation and rereads the card with the outcome", async () => {
      const identity = demoting(guestCard);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:dy:${memberToken}:m0`));

      expect(identity.demote).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        memberId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "editMessageText",
      ]);
      expect(calls[0]?.payload).toMatchObject({ text: "Понижен до гостя." });
      expect(calls[1]?.payload).toMatchObject({
        text: "<b>Карточка человека</b>\n\n@lowered\n\nПонижен до гостя.\n\nКруг: гость",
      });
      // У гостя кнопки понижения нет: понижать некуда.
      expect(labelsOf(calls[1]?.payload)).toEqual([
        "Закрыть доступ",
        "‹ Состав",
      ]);
    });

    it("keeps the card when the demotion is not saved", async () => {
      const identity = demoting(memberCard);
      identity.demote.mockResolvedValue({
        kind: "unavailable",
        cause: new Error("deadline exceeded"),
      });
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:dy:${memberToken}:m0`));

      expect(calls[0]?.payload).toMatchObject({
        text: "Не получилось сохранить. Попробуй ещё раз.",
      });
      expect(calls[1]?.payload).toMatchObject({
        text: expect.stringContaining("<b>Карточка человека</b>"),
      });
      expect(calls[1]?.payload).not.toMatchObject({
        text: expect.stringContaining("Понижен до гостя."),
      });
    });
  });

  describe("application card", () => {
    const first: ApplicationCard = {
      applicationId: "0192f3a4-b5c6-7d8e-9f0a-00000000a001",
      identityId: "0192f3a4-b5c6-7d8e-9f0a-0000c0de0001",
      telegramUserId: 77n,
      telegramUsername: "ivan_p",
      firstName: "Иван",
      circle: "public",
      source: { kind: "channel", label: "Солегуфики" },
      createdAtMs: Date.parse("2026-10-02T11:05:00.123Z"),
    };
    const second: ApplicationCard = {
      ...first,
      applicationId: "0192f3a4-b5c6-7d8e-9f0a-00000000a002",
      identityId: "0192f3a4-b5c6-7d8e-9f0a-0000c0de0002",
      telegramUsername: "petr",
      firstName: "Пётр",
      circle: "member",
      createdAtMs: first.createdAtMs + 60_000,
    };
    const cursorOf = (card: ApplicationCard) =>
      `${uuidToToken(card.applicationId)}:${card.createdAtMs.toString(36)}`;
    const shown = (card: ApplicationCard, position: number, total: number) =>
      ({
        kind: "ok",
        value: { card: { application: card, position }, total },
      }) as const;

    // Identity отдаёт очередь по состоянию, по одному чтению на нажатие.
    function moderating(
      reads: readonly { kind: "ok"; value: ApplicationQueueRead }[],
    ) {
      const readApplicationQueue =
        vi.fn<ApplicationModerator["readApplicationQueue"]>();
      for (const read of reads) {
        readApplicationQueue.mockResolvedValueOnce(read);
      }
      return {
        ...resolvedIdentity("admin"),
        readApplicationQueue,
        admitApplication: vi
          .fn<ApplicationModerator["admitApplication"]>()
          .mockResolvedValue({
            kind: "ok",
            value: { already: false, outcome: "admitted" },
          }),
        declineApplication: vi
          .fn<ApplicationModerator["declineApplication"]>()
          .mockResolvedValue({
            kind: "ok",
            value: { already: false, outcome: "blocked" },
          }),
      };
    }

    it("opens the oldest card from management", async () => {
      const identity = moderating([shown(first, 1, 2)]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate("v1:cm:q"));

      expect(identity.readApplicationQueue).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        "community",
        undefined,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: expect.stringMatching(
            /^<b>Заявка 1 из 2 · аукцион<\/b>\n\nИван \(@ivan_p\)\nПришёл: канал «Солегуфики» · /,
          ),
        },
      });
    });

    // Допуск читает карточку до решения: экран после него называет
    // допущенного (прогон 14.10, №51).
    it("admits and edits the card into the next one", async () => {
      const identity = moderating([shown(first, 1, 2), shown(second, 1, 1)]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qa:${cursorOf(first)}`));

      expect(identity.admitApplication).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        first.applicationId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(identity.readApplicationQueue).toHaveBeenCalledWith(
        expect.anything(),
        "community",
        { createdAtMs: first.createdAtMs, applicationId: first.applicationId },
        expect.anything(),
      );
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "editMessageText",
      ]);
      expect(calls[0]?.payload).toMatchObject({ text: "Человек допущен." });
      expect(JSON.stringify(calls[1]?.payload)).toContain(
        "Заявка 1 из 1 · сообщество",
      );
      expect(JSON.stringify(calls[1]?.payload)).toContain(
        "@ivan_p допущен. Следующая заявка:",
      );
    });

    it("names the admitted over the end of the queue", async () => {
      const identity = moderating([
        shown(first, 1, 1),
        { kind: "ok", value: { total: 0 } },
      ]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qa:${cursorOf(first)}`));

      expect(calls[1]?.payload).toMatchObject({
        text: "<b>Заявки</b>\n\n@ivan_p допущен.\n\nНовых заявок нет.",
      });
    });

    // Чтение до решения не прошло — решение идёт, строки о допущенном нет.
    it("admits without the note when the card could not be read first", async () => {
      const identity = moderating([]);
      identity.readApplicationQueue
        .mockResolvedValueOnce({
          kind: "unavailable",
          cause: new Error("down"),
        })
        .mockResolvedValueOnce(shown(second, 1, 1));
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qa:${cursorOf(first)}`));

      expect(identity.admitApplication).toHaveBeenCalledOnce();
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain("Пётр (@petr)");
      expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain("допущен");
    });

    it("tells the second administrator who decided and how, then moves on", async () => {
      const identity = moderating([shown(first, 1, 2), shown(second, 1, 1)]);
      identity.admitApplication.mockResolvedValue({
        kind: "ok",
        value: {
          already: true,
          outcome: "blocked",
          decidedBy: { telegramUserId: 7n, telegramUsername: "admin" },
        },
      });
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qa:${cursorOf(first)}`));

      expect(calls[0]?.payload).toMatchObject({
        text: "Уже решено: заблокирован, @admin.",
      });
      expect(calls[1]).toMatchObject({ method: "editMessageText" });
      expect(JSON.stringify(calls[1]?.payload)).toContain("Пётр (@petr)");
      // Решено раньше и не этим нажатием — строки о допуске нет.
      expect(JSON.stringify(calls[1]?.payload)).not.toContain("допущен");
    });

    // Оповещение о заявке несёт те же кнопки с пометкой следа (PER-634):
    // решение то же, а следующая карточка приходит новым сообщением, и
    // оповещение остаётся в истории как было.
    it("admits from the notification and sends the next card anew", async () => {
      const identity = moderating([shown(first, 1, 2), shown(second, 1, 1)]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:t:cm:qa:${cursorOf(first)}`));

      expect(identity.admitApplication).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        first.applicationId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "sendMessage",
      ]);
      expect(calls[0]?.payload).toMatchObject({ text: "Человек допущен." });
      expect(JSON.stringify(calls[1]?.payload)).toContain(
        "Заявка 1 из 1 · сообщество",
      );
    });

    it("does not decide again from the notification of a decided application", async () => {
      const identity = moderating([shown(second, 1, 1)]);
      identity.admitApplication.mockResolvedValue({
        kind: "ok",
        value: {
          already: true,
          outcome: "declined",
          decidedBy: { telegramUserId: 7n, telegramUsername: "admin" },
        },
      });
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:t:cm:qa:${cursorOf(first)}`));

      expect(calls[0]?.payload).toMatchObject({
        text: expect.stringMatching(/^Уже решено: .*@admin\.$/),
      });
      expect(calls.map((call) => call.method)).not.toContain("editMessageText");
    });

    it("keeps the same card when the decision was not saved", async () => {
      const identity = moderating([shown(first, 1, 1), shown(first, 1, 1)]);
      identity.admitApplication.mockResolvedValue({
        kind: "unavailable",
        cause: new Error("down"),
      });
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qa:${cursorOf(first)}`));

      expect(identity.readApplicationQueue).toHaveBeenCalledWith(
        expect.anything(),
        "community",
        {
          createdAtMs: first.createdAtMs,
          applicationId: "0192f3a4-b5c6-7d8e-9f0a-00000000a000",
        },
        expect.anything(),
      );
      expect(calls[0]?.payload).toMatchObject({
        text: "Решение не подтвердилось. Карточка перечитана заново.",
      });
      expect(JSON.stringify(calls[1]?.payload)).toContain("Иван (@ivan_p)");
    });

    it("ends the queue on skipping the last card instead of looping", async () => {
      const identity = moderating([{ kind: "ok", value: { total: 2 } }]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:q:${cursorOf(second)}`));

      expect(identity.readApplicationQueue).toHaveBeenCalledWith(
        expect.anything(),
        "community",
        {
          createdAtMs: second.createdAtMs,
          applicationId: second.applicationId,
        },
        expect.anything(),
      );
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: "<b>Заявки</b>\n\nОчередь кончилась. Ещё открыто заявок: 2.",
        },
      });
    });

    // Подделанное нажатие без права бот отклоняет сам, до Identity.
    it("does not open the card for a non-administrator", async () => {
      const identity = {
        ...resolvedIdentity("member"),
        readApplicationQueue: vi
          .fn<ApplicationModerator["readApplicationQueue"]>()
          .mockResolvedValue({ kind: "forbidden" }),
      };
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate("v1:cm:q"));

      expect(identity.readApplicationQueue).not.toHaveBeenCalled();
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: "<b>Разбирать заявки может только администратор.</b>",
          reply_markup: {
            inline_keyboard: [
              [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
            ],
          },
        },
      });
    });

    it("asks before declining and declines with one press", async () => {
      const identity = moderating([shown(first, 1, 2), shown(second, 1, 1)]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qd:${cursorOf(first)}`));

      expect(identity.declineApplication).not.toHaveBeenCalled();
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: { text: expect.stringContaining("<b>Отказать?</b>") },
      });

      await bot.handleUpdate(callbackUpdate(`v1:cm:qy:${cursorOf(first)}`));

      expect(identity.declineApplication).toHaveBeenCalledWith(
        expect.anything(),
        first.applicationId,
        expect.anything(),
      );
      expect(calls.at(-2)?.payload).toMatchObject({
        text: "Отказано: профиль заблокирован.",
      });
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain("Пётр (@petr)");
    });

    // «Отказать» под оповещением о заявке (PER-634) — тот же вопрос и тот же
    // отказ, только вопрос приходит новым сообщением, а оповещение остаётся.
    it("asks before declining from the notification and declines the same way", async () => {
      const identity = moderating([shown(first, 1, 2), shown(second, 1, 1)]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:t:cm:qd:${cursorOf(first)}`));

      expect(identity.declineApplication).not.toHaveBeenCalled();
      expect(calls.at(-1)).toMatchObject({
        method: "sendMessage",
        payload: { text: expect.stringContaining("<b>Отказать?</b>") },
      });

      await bot.handleUpdate(callbackUpdate(`v1:cm:qy:${cursorOf(first)}`));

      expect(identity.declineApplication).toHaveBeenCalledWith(
        expect.anything(),
        first.applicationId,
        expect.anything(),
      );
      expect(calls.at(-2)?.payload).toMatchObject({
        text: "Отказано: профиль заблокирован.",
      });
    });

    it("does not ask about a card another administrator already decided", async () => {
      const identity = moderating([shown(second, 1, 1)]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:qd:${cursorOf(first)}`));

      expect(calls[0]?.payload).toMatchObject({
        text: "Эту заявку уже решили.",
      });
      expect(JSON.stringify(calls[1]?.payload)).toContain("Пётр (@petr)");
    });

    it.each([true, false])(
      "opens an unknown person's card with username %s using only public profile links",
      async (hasUsername) => {
        const { telegramUsername: _, ...withoutUsername } = first;
        const identity = moderating([
          shown(hasUsername ? first : withoutUsername, 1, 1),
        ]);
        const { bot, calls } = createHarness(identity);
        // Пользователь не известен хабу; его публичный username не требует
        // tg://user и не должен влиять на доставку карточки.
        bot.api.config.use((prev, method, payload, signal) =>
          JSON.stringify(payload).includes("tg://user?id=")
            ? Promise.resolve({
                ok: false,
                error_code: 400,
                description: "Bad Request: user not found",
              })
            : prev(method, payload, signal),
        );
        await bot.init();

        await bot.handleUpdate(callbackUpdate("v1:cm:q"));

        expect(calls.at(-1)).toMatchObject({ method: "editMessageText" });
        expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
          "Заявка 1 из 1",
        );
        expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain(
          "tg://user",
        );
        const payload = JSON.stringify(calls.at(-1)?.payload);
        if (hasUsername) {
          expect(payload).toContain("https://t.me/ivan_p");
          expect(payload).toContain("Профиль");
        } else {
          expect(payload).not.toContain("https://t.me/");
          expect(payload).not.toContain("Профиль");
        }
      },
    );

    it("sends the card as a new message when editing is unavailable", async () => {
      const { bot, calls, records } = createHarness(
        moderating([shown(first, 1, 1)]),
      );
      bot.api.config.use((prev, method, payload, signal) =>
        method === "editMessageText"
          ? Promise.resolve({
              ok: false,
              error_code: 400,
              description: "Bad Request: message can't be edited",
            })
          : prev(method, payload, signal),
      );
      await bot.init();

      await bot.handleUpdate(callbackUpdate("v1:cm:q"));

      expect(calls.at(-1)).toMatchObject({
        method: "sendMessage",
        payload: { text: expect.stringContaining("Заявка 1 из 1") },
      });
      expect(records.at(-1)?.fields.result).toBe("ok");
    });

    it.each([400, 403, 500])(
      "shows a failure frame when Telegram rejects a card with %s",
      async (errorCode) => {
        const identity = moderating([shown(first, 1, 2), shown(second, 1, 1)]);
        const { bot, calls, records } = createHarness(identity);
        bot.api.config.use((prev, method, payload, signal) =>
          "text" in payload && String(payload.text).startsWith("<b>Заявка ")
            ? Promise.resolve({
                ok: false,
                error_code: errorCode,
                description: `card rejected ${method}`,
              })
            : prev(method, payload, signal),
        );
        await bot.init();

        await bot.handleUpdate(callbackUpdate(`v1:cm:qa:${cursorOf(first)}`));

        expect(calls.at(-1)).toMatchObject({
          method: "sendMessage",
          payload: {
            text: expect.stringContaining("Не получилось показать экран"),
            reply_markup: {
              inline_keyboard: [
                [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
              ],
            },
          },
        });
        expect(identity.admitApplication).toHaveBeenCalledTimes(1);
        expect(records.at(-1)?.fields.error).toContain(
          "card rejected editMessageText",
        );
        expect(records.at(-1)?.fields.error).toContain(
          "card rejected sendMessage",
        );
      },
    );
  });

  describe("refused applications", () => {
    const applicationId = "0192f3a4-b5c6-7d8e-9f0a-00000000a001";
    const applicationToken = uuidToToken(applicationId);
    const blocked: RefusedApplication = {
      applicationId,
      identityId: "0192f3a4-b5c6-7d8e-9f0a-00000000b001",
      telegramUserId: 77n,
      telegramUsername: "refused",
      circle: "public",
      outcome: "blocked",
      decidedBy: { telegramUserId: 7n, telegramUsername: "admin" },
      decidedAt: { year: 2026, month: 10, day: 2, hours: 14, minutes: 5 },
    };

    // Identity отдаёт список по состоянию: после пересмотра человека в нём нет.
    function refusing(
      lists: readonly (readonly RefusedApplication[])[],
      changed = true,
    ) {
      const refusedApplications =
        vi.fn<ApplicationAdministrator["refusedApplications"]>();
      for (const list of lists) {
        refusedApplications.mockResolvedValueOnce({ kind: "ok", value: list });
      }
      const reconsiderApplication = vi
        .fn<ApplicationAdministrator["reconsiderApplication"]>()
        .mockResolvedValue({ kind: "ok", value: changed });
      return {
        ...resolvedIdentity("admin"),
        refusedApplications,
        reconsiderApplication,
      };
    }

    it("lists the refused with the outcome caption", async () => {
      const identity = refusing([
        [blocked, { ...blocked, circle: "member", outcome: "declined" }],
      ]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate("v1:cm:r"));

      expect(identity.refusedApplications).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        "community",
        expect.objectContaining({ useCase: "manage_community" }),
      );
      const text = JSON.stringify(calls.at(-1)?.payload);
      expect(text).toContain("@refused — заявка в аукцион, заблокирован");
      expect(text).toContain("@refused — заявка в сообщество, отклонена");
    });

    it("does not open the list for a non-administrator", async () => {
      const identity = {
        ...resolvedIdentity("member"),
        refusedApplications: vi
          .fn<ApplicationAdministrator["refusedApplications"]>()
          .mockResolvedValue({ kind: "forbidden" }),
      };
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate("v1:cm:r"));

      expect(identity.refusedApplications).not.toHaveBeenCalled();
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: "<b>Пересматривать отказы может только администратор.</b>",
          reply_markup: {
            inline_keyboard: [
              [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
            ],
          },
        },
      });
    });

    it("asks before reconsidering and names the consequence", async () => {
      const identity = refusing([[blocked]]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:rq:${applicationToken}:0`));

      expect(identity.reconsiderApplication).not.toHaveBeenCalled();
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: {
          text: "<b>Пересмотреть отказ?</b>\n\nБлокировка @refused снимется, и сразу откроется доступ к аукциону.",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "✔️ Да, пересмотреть",
                  callback_data: `v1:cm:ry:${applicationToken}:0`,
                },
                { text: "✖️ Нет", callback_data: "v1:cm:r:0" },
              ],
            ],
          },
        },
      });
    });

    it("reconsiders with one press and drops the person from the list", async () => {
      const identity = refusing([[]]);
      const { bot, calls, records } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:ry:${applicationToken}:0`));

      expect(identity.reconsiderApplication).toHaveBeenCalledWith(
        expect.objectContaining({ identityId: resolvedId }),
        applicationId,
        expect.objectContaining({ useCase: "manage_community" }),
      );
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "editMessageText",
      ]);
      expect(calls[0]?.payload).toMatchObject({ text: "Отказ пересмотрен." });
      expect(calls[1]?.payload).toMatchObject({
        text: "<b>Отказанные</b>\n\nПока никого.",
      });
      expectBoundary(records.at(-1), {
        level: "info",
        result: "ok",
        operation: "callback_query",
        use_case: "manage_community",
      });
    });

    it("answers already reconsidered when another administrator was first", async () => {
      const identity = refusing([[]], false);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:ry:${applicationToken}:0`));

      expect(calls[0]?.payload).toMatchObject({ text: "Уже пересмотрено." });
    });

    it("answers already reconsidered when the refusal left the list before the question", async () => {
      const identity = refusing([[]]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:rq:${applicationToken}:0`));

      expect(calls[0]?.payload).toMatchObject({ text: "Уже пересмотрено." });
      expect(calls[1]?.payload).toMatchObject({
        text: "<b>Отказанные</b>\n\nПока никого.",
      });
    });

    it("says why a declined refusal of a blocked profile stays", async () => {
      const identity = refusing([[blocked]]);
      identity.reconsiderApplication.mockResolvedValue({ kind: "not-refused" });
      const { bot, calls, records } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:cm:ry:${applicationToken}:0`));

      expect(calls[0]?.payload).toMatchObject({
        text: "Пересмотреть нельзя: профиль заблокирован.",
      });
      expectBoundary(records.at(-1), {
        level: "info",
        result: "ok",
        operation: "callback_query",
        use_case: "manage_community",
      });
    });

    it("opens a full page through the screen linter", async () => {
      const identity = refusing([
        Array.from({ length: 20 }, (_, index) => ({
          ...blocked,
          applicationId: `0192f3a4-b5c6-7d8e-9f0a-${index.toString(16).padStart(12, "0")}`,
          telegramUsername: `user${index}`,
        })),
      ]);
      const { bot, calls } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate("v1:cm:r:1"));

      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        "<b>Отказанные · 2 из 3</b>",
      );
    });
  });

  // Полные экраны проходят через линтер экранов: потолок рядов, словарь и
  // ряд возврата проверяются на странице из восьми строк, а не на пустой.
  it.each([
    ["v1:cm:l:m1", "Состав сообщества · 2 из 3"],
    ["v1:cm:l:g1", "Состав сообщества · 2 из 3"],
    ["v1:cm:l:o1", "Состав сообщества · 2 из 3"],
    ["v1:cm:u:1", "Разрешённые ники · 2 из 3"],
  ])("opens the full community list %s", async (data, title) => {
    const people = (circle: "member" | "guest", from: number) =>
      Array.from({ length: 20 }, (_, index) => ({
        identityId: `0192f3a4-b5c6-7d8e-9f0a-${(from + index).toString(16).padStart(12, "0")}`,
        telegramUsername: `user${from + index}`,
        circle,
        auctionModeration: circle === "member",
        auctionRunning: false,
      }));
    const identity = {
      ...resolvedIdentity("admin"),
      community: vi
        .fn<CommunityAdministrator["community"]>()
        .mockResolvedValue({
          kind: "ok",
          value: {
            members: [...people("guest", 0), ...people("member", 100)],
            allowedUsernames: Array.from(
              { length: 20 },
              (_, index) => `nick${index}`,
            ),
          },
        }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate(data));

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringContaining(`<b>${title}</b>`) },
    });
  });

  // Допуск ушёл из состава в «Заявки» (PER-547): кнопка прежней очереди
  // ничего не допускает, а её «Ожидают допуска» открывает очередь заявок.
  it("admits nobody under a button of the former community queue", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(
        `v1:community:admit:${uuidToToken("0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60")}`,
      ),
    );

    expect(JSON.stringify(calls)).not.toContain("Человек допущен.");
  });

  it("lets Identity refuse community management for a non-admin", async () => {
    const community = vi
      .fn<CommunityAdministrator["community"]>()
      .mockResolvedValue({ kind: "forbidden" });
    const identity = { ...resolvedIdentity("member"), community };
    const { bot, calls, records } = createHarness(identity);
    await bot.init();
    // Старая кнопка из меню бот не сторожит: право решает Identity, а отказ
    // звучит без имени сервиса.
    await bot.handleUpdate(callbackUpdate("v1:community:list"));

    expect(community).toHaveBeenCalledOnce();
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Управлять составом сообщества может только администратор.",
        ),
      },
    });
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "authorization",
      use_case: "manage_community",
    });
  });

  it("keeps Identity unavailability distinct from a hub access refusal", async () => {
    const identity: IdentityResolver = {
      resolve: async () => ({ kind: "unavailable", cause: new Error("down") }),
    };
    const { bot, calls, records } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toContain("Это на моей стороне");
    expect(sendMessageText(calls[0])).not.toBe(
      refusalText(pendingHubAccessText(resolvedId, undefined)),
    );
    expect(sendMessageText(calls[0])).not.toBe(
      refusalText(blockedHubAccessText),
    );
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "dependency_unavailable",
    });
  });

  it("logs a missing meetup as visibility, not as hub access", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "claim-pending-attendance"
        ? { kind: "attendance-claims", claims: [] }
        : { kind: "meetup-not-found" },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity(), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expect(sendMessageText(calls[0])).toBe(
      refusalText("Сходка не найдена или больше недоступна."),
    );
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "visibility",
      use_case: "view_meetup",
    });
    expect(records[0]?.fields.error).toBe("meetup_not_visible");
  });

  it("renders an empty meetup list as an empty state", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    // Переход приходит правкой экрана, всплывающего окна нет.
    expect(calls[0]?.method).toBe("answerCallbackQuery");
    expect(calls[0]?.payload).not.toHaveProperty("text");
    // «Сходки» — раздел под меню: «Архив» — его дочерний экран, последний
    // ряд — «‹ Меню» (PER-592).
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: emptyMeetupsText,
        parse_mode: "HTML",
        reply_markup: {
          inline_keyboard: [
            meetupActionsRow,
            [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
          ],
        },
      },
    });
  });

  // «‹ Меню» и прежние кнопки «Меню» в чатах открывают корневое меню на
  // месте нажатого экрана (PER-592).
  it("opens the menu from a menu button by editing the same message", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [],
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:start"));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "list-visible-meetups" }),
    );
    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageText",
    ]);
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: { message_id: 9, text: menuText },
    });
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "find_meetup",
    });
  });

  it("groups dated meetups before meetups without a date", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Без даты",
          visibility: "visible" as const,
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf",
          title: "Настолки",
          schedule: { year: 2026, month: 8, day: 15 },
          visibility: "visible" as const,
        },
      ],
    });
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-08-01T12:00Z") });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Сходки</b>\n\n1. 15 августа, сб — Настолки\n2. Без даты (Без даты)",
        reply_markup: {
          inline_keyboard: [
            meetupActionsRow,
            [
              {
                text: "1 · 15 авг · Настолки",
                callback_data: "v1:view:AZjypHwefTqbIU-OEqs0zw",
              },
            ],
            [
              {
                text: "2 · Без даты",
                callback_data: "v1:view:AZjypHwefTqbIU-OEqs0zg",
              },
            ],
            [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
          ],
        },
      },
    });
  });

  it("marks a hidden meetup in the hub", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Черновик",
          visibility: "hidden" as const,
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf",
          title: "Настолки",
          visibility: "visible" as const,
        },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Сходки</b>\n\n1. Черновик (скрыта, Без даты)\n2. Настолки (Без даты)",
      },
    });
  });

  it("labels a draft without a title in the hub", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "",
          visibility: "visible" as const,
        },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Сходки</b>\n\n1. Без названия (Без даты)",
        reply_markup: {
          inline_keyboard: expect.arrayContaining([
            [
              {
                text: "1 · Без названия",
                callback_data: "v1:view:AZjypHwefTqbIU-OEqs0zg",
              },
            ],
          ]),
        },
      },
    });
  });

  it("labels a cancelled draft without a title in the archive", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "archived-meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "",
          visibility: "hidden" as const,
          status: "cancelled" as const,
        },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:archive"));
    const text = (calls[1] as { payload: { text: string } } | undefined)
      ?.payload.text;
    expect(text).toContain("1. Без названия (отменена)");
  });

  it("offers the hidden meetups and the refused in their management groups", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:manage:g:m"));
    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));
    expect(JSON.stringify(calls[1]?.payload)).toContain(
      '{"text":"Скрытые сходки","callback_data":"v1:manage:hidden"}',
    );
    expect(JSON.stringify(calls[3]?.payload)).toContain(
      '{"text":"Отказанные","callback_data":"v1:cm:r"}',
    );
  });

  it("lists only hidden meetups in the hidden section", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "",
          visibility: "hidden" as const,
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf",
          title: "Настолки",
          schedule: { year: 2026, month: 8, day: 15 },
          visibility: "visible" as const,
        },
      ],
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:manage:hidden"));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "list-visible-meetups" }),
    );
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Скрытые сходки</b>\n\n• Без названия",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Без названия",
                callback_data: "v1:view:AZjypHwefTqbIU-OEqs0zg",
              },
            ],
            [
              {
                text: "‹ Сходки и объявления",
                callback_data: "v1:manage:g:m",
              },
            ],
          ],
        },
      },
    });
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "find_meetup",
    });
  });

  it("shows an empty hidden section when Meetups returns nothing hidden", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf",
          title: "Настолки",
          visibility: "visible" as const,
        },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:manage:hidden"));
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Скрытых сходок нет."),
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "‹ Сходки и объявления",
                callback_data: "v1:manage:g:m",
              },
            ],
          ],
        },
      },
    });
  });

  it("renders an empty archive as an empty state", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "archived-meetup-list",
      meetups: [],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:archive"));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "list-archived-meetups" }),
    );
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringContaining("Архив пока пуст") },
    });
  });

  it("distinguishes held, cancelled and past meetups in the archive", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "archived-meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Состоялась",
          visibility: "visible" as const,
          status: "held" as const,
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf",
          title: "Отменена",
          visibility: "visible" as const,
          status: "cancelled" as const,
        },
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34d0",
          title: "Прошла",
          visibility: "visible" as const,
          status: "past" as const,
        },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:archive"));
    const text = (calls[1] as { payload: { text: string } } | undefined)
      ?.payload.text;
    expect(text).toContain("Состоялась (состоялась)");
    expect(text).toContain("Отменена (отменена)");
    expect(text).toContain("Прошла (прошла)");
  });

  it("shows a hold confirmation and executes only after confirming", async () => {
    const meetup = publishedMeetup();
    const held = { ...meetup, lifecycle: "held" as const };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : { kind: "meetup-state-changed", action: "hold", meetup: held },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:hold:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Отметить сходку состоявшейся?</b>\n\n<b>Настолки</b>\nОтменить нельзя: состоявшаяся сходка в план не возвращается.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "✔️ Да, отметить состоявшейся",
                callback_data:
                  "v1:manage:confirm-hold:AZLzpLXGfY6fChssPU5fYA:1",
              },
              {
                text: "✖️ Нет",
                callback_data: "v1:manage:finish:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
          ],
        },
      },
    });

    await bot.handleUpdate(
      callbackUpdate("v1:manage:confirm-hold:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(execute).toHaveBeenLastCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ADMIN_RIGHTS,
      },
      intent: "change-meetup-state",
      action: "hold",
      meetupId: meetup.id,
      requestId: expect.any(String),
      useCase: "update_meetup",
      deadlineAt: expect.any(Number),
    });
  });

  it("answers a stale hold button on an already held meetup without confirming", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), lifecycle: "held" },
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:hold:AZLzpLXGfY6fChssPU5fYA"),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringContaining("уже отмечена состоявшейся") },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("renders Meetups unavailability as E-05 instead of an empty list", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "dependency-rejected",
      reason: "unavailable",
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    // Экран на время ожидания не правится: после сбоя соседа заменять нечего,
    // и последним человек видит кадр E-05.
    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageText",
    ]);
    expect(calls[0]?.payload).not.toHaveProperty("text");
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Не получилось загрузить сходки"),
        reply_markup: {
          inline_keyboard: [
            [{ text: "Повторить", callback_data: "v1:nav:hub" }],
          ],
        },
      },
    });
  });

  it("renders a dispatcher rejection as E-05 instead of going silent", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "rejected",
      reason: "meetups-not-configured",
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("Не получилось загрузить сходки"),
      },
    });
  });

  it("fails closed on a callback and edits the screen after acknowledging it", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const identity: IdentityResolver = {
      resolve: async () => ({ kind: "unavailable", cause: new Error("down") }),
    };
    const { bot, calls, records } = createHarness(identity, { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));

    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageText",
    ]);
    expect(calls[1]).toMatchObject({
      payload: {
        text: expect.stringContaining("Это на моей стороне"),
        reply_markup: {
          inline_keyboard: [
            [{ text: "Повторить", callback_data: "v1:nav:hub" }],
          ],
        },
      },
    });
    expect(execute).not.toHaveBeenCalled();
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "dependency_unavailable",
      operation: "callback_query",
      use_case: "find_meetup",
    });
  });

  it("records an Identity refusal while handling a form answer", async () => {
    let available = true;
    const identity: IdentityResolver = {
      resolve: async () =>
        available
          ? {
              kind: "resolved",
              identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
              rights: ["access-hub", "place-bids", "manage-meetups"],
              blocked: false,
            }
          : { kind: "unavailable", cause: new Error("down") },
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "ask",
      field: "title",
      meetup: {
        id: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
        title: "",
        description: "",
        venue: "",
        lifecycle: "planned",
        visibility: "hidden",
        author: "0192f0a0-0000-7000-8000-00000000a001",
        organizers: [],
        version: 1,
        materials: [],
      },
    });
    const { bot, calls, records } = createHarness(identity, { execute });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:new:AZLzpLXGfY6fChssPU5fYA"),
    );
    available = false;
    await bot.handleUpdate(
      replyUpdate({
        text: "Настолки",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(sendMessageText(calls.at(-1))).toContain("Это на моей стороне");
    expectBoundary(records.at(-1), {
      level: "error",
      result: "error",
      error_category: "dependency_unavailable",
      use_case: "create_meetup",
    });
  });

  it("recovers a one-field edit from the replied bot message after restart", async () => {
    const meetup = publishedMeetup();
    const updated = { ...meetup, venue: "Новый зал" };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : { kind: "meetup-updated", meetup: updated },
    );
    const first = createHarness(resolvedIdentity("admin"), { execute });
    await first.bot.init();
    await first.bot.handleUpdate(
      callbackUpdate("v1:manage:field:AZLzpLXGfY6fChssPU5fYA:venue"),
    );
    const question = first.calls.find((call) => call.method === "sendMessage");
    const questionText = sendMessageText(question);
    expect(questionText).toContain("Новое место встречи?");
    expect(questionText).toContain("нажми, чтобы скопировать");
    expect(questionText).toContain("<code>Циферблат</code>");
    expect(questionText).not.toContain("Шаг:");
    expect(questionText).not.toContain("v1:manage");
    // Шаг лежит в кнопке «Отмена», а не в тексте вопроса.
    expect(question?.payload).toMatchObject({
      parse_mode: "HTML",
      reply_markup: {
        force_reply: true,
        inline_keyboard: [
          [
            {
              text: "Отмена",
              callback_data: "v1:q:fe:AZLzpLXGfY6fChssPU5fYA:venue:42",
            },
          ],
        ],
      },
    });

    const restarted = createHarness(resolvedIdentity("admin"), { execute });
    await restarted.bot.init();
    await restarted.bot.handleUpdate(
      replyUpdate({
        text: "Новый зал",
        fromId: 42,
        replyMessageId: lastQuestionId(first.calls),
        replyFromId: 1,
        replyText: questionText,
        replyMarkup: (
          question?.payload as { reply_markup?: unknown } | undefined
        )?.reply_markup,
      }),
    );

    expect(execute).toHaveBeenLastCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ADMIN_RIGHTS,
      },
      intent: "update-meetup-field",
      field: "venue",
      value: "Новый зал",
      meetupId: meetup.id,
      requestId: expect.any(String),
      useCase: "update_meetup",
      deadlineAt: expect.any(Number),
    });
    // Ответ на вопрос — одно сообщение: экран исхода с названием сходки.
    // Вопрос закрывается после него: упавшая отправка не теряет шаг.
    const answered = restarted.calls.slice(-2);
    expect(answered.map((call) => call.method)).toEqual([
      "sendMessage",
      "editMessageReplyMarkup",
    ]);
    expect(sendMessageText(answered[0])).toBe(
      "<b>Изменение сохранено</b>\n\n<b>Настолки</b>",
    );
    expect(JSON.stringify(answered[0]?.payload)).toContain("‹ Управление");
  });

  // Вопрос после рестарта знает, кому задан, из своей кнопки, и чужой ответ
  // отбрасывает так же, как до рестарта (PER-461).
  it.each([
    { data: "v1:q:fe:AZLzpLXGfY6fChssPU5fYA:venue:42", kind: "a field" },
    { data: "v1:q:pm:AZLzpLXGfY6fChssPU5fYA:42", kind: "a publish moment" },
  ])(
    "ignores a foreign answer to $kind question after restart",
    async ({ data }) => {
      const execute = vi.fn<Dispatcher["execute"]>();
      const restarted = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await restarted.bot.init();
      await restarted.bot.handleUpdate(
        replyUpdate({
          text: "05.10.2026 19:00",
          fromId: 7,
          replyMessageId: 77,
          replyFromId: 1,
          replyText: "Вопрос",
          replyMarkup: cancel(data),
        }),
      );

      expect(execute).not.toHaveBeenCalled();
      expect(restarted.calls).toEqual([]);
    },
  );

  it("asks before unpublishing and refusal performs no state command", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:unpublish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Скрыть сходку из общего списка?</b>\n\n<b>Настолки</b>",
        reply_markup: {
          inline_keyboard: [
            [
              {
                // Скрытие обратимо, поэтому кнопка не красится.
                text: "✔️ Да, скрыть из списка",
                // Версия сходки на экране едет в «Да» (PER-472).
                callback_data:
                  "v1:manage:confirm-unpublish:AZLzpLXGfY6fChssPU5fYA:1",
              },
              {
                text: "✖️ Нет",
                callback_data: "v1:manage:publication:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
          ],
        },
      },
    });

    await bot.handleUpdate(
      callbackUpdate("v1:manage:publication:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(execute).toHaveBeenCalledTimes(2);
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
  });

  // «Да» несёт версию, которую человек видел, и она уходит в команду;
  // кнопка прошлого релиза без версии работает по-прежнему (PER-472).
  it.each([
    [
      "v1:manage:confirm-unpublish:AZLzpLXGfY6fChssPU5fYA:7",
      { expectedVersion: 7 },
    ],
    ["v1:manage:confirm-unpublish:AZLzpLXGfY6fChssPU5fYA", {}],
  ])("passes the version of %s to the state command", async (data, version) => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-state-changed",
      action: "unpublish",
      meetup: { ...meetup, visibility: "hidden" },
    });
    const { bot } = createHarness(resolvedIdentity("admin"), { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(data));

    const request = execute.mock.calls.at(-1)?.[0];
    expect(request).toMatchObject({
      intent: "change-meetup-state",
      action: "unpublish",
      ...version,
    });
    if (!("expectedVersion" in version)) {
      expect(request).not.toHaveProperty("expectedVersion");
    }
  });

  // Экран «Управление» и его подэкраны отрисовываются харнессом: линтер
  // видит только отправленные экраны, и без прохода по ним их правила не
  // проверяются (PER-910, PER-937).
  it("opens management and its sub-screens", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:open:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "<h1>Управление</h1>",
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"callback_data":"v1:manage:fields:AZLzpLXGfY6fChssPU5fYA"',
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"callback_data":"v1:manage:publication:AZLzpLXGfY6fChssPU5fYA"',
    );

    await bot.handleUpdate(
      callbackUpdate("v1:manage:fields:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "<b>Редактировать</b>",
    );

    await bot.handleUpdate(
      callbackUpdate("v1:manage:publication:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Запланирована · видна в списке",
    );

    // Старые данные «Завершить или отменить» из прошлых сообщений открывают
    // объединённый экран (PER-937).
    await bot.handleUpdate(
      callbackUpdate("v1:manage:finish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain("🚫 Отменить");
  });

  // У отменённой сходки «Управление» открывается: там остаются рассылка и
  // состав (PER-910). У состоявшейся «Завершить или отменить» отказывает:
  // подтверждение там не изменило бы состояние.
  it("opens management of a cancelled meetup and refuses finish on a held one", async () => {
    const cancelled = { ...publishedMeetup(), lifecycle: "cancelled" as const };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: cancelled,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:open:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain("Рассылка");
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain("Организаторы");
    expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain("уже отменена");

    const held = { ...publishedMeetup(), lifecycle: "held" as const };
    execute.mockResolvedValue({ kind: "meetup-card", meetup: held });
    await bot.handleUpdate(
      callbackUpdate("v1:manage:finish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Сходка уже отмечена состоявшейся.",
    );
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ intent: "change-meetup-state" }),
    );
  });

  // Исход скрытия и снятия отложенной публикации — свой экран с возвратом в
  // «Управление» (PER-910, вариант A дизайн-кода «Возвраты»).
  it.each([
    {
      action: "unpublish",
      data: "v1:manage:confirm-unpublish:AZLzpLXGfY6fChssPU5fYA:1",
      shown: "Сходка скрыта",
      meetup: { visibility: "hidden" as const },
    },
    {
      action: "unschedule",
      data: "v1:manage:confirm-unschedule:AZLzpLXGfY6fChssPU5fYA:1",
      shown: "Отложенная публикация отменена",
      meetup: { visibility: "hidden" as const },
    },
  ] as const)("returns the $action outcome to management", async (test) => {
    const meetup = { ...publishedMeetup(), ...test.meetup };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-state-changed",
      action: test.action,
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(test.data));

    const shown = calls.findLast(
      (call) =>
        call.method === "editMessageText" || call.method === "sendMessage",
    );
    expect(JSON.stringify(shown?.payload)).toContain(test.shown);
    expect(JSON.stringify(shown?.payload)).toContain(
      '"text":"‹ Управление","callback_data":"v1:manage:open:AZLzpLXGfY6fChssPU5fYA"',
    );
  });

  // Конфликт и «уже такое состояние» — тоже исходы: у скрытия и отметки они
  // ведут в «Управление», у отмены — на карточку (PER-910, PER-472).
  it("returns unchanged and conflicting state actions to management", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValueOnce({ kind: "conflict", action: "hold", meetup })
      .mockResolvedValueOnce({
        kind: "meetup-state-unchanged",
        reason: "already-hidden",
        meetup: { ...meetup, visibility: "hidden" },
      });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    for (const data of [
      "v1:manage:confirm-hold:AZLzpLXGfY6fChssPU5fYA:1",
      "v1:manage:confirm-unpublish:AZLzpLXGfY6fChssPU5fYA:1",
    ]) {
      await bot.handleUpdate(callbackUpdate(data));
      const shown = calls.findLast(
        (call) =>
          call.method === "editMessageText" || call.method === "sendMessage",
      );
      expect(JSON.stringify(shown?.payload)).toContain(
        '"text":"‹ Управление","callback_data":"v1:manage:open:AZLzpLXGfY6fChssPU5fYA"',
      );
    }
  });

  it("executes cancellation only from the confirmation callback", async () => {
    const meetup = publishedMeetup();
    const cancelled = { ...meetup, lifecycle: "cancelled" as const };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : {
            kind: "meetup-state-changed",
            action: "cancel",
            meetup: cancelled,
          },
    );
    const { bot } = createHarness(resolvedIdentity("admin"), { execute });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:cancel:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(execute).toHaveBeenCalledTimes(1);
    await bot.handleUpdate(
      callbackUpdate("v1:manage:confirm-cancel:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(execute).toHaveBeenLastCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ADMIN_RIGHTS,
      },
      intent: "change-meetup-state",
      action: "cancel",
      meetupId: meetup.id,
      requestId: expect.any(String),
      useCase: "update_meetup",
      deadlineAt: expect.any(Number),
    });
  });

  // Отмена сходки с идущими торгами называет последствие для аукциона до
  // подтверждения (PER-606; ADR-064, дополнение 2026-10-12): с числом
  // проданных, а без ответа Auction — условно. Без торгов подтверждение
  // прежнее, и другие шаги управления последствия не просят.
  it("names the consequence for the auction before a meetup cancel is confirmed", async () => {
    const meetup = publishedMeetup();
    for (const [consequence, line] of [
      [
        { kind: "trading", sold: 3 },
        "У сходки идут торги: аукцион будет отменён, проданные лоты (3) останутся проданными.",
      ],
      [
        { kind: "unknown" },
        "Если у сходки идут торги, аукцион будет отменён; проданные лоты останутся проданными.",
      ],
      [undefined, undefined],
    ] as const) {
      const execute = vi.fn<Dispatcher["execute"]>(async () => ({
        kind: "meetup-card",
        meetup,
        ...(consequence === undefined
          ? {}
          : { cancelConsequence: consequence }),
      }));
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:manage:cancel:AZLzpLXGfY6fChssPU5fYA"),
      );
      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "view-meetup",
          withCancelConsequence: true,
        }),
      );
      const payload = calls.at(-1)?.payload as { text?: string } | undefined;
      const text = String(payload?.text);
      expect(text).toContain("Отменить сходку?");
      if (line === undefined) {
        expect(text).not.toContain("аукцион будет отменён");
      } else {
        expect(text).toContain(line);
      }

      await bot.handleUpdate(
        callbackUpdate("v1:manage:hold:AZLzpLXGfY6fChssPU5fYA"),
      );
      expect(execute.mock.lastCall?.[0]).not.toHaveProperty(
        "withCancelConsequence",
      );
    }
  });

  it("answers an old management button from an already cancelled meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), lifecycle: "cancelled" },
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:cancel:AZLzpLXGfY6fChssPU5fYA"),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringContaining("уже отменена") },
    });
    expect(execute).toHaveBeenCalledTimes(1);
  });

  it("refuses a stale republish button from a cancelled meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: {
        ...publishedMeetup(),
        lifecycle: "cancelled",
        visibility: "hidden",
      },
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:republish:AZLzpLXGfY6fChssPU5fYA"),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringContaining("уже отменена") },
    });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
  });

  it("republishes a hidden meetup from the status screen", async () => {
    const hidden = { ...publishedMeetup(), visibility: "hidden" as const };
    const visible = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: hidden }
        : { kind: "published", meetup: visible },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:republish:AZLzpLXGfY6fChssPU5fYA"),
    );

    // Публикация выходит наружу и идёт через выбор; «Отмена» вернёт в
    // «Публикацию», кнопки несут версию показанного снимка.
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ intent: "publish-meetup" }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Опубликовать сходку?</b>\n\n<b>Настолки</b>\nСходка станет видна участникам. Оповещение о новой сходке уходит только по первой кнопке и только при первой публикации.",
      },
    });
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"Опубликовать и оповестить","callback_data":"v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1"',
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"Опубликовать без оповещения","callback_data":"v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1:s"',
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"text":"Отмена","callback_data":"v1:manage:publication:AZLzpLXGfY6fChssPU5fYA"',
    );

    await bot.handleUpdate(
      callbackUpdate("v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1"),
    );

    expect(execute).toHaveBeenLastCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ADMIN_RIGHTS,
      },
      intent: "publish-meetup",
      meetupId: visible.id,
      expectedVersion: 1,
      requestId: expect.any(String),
      useCase: "update_meetup",
      deadlineAt: expect.any(Number),
    });
    expect(calls.at(-1)).toMatchObject({ method: "editMessageText" });
  });

  // Исход публикации из «Публикации» ведёт в «Управление» (PER-910) и тогда,
  // когда подтверждение устарело или публикация уже прошла (PER-472).
  it.each([
    {
      name: "conflict",
      result: { kind: "conflict", meetup: publishedMeetup() },
      shown: "Сходка уже изменилась",
    },
    {
      name: "repeated publication",
      result: {
        kind: "published",
        meetup: publishedMeetup(),
        repeated: true,
      },
      shown: "Сходка уже опубликована",
    },
  ] as const)(
    "returns a $name publication outcome to management",
    async ({ result, shown }) => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue(result);
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1"),
      );

      const shownCall = calls.findLast(
        (call) =>
          call.method === "editMessageText" || call.method === "sendMessage",
      );
      expect(JSON.stringify(shownCall?.payload)).toContain(shown);
      expect(JSON.stringify(shownCall?.payload)).toContain(
        '"text":"‹ Управление","callback_data":"v1:manage:open:AZLzpLXGfY6fChssPU5fYA"',
      );
    },
  );

  /// Конфликт версий — не молчаливая перезапись и не общий сбой: человек видит
  /// актуальные данные рядом со своим несохранённым вводом, а повторить правку
  /// может, только отправив значение заново (PER-78).
  it("shows the current meetup and the saved value on a version conflict", async () => {
    const changed = { ...publishedMeetup(), title: "Чужая правка", version: 2 };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValueOnce({
      kind: "conflict",
      meetup: changed,
      field: "title",
      input: "Моя правка",
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:new:AZLzpLXGfY6fChssPU5fYA"),
    );
    await bot.handleUpdate(
      replyUpdate({
        text: "Моя правка",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const conflict = sentMessages(calls).at(-1);
    expect(conflict).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining(
          "<b>Сходка уже изменилась</b>\n\nТвои изменения не сохранены. Проверь актуальные данные и повтори.",
        ),
      },
    });
    expect(sendMessageText(conflict)).toContain("Сейчас: Чужая правка");
    expect(sendMessageText(conflict)).toContain("Твоё значение: Моя правка");
    // Исход не вопрос: ответ ждёт «Ввести заново», а прежний вопрос закрыт.
    expect(JSON.stringify(conflict?.payload)).not.toContain("force_reply");
    expect(JSON.stringify(conflict?.payload)).toContain(
      '"text":"Ввести заново","callback_data":"v1:manage:draft:AZLzpLXGfY6fChssPU5fYA:title"',
    );
    expect(calls.at(-1)?.method).toBe("editMessageReplyMarkup");
    expectBoundary(records.at(-1), {
      level: "warn",
      result: "error",
      error_category: "invariant",
      use_case: "create_meetup",
    });
    expect(records.at(-1)?.fields.error).toBe("version_conflict");
  });

  it("asks to confirm publication again after a version conflict", async () => {
    const changed = { ...publishedMeetup(), version: 2 };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "conflict",
      meetup: changed,
    });
    const { bot, calls, records } = createHarness(resolvedIdentity(), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining(
          "Проверь данные и выбери публикацию ещё раз.",
        ),
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Опубликовать и оповестить",
                callback_data: "v1:manage:publish:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
            [
              {
                text: "Опубликовать без оповещения",
                callback_data: "v1:manage:publish:AZLzpLXGfY6fChssPU5fYA:s",
              },
            ],
            [
              {
                text: "Отмена",
                callback_data: "v1:view:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
          ],
        },
      },
    });
    expectBoundary(records.at(-1), {
      level: "warn",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
      use_case: "create_meetup",
    });
  });

  it("answers a cancellation version conflict with an outcome screen", async () => {
    const meetup = publishedMeetup();
    const changed = { ...meetup, version: 2 };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : { kind: "conflict", meetup: changed, action: "cancel" },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:cancel:AZLzpLXGfY6fChssPU5fYA"),
    );
    await bot.handleUpdate(
      callbackUpdate("v1:manage:confirm-cancel:AZLzpLXGfY6fChssPU5fYA"),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Сходка уже изменилась</b>\n\n<b>Настолки</b>\n\nТвои изменения не сохранены. Проверь актуальные данные и повтори.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "‹ Сходка",
                callback_data: "v1:view:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
          ],
        },
      },
    });
    expectBoundary(records.at(-1), {
      level: "warn",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
      use_case: "update_meetup",
    });
  });

  it("confirms a draft publication with the version it shows", async () => {
    const draft = { ...publishedMeetup(), visibility: "hidden" as const };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: draft }
        : { kind: "published", meetup: publishedMeetup() },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:republish:AZLzpLXGfY6fChssPU5fYA:d"),
    );
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ intent: "publish-meetup" }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Опубликовать сходку?</b>\n\n<b>Настолки</b>\nСходка станет видна участникам. Оповещение о новой сходке уходит только по первой кнопке и только при первой публикации.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Опубликовать и оповестить",
                callback_data: "v1:manage:publish:AZLzpLXGfY6fChssPU5fYA:1",
              },
            ],
            [
              {
                text: "Опубликовать без оповещения",
                callback_data: "v1:manage:publish:AZLzpLXGfY6fChssPU5fYA:1:s",
              },
            ],
            [
              {
                text: "Отмена",
                callback_data: "v1:manage:draft:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
          ],
        },
      },
    });

    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA:1"),
    );
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "publish-meetup",
        expectedVersion: 1,
        useCase: "create_meetup",
      }),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "<b>Сходка опубликована</b>",
    );
  });

  it("publishes a draft silently when the organizer chooses not to notify", async () => {
    const draft = { ...publishedMeetup(), visibility: "hidden" as const };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: draft }
        : { kind: "published", meetup: publishedMeetup() },
    );
    const { bot } = createHarness(resolvedIdentity("admin"), { execute });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:republish:AZLzpLXGfY6fChssPU5fYA:d"),
    );
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA:1:s"),
    );
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "publish-meetup",
        expectedVersion: 1,
        silent: true,
        useCase: "create_meetup",
      }),
    );
  });

  it("answers a publication confirmed over a changed meetup with an outcome screen", async () => {
    const changed = {
      ...publishedMeetup(),
      visibility: "hidden" as const,
      version: 2,
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "conflict",
      meetup: changed,
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA:1"),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Сходка уже изменилась</b>\n\n<b>Настолки</b>\n\nТвои изменения не сохранены. Проверь актуальные данные и повтори.",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "‹ Сходка",
                callback_data: "v1:view:AZLzpLXGfY6fChssPU5fYA",
              },
            ],
          ],
        },
      },
    });
    expectBoundary(records.at(-1), {
      level: "warn",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
      use_case: "create_meetup",
    });
  });

  it.each([
    {
      name: "already published",
      meetup: publishedMeetup(),
      shown: "<b>Сходка уже опубликована</b>",
    },
    {
      name: "untitled",
      meetup: {
        ...publishedMeetup(),
        title: "",
        visibility: "hidden" as const,
      },
      shown: "У сходки нет названия",
    },
  ])(
    "answers the publish button on an $name meetup without a confirmation",
    async ({ meetup, shown }) => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate("v1:manage:republish:AZLzpLXGfY6fChssPU5fYA:d"),
      );

      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(shown);
      expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain(
        "Опубликовать сходку?",
      );
      expect(execute).toHaveBeenCalledTimes(1);
    },
  );

  it("rebuilds an outdated callback from current Meetups state", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v2:nav:hub"));

    expect(calls[0]?.method).toBe("answerCallbackQuery");
    expect(execute).toHaveBeenCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ["access-hub", "place-bids", "organize-meetups"],
      },
      intent: "list-visible-meetups",
      requestId: expect.any(String),
      useCase: "find_meetup",
      deadlineAt: expect.any(Number),
    });
    expect(calls[1]).toMatchObject({
      method: "editMessageText",
      payload: { text: expect.stringContaining("ни одной запланированной") },
    });
  });

  it("edits the pressed screen into the publication outcome with a start link", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : { kind: "published", meetup },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(calls.some((call) => call.method.startsWith("send"))).toBe(false);
    const edited = calls.find((call) => call.method === "editMessageText");
    expect(edited?.payload).toMatchObject({
      text: "<b>Сходка опубликована</b>\n\n<b>Настолки</b>\n\nТеперь она видна в списке. Ссылка для чата: https://t.me/stub_bot?start=m_AZLzpLXGfY6fChssPU5fYA",
      parse_mode: "HTML",
    });
    // Исход публикации — свой экран: рядов карточки на нём нет, возврат —
    // «‹ Управление».
    expect(JSON.stringify(edited?.payload)).toContain(
      '"text":"‹ Сходка","callback_data":"v1:view:AZLzpLXGfY6fChssPU5fYA"',
    );
    expect(JSON.stringify(edited?.payload)).not.toContain("v1:manage:open:");
    expect(JSON.stringify(edited?.payload)).not.toContain("v1:mm:list:");
    // Ряды карточки — после «‹ Сходка».
    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "v1:manage:open:AZLzpLXGfY6fChssPU5fYA",
    );
    const published = records.find(
      (record) => record.message === "meetup published",
    );
    expectBoundary(published, {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "create_meetup",
    });
    expect(published?.fields.meetup_id).toBe(
      "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
    );
    expect(JSON.stringify(published?.fields)).not.toContain("start=");
    expect(JSON.stringify(published?.fields)).not.toContain("m_AZL");
    expect(published?.fields).not.toHaveProperty("payload");
    expect(published?.fields).not.toHaveProperty("link");
  });

  it("answers a double publish tap with one publication message", async () => {
    const meetup = publishedMeetup();
    // Второе нажатие use case отдаёт карточкой: сходка уже видна (E-09).
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValueOnce({ kind: "published", meetup })
      .mockResolvedValueOnce({ kind: "published", meetup, repeated: true });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(calls.filter((call) => call.method.startsWith("send"))).toHaveLength(
      0,
    );
    const announced = calls.filter((call) =>
      JSON.stringify(call.payload).includes("Сходка опубликована"),
    );
    expect(announced).toHaveLength(1);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("<b>Настолки</b>"),
      },
    });
    // Правка стёрла сообщение первой публикации, но ссылка для чата осталась
    // на экране (PER-461).
    expect(calls.at(-1)?.payload).toMatchObject({
      text: "<b>Сходка уже опубликована</b>\n\n<b>Настолки</b>\n\nСсылка для чата: https://t.me/stub_bot?start=m_AZLzpLXGfY6fChssPU5fYA",
    });
  });

  it("redraws a stale preview by the current state without a new message", async () => {
    const current = { ...publishedMeetup(), title: "Настолки у Лёши" };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "published",
      meetup: current,
      repeated: true,
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackMessageUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA", {
        text: "Проверь сходку\n\nНастолки",
      }),
    );
    expect(calls.filter((call) => call.method.startsWith("send"))).toHaveLength(
      0,
    );
    expect(JSON.stringify(calls)).not.toContain("Сходка опубликована");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("<b>Настолки у Лёши</b>"),
      },
    });
    expectBoundary(
      records.find((record) => record.message === "meetup published"),
      {
        level: "info",
        result: "ok",
        operation: "callback_query",
        use_case: "create_meetup",
      },
    );
  });

  it("records meetup_id when publication is rejected", async () => {
    const counted = vi.spyOn(failures, "countFailure");
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "dependency-rejected",
      reason: "forbidden",
    });
    const { bot, records } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    const rejected = records.find(
      (record) => record.message === "meetup publish rejected",
    );
    expectBoundary(rejected, {
      level: "warn",
      result: "error",
      error_category: "authorization",
      operation: "callback_query",
      use_case: "create_meetup",
    });
    expect(counted).toHaveBeenCalledOnce();
    expect(counted).toHaveBeenCalledWith("authorization");
    expect(rejected?.fields.meetup_id).toBe(
      "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
    );
    expect(JSON.stringify(rejected?.fields)).not.toContain("start=");
    expect(JSON.stringify(rejected?.fields)).not.toContain("m_AZL");
  });

  it("redraws the card when the status publish button repeats a publication", async () => {
    const meetup = publishedMeetup();
    // Снимок ещё скрыт, но между чтениями сходку опубликовали: use case
    // отдаёт повтор, и кнопка статуса рисует его той же карточкой.
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: { ...meetup, visibility: "hidden" } }
        : { kind: "published", meetup, repeated: true },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1"),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: expect.stringContaining("<b>Сходка уже опубликована</b>"),
      },
    });
    expect(
      records.find((record) => record.message === "meetup published"),
    ).toBeDefined();
  });

  // Текст отказа сервиса несёт метку: она не должна дойти ни до одного вызова
  // Bot API, но обязана остаться в записи границы вместе с кодом (PER-397).
  const leak = "SENTINEL-397 expected_version must be positive";
  const rejection = (code: Code) => ({
    kind: "dependency-rejected" as const,
    reason: "invalid" as const,
    cause: new ConnectError(leak, code),
    ...(code === Code.FailedPrecondition
      ? { precondition: true as const }
      : {}),
  });

  it.each([
    {
      name: "state action rejected as invalid",
      update: () =>
        callbackUpdate("v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1"),
      result: rejection(Code.InvalidArgument),
      shown: "Это на моей стороне.",
      grpc: "InvalidArgument",
    },
    {
      name: "state action on a stale screen",
      update: () =>
        callbackUpdate("v1:manage:confirm-publish:AZLzpLXGfY6fChssPU5fYA:1"),
      result: rejection(Code.FailedPrecondition),
      shown: "Сейчас это действие недоступно.",
      grpc: "FailedPrecondition",
    },
    {
      name: "material rejected as invalid",
      update: () =>
        callbackMessageUpdate(
          "v1:mm:ca:AZLzpLXGfY6fChssPU5fYA:AZnA3gAAAAAAAABfP4Lqmw:4",
          {
            caption: "Прикрепить материал?\n\nНазвание: Афиша",
            document: {
              file_id: "bot-file-id",
              file_unique_id: "unique",
              file_name: "poster.pdf",
            },
          },
        ),
      result: rejection(Code.InvalidArgument),
      shown: "Это на моей стороне.",
      grpc: "InvalidArgument",
    },
    {
      name: "broadcast rejected as invalid",
      update: () =>
        callbackMessageUpdate("v1:bc:cs:AZnA3gAAAAAAAABfP4Lqmw", {
          text: "Выше — текст для участников сообщества.",
          reply_to_message: {
            message_id: 8,
            date: 0,
            chat: { id: 42, type: "private", first_name: "tester" },
            from: { id: 1, is_bot: true, first_name: "stub" },
            text: "Переносим начало на вечер.",
          },
        }),
      result: rejection(Code.InvalidArgument),
      shown: "Сообщение не принято. Ничего не отправлено.",
      grpc: "InvalidArgument",
    },
    {
      name: "form value rejected by Meetups",
      update: () =>
        replyUpdate({
          text: "Настолки",
          fromId: 42,
          replyMessageId: 8,
          replyFromId: 1,
          replyText: "Как называется сходка?",
          replyMarkup: {
            inline_keyboard: [
              [
                {
                  text: "Отмена",
                  callback_data: "v1:q:fc:AZLzpLXGfY6fChssPU5fYA:title:42",
                },
              ],
            ],
          },
        }),
      result: {
        kind: "ask" as const,
        field: "title" as const,
        meetup: draftMeetup(),
        error: rejectedValueText,
        rejected: new ConnectError(leak, Code.InvalidArgument),
      },
      // Причина — экран исхода: заголовок и остаток; вопрос задаёт «Ввести заново».
      shown: "Это значение не подошло",
      also: "Ввести заново",
      grpc: "InvalidArgument",
    },
    {
      name: "publication rejected from the form",
      update: () => callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
      result: rejection(Code.InvalidArgument),
      shown: "Это на моей стороне.",
      grpc: "InvalidArgument",
    },
    {
      name: "notification setting rejected as invalid",
      update: () => callbackUpdate("v1:notify:global"),
      result: rejection(Code.InvalidArgument),
      shown: "Этот экран устарел.",
      grpc: "InvalidArgument",
    },
  ])(
    "keeps the service text out of the reply for a $name",
    async ({ update, result, shown, also, grpc }) => {
      const meetup = publishedMeetup();
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup }
          : result,
      );
      const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();
      await bot.handleUpdate(update());

      const sent = visible(JSON.stringify(calls.map((call) => call.payload)));
      expect(sent).toContain(shown);
      if (also !== undefined) expect(sent).toContain(also);
      expect(sent).not.toContain("SENTINEL-397");
      expect(sent).not.toMatch(/invalid_argument|failed_precondition/);
      const record = records.at(-1);
      expect(record?.level).toBe("warn");
      expect(record?.fields.error_category).toBe("invariant");
      expect(record?.fields.grpc_code).toBe(grpc);
      expect(record?.fields.error).toContain("SENTINEL-397");
    },
  );

  it("opens the published meetup from the generated start link", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "claim-pending-attendance") {
        return { kind: "attendance-claims", claims: [] };
      }
      if (request.intent === "view-meetup") {
        return { kind: "meetup-card", meetup };
      }
      return { kind: "published", meetup };
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    const text = JSON.stringify(
      calls.find((call) => call.method === "editMessageText")?.payload,
    );
    const payload = text.match(/\?start=(m_[A-Za-z0-9_-]{22})/)?.[1];
    expect(payload).toBe("m_AZLzpLXGfY6fChssPU5fYA");
    await bot.handleUpdate(messageUpdate(`/start ${payload}`));
    expect(execute).toHaveBeenLastCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ["access-hub", "place-bids", "organize-meetups"],
      },
      intent: "view-meetup",
      meetupId: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
      requestId: expect.any(String),
      useCase: "view_meetup",
      deadlineAt: expect.any(Number),
    });
    expect(calls.at(-1)).toMatchObject({
      method: "sendRichMessage",
      payload: {
        rich_message: {
          html: expect.stringContaining("Статус: запланирована<br>"),
        },
      },
    });
  });

  it("answers a hidden meetup deep link like a missing meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-not-found",
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expect(sendMessageText(calls[0])).toBe(
      refusalText("Сходка не найдена или больше недоступна."),
    );
    expect(calls[0]?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [[{ text: "‹ Сходки", callback_data: "v1:nav:hub" }]],
      },
    });
  });

  it("opens a meetup from the parsed deep link payload", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: {
        id: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
        title: "Настолки",
        description: "Берём свои игры",
        venue: "Циферблат",
        lifecycle: "planned",
        visibility: "visible",
        author: "0192f0a0-0000-7000-8000-00000000a001",
        organizers: [],
        version: 1,
        materials: [],
      },
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expect(execute).toHaveBeenCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ["access-hub", "place-bids", "organize-meetups"],
      },
      intent: "view-meetup",
      meetupId: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
      requestId: expect.any(String),
      useCase: "view_meetup",
      deadlineAt: expect.any(Number),
    });
    expect(calls[0]).toMatchObject({
      method: "sendRichMessage",
      payload: {
        rich_message: {
          html: expect.stringContaining("Статус: запланирована<br>"),
        },
      },
    });
  });

  it("answers a deep link when Meetups is unavailable", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "claim-pending-attendance"
        ? { kind: "attendance-claims", claims: [] }
        : { kind: "dependency-rejected", reason: "unavailable" },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity(), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expect(sendMessageText(calls[0])).toContain("Это на моей стороне");
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "dependency_unavailable",
      use_case: "view_meetup",
    });
  });

  it("does not report a dispatcher rejection as dependency unavailability", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "rejected",
      reason: "meetups-not-configured",
    });
    const { bot, records } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));

    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "unexpected",
      use_case: "view_meetup",
    });
  });

  it("resolves repeated /start updates independently", async () => {
    const resolve = vi.fn(resolvedIdentity().resolve);
    const { bot, calls } = createHarness({ resolve });
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    await bot.handleUpdate({ ...messageUpdate(), update_id: 2 });
    expect(resolve).toHaveBeenCalledTimes(2);
    expect(calls.filter((call) => call.method === "sendMessage")).toHaveLength(
      2,
    );
  });

  // Сообщение, которое бот не читает, получает подсказку, а не молчание
  // (PER-592); личность ради неё не разрешается.
  it("hints at unrelated text without resolving identity", async () => {
    const resolve = vi.fn(resolvedIdentity().resolve);
    const { bot, calls, records } = createHarness({ resolve });
    await bot.init();
    await bot.handleUpdate(messageUpdate("hello"));
    expect(resolve).not.toHaveBeenCalled();
    expect(calls.map((call) => call.method)).toEqual(["sendMessage"]);
    expect(sendMessageText(calls[0])).toBe(strayText);
    expect(calls[0]?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [[{ text: "‹ Меню", callback_data: "v1:nav:start" }]],
      },
    });
    expect(records.map((record) => record.message)).not.toContain(
      "update ignored",
    );
    expect(records[0]?.message).toBe("stray message hinted");
  });

  // Ответ, у которого клиент потерял реплай (Web K, нажатие мимо), пришёл
  // обычным текстом: подсказка говорит, как ответить на открытый вопрос.
  it("hints how to answer an open question at text without a reply", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:new:AZLzpLXGfY6fChssPU5fYA"),
    );
    await bot.handleUpdate(messageUpdate("Настолки"));
    expect(execute).not.toHaveBeenCalled();
    expect(sendMessageText(calls.at(-1))).toBe(strayAnswerText);
    expect(records.at(-1)?.message).toBe("stray answer hinted");
  });

  it("replies fail-closed when identity is unavailable", async () => {
    const identity: IdentityResolver = {
      resolve: async () => ({ kind: "unavailable", cause: new Error("down") }),
    };
    const { bot, calls, records } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toContain("Это на моей стороне.");
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "dependency_unavailable",
    });
    expect(records[0]?.fields.error).toBe("down");
    expect(records[0]?.fields.use_case).toBe("find_meetup");
  });

  it("resolves /start with a bot mention", async () => {
    const { bot, calls } = createHarness(resolvedIdentity(), listing());
    await bot.init();
    await bot.handleUpdate(messageUpdate("/START@stub_bot"));
    expect(sendMessageText(calls[0])).toBe(menuText);
  });

  // Разделы открываются командами кнопки меню клиента, `/menu` — корневое
  // меню (PER-592). Команда раздела заявку не ставит: личность разрешается,
  // как у нажатия.
  describe("section commands", () => {
    it.each([
      ["/meetups", emptyMeetupsText],
      ["/menu", menuText],
    ])(
      "opens the section of %s without an application",
      async (text, shown) => {
        const identity = entering(answered("pending"));
        vi.mocked(identity.resolve).mockImplementation(
          resolvedIdentity().resolve,
        );
        const { bot, calls, records } = createHarness(identity, listing());
        await bot.init();
        await bot.handleUpdate(messageUpdate(text));
        expect(identity.requestAccess).not.toHaveBeenCalled();
        expect(identity.resolve).toHaveBeenCalledOnce();
        expect(sendMessageText(calls[0])).toBe(shown);
        expectBoundary(records[0], {
          level: "info",
          result: "ok",
          operation: "message",
          use_case: "find_meetup",
        });
      },
    );

    it("opens the settings root with the notifications and the extensions inside", async () => {
      const { bot, calls } = createHarness(resolvedIdentity());
      await bot.init();
      await bot.handleUpdate(messageUpdate("/settings"));
      expect(calls[0]).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Настройки</b>\n\nЧто и когда бот тебе присылает, и настройки расширений сходок.",
          reply_markup: {
            inline_keyboard: [
              [{ text: "Уведомления", callback_data: "v1:notify:global" }],
              [{ text: "🧩 Расширения", callback_data: "v1:nav:ext" }],
              [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
            ],
          },
        },
      });
    });

    // «Помощь» ядра называет расширения строкой, но их правил не повторяет
    // (ADR-064, дополнение 2026-10-12).
    it("names the extensions of a meetup in the help", async () => {
      const { bot, calls } = createHarness(resolvedIdentity());
      await bot.init();
      await bot.handleUpdate(messageUpdate("/help"));
      expect(sendMessageText(calls[0])).toContain(
        "Расширения сходки, например аукцион, — кнопка «🧩 Расширения» в её карточке.",
      );
    });

    it("lists the commands of the person in the help", async () => {
      const member = createHarness(resolvedIdentity());
      await member.bot.init();
      await member.bot.handleUpdate(messageUpdate("/help"));
      const text = sendMessageText(member.calls[0]) ?? "";
      expect(text).toMatch(/^<b>Помощь<\/b>\n\nПривет\./);
      expect(text).toContain("• /meetups — Сходки");
      expect(text).not.toContain("/manage");
      expect(text).toContain("• /menu — Меню");
      expect(member.calls[0]?.payload).toMatchObject({
        reply_markup: {
          inline_keyboard: [
            [{ text: "Что нового", callback_data: "v1:wn" }],
            [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
          ],
        },
      });

      const admin = createHarness(resolvedIdentity("admin"));
      await admin.bot.init();
      await admin.bot.handleUpdate(messageUpdate("/help"));
      expect(sendMessageText(admin.calls[0])).toContain(
        "• /manage — Управление",
      );
    });

    // Ряд «Написать в поддержку» стоит над «‹ Меню», когда адрес бота
    // поддержки задан, и ведёт в него с меткой поверхности (PER-625, ADR-068).
    it("puts the support row above the menu exit in the help", async () => {
      const { bot, calls } = createHarness(
        resolvedIdentity(),
        undefined,
        [],
        undefined,
        undefined,
        undefined,
        { supportBotUsername: "solguficky_support_bot" },
      );
      await bot.init();
      await bot.handleUpdate(messageUpdate("/help"));
      expect(calls[0]?.payload).toMatchObject({
        reply_markup: {
          inline_keyboard: [
            [{ text: "Что нового", callback_data: "v1:wn" }],
            [
              {
                text: "Написать в поддержку",
                url: "https://t.me/solguficky_support_bot?start=hub",
              },
            ],
            [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
          ],
        },
      });
    });

    it("opens management by right and refuses it without one", async () => {
      const admin = createHarness(resolvedIdentity("admin"));
      await admin.bot.init();
      await admin.bot.handleUpdate(messageUpdate("/manage"));
      expect(admin.calls[0]).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Управление</b>\n\nСходки, заявки и участники сообщества — по группам.",
          reply_markup: {
            inline_keyboard: [
              [{ text: "Сходки и объявления", callback_data: "v1:manage:g:m" }],
              [{ text: "Заявки и отказы", callback_data: "v1:manage:g:a" }],
              [{ text: "Участники", callback_data: "v1:manage:g:p" }],
              [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
            ],
          },
        },
      });

      const member = createHarness(resolvedIdentity());
      await member.bot.init();
      await member.bot.handleUpdate(messageUpdate("/manage"));
      expect(sendMessageText(member.calls[0])).toBe(
        refusalText("Управление сходками доступно администратору."),
      );
    });

    it("opens the card of the nearest published meetup on /next", async () => {
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-08-01T12:00Z"),
      });
      const meetup = publishedMeetup();
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "list-visible-meetups"
          ? {
              kind: "meetup-list",
              meetups: [
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c1",
                  title: "Черновик раньше",
                  schedule: { year: 2026, month: 8, day: 2 },
                  visibility: "hidden" as const,
                },
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c2",
                  title: "Позже",
                  schedule: { year: 2026, month: 8, day: 20 },
                  visibility: "visible" as const,
                },
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c3",
                  title: "Ближе",
                  schedule: { year: 2026, month: 8, day: 9 },
                  visibility: "visible" as const,
                },
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c4",
                  title: "Без даты",
                  visibility: "visible" as const,
                },
              ],
            }
          : { kind: "meetup-card", meetup },
      );
      const { bot } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(messageUpdate("/next"));
      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "view-meetup",
          meetupId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c3",
        }),
      );
    });

    it("opens the meetups on /next when no meetup has a date ahead", async () => {
      const { bot, calls } = createHarness(resolvedIdentity(), listing());
      await bot.init();
      await bot.handleUpdate(messageUpdate("/next"));
      expect(sendMessageText(calls[0])).toBe(emptyMeetupsText);
    });

    // PER-970: меню показывает ближайшую видимую сходку с датой и «Ближайшая»
    // открывает именно её; скрытая и прошедшая не становятся ближайшей даже у
    // администратора, а время не выдумывается.
    it("shows the nearest visible meetup in the menu and opens it on «Ближайшая»", async () => {
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-08-10T12:00Z"),
      });
      try {
        const nearestId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c3";
        const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
          if (request.intent === "claim-pending-attendance") {
            return { kind: "attendance-claims", claims: [] } as const;
          }
          if (request.intent === "list-visible-meetups") {
            return {
              kind: "meetup-list",
              meetups: [
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c1",
                  title: "Скрытая раньше",
                  schedule: { year: 2026, month: 8, day: 12 },
                  visibility: "hidden" as const,
                },
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c2",
                  title: "Прошедшая",
                  schedule: { year: 2026, month: 8, day: 5 },
                  visibility: "visible" as const,
                },
                {
                  id: nearestId,
                  title: "Ближе",
                  schedule: { year: 2026, month: 8, day: 15 },
                  visibility: "visible" as const,
                },
                {
                  id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c4",
                  title: "Позже",
                  schedule: { year: 2026, month: 8, day: 20 },
                  visibility: "visible" as const,
                },
              ],
            } as const;
          }
          if (request.intent === "view-meetup") {
            return { kind: "meetup-card", meetup: publishedMeetup() } as const;
          }
          return Promise.reject(new Error(`unexpected ${request.intent}`));
        });
        const { bot, calls } = createHarness(resolvedIdentity("admin"), {
          execute,
        });
        await bot.init();
        await bot.handleUpdate(messageUpdate("/start"));
        const menuCall = calls.findLast(
          (call) => call.method === "sendMessage",
        );
        const menu = sendMessageText(menuCall);
        expect(menu).toBe(
          "<b>Меню</b>\n\n<b>Ближайшая сходка</b>\n📅 15 августа, сб — Ближе",
        );
        expect(menu).not.toContain("Скрытая раньше");
        expect(menu).not.toContain("Прошедшая");
        expect(menu).not.toContain("Позже");
        expect(menu).not.toMatch(/\d{2}:\d{2}/);
        const nearestButton = buttonData(menuCall, "Ближайшая");
        expect(nearestButton).toBe(`v1:view:${uuidToToken(nearestId)}`);

        await bot.handleUpdate(callbackUpdate(nearestButton ?? ""));
        expect(execute).toHaveBeenLastCalledWith(
          expect.objectContaining({
            intent: "view-meetup",
            meetupId: nearestId,
          }),
        );
      } finally {
        vi.useRealTimers();
      }
    });

    // PER-970, F-2: при равных датах порядок списка Meetups не определён
    // (ADR-022). Показанную встречу A кнопка открывает по её токену и не
    // перечитывает список, иначе при перестановке [B, A] открылась бы B.
    it("opens the shown meetup when two visible meetups share a date", async () => {
      vi.useFakeTimers({
        toFake: ["Date"],
        now: new Date("2026-08-10T12:00Z"),
      });
      try {
        const firstId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c1";
        const secondId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34c2";
        const sameDay = (
          id: string,
          title: string,
        ): {
          id: string;
          title: string;
          schedule: { year: number; month: number; day: number };
          visibility: "visible";
        } => ({
          id,
          title,
          schedule: { year: 2026, month: 8, day: 15 },
          visibility: "visible",
        });
        const first = sameDay(firstId, "Первая");
        const second = sameDay(secondId, "Вторая");
        let listReads = 0;
        const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
          if (request.intent === "list-visible-meetups") {
            listReads += 1;
            return {
              kind: "meetup-list",
              meetups: listReads === 1 ? [first, second] : [second, first],
            } as const;
          }
          if (request.intent === "view-meetup") {
            return { kind: "meetup-card", meetup: publishedMeetup() } as const;
          }
          return Promise.reject(new Error(`unexpected ${request.intent}`));
        });
        const { bot, calls } = createHarness(resolvedIdentity(), {
          execute,
        });
        await bot.init();
        await bot.handleUpdate(messageUpdate("/menu"));
        const menuCall = calls.findLast(
          (call) => call.method === "sendMessage",
        );
        expect(sendMessageText(menuCall)).toContain(
          "📅 15 августа, сб — Первая",
        );
        const nearestButton = buttonData(menuCall, "Ближайшая");
        expect(nearestButton).toBe(`v1:view:${uuidToToken(firstId)}`);

        await bot.handleUpdate(callbackUpdate(nearestButton ?? ""));
        expect(execute).toHaveBeenLastCalledWith(
          expect.objectContaining({
            intent: "view-meetup",
            meetupId: firstId,
          }),
        );
        expect(listReads).toBe(1);
      } finally {
        vi.useRealTimers();
      }
    });

    // PER-970, М-1: обычное меню — HTML-сообщение в обоих режимах
    // представления; права администратора сохраняются.
    it.each(["plain", "rich"] as const)(
      "renders the menu as an HTML message in %s presentation",
      async (presentation) => {
        const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
          kind: "meetup-list",
          meetups: [],
        });
        const { bot, calls } = createHarness(
          resolvedIdentity("admin"),
          { execute },
          [],
          undefined,
          presentation,
        );
        await bot.init();
        await bot.handleUpdate(messageUpdate("/menu"));
        expect(
          calls.filter((call) => call.method === "sendRichMessage"),
        ).toEqual([]);
        const sent = calls.findLast((call) => call.method === "sendMessage");
        expect(sent).toMatchObject({
          method: "sendMessage",
          payload: { text: menuText, parse_mode: "HTML" },
        });
        expect(buttonLabels(sent)).toContain("🛠 Управление");
      },
    );

    it("gives the welcome to a person without the hub right", async () => {
      const execute = vi.fn<Dispatcher["execute"]>();
      const { bot, calls } = createHarness(
        resolvedIdentity("none", false, []),
        { execute },
      );
      await bot.init();
      await bot.handleUpdate(messageUpdate("/settings"));
      expect(sendMessageText(calls[0])).toBe(welcomeText);
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("Rewind entry (PER-952)", () => {
    const rewindUrl = "https://app.example.org/app/rewind/";
    const withRewind = (holder: Holder = "member") =>
      createHarness(
        resolvedIdentity(holder),
        listing(),
        [],
        undefined,
        undefined,
        undefined,
        { rewindUrl },
      );

    it("shows the seasonal block, Mini App button and /rewind when configured", async () => {
      const { bot, calls, commands } = withRewind();
      await bot.init();
      await bot.handleUpdate(messageUpdate("/menu"));
      expect(
        commands.findLast((call) => call.method === "setMyCommands")?.payload,
      ).toMatchObject({ commands: hubCommands({ rewind: true }) });
      const menuCall = calls.findLast((call) => call.method === "sendMessage");
      const menuRows =
        (
          menuCall?.payload as
            | {
                reply_markup?: {
                  inline_keyboard?: {
                    text: string;
                    web_app?: { url: string };
                  }[][];
                };
              }
            | undefined
        )?.reply_markup?.inline_keyboard ?? [];
      expect(sendMessageText(menuCall)).toContain("<b>🎁 Распаковка 2026</b>");
      expect(sendMessageText(menuCall)).toContain("Итоги года:");
      expect(buttonLabels(menuCall)[0]).toBe("🎁 Распаковка 2026");
      expect(menuRows[0]).toEqual([
        {
          text: "🎁 Распаковка 2026",
          web_app: { url: rewindUrl },
          style: "primary",
        },
      ]);

      await bot.handleUpdate(messageUpdate("/rewind"));
      const rewindCall = calls.findLast(
        (call) => call.method === "sendMessage",
      );
      const rewindRows =
        (
          rewindCall?.payload as
            | {
                reply_markup?: {
                  inline_keyboard?: {
                    text: string;
                    web_app?: { url: string };
                  }[][];
                };
              }
            | undefined
        )?.reply_markup?.inline_keyboard ?? [];
      expect(sendMessageText(rewindCall)).toBe(
        "<b>🎁 Распаковка 2026</b>\n\nИтоги года: собрали главное за 2026 год сообщества — твои сходки, аукцион и рекорды.",
      );
      expect(rewindRows).toEqual([
        [
          {
            text: "🎁 Распаковка 2026",
            web_app: { url: rewindUrl },
            style: "primary",
          },
        ],
        [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
      ]);
    });

    it("lists /rewind in help and in the chat commands of an access_hub holder only when configured", async () => {
      const member = withRewind("member");
      await member.bot.init();
      await member.bot.handleUpdate(messageUpdate("/help"));
      expect(sendMessageText(member.calls.at(-1))).toContain(
        "• /rewind — Распаковка 2026",
      );

      const admin = withRewind("admin");
      await admin.bot.init();
      await admin.bot.handleUpdate(messageUpdate("/start"));
      expect(
        admin.commands.findLast((call) => call.method === "setMyCommands")
          ?.payload,
      ).toMatchObject({
        commands: hubCommands({ manage: true, rewind: true }),
      });

      const disabled = createHarness(resolvedIdentity("member"), listing());
      await disabled.bot.init();
      await disabled.bot.handleUpdate(messageUpdate("/help"));
      expect(sendMessageText(disabled.calls.at(-1))).not.toContain("/rewind");
    });

    it("hides Rewind and answers /rewind with a safe hint when disabled", async () => {
      const { bot, calls, records } = createHarness(
        resolvedIdentity("member"),
        listing(),
      );
      await bot.init();
      await bot.handleUpdate(messageUpdate("/menu"));
      const menuCall = calls.findLast((call) => call.method === "sendMessage");
      expect(sendMessageText(menuCall)).not.toContain("Распаковка");
      expect(JSON.stringify(menuCall?.payload)).not.toContain("web_app");

      await bot.handleUpdate(messageUpdate("/rewind"));
      const hint = calls.findLast((call) => call.method === "sendMessage");
      expect(sendMessageText(hint)).toBe(
        "<b>Распаковка 2026 сейчас недоступна.</b> Загляни в меню — там разделы бота.",
      );
      expect(JSON.stringify(hint?.payload)).not.toContain("https://");
      expect(hint?.payload).toMatchObject({
        reply_markup: {
          inline_keyboard: [
            [{ text: "‹ Меню", callback_data: "v1:nav:start" }],
          ],
        },
      });
      expect(
        records.findLast((record) => record.fields.result !== undefined)?.fields
          .result,
      ).toBe("ok");
    });

    it("does not show or open Rewind without access_hub or when blocked", async () => {
      const withoutRight = createHarness(
        resolvedIdentity("none", false, ["place-bids"]),
        listing(),
        [],
        undefined,
        undefined,
        undefined,
        { rewindUrl },
      );
      await withoutRight.bot.init();
      await withoutRight.bot.handleUpdate(messageUpdate("/rewind"));
      expect(sendMessageText(withoutRight.calls.at(-1))).toBe(welcomeText);
      expect(JSON.stringify(withoutRight.calls)).not.toContain(rewindUrl);
      expect(JSON.stringify(withoutRight.calls)).not.toContain("Распаковка");
      expect(withoutRight.commands).toEqual([]);

      const blocked = createHarness(
        resolvedIdentity("member", true),
        listing(),
        [],
        undefined,
        undefined,
        undefined,
        { rewindUrl },
      );
      await blocked.bot.init();
      await blocked.bot.handleUpdate(messageUpdate("/rewind"));
      expect(screen(blocked.calls.at(-1)).text).toBe(
        refusalText(blockedHubAccessText),
      );
      expect(JSON.stringify(blocked.calls)).not.toContain(rewindUrl);
      expect(JSON.stringify(blocked.calls)).not.toContain("Распаковка");
      expect(blocked.commands).toEqual([]);
    });

    it("restores /rewind after a preset-granted notice writes through the shared chat command cache", async () => {
      const chatCommandsSync = createChatCommandsSync();
      const { bot, commands } = createHarness(
        resolvedIdentity("admin"),
        listing(),
        [],
        undefined,
        undefined,
        undefined,
        { rewindUrl, chatCommandsSync },
      );
      const sender = createNotificationSender(
        bot.api as never,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        chatCommandsSync,
      );
      await bot.init();
      await bot.handleUpdate(messageUpdate("/start"));
      const afterAction = commands.filter(
        (call) => call.method === "setMyCommands",
      );
      expect(afterAction.at(-1)?.payload).toMatchObject({
        commands: hubCommands({ manage: true, rewind: true }),
      });

      await expect(
        sender.send({
          telegramUserId: 42n,
          message: { kind: "preset-granted", preset: "admin" },
        }),
      ).resolves.toEqual({ kind: "sent" });
      const afterNotice = commands.filter(
        (call) => call.method === "setMyCommands",
      );
      expect(afterNotice.length).toBe(afterAction.length + 1);
      const noticePayload = afterNotice.at(-1)?.payload as
        | { commands?: readonly { command: string }[] }
        | undefined;
      expect(noticePayload?.commands).toEqual(managerCommands);

      await bot.handleUpdate(messageUpdate("/help"));
      const afterNextAction = commands.filter(
        (call) => call.method === "setMyCommands",
      );
      expect(afterNextAction.length).toBe(afterNotice.length + 1);
      expect(afterNextAction.at(-1)?.payload).toMatchObject({
        commands: hubCommands({ manage: true, rewind: true }),
      });
    });
  });

  it("does not resolve identity for /start mentioned for another bot", async () => {
    const resolve = vi.fn(resolvedIdentity().resolve);
    const { bot, calls } = createHarness({ resolve });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start@other_bot"));
    expect(resolve).not.toHaveBeenCalled();
    expect(calls).toEqual([]);
  });

  it("hints at a former section command", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const resolve = vi.fn(resolvedIdentity().resolve);
    const { bot, calls } = createHarness({ resolve }, { execute });
    await bot.init();
    for (const text of ["/archive", "/notifications"]) {
      await bot.handleUpdate(messageUpdate(text));
    }
    expect(resolve).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(calls.map(sendMessageText)).toEqual([strayText, strayText]);
  });

  it("applies the hub access policy to a blocked person on a button", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      resolvedIdentity("member", true),
      { execute },
    );
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(screen(calls[1]).text).toBe(refusalText(blockedHubAccessText));
    expect(execute).not.toHaveBeenCalled();
    expect(records[0]?.fields.error).toBe("hub_access_blocked");
  });

  it("runs /menu sent as a reply to a pending question and drops the question", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) => {
      if (request.intent === "view-meetup") {
        return { kind: "meetup-card", meetup };
      }
      if (request.intent === "list-visible-meetups") {
        return { kind: "meetup-list", meetups: [] };
      }
      return { kind: "meetup-updated", meetup: { ...meetup, venue: "Зал" } };
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:field:AZLzpLXGfY6fChssPU5fYA:venue"),
    );
    const question = calls.find((call) => call.method === "sendMessage");
    expect(question).toBeDefined();
    const questionId = lastQuestionId(calls);
    const replyTo = (text: string) =>
      replyUpdate({
        text,
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
      });

    await bot.handleUpdate(replyTo("/menu"));
    expect(sendMessageText(sentMessages(calls).at(-1))).toBe(menuText);
    // Человек ушёл от вопроса: брошенный вопрос удаляется, иначе клиент
    // включал бы режим ответа на него при каждом входе в чат.
    expect(
      calls.find((call) => call.method === "deleteMessage")?.payload,
    ).toMatchObject({ message_id: questionId });

    // Ответ на удалённый вопрос, если он всё же придёт, значением не станет.
    await bot.handleUpdate(replyTo("Зал"));
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ intent: "update-meetup-field" }),
    );
  });

  it("still answers the press when Telegram refuses to delete an abandoned question", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    bot.api.config.use((prev, method, payload, signal) =>
      method === "deleteMessage"
        ? Promise.reject(new Error("Bad Request: message can't be deleted"))
        : prev(method, payload, signal),
    );
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:field:AZLzpLXGfY6fChssPU5fYA:venue"),
    );

    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));

    expect(calls.at(-1)?.method).toBe("editMessageText");
  });

  it("drops an abandoned question when a button elsewhere is pressed", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:field:AZLzpLXGfY6fChssPU5fYA:venue"),
    );
    const questionId = lastQuestionId(calls);
    const before = calls.length;

    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));

    const after = calls.slice(before);
    expect(
      after.find((call) => call.method === "deleteMessage")?.payload,
    ).toMatchObject({ message_id: questionId });
    expect(after.at(-1)?.method).toBe("editMessageText");

    // Вопрос забыт: второе нажатие удалять уже нечего.
    const second = calls.length;
    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));
    expect(calls.slice(second).map((call) => call.method)).not.toContain(
      "deleteMessage",
    );
  });

  // Альбом приходит сообщением на каждый снимок: подсказка на него одна.
  it("hints once at an album sent without a question", async () => {
    const { bot, calls } = createHarness(resolvedIdentity());
    await bot.init();
    for (const message_id of [20, 21, 22]) {
      await bot.handleUpdate({
        update_id: message_id,
        message: {
          message_id,
          date: 0,
          chat: { id: 42, type: "private", first_name: "tester" },
          from: { id: 42, is_bot: false, first_name: "tester" },
          media_group_id: "album-1",
          photo: [
            { file_id: "file", file_unique_id: "uniq", width: 1, height: 1 },
          ],
        },
      });
    }
    expect(calls.map(sendMessageText)).toEqual([strayText]);
  });

  it("hints at an unknown command without resolving identity", async () => {
    const resolve = vi.fn(resolvedIdentity().resolve);
    const { bot, calls } = createHarness({ resolve });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/faq"));
    expect(resolve).not.toHaveBeenCalled();
    expect(sendMessageText(calls[0])).toBe(strayText);
  });

  it("replies fail-closed when identity rpc exceeds the deadline", async () => {
    const identity = createIdentityResolver({
      resolveIdentity: () =>
        Promise.reject(new ConnectError("deadline", Code.DeadlineExceeded)),
    });
    const { bot, calls, records } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toContain("Это на моей стороне.");
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "timeout",
    });
  });

  it("separates a refused request from an unavailable identity", async () => {
    const identity = createIdentityResolver({
      resolveIdentity: () =>
        Promise.reject(
          new ConnectError(
            "telegram_user_id must be positive",
            Code.InvalidArgument,
          ),
        ),
    });
    const { bot, calls, records } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(sendMessageText(calls[0])).toContain("Это на моей стороне.");
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "invariant",
    });
    expect(records[0]?.fields.grpc_code).toBe("InvalidArgument");
    expect(records[0]?.fields.use_case).toBe("find_meetup");
  });

  it("carries the boundary request id into the identity call", async () => {
    let seenRequestId: string | undefined;
    let seenUseCase: string | undefined;
    const identity: IdentityResolver = {
      resolve: async (_input, meta) => {
        seenRequestId = meta?.requestId;
        seenUseCase = meta?.useCase;
        return {
          kind: "resolved",
          identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
          rights: ["access-hub", "place-bids"],
          blocked: false,
        };
      },
    };
    const { bot, records } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expect(seenRequestId).toBe(records[0]?.fields.request_id);
    expect(seenRequestId).not.toBe("");
    expect(seenUseCase).toBe("find_meetup");
    expect(records[0]?.fields.use_case).toBe("find_meetup");
  });

  it("sends view_meetup to identity when a meetup deep link starts the chain", async () => {
    let seenUseCase: string | undefined;
    const identity: IdentityResolver = {
      resolve: async (_input, meta) => {
        seenUseCase = meta?.useCase;
        return {
          kind: "resolved",
          identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
          rights: ["access-hub", "place-bids"],
          blocked: false,
        };
      },
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-not-found",
    });
    const { bot } = createHarness(identity, { execute });
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expect(seenUseCase).toBe("view_meetup");
  });

  it("uses different operation values for message and callback records", async () => {
    const { bot, records } = createHarness(refusedIdentity());
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expect(records[0]?.fields.operation).toBe("message");
    expect(records[1]?.fields.operation).toBe("callback_query");
    expect(records[0]?.fields.operation).not.toBe(records[1]?.fields.operation);
  });

  it("records a successful callback, not only its failures", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-list",
      meetups: [],
    });
    const { bot, records } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "find_meetup",
    });
  });

  it.each([
    {
      name: "list",
      data: "v1:nav:hub",
      result: { kind: "meetup-list" as const, meetups: [] },
      use_case: "find_meetup",
      message: "meetup list sent",
    },
    {
      name: "card",
      data: "v1:view:AZLzpLXGfY6fChssPU5fYA",
      result: { kind: "meetup-card" as const, meetup: publishedMeetup() },
      use_case: "view_meetup",
      message: "meetup card sent",
    },
    {
      name: "menu",
      data: "v1:manage:menu",
      roles: "admin" as const,
      result: undefined,
      use_case: "create_meetup",
      message: "manage menu sent",
    },
    {
      name: "draft",
      data: "v1:manage:new:AZLzpLXGfY6fChssPU5fYA",
      roles: "admin" as const,
      result: undefined,
      use_case: "create_meetup",
      message: "meetup title requested",
    },
    {
      name: "publish",
      data: "v1:manage:publish:AZLzpLXGfY6fChssPU5fYA",
      result: { kind: "published" as const, meetup: publishedMeetup() },
      use_case: "create_meetup",
      message: "meetup published",
    },
    {
      name: "outdated",
      data: "v2:nav:hub",
      result: { kind: "meetup-list" as const, meetups: [] },
      use_case: "find_meetup",
      message: "meetup list sent",
    },
  ])(
    "records exactly one $name callback boundary at info",
    async ({ data, roles, result, use_case, message }) => {
      const execute =
        result === undefined
          ? vi.fn<Dispatcher["execute"]>().mockImplementation(() => {
              throw new Error("dispatcher should not run");
            })
          : vi.fn<Dispatcher["execute"]>().mockResolvedValue(result);
      const { bot, records } = createHarness(resolvedIdentity(roles), {
        execute,
      });
      await bot.init();
      await bot.handleUpdate(callbackUpdate(data));
      expect(records).toHaveLength(1);
      expectBoundary(records[0], {
        level: "info",
        result: "ok",
        operation: "callback_query",
        use_case,
      });
      expect(records[0]?.message).toBe(message);
    },
  );

  it("records a rejected callback screen as an error", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "dependency-rejected",
      reason: "unavailable",
    });
    const { bot, records } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:nav:hub"));
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "dependency_unavailable",
      operation: "callback_query",
      use_case: "find_meetup",
    });
  });

  it("keeps use_case on an unexpected callback failure", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockImplementation(() => {
      throw new Error("boom");
    });
    const { bot, records } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "unexpected",
      operation: "callback_query",
      use_case: "create_meetup",
    });
    expect(records[0]?.fields.error).toBe("boom");
    expect(typeof records[0]?.fields.stack).toBe("string");
  });

  it("finishes the action when answering the press fails", async () => {
    const { logger, records } = createCapturingLogger();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: publishedMeetup(),
    });
    const bot = createBot({
      token: "111:test-token",
      dispatcher: { execute },
      identity: withEntry(resolvedIdentity()),
      logger,
      tracing: noopTracing(),
    });
    bot.botInfo = botInfo;
    const sent: string[] = [];
    const failing: Transformer = (_prev, method) => {
      sent.push(method);
      return method === "answerCallbackQuery"
        ? Promise.reject(new Error("query is too old"))
        : Promise.resolve({ ok: true, result: true as never });
    };
    bot.api.config.use(failing);
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));
    // Отказ ответа на нажатие действие не отменяет: карточка всё равно
    // приходит, а отказ остаётся в записи границы.
    expect(sent).toEqual(["answerCallbackQuery", "editMessageText"]);
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "view_meetup",
    });
    expect(records[0]?.fields.reply_error).toBe("query is too old");
  });

  it("logs malformed callback data without its payload", async () => {
    const counted = vi.spyOn(failures, "countFailure");
    const { bot, calls, records } = createHarness(resolvedIdentity());
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:view:short"));
    expect(calls[0]?.method).toBe("answerCallbackQuery");
    expect(calls[0]?.payload).not.toHaveProperty("text");
    expect(records).toHaveLength(1);
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
    });
    expect(records[0]?.fields.use_case).toBeUndefined();
    expect(records[0]?.fields.stack).toBeUndefined();
    expect(counted).toHaveBeenCalledOnce();
    expect(counted).toHaveBeenCalledWith("invariant");
    expect(JSON.stringify(records[0]?.fields)).not.toContain("short");
  });

  it("keeps malformed callback data as invariant when acknowledgement fails", async () => {
    const counted = vi.spyOn(failures, "countFailure");
    const { logger, records } = createCapturingLogger();
    const bot = createBot({
      token: "111:test-token",
      dispatcher: createDispatcher(),
      identity: withEntry(resolvedIdentity()),
      logger,
      tracing: noopTracing(),
    });
    bot.botInfo = botInfo;
    const failing: Transformer = (_prev, method) =>
      method === "answerCallbackQuery"
        ? Promise.reject(new Error("query is too old"))
        : Promise.resolve({ ok: true, result: true as never });
    bot.api.config.use(failing);
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:view:short"));
    expect(records).toHaveLength(1);
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
    });
    expect(records[0]?.fields.stack).toBeUndefined();
    expect(records[0]?.fields.reply_error).toBe("query is too old");
    expect(counted).toHaveBeenCalledOnce();
    expect(counted).toHaveBeenCalledWith("invariant");
  });

  it("records a foreign answer to a pending question", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:new:AZLzpLXGfY6fChssPU5fYA"),
    );
    const before = records.length;
    await bot.handleUpdate(
      replyUpdate({
        text: "Чужое название",
        fromId: 43,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    expect(records.length).toBe(before + 1);
    expectBoundary(records.at(-1), {
      level: "info",
      result: "ok",
      operation: "message",
      use_case: "create_meetup",
    });
  });

  it("records view_meetup when identity refuses opening a meetup", async () => {
    const { bot, records } = createHarness(refusedIdentity());
    await bot.init();
    await bot.handleUpdate(messageUpdate("/start m_AZLzpLXGfY6fChssPU5fYA"));
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "invariant",
      use_case: "view_meetup",
    });
  });

  it("records view_meetup when identity refuses a meetup callback", async () => {
    const { bot, records } = createHarness(refusedIdentity());
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:view:AZLzpLXGfY6fChssPU5fYA"));
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
      use_case: "view_meetup",
    });
  });

  it("records create_meetup when identity refuses publication", async () => {
    const { bot, records } = createHarness(refusedIdentity());
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate("v1:manage:publish:AZLzpLXGfY6fChssPU5fYA"),
    );
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "invariant",
      operation: "callback_query",
      use_case: "create_meetup",
    });
  });

  it("logs ignored updates with the boundary skeleton", async () => {
    const { bot, calls, records } = createHarness(resolvedIdentity());
    await bot.init();
    await bot.handleUpdate(ignoredUpdate());
    expect(calls).toEqual([]);
    expectBoundary(records[0], { level: "info", result: "ok" });
    expect(records[0]?.fields.use_case).toBeUndefined();
  });

  it("logs malformed updates without a use_case", async () => {
    const { bot, calls, records } = createHarness(resolvedIdentity());
    await bot.init();
    await bot.handleUpdate({
      update_id: 1,
      message: {
        message_id: 1.5,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: 42, is_bot: false, first_name: "tester" },
        text: "/start",
      },
    });
    expect(calls).toEqual([]);
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      error_category: "invariant",
    });
    expect(records[0]?.fields.use_case).toBeUndefined();
  });

  it("shows a failure frame when a command response loses its connection", async () => {
    const { bot, calls, records } = createHarness(resolvedIdentity());
    let sends = 0;
    bot.api.config.use((prev, method, payload, signal) => {
      if (method === "sendMessage" && sends++ === 0) {
        return Promise.reject(new Error("connection lost"));
      }
      return prev(method, payload, signal);
    });
    await bot.init();

    await bot.handleUpdate(messageUpdate());

    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining("Не получилось показать экран"),
      },
    });
    expect(sends).toBe(2);
    expect(records.at(-1)?.fields.error).toContain("connection lost");
  });

  it("records both failures without retrying a rejected failure frame", async () => {
    const { bot, records } = createHarness(resolvedIdentity());
    let sends = 0;
    bot.api.config.use((prev, method, payload, signal) => {
      if (method === "sendMessage") {
        sends++;
        return Promise.resolve({
          ok: false,
          error_code: 403,
          description:
            sends === 1
              ? "original response rejected"
              : "failure frame rejected",
        });
      }
      return prev(method, payload, signal);
    });
    await bot.init();

    await bot.handleUpdate(messageUpdate());

    expect(sends).toBe(2);
    expect(records.at(-1)?.fields.error).toContain(
      "original response rejected",
    );
    expect(records.at(-1)?.fields.reply_error).toContain(
      "failure frame rejected",
    );
  });

  it("restores navigation when opening the menu from a failure frame fails again", async () => {
    const { bot, calls } = createHarness(resolvedIdentity());
    const frameText =
      "Не получилось показать экран. Это на моей стороне.\n\nОткрой раздел заново и проверь состояние перед повтором действия.";
    bot.api.config.use((prev, method, payload, signal) => {
      if (
        (method === "editMessageText" || method === "sendMessage") &&
        "text" in payload &&
        payload.text !== refusalText(frameText)
      ) {
        return Promise.resolve({
          ok: false,
          error_code: 400,
          description: "menu rejected",
        });
      }
      return prev(method, payload, signal);
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate("v1:nav:start", {
        text: "Не получилось показать экран. Это на моей стороне.\n\nОткрой раздел заново и проверь состояние перед повтором действия.",
        entities: [
          {
            type: "bold",
            offset: 0,
            length: "Не получилось показать экран.".length,
          },
        ],
        reply_markup: {
          inline_keyboard: [
            [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
          ],
        },
      }),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: refusalText(frameText),
        reply_markup: {
          inline_keyboard: [
            [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
          ],
        },
      },
    });
  });

  it("does not replace an unchanged screen with a failure frame", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    bot.api.config.use((prev, method, payload, signal) =>
      method === "editMessageText"
        ? Promise.resolve({
            ok: false,
            error_code: 400,
            description: "Bad Request: message is not modified",
          })
        : prev(method, payload, signal),
    );
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));

    expect(calls.map((call) => call.method)).toEqual(["answerCallbackQuery"]);
  });

  it("tries one fallback after an original refusal frame is rejected", async () => {
    const { bot, records } = createHarness(refusedIdentity());
    let sends = 0;
    bot.api.config.use((prev, method, payload, signal) => {
      if (method === "sendMessage") {
        sends++;
        return Promise.resolve({
          ok: false,
          error_code: 403,
          description: "failure frame rejected",
        });
      }
      return prev(method, payload, signal);
    });
    await bot.init();

    await bot.handleUpdate(messageUpdate());

    expect(sends).toBe(2);
    expect(records.at(-1)?.fields.reply_error).toContain(
      "failure frame rejected",
    );
  });

  it("shows a fallback when Telegram rejects the original refusal but accepts the fallback", async () => {
    const { bot, calls, records } = createHarness(refusedIdentity());
    let sends = 0;
    bot.api.config.use((prev, method, payload, signal) => {
      if (method === "sendMessage" && sends++ === 0) {
        return Promise.resolve({
          ok: false,
          error_code: 400,
          description: "original refusal rejected",
        });
      }
      return prev(method, payload, signal);
    });
    await bot.init();

    await bot.handleUpdate(messageUpdate());

    expect(sends).toBe(2);
    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining("Не получилось показать экран"),
      },
    });
    expect(records.at(-1)?.fields.reply_error).toContain(
      "original refusal rejected",
    );
  });

  it("shows a failure frame when Telegram rejects a directly sent material confirmation", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "rejected", reason: "unexpected" },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    bot.api.config.use((prev, method, payload, signal) => {
      if (
        method === "sendMessage" &&
        JSON.stringify(payload).includes("v1:mm:ca:")
      ) {
        return Promise.resolve({
          ok: false,
          error_code: 400,
          description: "material confirmation rejected",
        });
      }
      return prev(method, payload, signal);
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:mm:add:AZLzpLXGfY6fChssPU5fYA"));
    await bot.handleUpdate(forwardedReplyUpdate(lastQuestionId(calls)));

    await bot.handleUpdate(
      replyUpdate({
        text: "Материал",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining("Не получилось показать экран"),
      },
    });
    expect(records.at(-1)?.fields.error).toContain(
      "material confirmation rejected",
    );
    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "attach-material",
      ),
    ).toBe(false);
  });

  it("logs unexpected handler failures with stack and request context", async () => {
    const identity: IdentityResolver = {
      resolve: async () => {
        throw new Error("boom");
      },
    };
    const { bot, records } = createHarness(identity);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "unexpected",
      use_case: "find_meetup",
    });
    expect(records[0]?.fields.error).toBe("boom");
    expect(typeof records[0]?.fields.stack).toBe("string");
    expect(records[0]?.fields.stack).toContain("boom");
  });

  it("keeps identity_unavailable when the fail-closed reply is rejected", async () => {
    const identity: IdentityResolver = {
      resolve: async () => ({ kind: "unavailable", cause: new Error("down") }),
    };
    const { logger, records } = createCapturingLogger();
    const bot = createBot({
      token: "111:test-token",
      dispatcher: createDispatcher(),
      identity: withEntry(identity),
      logger,
      tracing: noopTracing(),
    });
    bot.botInfo = botInfo;
    const failing: Transformer = () =>
      Promise.reject(new Error("Forbidden: bot was blocked by the user"));
    bot.api.config.use(failing);
    await bot.init();
    await bot.handleUpdate(messageUpdate());
    expectBoundary(records[0], {
      level: "error",
      result: "error",
      error_category: "dependency_unavailable",
    });
    expect(records[0]?.fields.error).toBe("down");
    expect(records[0]?.fields.reply_error).toContain("Forbidden");
  });

  it("hints at a photo without text without resolving identity", async () => {
    const resolve = vi.fn(async () => {
      throw new Error("identity should not run");
    });
    const { bot, calls, records } = createHarness({
      resolve,
    });
    await bot.init();
    await bot.handleUpdate({
      update_id: 3,
      message: {
        message_id: 9,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: 42, is_bot: false, first_name: "tester" },
        photo: [
          {
            file_id: "file",
            file_unique_id: "uniq",
            width: 1,
            height: 1,
          },
        ],
      },
    });
    expect(resolve).not.toHaveBeenCalled();
    expect(sendMessageText(calls[0])).toBe(strayText);
    expectBoundary(records[0], { level: "info", result: "ok" });
  });

  it("logs a caught error without request fields when middleware did not run", async () => {
    const { bot, records } = createHarness(resolvedIdentity());
    await bot.init();
    const ctx = new Context({ update_id: 9 }, bot.api, botInfo);
    await bot.errorHandler(
      new BotError(new Error("bare context"), ctx as never), // Context from grammY has no requestId until middleware
    );
    expect(records[0]?.level).toBe("error");
    expect(records[0]?.fields.result).toBe("error");
    expect(records[0]?.fields.error_category).toBe("unexpected");
    expect(records[0]?.fields.error).toBe("bare context");
    expect(records[0]?.fields.request_id).toBeUndefined();
    expect(records[0]?.fields.duration_us).toBeUndefined();
  });
});

async function requestedUrl(
  environment: TelegramEnvironment | undefined,
): Promise<string | undefined> {
  const { logger } = createCapturingLogger();
  const runtime = {
    token: "111:test-token",
    dispatcher: createDispatcher(),
    identity: withEntry(resolvedIdentity()),
    logger,
    tracing: noopTracing(),
  };
  const bot = createBot(
    environment === undefined ? runtime : { ...runtime, environment },
  );
  const urls: string[] = [];
  // URL строит сам grammY из опций, которые ему отдал createBot: подменяется
  // только транспорт. Иначе тест проверял бы собственную склейку строки, а не
  // ту, по которой пойдут вызовы Bot API.
  const api = new Api(bot.api.token, {
    ...bot.api.options,
    fetch: (input: Parameters<typeof fetch>[0]) => {
      urls.push(String(input));
      return Promise.resolve(Response.json({ ok: true, result: botInfo }));
    },
  });
  await api.getMe();
  return urls[0];
}

describe("trace buttons", () => {
  const token = "AZjypHwefTqbIU-OEqs0zw";
  const notification = {
    text: "Сообщение организатора: Настолки\n\nВстречаемся у входа",
    reply_markup: {
      inline_keyboard: [
        [{ text: "Открыть сходку", callback_data: `v1:t:view:${token}` }],
      ],
    },
  };

  it("opens the meetup from a notification as a new message", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: publishedMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:t:view:${token}`, notification),
    );

    // Уведомление — след: слова организатора в нём карточка не затирает.
    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "sendRichMessage",
    ]);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "view-meetup",
        meetupId: tokenToUuid(token),
      }),
    );
  });

  it("still edits the notification for a button of the previous release", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: publishedMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:view:${token}`, notification),
    );

    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageText",
    ]);
  });

  it("sends a refusal from a trace button as a new message too", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-not-found",
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:t:view:${token}`, notification),
    );

    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "sendMessage",
    ]);
  });
});

describe("confirmations", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";
  const materialToken = "AZnA3gAAAAAAAABfP4Lqmw";
  const keyboardOf = (call: RecordedCall | undefined) =>
    (
      call?.payload as
        | { reply_markup?: { inline_keyboard?: unknown } }
        | undefined
    )?.reply_markup?.inline_keyboard;

  it("asks before removing a material with a red verb answer", async () => {
    const meetup = {
      ...publishedMeetup(),
      materials: [
        {
          id: tokenToUuid(materialToken),
          title: "Афиша",
          source: {
            kind: "file" as const,
            fileId: "bot-file-id",
            fileKind: "document" as const,
          },
        },
      ],
    };
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:mm:rm:${token}:${materialToken}`),
    );

    expect(calls.at(-1)?.payload).toMatchObject({
      text: "<b>Убрать материал?</b>\n<i>Настолки</i>\n\n«Афиша» исчезнет из сходки. Оригинал в Telegram останется на месте.",
    });
    expect(keyboardOf(calls.at(-1))).toEqual([
      [
        {
          text: "✔️ Да, убрать материал",
          callback_data: `v1:mm:cr:${token}:${materialToken}:1`,
          style: "danger",
        },
        { text: "✖️ Нет", callback_data: `v1:mm:ord:${token}` },
      ],
    ]);
  });

  it("leaves a declined file as a trace and offers to send it again", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: publishedMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:mm:no:${token}`, {
        caption: "Прикрепить материал?\n\nНазвание: Афиша",
        document: { file_id: "bot-file-id", file_unique_id: "unique" },
      }),
    );

    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageCaption",
      "sendMessage",
    ]);
    expect(calls[1]?.payload).toMatchObject({ caption: "Не прикреплено." });
    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ intent: "attach-material" }),
    );
    // «Нет» над только что присланным — исход с «Ввести заново»: вопрос
    // задаётся с начала цепочки, с источника материала.
    expect(sendMessageText(calls[2])).toBe(
      "<b>Не прикреплено</b>\n\n<b>Настолки</b>\n\nСвязь со сходкой не появилась.",
    );
    expect(keyboardOf(calls[2])).toEqual([
      [{ text: "Ввести заново", callback_data: `v1:mm:add:${token}` }],
      [{ text: "‹ Материалы", callback_data: `v1:mm:list:${token}` }],
    ]);
  });

  it("asks before a broadcast with a red answer and returns a refusal to the meetup", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockImplementation(async (request) =>
        request.intent === "preview-broadcast"
          ? {
              kind: "broadcast-audience" as const,
              audience: request.audience,
              recipientCount: 2,
            }
          : { kind: "meetup-card" as const, meetup },
      );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${token}`));
    const _question = calls.findLastIndex(
      (call) => call.method === "sendMessage",
    );
    await bot.handleUpdate(
      replyUpdate({
        text: "Встречаемся у входа",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const confirm = sentMessages(calls).at(-1);
    expect(sendMessageText(confirm)).toContain("<b>Отправить подписчикам?</b>");
    expect(keyboardOf(confirm)).toEqual([
      [
        {
          text: "✔️ Да, отправить",
          callback_data: expect.stringMatching(/^v1:bc:ms:/),
          style: "danger",
        },
        { text: "✖️ Нет", callback_data: `v1:bc:no:${token}` },
      ],
    ]);

    await bot.handleUpdate(callbackUpdate(`v1:bc:no:${token}`));
    expect(calls.at(-1)?.payload).toMatchObject({
      text: "<b>Не отправлено</b>\n\nТекст никуда не ушёл.",
    });
    // Текст в кнопку не помещается: «Ввести заново» задаёт вопрос снова.
    expect(keyboardOf(calls.at(-1))).toEqual([
      [{ text: "Ввести заново", callback_data: `v1:bc:m:${token}` }],
      [{ text: "‹ Управление", callback_data: `v1:manage:open:${token}` }],
    ]);

    await bot.handleUpdate(callbackUpdate("v1:bc:no"));
    expect(keyboardOf(calls.at(-1))).toEqual([
      [{ text: "Ввести заново", callback_data: "v1:bc:c" }],
      [{ text: "‹ Управление", callback_data: "v1:manage:menu" }],
    ]);
  });
});

describe("questions", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";
  const buttonsOf = (call: RecordedCall | undefined) =>
    (
      call?.payload as
        | { reply_markup?: { inline_keyboard?: unknown[][] } }
        | undefined
    )?.reply_markup?.inline_keyboard?.flat();
  const viewing = () =>
    vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "meetup-updated", meetup: publishedMeetup() },
    );

  it("leaves one place to act: the asking screen loses its keyboard", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute: viewing(),
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:field:${token}:venue`));

    // Снятие клавиатуры человеку не видно, поэтому ответ на нажатие уходит
    // вместе с вопросом, а не перед ним.
    expect(calls.map((call) => call.method)).toEqual([
      "editMessageReplyMarkup",
      "answerCallbackQuery",
      "sendMessage",
    ]);
    expect(calls[0]?.payload).toMatchObject({ message_id: 9 });
    expect(buttonsOf(calls[0])).toEqual([]);
    expect(calls[2]?.payload).toMatchObject({
      reply_markup: cancel(`v1:q:fe:${token}:venue:42`),
    });
  });

  it("closes the question once its answer is accepted", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute: viewing(),
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:field:${token}:venue`));
    const questionId = lastQuestionId(calls);
    const before = calls.length;

    await bot.handleUpdate(
      replyUpdate({
        text: "Новый зал",
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
      }),
    );

    const closing = calls
      .slice(before)
      .find((call) => call.method === "editMessageReplyMarkup");
    expect(closing?.payload).toMatchObject({ message_id: questionId });
    expect(buttonsOf(closing)).toEqual([]);
  });

  it("keeps the question open when the service did not answer", async () => {
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: publishedMeetup() }
        : { kind: "dependency-rejected", reason: "timeout" },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:field:${token}:venue`));
    const before = calls.length;

    await bot.handleUpdate(
      replyUpdate({
        text: "Новый зал",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(calls.slice(before).map((call) => call.method)).not.toContain(
      "editMessageReplyMarkup",
    );
  });

  it("returns a cancelled question to the screen it was asked from", async () => {
    const execute = viewing();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:q:fe:${token}:venue`, {
        text: "Где встречаемся?",
        reply_markup: cancel(`v1:q:fe:${token}:venue`),
      }),
    );

    // Вопрос удаляется, а экран «Управление» приходит новым сообщением: правка
    // вопроса режим ответа в клиенте не снимает. Значение никуда не ушло.
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
    expect(calls.map((call) => call.method)).toEqual([
      "deleteMessage",
      "answerCallbackQuery",
      "sendRichMessage",
    ]);
    expect(calls[0]?.payload).toMatchObject({ message_id: 9 });
  });

  it("edits the cancelled question in place when Telegram refuses to delete it", async () => {
    const execute = viewing();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    bot.api.config.use((prev, method, payload, signal) =>
      method === "deleteMessage"
        ? Promise.reject(new Error("Bad Request: message can't be deleted"))
        : prev(method, payload, signal),
    );
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:q:fe:${token}:venue`, {
        text: "Где встречаемся?",
        reply_markup: cancel(`v1:q:fe:${token}:venue`),
      }),
    );

    expect(calls.at(-1)?.method).toBe("editMessageText");
    expect(calls.at(-1)?.payload).toMatchObject({ message_id: 9 });
  });

  it("forgets a cancelled question: a late answer to it is stale", async () => {
    const execute = viewing();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:field:${token}:venue`));
    const questionId = lastQuestionId(calls);
    await bot.handleUpdate(
      callbackMessageUpdate(`v1:q:fe:${token}:venue`, {
        message_id: questionId,
        text: "Где встречаемся?",
        reply_markup: cancel(`v1:q:fe:${token}:venue`),
      }),
    );

    // Экран, в который превратился вопрос, кнопки «Отмена» уже не несёт.
    await bot.handleUpdate(
      replyUpdate({
        text: "Новый зал",
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
      }),
    );

    expect(execute).not.toHaveBeenCalledWith(
      expect.objectContaining({ intent: "update-meetup-field" }),
    );
    expect(sendMessageText(sentMessages(calls).at(-1))).toContain(
      "Этот вопрос уже устарел.",
    );
  });

  // Вопросы прошлых релизов не знают, кому заданы: маркер шага в тексте и
  // «Отмена» без id. Ответ на них не применяется (PER-461).
  it.each([
    {
      name: "a step marker in the text",
      replyText: "​Где встречаемся?",
      replyEntities: [
        {
          type: "text_link" as const,
          offset: 0,
          length: 1,
          url: `https://t.me/stub_bot#v1:manage:field:${token}:venue`,
        },
      ],
    },
    {
      name: "a cancel button without the asked id",
      replyText: "Где встречаемся?",
      replyMarkup: cancel(`v1:q:fe:${token}:venue`),
    },
  ])(
    "calls a question of the previous release with $name outdated",
    async ({ name: _name, ...replied }) => {
      const execute = viewing();
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        replyUpdate({
          text: "Новый зал",
          fromId: 42,
          replyMessageId: 77,
          replyFromId: 1,
          ...replied,
        }),
      );

      expect(execute).not.toHaveBeenCalled();
      expect(sendMessageText(sentMessages(calls).at(-1))).toContain(
        "Этот вопрос уже устарел.",
      );
    },
  );

  it("sends a restarted material title question back to the materials", async () => {
    const execute = viewing();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      replyUpdate({
        text: "Афиша",
        fromId: 42,
        replyMessageId: 77,
        replyFromId: 1,
        replyText: "Как назвать материал в карточке?",
        replyMarkup: cancel(`v1:q:mt:${token}`),
      }),
    );

    expect(execute).not.toHaveBeenCalled();
    expect(calls.at(-1)?.payload).toMatchObject({
      text: refusalText("Этот вопрос уже устарел. Прикрепи материал заново."),
      reply_markup: {
        inline_keyboard: [
          [{ text: "‹ Материалы", callback_data: `v1:mm:list:${token}` }],
        ],
      },
    });
  });

  it.each([
    `v1:q:pm:${token}`,
    `v1:q:ms:${token}:3`,
    `v1:q:mt:${token}`,
    `v1:q:bm:${token}`,
    `v1:q:bm:${token}:42`,
  ])("cancels %s without a command to the service", async (data) => {
    const execute = viewing();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(data, {
        text: "Вопрос",
        reply_markup: cancel(data),
      }),
    );

    for (const [request] of execute.mock.calls) {
      expect(request.intent).toBe("view-meetup");
    }
    expect(
      calls.find((call) => call.method === "deleteMessage")?.payload,
    ).toMatchObject({ message_id: 9 });
    expect(calls.at(-1)?.method).toMatch(/^send(Rich)?Message$/);
  });

  // Вход рассылки — ряд «Управления» (PER-910), и «Отмена» под вопросом
  // возвращает туда же, а не на карточку.
  it("returns a cancelled broadcast question to management", async () => {
    const execute = viewing();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:q:bm:${token}`, {
        text: "Вопрос",
        reply_markup: cancel(`v1:q:bm:${token}`),
      }),
    );

    const shown = calls.findLast(
      (call) =>
        call.method === "sendMessage" || call.method === "sendRichMessage",
    );
    // «Отмена» возвращает на экран, с которого задан вопрос, — в «Управление».
    expect(JSON.stringify(shown?.payload)).toContain("<h1>Управление</h1>");
    expect(JSON.stringify(shown?.payload)).toContain(
      `"callback_data":"v1:bc:m:${token}"`,
    );
  });

  it("returns a cancelled publication question to the draft it was asked from", async () => {
    const draft: MeetupSnapshot = {
      ...publishedMeetup(),
      visibility: "hidden",
    };
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup: draft });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(`v1:q:pd:${token}`, {
        text: "Вопрос",
        reply_markup: cancel(`v1:q:pd:${token}`),
      }),
    );

    const shown = JSON.stringify(calls.at(-1)?.payload);
    expect(shown).toContain(`v1:manage:republish:${token}:d`);
    expect(shown).not.toContain("v1:manage:cancel:");
  });

  // Сходки по вопросу «Создать сходку» ещё нет (прогон 14.10, №14): отказ на
  // ответ без текста задаёт тот же вопрос и возвращает в «Сходки», а не в
  // несуществующий черновик.
  it("asks the title of a new meetup again after an answer without text", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:new:${token}:s`));
    const before = calls.length;
    const update = replyUpdate({
      text: "",
      fromId: 42,
      replyMessageId: lastQuestionId(calls),
      replyFromId: 1,
      replyText: "Как называется сходка?",
      replyMarkup: cancel(`v1:q:fn:${token}:title:42`),
    });
    const message = update.message as unknown as Record<string, unknown>;
    delete message["text"];
    Object.assign(message, {
      sticker: { file_id: "s", file_unique_id: "u" },
    });

    await bot.handleUpdate(update);

    const asked = calls
      .slice(before)
      .find((call) => call.method === "sendMessage");
    expect(asked?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "Ввести заново",
              callback_data: `v1:manage:new:${token}:s`,
            },
          ],
          [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
        ],
      },
    });
    expect(execute).not.toHaveBeenCalled();
  });

  it.each([
    { photo: [{ file_id: "p", file_unique_id: "u", width: 1, height: 1 }] },
    { sticker: { file_id: "s", file_unique_id: "u" } },
  ])(
    "keeps a field question waiting after an answer without text",
    async (content) => {
      const execute = viewing();
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();
      await bot.handleUpdate(callbackUpdate(`v1:manage:field:${token}:venue`));
      const questionId = lastQuestionId(calls);
      const before = calls.length;
      const update = replyUpdate({
        text: "",
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
        replyText: "Где встречаемся?",
      });
      const message = update.message as unknown as Record<string, unknown>;
      delete message["text"];
      Object.assign(message, content);

      await bot.handleUpdate(update);

      // Отказ — экран исхода без ForceReply: вопрос задаёт «Ввести заново»,
      // шаг тот же; значение никуда не ушло.
      const asked = calls
        .slice(before)
        .find((call) => call.method === "sendMessage");
      expect(asked?.payload).toMatchObject({
        text: "<b>Нужен ответ текстом</b>",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "Ввести заново",
                callback_data: `v1:manage:field:${token}:venue`,
              },
            ],
            [
              {
                text: "‹ Управление",
                callback_data: `v1:manage:open:${token}`,
              },
            ],
          ],
        },
      });
      expect(JSON.stringify(asked?.payload)).not.toContain("force_reply");
      expect(JSON.stringify(asked?.payload)).not.toContain("устарел");
      // Прежний вопрос закрыт.
      expect(
        calls
          .slice(before)
          .some((call) => call.method === "editMessageReplyMarkup"),
      ).toBe(true);
      expect(execute).not.toHaveBeenCalledWith(
        expect.objectContaining({ intent: "update-meetup-field" }),
      );
    },
  );
});

describe("telegram environment", () => {
  it("calls the test server when the test environment is chosen", async () => {
    await expect(requestedUrl("test")).resolves.toBe(
      "https://api.telegram.org/bot111:test-token/test/getMe",
    );
  });

  it("calls production without the variable and with the production value", async () => {
    await expect(requestedUrl(undefined)).resolves.toBe(
      "https://api.telegram.org/bot111:test-token/getMe",
    );
    await expect(requestedUrl("prod")).resolves.toBe(
      "https://api.telegram.org/bot111:test-token/getMe",
    );
  });
});

type RenderedScreen = {
  text?: string;
  reply_markup?: {
    inline_keyboard: { text: string; callback_data: string }[][];
  };
};

// `ApiPayload` размечен методом Bot API, и обращение к полю кадра из union не
// проходит по типам. Сужение стоит одной функцией, а не приведением в каждом
// ожидании.
function screen(call: RecordedCall | undefined): RenderedScreen {
  return (call?.payload ?? {}) as RenderedScreen;
}

// Карточка идёт rich-сообщением: её HTML лежит в `rich_message`, а не в
// `text`. Обычный кадр читается из `text`.
function shownHtml(call: RecordedCall | undefined): string {
  const payload = call?.payload as
    | { text?: string; rich_message?: { html?: string } }
    | undefined;
  return payload?.text ?? payload?.rich_message?.html ?? "";
}

describe("notification frames", () => {
  const token = "AZjypHwefTqbIU-OEqs0zw";
  const meetupId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf";
  const meetup = {
    id: meetupId,
    title: "Настолки у Лёши",
    description: "",
    venue: "",
    lifecycle: "planned" as const,
    visibility: "visible" as const,
    author: "0192f0a0-0000-7000-8000-00000000a001",
    organizers: [],
    version: 1,
    materials: [],
  };

  it("offers subscribing from the card and carries the target state", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
      subscribed: false,
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    // Карточка открывается правкой экрана, всплывающего окна нет.
    expect(calls[0]?.method).toBe("answerCallbackQuery");
    expect(calls[0]?.payload).not.toHaveProperty("text");
    const keyboard = screen(calls[1]).reply_markup;
    // Без подписки входа в настройки сходки нет: они решают, что присылать
    // по подписке, и рядом с ней читались как второй способ получать
    // уведомления (прогон PER-395). Первый ряд — «Расширения» (PER-605).
    expect(keyboard?.inline_keyboard[1]).toEqual([
      {
        text: "🔔 Подписаться на сходку",
        callback_data: `v1:notify:sub:${token}:1`,
      },
    ]);
    expect(JSON.stringify(keyboard)).not.toContain("v1:notify:settings");
  });

  it("offers unsubscribing when the person already follows the meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
      subscribed: true,
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    const keyboard = screen(calls[1]).reply_markup;
    expect(keyboard?.inline_keyboard[1]?.[0]).toEqual({
      text: "🔕 Отписаться",
      callback_data: `v1:notify:sub:${token}:0`,
    });
    // Отписка и настройки подписки стоят одним рядом: под карточкой не больше
    // пяти рядов.
    expect(keyboard?.inline_keyboard[1]?.[1]).toEqual({
      text: "⚙️ Уведомления сходки",
      callback_data: `v1:notify:settings:${token}`,
    });
  });

  // Notifications не ответил: состояние подписки не показывается вовсе, а не
  // подставляется выдуманным «выключены». Вход в кадр настроек при этом
  // остаётся — он от состояния подписки не зависит.
  it("hides only the subscription button when the subscription state is unknown", async () => {
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    const data = (screen(calls[1]).reply_markup?.inline_keyboard ?? [])
      .flat()
      .map((button) => button.callback_data);
    expect(data).toContain(`v1:notify:settings:${token}`);
    expect(data.some((value) => value.startsWith("v1:notify:sub:"))).toBe(
      false,
    );
  });

  // Подписка правит карточку и клавиатуру на месте (PER-938, пересматривает
  // экран исхода PER-472): исход виден на самой карточке, лишнего перехода
  // «‹ Сходка» нет, настройки сходки остаются её кнопкой.
  it("updates the card and keyboard in place after subscribing", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
      subscribed: true,
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:notify:sub:${token}:1`));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "set-meetup-subscription",
        subscribed: true,
      }),
    );
    expect(calls[1]?.method).toBe("editMessageText");
    const shown = screen(calls[1]);
    expect(shownHtml(calls[1])).toContain("Настолки у Лёши");
    expect(shownHtml(calls[1])).not.toContain("Подписка включена");
    expect(shown.reply_markup?.inline_keyboard[1]).toEqual([
      {
        text: "🔕 Отписаться",
        callback_data: `v1:notify:sub:${token}:0`,
      },
      {
        text: "⚙️ Уведомления сходки",
        callback_data: `v1:notify:settings:${token}`,
      },
    ]);
  });

  // Подделанное «Подписаться» по сходке, которой человек не видит (PER-896):
  // нажатие проходит настоящий диспетчер, Meetups отдаёт скрытую сходку
  // ненайденной, запись в Notifications не идёт, а человек видит тот же кадр,
  // что на «сходка не найдена».
  it("writes no subscription for a forged press on a meetup the person cannot see", async () => {
    const setSubscription = vi.fn();
    const meetups = {
      get: vi.fn().mockResolvedValue({ kind: "not-found" }),
    } as unknown as Meetups;
    const notifications = { setSubscription } as unknown as Notifications;
    const forged = createHarness(
      resolvedIdentity(),
      createDispatcher(meetups, notifications),
    );
    await forged.bot.init();
    await forged.bot.handleUpdate(callbackUpdate(`v1:notify:sub:${token}:1`));

    expect(setSubscription).not.toHaveBeenCalled();
    const notFound = createHarness(resolvedIdentity(), {
      execute: vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-not-found" }),
    });
    await notFound.bot.init();
    await notFound.bot.handleUpdate(callbackUpdate(`v1:notify:sub:${token}:1`));
    expect(forged.calls.map((call) => [call.method, call.payload])).toEqual(
      notFound.calls.map((call) => [call.method, call.payload]),
    );
  });

  // Отписка устроена так же: карточка сразу показывает прежнюю кнопку
  // подписки, а не экран исхода.
  it("updates the card and keyboard in place after unsubscribing", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
      subscribed: false,
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:notify:sub:${token}:0`));
    expect(calls[1]?.method).toBe("editMessageText");
    const shown = screen(calls[1]);
    expect(shownHtml(calls[1])).toContain("Настолки у Лёши");
    expect(shownHtml(calls[1])).not.toContain("Подписка выключена");
    expect(shown.reply_markup?.inline_keyboard[1]).toEqual([
      {
        text: "🔔 Подписаться на сходку",
        callback_data: `v1:notify:sub:${token}:1`,
      },
    ]);
  });

  // Кадр настроек кнопки подписки не несёт: действие живёт в карточке, и макет
  // этого экрана его не показывает.
  it("keeps the subscription action out of the settings frame", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-notification-settings",
      meetup,
      subscribed: false,
      categories: [
        { category: "changes", enabled: true, differsFromGlobal: false },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:notify:settings:${token}`));
    const data = (screen(calls[1]).reply_markup?.inline_keyboard ?? [])
      .flat()
      .map((button) => button.callback_data);
    expect(data.some((value) => value.startsWith("v1:notify:sub:"))).toBe(
      false,
    );
    expect(data).toContain(`v1:view:${token}`);
  });

  // Отказ по природе, а не один «сбой на моей стороне»: «Повторить» на отказе
  // по праву и на устаревшем экране не лечит ничего.
  it.each([
    ["forbidden", "Это действие тебе недоступно.", "v1:nav:hub"],
    ["invalid", "Этот экран устарел.", "v1:notify:global"],
    ["conflict", "Это уже сделано.", "v1:notify:global"],
  ])(
    "renders a %s refusal as its own frame",
    async (reason, expected, retry) => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue(
        reason === "invalid"
          ? {
              kind: "dependency-rejected",
              reason,
              cause: new Error("bad category"),
            }
          : {
              kind: "dependency-rejected",
              reason: reason as "forbidden" | "conflict",
            },
      );
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:global"));
      const rendered = screen(calls[1]);
      expect(rendered.text).toContain(expected);
      const data = (rendered.reply_markup?.inline_keyboard ?? [])
        .flat()
        .map((button) => button.callback_data);
      expect(data).toContain(retry);
    },
  );

  it("renders the meetup frame with toggles, the divergence line and the pinning warning", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-notification-settings",
      meetup,
      subscribed: true,
      categories: [
        { category: "changes", enabled: true, differsFromGlobal: false },
        { category: "reminder", enabled: true, differsFromGlobal: true },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:notify:settings:${token}`));
    const payload = screen(calls[1]);
    expect(payload.text).toContain(
      "<b>Уведомления сходки</b>\n\n<b>Настолки у Лёши</b>",
    );
    expect(payload.text).toContain("закрепляется за ней");
    // Расхождение с общей настройкой называет текст, а не подпись кнопки.
    expect(payload.text).toContain(
      "Отличаются от общих: напоминание перед началом.",
    );
    expect(payload.reply_markup?.inline_keyboard[0]?.[0]).toEqual({
      text: "🔔 Вкл · Изменения данных и статуса",
      callback_data: `v1:notify:set:${token}:changes:0`,
    });
    expect(payload.reply_markup?.inline_keyboard[1]?.[0]).toEqual({
      text: "🔔 Вкл · Напоминание перед началом",
      callback_data: `v1:notify:set:${token}:reminder:0`,
    });
    expect(payload.reply_markup?.inline_keyboard.at(-1)).toEqual([
      { text: "‹ Сходка", callback_data: `v1:view:${token}` },
    ]);
  });

  it("renders the global frame over the whole dictionary", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "global-notification-settings",
      categories: [
        { category: "changes", enabled: true },
        { category: "published", enabled: true },
        { category: "announcement", enabled: false },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:notify:global"));
    const payload = screen(calls[1]);
    // Группы называет текст, а кнопки идут в его порядке: сначала то, что
    // приходит без подписки, в каком бы порядке ни ответил Notifications.
    expect(payload.text).toContain("Приходят всем, без подписки");
    expect(payload.text).toContain("По сходкам, на которые ты подписан");
    expect(payload.reply_markup?.inline_keyboard[2]?.[0]).toEqual({
      text: "🔔 Вкл · Изменения данных и статуса",
      callback_data: "v1:notify:gset:changes:0",
    });
    expect(payload.reply_markup?.inline_keyboard[0]?.[0]).toEqual({
      text: "🔔 Вкл · Новые сходки",
      callback_data: "v1:notify:gset:published:0",
    });
    expect(payload.reply_markup?.inline_keyboard[1]?.[0]).toEqual({
      text: "🔕 Выкл · Объявления сообщества",
      callback_data: "v1:notify:gset:announcement:1",
    });
  });

  // Категории присылает только снимок модератора: бот рисует строку, когда
  // она пришла, и её группу называет текст. У каждой очереди своя строка
  // (PER-635).
  it("renders access requests of both queues between global and meetup categories", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "global-notification-settings",
      categories: [
        { category: "changes", enabled: true },
        { category: "access-auction", enabled: true },
        { category: "published", enabled: true },
        { category: "access-community", enabled: false },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:notify:global"));
    const payload = screen(calls[1]);
    expect(payload.text).toContain(
      "у каждой очереди своя настройка, и выключение одной не гасит другую",
    );
    expect(payload.reply_markup?.inline_keyboard[1]?.[0]).toEqual({
      text: "🔔 Вкл · Запросы доступа в аукцион",
      callback_data: "v1:notify:gset:access-auction:0",
    });
    expect(payload.reply_markup?.inline_keyboard[2]?.[0]).toEqual({
      text: "🔕 Выкл · Запросы доступа в сообщество",
      callback_data: "v1:notify:gset:access-community:1",
    });
    expect(payload.reply_markup?.inline_keyboard[3]?.[0]).toEqual({
      text: "🔔 Вкл · Изменения данных и статуса",
      callback_data: "v1:notify:gset:changes:0",
    });
  });

  // Модератору одной очереди сервис отдаёт только её категорию, и текст
  // подсказки говорит о ней одной.
  it("names the single queue a moderator takes care of", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "global-notification-settings",
      categories: [
        { category: "published", enabled: true },
        { category: "access-auction", enabled: true },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:notify:global"));
    const payload = screen(calls[1]);
    expect(payload.text).toContain(
      "Только тому, кто решает заявки этой очереди.",
    );
    expect(payload.reply_markup?.inline_keyboard[1]?.[0]).toEqual({
      text: "🔔 Вкл · Запросы доступа в аукцион",
      callback_data: "v1:notify:gset:access-auction:0",
    });
  });

  it("leaves access requests out when the snapshot does not have them", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "global-notification-settings",
      categories: [{ category: "published", enabled: true }],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:notify:global"));
    const payload = screen(calls[1]);
    expect(payload.text).not.toContain("запросы доступа");
    const data = (payload.reply_markup?.inline_keyboard ?? [])
      .flat()
      .map((button) => button.callback_data);
    expect(data.some((value) => value.includes(":access-"))).toBe(false);
  });

  it("toggles the queue category and refuses a former moderator with the reason", async () => {
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValueOnce({
        kind: "global-notification-settings",
        categories: [{ category: "access-community", enabled: false }],
      })
      .mockResolvedValueOnce({
        kind: "dependency-rejected",
        reason: "forbidden",
      });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:notify:gset:access-community:0"));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "set-global-category",
        category: "access-community",
        enabled: false,
      }),
    );
    const toggled = calls.length;
    expect(
      screen(calls.findLast((call) => call.method !== "answerCallbackQuery"))
        .reply_markup?.inline_keyboard[0]?.[0],
    ).toEqual({
      text: "🔕 Выкл · Запросы доступа в сообщество",
      callback_data: "v1:notify:gset:access-community:1",
    });
    await bot.handleUpdate(callbackUpdate("v1:notify:gset:access-community:1"));
    expect(
      screen(
        calls
          .slice(toggled)
          .findLast((call) => call.method !== "answerCallbackQuery"),
      ).text,
    ).toContain(
      "Запросы доступа настраивает только тот, кто решает заявки этой очереди.",
    );
  });

  describe("outbid frequency", () => {
    // Бот с аукционом: только ему «Уведомления» ведут в частоту «перебили».
    // Идущий аукцион (PER-595) — `current`; нет — пункта имени нет.
    type AuctionRuntime = NonNullable<
      NonNullable<Parameters<typeof createHarness>[6]>["auction"]
    >;
    const withAuction = (current?: string) => ({
      auction: {
        currentAuction: async () =>
          current === undefined
            ? { kind: "ok" as const }
            : { kind: "ok" as const, auctionId: current },
      } as unknown as AuctionRuntime,
    });
    const harness = (
      execute: Dispatcher["execute"],
      auction = true,
      current?: string,
    ) =>
      createHarness(
        resolvedIdentity(),
        { execute },
        [],
        undefined,
        undefined,
        undefined,
        auction ? withAuction(current) : {},
      );

    // Частота — настройки расширения «Аукцион» (PER-605): в «Уведомлениях»
    // её нет ни у какого бота, а «Расширения» настроек у бота с аукционом —
    // только список расширений (№74).
    it("leads to the frequency from the settings extensions, not from the notifications", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "global-notification-settings",
        categories: [{ category: "published", enabled: true }],
      });
      const entry = { text: "🏷️ Аукцион", callback_data: "v1:nav:exta" };
      for (const auction of [true, false]) {
        const { bot, calls } = harness(execute, auction);
        await bot.init();
        await bot.handleUpdate(callbackUpdate("v1:notify:global"));
        const notifications = JSON.stringify(screen(calls[1]).reply_markup);
        expect(notifications).not.toContain("v1:notify:outbid");

        await bot.handleUpdate(callbackUpdate("v1:nav:ext"));
        const extensions = screen(calls.at(-1)).reply_markup?.inline_keyboard;
        if (auction) {
          expect(extensions).toEqual([
            [entry],
            [{ text: "‹ Настройки", callback_data: "v1:nav:settings" }],
          ]);
        } else {
          expect(extensions?.flat()).not.toContainEqual(entry);
        }
      }
    });

    // №74: «Аукцион» «Расширений» настроек — его «Уведомления» и, пока идёт
    // аукцион, «Имя в аукционе» (PER-595); вне аукциона пункта имени нет.
    it("offers the notifications and the name in the running auction under the auction", async () => {
      const execute = vi.fn<Dispatcher["execute"]>();
      const auctionId = "01926f3c-8b7a-5cde-8f00-000000000001";
      const { bot, calls } = harness(execute, true, auctionId);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:nav:exta"));
      expect(screen(calls.at(-1)).text).toContain("<b>Аукцион</b>");
      expect(screen(calls.at(-1)).reply_markup?.inline_keyboard).toEqual([
        [{ text: "Уведомления", callback_data: "v1:notify:outbid" }],
        [
          {
            text: "Имя в аукционе",
            callback_data: encodeAuctionCallback({ kind: "name", auctionId }),
          },
        ],
        [{ text: "‹ Расширения", callback_data: "v1:nav:ext" }],
      ]);

      const idle = harness(execute, true);
      await idle.bot.init();
      await idle.bot.handleUpdate(callbackUpdate("v1:nav:exta"));
      expect(screen(idle.calls.at(-1)).reply_markup?.inline_keyboard).toEqual([
        [{ text: "Уведомления", callback_data: "v1:notify:outbid" }],
        [{ text: "‹ Расширения", callback_data: "v1:nav:ext" }],
      ]);
      expect(execute).not.toHaveBeenCalled();
    });

    // №72 прогона 14.10: каждая настройка — одна кнопка с текущим значением,
    // которая несёт следующее целевым значением; пояснение говорит о
    // переключении, о сводке, о финале и о том, что покупку настройки не
    // трогают. Возврат — «‹ Аукцион» (№74).
    it("shows one switch per setting carrying its next value", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "auction-notifications",
        settings: {
          frequency: "off",
          finalAnnouncements: true,
          liveFinalOutbids: false,
          auctionAnnouncements: true,
        },
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid"));
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ intent: "view-auction-notifications" }),
      );
      const payload = screen(calls[1]);
      expect(payload.text).toContain("<b>Уведомления</b>");
      expect(payload.text).toContain("переключает");
      expect(payload.text).toContain("одной сводкой");
      expect(payload.text).toContain("Перебили в финале");
      expect(payload.text).toContain("Анонс финала");
      expect(payload.text).toContain("О покупке лота пишу всегда");
      expect(payload.text).toContain("Новый аукцион и торги");
      expect(payload.reply_markup?.inline_keyboard).toEqual([
        [
          {
            text: "Перебили: не присылать",
            callback_data: "v1:notify:outbid:every",
          },
        ],
        [
          {
            text: "🔕 Выкл · Перебили в финале",
            callback_data: "v1:notify:live:1",
          },
        ],
        [{ text: "🔔 Вкл · Анонс финала", callback_data: "v1:notify:final:0" }],
        [
          {
            text: "🔔 Вкл · Новый аукцион и торги",
            callback_data: "v1:notify:news:0",
          },
        ],
        [{ text: "‹ Аукцион", callback_data: "v1:nav:exta" }],
      ]);
    });

    // «Перебили в финале» (PER-645) — целевое состояние, как анонс финала.
    it("switches the live final outbids on and confirms what Notifications stored", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "auction-notifications",
        settings: {
          frequency: "every",
          finalAnnouncements: true,
          liveFinalOutbids: true,
          auctionAnnouncements: true,
        },
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:live:1"));
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-auction-notifications",
          change: { kind: "live", enabled: true },
        }),
      );
      expect(calls[0]?.payload).toMatchObject({
        text: "Включено: перебили в финале.",
      });
      expect(
        (screen(calls[1]).reply_markup?.inline_keyboard ?? []).flat(),
      ).toContainEqual({
        text: "🔔 Вкл · Перебили в финале",
        callback_data: "v1:notify:live:0",
      });
    });

    it("switches the final off and confirms what Notifications stored", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "auction-notifications",
        settings: {
          frequency: "every",
          finalAnnouncements: false,
          liveFinalOutbids: false,
          auctionAnnouncements: true,
        },
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:final:0"));
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-auction-notifications",
          change: { kind: "final", enabled: false },
        }),
      );
      expect(calls[0]?.payload).toMatchObject({
        text: "Выключено: анонс финала.",
      });
      expect(
        (screen(calls[1]).reply_markup?.inline_keyboard ?? []).flat(),
      ).toContainEqual({
        text: "🔕 Выкл · Анонс финала",
        callback_data: "v1:notify:final:1",
      });
    });

    it("treats a switch outside 0 and 1 as malformed", async () => {
      const execute = vi.fn<Dispatcher["execute"]>();
      const { bot } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:final:yes"));
      await bot.handleUpdate(callbackUpdate("v1:notify:live:2"));
      expect(execute).not.toHaveBeenCalled();
    });

    it("confirms a choice with what Notifications stored", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "auction-notifications",
        settings: {
          frequency: "15",
          finalAnnouncements: true,
          liveFinalOutbids: false,
          auctionAnnouncements: true,
        },
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid:15"));
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-auction-notifications",
          change: { kind: "frequency", frequency: "15" },
        }),
      );
      expect(calls[0]?.method).toBe("answerCallbackQuery");
      expect(calls[0]?.payload).toMatchObject({
        text: "Теперь: сводкой не чаще раза в 15 минут.",
      });
      // Экран обновлён на месте: кнопка показывает то, что сохранил сервис,
      // и несёт следующий режим.
      expect(calls[1]?.method).toBe("editMessageText");
      expect(
        (screen(calls[1]).reply_markup?.inline_keyboard ?? []).flat(),
      ).toContainEqual({
        text: "Перебили: раз в 15 минут",
        callback_data: "v1:notify:outbid:60",
      });
    });

    it("refuses with a retry of the same choice when Notifications is down", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "dependency-rejected",
        reason: "unavailable",
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid:off"));
      const answered = calls.filter(
        (call) => call.method === "answerCallbackQuery",
      );
      // Подтверждения нет: выбор не сохранён.
      expect(JSON.stringify(answered)).not.toContain("Теперь:");
      const refusal = screen(
        calls.findLast((call) => call.method !== "answerCallbackQuery"),
      );
      expect(refusal.text).toContain("Не получилось загрузить данные");
      expect(
        (refusal.reply_markup?.inline_keyboard ?? [])
          .flat()
          .map((button) => button.callback_data),
      ).toContain("v1:notify:outbid:off");
    });

    // Повтор после сбоя несёт то же целевое состояние финала, а не частоту
    // (PER-539).
    it("refuses a final switch with a retry of the same switch when Notifications is down", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "dependency-rejected",
        reason: "unavailable",
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:final:0"));
      const answered = calls.filter(
        (call) => call.method === "answerCallbackQuery",
      );
      expect(JSON.stringify(answered)).not.toContain("Выключено:");
      const refusal = screen(
        calls.findLast((call) => call.method !== "answerCallbackQuery"),
      );
      expect(
        (refusal.reply_markup?.inline_keyboard ?? [])
          .flat()
          .map((button) => button.callback_data),
      ).toContain("v1:notify:final:0");
    });

    // «Частота уведомлений» под перебитием — след: экран приходит новым
    // сообщением, а уведомление остаётся как было. Данные кнопки прежние,
    // поэтому и «Реже» из старого сообщения открывает тот же экран. Человек
    // пришёл из вести, а не из «Настроек», и возврата в дерево у экрана нет
    // (№73 прогона 14 октября 2026 года): выбор режима этот вид держит.
    it("opens the frequency from a notification as a new message without the way back", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "auction-notifications",
        settings: {
          frequency: "every",
          finalAnnouncements: true,
          liveFinalOutbids: false,
          auctionAnnouncements: true,
        },
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:t:notify:outbid"));
      const methods = calls.map((call) => call.method);
      expect(methods).toContain("sendMessage");
      expect(methods).not.toContain("editMessageText");
      const sent = screen(calls.find((call) => call.method === "sendMessage"));
      expect(JSON.stringify(sent.reply_markup)).toContain("Перебили: о каждом");
      const buttons = (sent.reply_markup?.inline_keyboard ?? []).flat();
      expect(buttons.some((button) => button.text.startsWith("‹"))).toBe(false);
      expect(buttons[0]?.callback_data).toBe("v1:notify:outbid:5:n");
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid:5:n"));
      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "set-auction-notifications",
          change: { kind: "frequency", frequency: "5" },
        }),
      );
      const chosen = screen(
        calls.findLast((call) => call.method !== "answerCallbackQuery"),
      );
      expect(
        (chosen.reply_markup?.inline_keyboard ?? [])
          .flat()
          .some((button) => button.text.startsWith("‹")),
      ).toBe(false);
    });

    // Из «Настроек» экран по-прежнему возвращает в «Аукцион» «Расширений».
    it("keeps the way back when the frequency opens from the settings", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "auction-notifications",
        settings: {
          frequency: "every",
          finalAnnouncements: true,
          liveFinalOutbids: false,
          auctionAnnouncements: true,
        },
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid"));
      const shown = screen(
        calls.findLast((call) => call.method !== "answerCallbackQuery"),
      );
      expect(shown.reply_markup?.inline_keyboard.at(-1)).toEqual([
        { text: "‹ Аукцион", callback_data: "v1:nav:exta" },
      ]);
    });

    // Отвергнутый выбор — устаревший экран: повтор перечитывает его, а не
    // шлёт тот же режим ещё раз.
    it("retries a refused choice by reading the frequency again", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "dependency-rejected",
        reason: "invalid",
        cause: new Error("bad frequency"),
      });
      const { bot, calls } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid:off"));
      const refusal = screen(
        calls.findLast((call) => call.method !== "answerCallbackQuery"),
      );
      const data = (refusal.reply_markup?.inline_keyboard ?? [])
        .flat()
        .map((button) => button.callback_data);
      expect(data).toContain("v1:notify:outbid");
      expect(data).not.toContain("v1:notify:outbid:off");
    });

    it("treats an unknown mode in a button as malformed", async () => {
      const execute = vi.fn<Dispatcher["execute"]>();
      const { bot } = harness(execute);
      await bot.init();
      await bot.handleUpdate(callbackUpdate("v1:notify:outbid:30"));
      expect(execute).not.toHaveBeenCalled();
    });
  });

  describe("disabling a category from a notification", () => {
    const notification = {
      text: "Новая сходка: Настолки у Лёши\n12.08.2026 19:00",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
          [
            {
              text: "Не присылать новые сходки",
              callback_data: "v1:notify:off:published",
            },
          ],
        ],
      },
    };

    it("turns the global category off and keeps the notification text", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "global-notification-settings",
        categories: [{ category: "published", enabled: false }],
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(
        callbackMessageUpdate("v1:notify:off:published", notification),
      );
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-global-category",
          category: "published",
          enabled: false,
        }),
      );
      expect(calls[0]?.method).toBe("answerCallbackQuery");
      expect(calls[1]?.method).toBe("editMessageText");
      const payload = screen(calls[1]);
      expect(payload.text).toContain(notification.text);
      expect(payload.text).toContain("Больше не присылаю: новые сходки");
      expect(payload.reply_markup?.inline_keyboard).toEqual([
        [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
        [
          {
            text: "Настроить уведомления",
            callback_data: "v1:t:notify:global",
          },
        ],
      ]);
    });

    it("reports a Notifications failure in a new message and keeps the notification", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "dependency-rejected",
        reason: "unavailable",
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(
        callbackMessageUpdate("v1:notify:off:published", notification),
      );
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "sendMessage",
      ]);
      const payload = screen(calls[1]);
      expect(payload.text).toContain("Это на моей стороне");
      // Повтор — та же кнопка в уведомлении: своя кнопка повтора у отказа
      // дописала бы успех под текстом отказа. Выход у кадра один — меню.
      expect(payload.reply_markup?.inline_keyboard).toEqual([
        [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
      ]);
    });

    // Настройка у сходки сильнее общей, поэтому подтверждение не обещает
    // тишины там, где напоминание включено у сходки отдельно.
    it("turns reminders off globally and names what stays on", async () => {
      const reminder = {
        text: "Напоминание: Настолки у Лёши\n12.08.2026 19:00",
        reply_markup: {
          inline_keyboard: [
            [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
            [
              {
                text: "Не присылать напоминания",
                callback_data: "v1:notify:off:reminder",
              },
            ],
          ],
        },
      };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "global-notification-settings",
        categories: [{ category: "reminder", enabled: false }],
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(
        callbackMessageUpdate("v1:notify:off:reminder", reminder),
      );
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-global-category",
          category: "reminder",
          enabled: false,
        }),
      );
      const payload = screen(calls[1]);
      expect(payload.text).toContain(reminder.text);
      expect(payload.text).toContain(
        "Больше не присылаю напоминания, кроме сходок, где они включены отдельно",
      );
      expect(payload.reply_markup?.inline_keyboard).toEqual([
        [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
        [
          {
            text: "Настроить уведомления",
            callback_data: "v1:t:notify:global",
          },
        ],
      ]);
    });
  });

  describe("disabling a meetup category from a change notification", () => {
    const off = `v1:notify:moff:${token}:changes`;
    const notification = {
      text: "Изменения в сходке: Настолки у Лёши\nИзменилось: место",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
          [{ text: "Не присылать изменения этой сходки", callback_data: off }],
        ],
      },
    };

    // Настройка у сходки сильнее общей: общий выключатель не остановил бы
    // изменения, если у этой сходки категория включена явно.
    it("turns the category off for this meetup and keeps the notification text", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-notification-settings",
        meetup,
        subscribed: true,
        categories: [
          { category: "changes", enabled: false, differsFromGlobal: true },
        ],
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, notification));
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-meetup-category",
          meetupId: meetup.id,
          category: "changes",
          enabled: false,
        }),
      );
      expect(calls[1]?.method).toBe("editMessageText");
      const payload = screen(calls[1]);
      expect(payload.text).toContain(notification.text);
      expect(payload.text).toContain(
        "Больше не присылаю по этой сходке изменения данных и статуса, включая снятие с публикации",
      );
      expect(payload.reply_markup?.inline_keyboard).toEqual([
        [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
        [
          {
            text: "⚙️ Уведомления сходки",
            callback_data: `v1:t:notify:settings:${token}`,
          },
        ],
      ]);
    });

    it("reports a meetup that is gone in a new message and keeps the notification", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-not-found",
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, notification));
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "sendMessage",
      ]);
      expect(screen(calls[1]).text).toContain(
        "пока её снова не опубликуют, уведомлений по ней не будет",
      );
    });
  });

  // Сообщение организатора получают подписчики сходки: кнопка, как у
  // изменений, выключает категорию у этой сходки.
  it("turns organizer messages off for this meetup from an organizer message", async () => {
    const off = `v1:notify:moff:${token}:organizer`;
    const notification = {
      text: "Сообщение организатора: Настолки у Лёши\n\nБерите настолки",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Открыть сходку", callback_data: `v1:view:${token}` }],
          [
            {
              text: "Не присылать сообщения организатора",
              callback_data: off,
            },
          ],
        ],
      },
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-notification-settings",
      meetup,
      subscribed: true,
      categories: [
        { category: "organizer", enabled: false, differsFromGlobal: true },
      ],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackMessageUpdate(off, notification));
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "set-meetup-category",
        meetupId: meetup.id,
        category: "organizer",
        enabled: false,
      }),
    );
    const payload = screen(calls[1]);
    expect(payload.text).toContain(notification.text);
    expect(payload.text).toContain(
      "Больше не присылаю по этой сходке сообщения организатора",
    );
  });

  // Объявление ни к какой сходке не привязано: выключается общая категория.
  it("turns announcements off globally from an announcement", async () => {
    const notification = {
      text: "Объявление сообщества\n\nСбор в пятницу",
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "Не присылать объявления",
              callback_data: "v1:notify:off:announcement",
            },
          ],
        ],
      },
    };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "global-notification-settings",
      categories: [{ category: "announcement", enabled: false }],
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(
      callbackMessageUpdate("v1:notify:off:announcement", notification),
    );
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "set-global-category",
        category: "announcement",
        enabled: false,
      }),
    );
    const payload = screen(calls[1]);
    expect(payload.text).toContain(notification.text);
    expect(payload.text).toContain("Больше не присылаю: объявления сообщества");
    expect(payload.reply_markup?.inline_keyboard).toEqual([
      [
        {
          text: "Настроить уведомления",
          callback_data: "v1:t:notify:global",
        },
      ],
    ]);
  });

  describe("turning access requests off from a request", () => {
    const off = "v1:notify:off:access-community";
    const request = {
      text: "Новая заявка на доступ в сообщество",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Открыть очередь", callback_data: "v1:t:cm:p" }],
          [{ text: "Не присылать запросы в сообщество", callback_data: off }],
        ],
      },
    };

    it("disables the category of its own queue and confirms under the request", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "global-notification-settings",
        categories: [{ category: "access-community", enabled: false }],
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, request));
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-global-category",
          category: "access-community",
          enabled: false,
        }),
      );
      const payload = screen(calls[1]);
      expect(payload.text).toContain(request.text);
      expect(payload.text).toContain(
        "Больше не присылаю: запросы доступа в сообщество",
      );
    });

    // Заявка в аукцион гасит свою очередь: общая кнопка выключила бы и
    // сообщество, о котором человек не просил (PER-635).
    it("turns only the auction queue off from an auction request", async () => {
      const auctionOff = "v1:notify:off:access-auction";
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "global-notification-settings",
        categories: [{ category: "access-auction", enabled: false }],
      });
      const { bot } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(
        callbackMessageUpdate(auctionOff, {
          text: "Новая заявка на участие в аукционе",
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: "Не присылать запросы в аукцион",
                  callback_data: auctionOff,
                },
              ],
            ],
          },
        }),
      );
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-global-category",
          category: "access-auction",
          enabled: false,
        }),
      );
    });

    // Кнопка пережила роль: сервис отвечает `PERMISSION_DENIED`, и ответ
    // называет причину отдельным сообщением, не стирая уведомление.
    it("answers a stale button of a former moderator with the reason", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "dependency-rejected",
        reason: "forbidden",
      });
      const { bot, calls } = createHarness(resolvedIdentity(), { execute });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, request));
      expect(calls.map((call) => call.method)).toContain("sendMessage");
      expect(calls.map((call) => call.method)).not.toContain("editMessageText");
      expect(
        screen(calls.find((call) => call.method === "sendMessage")).text,
      ).toContain(
        "Запросы доступа настраивает только тот, кто решает заявки этой очереди.",
      );
    });
  });

  describe("confirming a disabled announcement", () => {
    const off = "v1:notify:off:announcement";
    const announcement = (text: string) => ({
      text,
      reply_markup: {
        inline_keyboard: [
          [{ text: "Не присылать объявления", callback_data: off }],
        ],
      },
    });
    const disabled = () =>
      vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "global-notification-settings",
        categories: [{ category: "announcement", enabled: false }],
      });

    // Рассылка у предела длины: заметка под текстом дала бы 400 на правке.
    it("keeps a text at the Telegram limit and sends the note separately", async () => {
      const long = "а".repeat(4096);
      const { bot, calls } = createHarness(resolvedIdentity(), {
        execute: disabled(),
      });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, announcement(long)));
      expect(calls.map((call) => call.method)).toEqual([
        "answerCallbackQuery",
        "editMessageText",
        "sendMessage",
      ]);
      expect(screen(calls[1]).text).toBe(long);
      expect(screen(calls[1]).reply_markup?.inline_keyboard).toEqual([
        [
          {
            text: "Настроить уведомления",
            callback_data: "v1:t:notify:global",
          },
        ],
      ]);
      expect(screen(calls[2]).text).toContain(
        "Больше не присылаю: объявления сообщества",
      );
    });

    // Тело пишет автор: совпадение с заметкой внутри текста подтверждения не
    // отменяет.
    it("still appends the note when the body quotes it", async () => {
      const note =
        "Больше не присылаю: объявления сообщества. Включить снова можно в настройках уведомлений.";
      const text = `Объявление сообщества\n\n${note}\nА это уже текст автора`;
      const { bot, calls } = createHarness(resolvedIdentity(), {
        execute: disabled(),
      });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, announcement(text)));
      expect(screen(calls[1]).text).toBe(`${text}\n\n${note}`);
    });

    it("still appends the note when the body ends with it", async () => {
      const note =
        "Больше не присылаю: объявления сообщества. Включить снова можно в настройках уведомлений.";
      const text = `Объявление сообщества\n\n${note}`;
      const { bot, calls } = createHarness(resolvedIdentity(), {
        execute: disabled(),
      });
      await bot.init();
      await bot.handleUpdate(callbackMessageUpdate(off, announcement(text)));
      expect(screen(calls[1]).text).toBe(`${text}\n\n${note}`);
    });
  });

  // E-05: отказ Notifications приходит кадром о сбое, а не пустым списком
  // категорий, который человек прочитал бы как «всё выключено».
  it("renders a Notifications refusal as E-05 instead of an empty frame", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "dependency-rejected",
      reason: "unavailable",
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate("v1:notify:global"));
    expect(screen(calls[1]).text).toContain("Это на моей стороне");
  });
});

describe("deferred publication frames", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";
  const moment = { year: 2026, month: 10, day: 1, hours: 19, minutes: 30 };
  const admin = {
    identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
    rights: ADMIN_RIGHTS,
  };

  function scheduledDraft(): MeetupSnapshot {
    return {
      ...publishedMeetup(),
      visibility: "hidden",
      publishAt: moment,
    };
  }

  function unscheduledDraft(): MeetupSnapshot {
    const { publishAt: _cleared, ...rest } = scheduledDraft();
    return rest;
  }

  function payloadText(call: RecordedCall | undefined): string {
    return JSON.stringify(call?.payload ?? {});
  }

  it("shows the scheduled moment on the draft card and drops it once cancelled", async () => {
    let meetup = scheduledDraft();
    const execute = vi.fn<Dispatcher["execute"]>(async () => ({
      kind: "meetup-card",
      meetup,
    }));
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    // На карточке момент читается, а не вводится: дата словами.
    expect(payloadText(calls.at(-1))).toMatch(
      /Публикация назначена на 1 октября( 2026)?, чт, 19:30/,
    );

    meetup = unscheduledDraft();
    await bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    expect(payloadText(calls.at(-1))).not.toContain("Публикация назначена");
  });

  it("shows the draft with its fields and both ways to publish after the title", async () => {
    const draft = draftMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async () => ({
      kind: "draft",
      meetup: draft,
    }));
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:new:${token}`));
    await bot.handleUpdate(
      replyUpdate({
        text: "Настолки",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const draftToken = uuidToToken(draft.id);
    const shown = calls.findLast((call) => call.method === "sendRichMessage");
    expect(shown?.payload).toMatchObject({
      reply_markup: {
        inline_keyboard: [
          [
            {
              text: "🔖 Название",
              callback_data: `v1:manage:draft:${draftToken}:title`,
            },
            {
              text: "📝 Описание",
              callback_data: `v1:manage:draft:${draftToken}:description`,
            },
          ],
          [
            {
              text: "📅 Дата и время",
              callback_data: `v1:manage:draft:${draftToken}:schedule`,
            },
            {
              text: "📍 Место",
              callback_data: `v1:manage:draft:${draftToken}:venue`,
            },
          ],
          [
            {
              text: "📎 Материалы (0)",
              callback_data: `v1:md:list:${draftToken}`,
            },
          ],
          [
            {
              text: "🌐 Опубликовать",
              callback_data: `v1:manage:republish:${draftToken}:d`,
            },
            {
              text: "⏰ Отложить",
              callback_data: `v1:manage:publish-later:${draftToken}:d`,
            },
          ],
          [{ text: "‹ Скрытые", callback_data: "v1:manage:hidden" }],
        ],
      },
    });
  });

  it("asks about a field from the draft and returns to the draft on cancel", async () => {
    const draft = draftMeetup();
    const draftToken = uuidToToken(draft.id);
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup: draft });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:manage:draft:${draftToken}:venue`),
    );

    const question = calls.findLast((call) => call.method === "sendMessage");
    expect(question?.payload).toMatchObject({
      text: "<b>Место</b>\n<i>Без названия</i>\n\nГде встречаемся?",
      reply_markup: {
        force_reply: true,
        inline_keyboard: [
          [{ text: "Отмена", callback_data: `v1:q:fc:${draftToken}:venue:42` }],
        ],
      },
    });

    await bot.handleUpdate(callbackUpdate(`v1:q:fc:${draftToken}:venue`));

    // Вопрос удалён, черновик пришёл новым сообщением.
    expect(calls.map((call) => call.method)).toContain("deleteMessage");
    expect(calls.at(-1)).toMatchObject({
      method: "sendRichMessage",
      payload: {
        reply_markup: {
          inline_keyboard: expect.arrayContaining([
            [
              {
                text: "🌐 Опубликовать",
                callback_data: `v1:manage:republish:${draftToken}:d`,
              },
              {
                text: "⏰ Отложить",
                callback_data: `v1:manage:publish-later:${draftToken}:d`,
              },
            ],
          ]),
        },
      },
    });
    for (const [request] of execute.mock.calls) {
      expect(request.intent).toBe("view-meetup");
    }
  });

  describe("description markup", () => {
    const draft = draftMeetup();
    const draftToken = uuidToToken(draft.id);

    it("keeps the answer's formatting and shows it on the draft card", async () => {
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "set-meetup-field"
          ? {
              kind: "draft",
              meetup: {
                ...draft,
                description: request.value,
                descriptionEntities: request.entities ?? [],
              },
            }
          : { kind: "meetup-card", meetup: draft },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:description`),
      );
      // «Берём игры» жирным, ссылка под «тут», вторая строка цитатой.
      const text = "Берём игры, правила тут\nДо встречи!";
      await bot.handleUpdate(
        replyUpdate({
          text,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
          entities: [
            { type: "bold", offset: 0, length: 10 },
            {
              type: "text_link",
              offset: 20,
              length: 3,
              url: "https://example.org/rules",
            },
            { type: "blockquote", offset: 24, length: 11 },
          ],
        }),
      );

      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "set-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({
        field: "description",
        value: text,
        entities: [
          { type: "bold", offset: 0, length: 10 },
          {
            type: "text_link",
            offset: 20,
            length: 3,
            url: "https://example.org/rules",
          },
          { type: "blockquote", offset: 24, length: 11 },
        ],
      });
      const card = calls.findLast((call) => call.method === "sendRichMessage");
      const html = (
        card?.payload as { rich_message?: { html?: string } } | undefined
      )?.rich_message?.html;
      expect(html).toContain(
        '<b>Берём игры</b>, правила <a href="https://example.org/rules">тут</a></p><blockquote>До встречи!</blockquote>',
      );
    });

    it("refuses a description longer than the limit without a command", async () => {
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup: draft });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:description`),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: "а".repeat(3001),
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      expect(
        execute.mock.calls.some(
          ([request]) => request.intent === "set-meetup-field",
        ),
      ).toBe(false);
      expect(
        calls.some((call) =>
          JSON.stringify(call.payload).includes("Описание длиннее 3000 знаков"),
        ),
      ).toBe(true);
    });

    it("shows and keeps a draft description with its markup", async () => {
      const filled = {
        ...draft,
        description: "<b>Свои</b> игры\n<blockquote>и чай</blockquote>",
      };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "set-meetup-field"
          ? { kind: "draft", meetup: { ...filled, description: request.value } }
          : {
              kind: "meetup-card",
              meetup: filled,
              viewer: { manages: true, administrator: true },
            },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:description`),
      );
      const question = calls.findLast((call) => call.method === "sendMessage");
      expect(sentMessages(calls).at(-2)?.payload).toMatchObject({
        text: filled.description,
        parse_mode: "HTML",
      });
      expect(sendMessageText(question)).toBe(
        "<b>Описание</b>\n<i>Без названия</i>\n\nНовое описание сходки?",
      );

      const edited = "Свои игры\nи чай в 20:00";
      await bot.handleUpdate(
        replyUpdate({
          text: edited,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
          entities: [{ type: "bold", offset: 0, length: 4 }],
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "set-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({
        field: "description",
        value: edited,
        entities: [{ type: "bold", offset: 0, length: 4 }],
      });
    });

    it("keeps a draft description and its entities across a restart", async () => {
      const filled = { ...draft, description: "<b>Свои</b> игры" };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "set-meetup-field"
          ? { kind: "draft", meetup: { ...filled, description: request.value } }
          : {
              kind: "meetup-card",
              meetup: filled,
              viewer: { manages: true, administrator: true },
            },
      );
      const first = createHarness(resolvedIdentity("admin"), { execute });
      await first.bot.init();
      await first.bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:description`),
      );
      const question = first.calls.findLast(
        (call) => call.method === "sendMessage",
      );
      const markup = question?.payload as
        | { reply_markup?: unknown }
        | undefined;
      const restarted = createHarness(resolvedIdentity("admin"), { execute });
      await restarted.bot.init();

      const edited = "Свои игры и чай";
      await restarted.bot.handleUpdate(
        replyUpdate({
          text: edited,
          fromId: 42,
          replyMessageId: lastQuestionId(first.calls),
          replyFromId: 1,
          replyMarkup: markup?.reply_markup,
          entities: [{ type: "pre", offset: 0, length: edited.length }],
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "set-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({ field: "description", value: edited });
    });

    // Ревью Neon 1 и CodeRabbit: сущности plain-описания не экранируются
    // второй раз — ни при правке, ни без неё.
    it("keeps stored entities of a plain draft description", async () => {
      const filled = { ...draft, description: "Чай &amp; кофе" };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "set-meetup-field"
          ? { kind: "draft", meetup: { ...filled, description: request.value } }
          : {
              kind: "meetup-card",
              meetup: filled,
              viewer: { manages: true, administrator: true },
            },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:description`),
      );
      const edited = "Чай &amp; кофе и чай";
      await bot.handleUpdate(
        replyUpdate({
          text: edited,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "set-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({ field: "description", value: edited });
    });

    // Ревью CodeRabbit: усечённый блок не предлагается — иначе его возврат
    // заменил бы полное описание началом.
    it("does not offer a truncated description source", async () => {
      const filled = { ...draft, description: "&amp;".repeat(3000) };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "set-meetup-field"
          ? { kind: "draft", meetup: { ...filled, description: request.value } }
          : {
              kind: "meetup-card",
              meetup: filled,
              viewer: { manages: true, administrator: true },
            },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:description`),
      );
      const question = calls.findLast((call) => call.method === "sendMessage");
      const text = sendMessageText(question);
      expect(text).not.toContain("<pre>");
      expect(sendMessageText(sentMessages(calls).at(-2))).toBe(
        filled.description,
      );

      await bot.handleUpdate(
        replyUpdate({
          text: "Коротко",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "set-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({ field: "description", value: "Коротко" });
    });

    it("shows the current description with its markup when editing", async () => {
      const meetup = {
        ...publishedMeetup(),
        description: "<b>Свои</b> игры &amp; чай",
      };
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:description`),
      );

      const question = calls.findLast((call) => call.method === "sendMessage");
      expect(question?.payload).toMatchObject({
        text: "<b>Описание</b>\n<i>Настолки</i>\n\nНовое описание сходки?",

        parse_mode: "HTML",
      });
    });

    it("accepts the copied source unchanged and keeps its formatting", async () => {
      const meetup = {
        ...publishedMeetup(),
        description:
          '<b>Свои</b> игры <a href="https://example.org/rules">тут</a>',
      };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:description`),
      );
      expect(sendMessageText(sentMessages(calls).at(-2))).toBe(
        meetup.description,
      );
      const copied = "Свои игры тут";
      const entities = [
        { type: "bold" as const, offset: 0, length: 4 },
        {
          type: "text_link" as const,
          offset: 10,
          length: 3,
          url: "https://example.org/rules",
        },
      ];

      await bot.handleUpdate(
        replyUpdate({
          text: copied,
          entities,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "update-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({
        field: "description",
        value: copied,
        entities,
      });
    });

    it("keeps literal tags inside a native pre entity", async () => {
      const meetup = {
        ...publishedMeetup(),
        description: "<b>Свои</b> игры\n<blockquote>и чай в 19:00</blockquote>",
      };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:description`),
      );
      const edited = "<b>Свои</b> игры\n<blockquote>и чай в 20:00</blockquote>";
      await bot.handleUpdate(
        replyUpdate({
          text: edited,
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
          entities: [{ type: "pre", offset: 0, length: edited.length }],
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "update-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({ field: "description", value: edited });
    });

    it("keeps a typed plain line plain", async () => {
      const meetup = { ...publishedMeetup(), description: "Берём свои игры" };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:description`),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: "Берём свои игры и чай",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "update-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({
        field: "description",
        value: "Берём свои игры и чай",
      });
    });

    it("stores an unmatched tag as plain text", async () => {
      const meetup = { ...publishedMeetup(), description: "Берём свои игры" };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:description`),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: "<b>текст",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );
      const answer = execute.mock.calls.find(
        ([request]) => request.intent === "update-meetup-field",
      )?.[0];
      expect(answer).toMatchObject({
        field: "description",
        value: "<b>текст",
      });
    });
  });

  describe("meetup field edit questions", () => {
    it("retries the question without the custom emoji rejected in its heading", async () => {
      const meetup = {
        ...publishedMeetup(),
        title: "🎲",
        titleEntities: [
          {
            type: "custom_emoji" as const,
            offset: 0,
            length: 2,
            custom_emoji_id: "1",
          },
        ],
      };
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      const reject = vi.fn(() => ({
        ok: false as const,
        error_code: 400,
        description: "CUSTOM_EMOJI_INVALID",
      }));
      bot.api.config.use((prev, method, payload, signal) =>
        "text" in payload && String(payload.text).includes("<tg-emoji ")
          ? Promise.resolve(reject())
          : prev(method, payload, signal),
      );
      await bot.init();
      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:venue`),
      );
      expect(reject).toHaveBeenCalledOnce();
      expect(sendMessageText(sentMessages(calls).at(-1))).toContain(
        "<b>Место</b>\n<i>🎲</i>",
      );
    });

    it("asks «Добавь …» without a value block for an empty field", async () => {
      const meetup = { ...publishedMeetup(), venue: "", description: "" };
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:description`),
      );
      const descriptionQuestion = sendMessageText(
        calls.findLast((call) => call.method === "sendMessage"),
      );
      expect(descriptionQuestion).toContain("Добавь короткое описание сходки.");

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:venue`),
      );
      const venueQuestion = sendMessageText(
        calls.findLast((call) => call.method === "sendMessage"),
      );
      expect(venueQuestion).toContain("Добавь место встречи?");
      expect(venueQuestion).not.toContain("<code>");
    });

    it("truncates an oversized value with a marker without breaking the question", async () => {
      const meetup = { ...publishedMeetup(), title: "а".repeat(5000) };
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:title`),
      );
      const question = calls.findLast((call) => call.method === "sendMessage");
      const text = sendMessageText(question);
      expect(text).toContain("Новое название сходки?");
      expect(text).toContain("нажми, чтобы скопировать");
      expect(text).toContain("…</code>");
      expect(text?.length).toBeLessThanOrEqual(4096);
      expect(question?.payload).toMatchObject({ parse_mode: "HTML" });
    });
  });

  describe("date presets", () => {
    const draft = draftMeetup();
    const draftToken = uuidToToken(draft.id);
    const labels = (call: RecordedCall | undefined) => {
      const payload = call?.payload as
        | { reply_markup?: { inline_keyboard?: { text: string }[][] } }
        | undefined;
      return payload?.reply_markup?.inline_keyboard?.map((row) =>
        row.map((button) => button.text),
      );
    };

    it("opens the date as a screen of day presets without the reply mode", async () => {
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup: draft });
      const { bot, calls } = createHarness(
        resolvedIdentity("admin"),
        { execute },
        [],
        undefined,
        undefined,
        () => ({ year: 2026, month: 10, day: 1 }),
      );
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:schedule`),
      );

      // Экран правит нажатое сообщение: режима ответа нет, и выбор кнопкой
      // ничего за собой не оставляет.
      const screen = calls.at(-1);
      expect(screen).toMatchObject({
        method: "editMessageText",
        payload: {
          message_id: 9,
          text: expect.stringContaining("Когда встречаемся? Выбери день."),
        },
      });
      expect(JSON.stringify(screen?.payload)).not.toContain("force_reply");
      expect(calls.map((call) => call.method)).not.toContain("sendMessage");
      expect(labels(screen)).toEqual([
        ["чт 1", "пт 2", "сб 3", "вс 4"],
        ["сб 10", "вс 11"],
        ["Ввести дату"],
        ["Отмена"],
      ]);
    });

    it("marks the current day and time when editing the schedule", async () => {
      const meetup = {
        ...publishedMeetup(),
        schedule: {
          year: 2026,
          month: 10,
          day: 3,
          hours: 19,
          minutes: 30,
        },
      };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup,
        viewer: { manages: true, administrator: true },
      });
      const { bot, calls } = createHarness(
        resolvedIdentity("admin"),
        { execute },
        [],
        undefined,
        undefined,
        () => ({ year: 2026, month: 10, day: 1 }),
      );
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:field:${uuidToToken(meetup.id)}:schedule`),
      );
      const dayScreen = calls.at(-1);
      expect(dayScreen).toMatchObject({
        method: "editMessageText",
        payload: { text: expect.stringContaining("Сейчас: 03.10.2026 19:30") },
      });
      expect(labels(dayScreen)).toEqual([
        ["чт 1", "пт 2", "✓ сб 3", "вс 4"],
        ["сб 10", "вс 11"],
        ["Ввести дату"],
        ["Отмена"],
      ]);

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${uuidToToken(meetup.id)}:e:03102026`),
      );
      const timeScreen = calls.at(-1);
      expect(timeScreen).toMatchObject({
        method: "editMessageText",
        payload: { text: expect.stringContaining("Сейчас: 03.10.2026 19:30") },
      });
      expect(labels(timeScreen)?.[1]).toEqual([
        "19:00",
        "✓ 19:30",
        "20:00",
        "21:00",
      ]);

      // «Отмена» возвращает в «Управление»: команды правки нет, значение
      // остаётся прежним.
      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${uuidToToken(meetup.id)}:e:x`),
      );
      expect(
        execute.mock.calls.some(
          ([request]) => request.intent === "update-meetup-field",
        ),
      ).toBe(false);
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        "<h1>Управление</h1>",
      );
    });

    it("marks the date of a draft with a schedule already set", async () => {
      const filled = {
        ...draft,
        schedule: {
          year: 2026,
          month: 10,
          day: 3,
          hours: 19,
          minutes: 30,
        },
      };
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "meetup-card",
        meetup: filled,
        viewer: { manages: true, administrator: true },
      });
      const { bot, calls } = createHarness(
        resolvedIdentity("admin"),
        { execute },
        [],
        undefined,
        undefined,
        () => ({ year: 2026, month: 10, day: 1 }),
      );
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:draft:${draftToken}:schedule`),
      );

      const screen = calls.at(-1);
      expect(screen).toMatchObject({
        method: "editMessageText",
        payload: { text: expect.stringContaining("Сейчас: 03.10.2026 19:30") },
      });
      expect(labels(screen)?.[0]).toEqual(["чт 1", "пт 2", "✓ сб 3", "вс 4"]);

      // Нажатие дня не теряет «Сейчас» и отметку времени (PER-935).
      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:03102026`),
      );
      const timeScreen = calls.at(-1);
      expect(timeScreen).toMatchObject({
        method: "editMessageText",
        payload: { text: expect.stringContaining("Сейчас: 03.10.2026 19:30") },
      });
      expect(labels(timeScreen)?.[1]).toEqual([
        "19:00",
        "✓ 19:30",
        "20:00",
        "21:00",
      ]);

      // Возврат «‹ День» тоже сохраняет отметку дня.
      await bot.handleUpdate(callbackUpdate(`v1:manage:when:${draftToken}:c`));
      const dayScreen = calls.at(-1);
      expect(dayScreen).toMatchObject({
        method: "editMessageText",
        payload: { text: expect.stringContaining("Сейчас: 03.10.2026 19:30") },
      });
      expect(labels(dayScreen)?.[0]).toEqual([
        "чт 1",
        "пт 2",
        "✓ сб 3",
        "вс 4",
      ]);
    });

    it("asks the date as text from the other date button", async () => {
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup: draft });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:t`),
      );

      // Экран выбора уступает место вопросу: он удаляется, вопрос приходит новым.
      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ intent: "view-meetup" }),
      );
      expect(
        calls.find((call) => call.method === "deleteMessage")?.payload,
      ).toMatchObject({ message_id: 9 });
      expect(sentMessages(calls).at(-1)).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Дата и время</b>\n<i>Без названия</i>\n\nКогда встречаемся? Напиши дату и время: ДД.ММ.ГГГГ ЧЧ:ММ",
          reply_markup: {
            force_reply: true,
            inline_keyboard: [
              [
                {
                  text: "Отмена",
                  callback_data: `v1:q:fc:${draftToken}:schedule:42`,
                },
              ],
            ],
          },
        },
      });
    });

    it("returns from the date screen to the draft on cancel", async () => {
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup: draft });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:x`),
      );

      // Обычный возврат правкой: режима ответа у экрана нет, удалять нечего.
      expect(calls.map((call) => call.method)).not.toContain("deleteMessage");
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: { message_id: 9 },
      });
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        `v1:manage:republish:${draftToken}:d`,
      );
    });

    it("offers the same presets for the publication moment and schedules a picked time", async () => {
      // Момент получает только сходка с названием (PER-457).
      const titled = { ...draft, title: "Настолки" };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup: titled }
          : {
              kind: "publication-scheduled",
              meetup: {
                ...titled,
                publishAt: {
                  year: 2026,
                  month: 10,
                  day: 3,
                  hours: 19,
                  minutes: 30,
                },
              },
            },
      );
      const { bot, calls } = createHarness(
        resolvedIdentity("admin"),
        { execute },
        [],
        undefined,
        undefined,
        () => ({ year: 2026, month: 10, day: 1 }),
      );
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:publish-later:${draftToken}:d`),
      );

      const screen = calls.at(-1);
      expect(screen).toMatchObject({
        method: "editMessageText",
        payload: {
          text: expect.stringContaining("Когда опубликовать сходку?"),
        },
      });
      expect(JSON.stringify(screen?.payload)).not.toContain("force_reply");
      expect(JSON.stringify(screen?.payload)).toContain(
        `v1:manage:when:${draftToken}:d:03102026`,
      );

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:d:031020261930`),
      );

      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "schedule-publication",
          value: "03.10.2026 19:30",
          meetupId: draft.id,
        }),
      );
      expect(calls.at(-1)?.method).toBe("editMessageText");
      // PER-954: с черновика отложенная публикация возвращает обновлённый
      // черновик с [Перенести], а не полную карточку сходки.
      const scheduledDraft = JSON.stringify(calls.at(-1)?.payload);
      expect(scheduledDraft).toContain("⏰ Публикация:");
      expect(scheduledDraft).toContain(
        `"text":"⏰ Перенести","callback_data":"v1:manage:publish-later:${draftToken}:d"`,
      );
      expect(scheduledDraft).toContain("v1:manage:draft:");
      expect(scheduledDraft).not.toContain("v1:manage:open:");
    });

    it("turns the day presets into time presets in the same message", async () => {
      // Черновик читается и в режиме `c`: иначе шаг времени теряет «Сейчас»
      // и отметку текущего выбора (PER-935, ревью CodeRabbit).
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-card", meetup: draft });
      const { bot, calls } = createHarness(
        resolvedIdentity("admin"),
        { execute },
        [],
        undefined,
        undefined,
        () => ({ year: 2026, month: 10, day: 1 }),
      );
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:03102026`),
      );

      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({ intent: "view-meetup" }),
      );
      expect(
        execute.mock.calls.some(
          ([request]) => request.intent === "set-meetup-field",
        ),
      ).toBe(false);
      const edited = calls.at(-1);
      expect(edited).toMatchObject({
        method: "editMessageText",
        payload: {
          message_id: 9,
          text: expect.stringContaining("3 октября, сб — во сколько?"),
        },
      });
      expect(labels(edited)).toEqual([
        ["12:00", "15:00", "17:00", "18:00"],
        ["19:00", "19:30", "20:00", "21:00"],
        ["‹ День"],
        ["Ввести время"],
        ["Отмена"],
      ]);
      expect(JSON.stringify(edited?.payload)).not.toContain("Сейчас:");
      expect(JSON.stringify(edited?.payload)).toContain(
        `v1:manage:when:${draftToken}:c:x`,
      );
      expect(JSON.stringify(edited?.payload)).not.toContain("force_reply");
    });

    it("takes a time preset as the answer and turns the question into the draft", async () => {
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "draft", meetup: draft });
      const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:031020261930`),
      );

      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-meetup-field",
          field: "schedule",
          value: "03.10.2026 19:30",
          meetupId: draft.id,
        }),
      );
      expect(execute.mock.calls[0]?.[0]).not.toHaveProperty("confirmedPast");
      expect(calls.at(-1)).toMatchObject({
        method: "editMessageText",
        payload: { message_id: 9 },
      });
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        `v1:manage:republish:${draftToken}:d`,
      );
      expectBoundary(records[0], {
        level: "info",
        result: "ok",
        operation: "callback_query",
        use_case: "create_meetup",
      });
    });

    it("keeps the question waiting when the service fails under a time preset", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "dependency-rejected",
        reason: "timeout",
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:031020261930`),
      );

      // Клавиатура вопроса на месте: и заготовки, и ответ текстом ещё работают.
      expect(calls.map((call) => call.method)).not.toContain(
        "editMessageReplyMarkup",
      );
      expect(calls.at(-1)?.method).toBe("sendMessage");
    });

    it("shows the saved outcome when the answer lands on an already published meetup", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "draft",
        meetup: { ...draft, visibility: "visible" },
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:031020261930`),
      );

      const shown = JSON.stringify(calls.at(-1)?.payload);
      // Исход вместо формы черновика: возврат ведёт на карточку, где ряд статуса.
      expect(shown).toContain("<b>Изменение сохранено</b>");
      expect(shown).toContain("v1:view:");
      expect(shown).not.toContain("v1:manage:draft:");
    });

    it("sends a time preset of the edit form to the edit command", async () => {
      const execute = vi
        .fn<Dispatcher["execute"]>()
        .mockResolvedValue({ kind: "meetup-updated", meetup: draft });
      const { bot } = createHarness(resolvedIdentity("admin"), { execute });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:e:031020261930`),
      );

      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "update-meetup-field",
          value: "03.10.2026 19:30",
        }),
      );
    });

    // «Ввести время» (PER-907): день уже выбран, и вопрос спрашивает только
    // `ЧЧ:ММ`. День едет в кнопке вопроса, поэтому ответ принимается и после
    // рестарта, а к выбранному дню его приставляет бот.
    it("asks only the time from the time step and takes it as the day's moment", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "draft",
        meetup: {
          ...draft,
          schedule: {
            year: 2026,
            month: 10,
            day: 3,
            hours: 19,
            minutes: 45,
          },
        },
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:t:03102026`),
      );

      expect(sentMessages(calls).at(-1)).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Дата и время</b>\n<i>Сходка</i>\n\nВо сколько встречаемся? Напиши время: ЧЧ:ММ",
          reply_markup: {
            force_reply: true,
            inline_keyboard: [
              [
                {
                  text: "Отмена",
                  callback_data: `v1:q:fc:${draftToken}:03102026:42`,
                },
              ],
            ],
          },
        },
      });

      await bot.handleUpdate(
        replyUpdate({
          text: "19:45",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-meetup-field",
          field: "schedule",
          value: "03.10.2026 19:45",
          meetupId: draft.id,
        }),
      );
      // Принятый ответ возвращает черновик новым сообщением: карточка называет
      // выбранный день и время.
      const shown = calls.findLast(
        (call) =>
          call.method === "sendMessage" || call.method === "sendRichMessage",
      );
      expect(JSON.stringify(shown?.payload)).toContain("19:45");
    });

    it.each(["25:00", "abc"])(
      "keeps the meetup when the time %s cannot be parsed",
      async (text) => {
        const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
          kind: "draft",
          meetup: draft,
        });
        const { bot, calls } = createHarness(resolvedIdentity("admin"), {
          execute,
        });
        await bot.init();

        await bot.handleUpdate(
          callbackUpdate(`v1:manage:when:${draftToken}:c:t:03102026`),
        );
        await bot.handleUpdate(
          replyUpdate({
            text,
            fromId: 42,
            replyMessageId: lastQuestionId(calls),
            replyFromId: 1,
          }),
        );

        expect(
          execute.mock.calls.some(
            ([request]) => request.intent === "set-meetup-field",
          ),
        ).toBe(false);
        expect(
          calls.some((call) =>
            JSON.stringify(call.payload).includes(
              "Не получилось разобрать время",
            ),
          ),
        ).toBe(true);
        expect(
          calls.some((call) =>
            JSON.stringify(call.payload).includes("Напиши, например: 19:45"),
          ),
        ).toBe(true);
      },
    );

    // День вопроса «Ввести время» едет в кнопке «Отмена», поэтому ответ
    // принимается и после рестарта процесса (PER-907).
    it("recovers the time question with its day after restart", async () => {
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup: draft }
          : { kind: "draft", meetup: draft },
      );
      const first = createHarness(resolvedIdentity("admin"), { execute });
      await first.bot.init();
      await first.bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:t:03102026`),
      );
      const question = sentMessages(first.calls).at(-1);
      const questionText = sendMessageText(question);

      const restarted = createHarness(resolvedIdentity("admin"), { execute });
      await restarted.bot.init();
      await restarted.bot.handleUpdate(
        replyUpdate({
          text: "19:45",
          fromId: 42,
          replyMessageId: lastQuestionId(first.calls),
          replyFromId: 1,
          replyText: questionText,
          replyMarkup: (
            question?.payload as { reply_markup?: unknown } | undefined
          )?.reply_markup,
        }),
      );

      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "set-meetup-field",
          field: "schedule",
          value: "03.10.2026 19:45",
          meetupId: draft.id,
        }),
      );
    });

    // «Ввести заново» после неразобранного времени спрашивает тот же вопрос, а
    // не открывает заготовки (PER-907).
    it("asks the same time again after a rejected answer", async () => {
      const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
        kind: "draft",
        meetup: draft,
      });
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:c:t:03102026`),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: "25:00",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      const retry = calls.findLast((call) => call.method === "sendMessage")
        ?.payload as
        | {
            reply_markup?: {
              inline_keyboard?: { text: string; callback_data: string }[][];
            };
          }
        | undefined;
      const data = retry?.reply_markup?.inline_keyboard
        ?.flat()
        .find((button) => button.text === "Ввести заново")?.callback_data;
      expect(data).toBe(`v1:manage:when:${draftToken}:c:t:03102026`);

      await bot.handleUpdate(callbackUpdate(data ?? ""));

      expect(sentMessages(calls).at(-1)).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Дата и время</b>\n<i>Сходка</i>\n\nВо сколько встречаемся? Напиши время: ЧЧ:ММ",
        },
      });
    });

    // Тот же шаг у отложенной публикации (PER-907): день едет в кнопке, ответ
    // несёт только время, а Auction получает полный момент.
    it("asks only the time of the publication moment and sends it whole", async () => {
      const titled = { ...draft, title: "Настолки" };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup: titled }
          : {
              kind: "publication-scheduled",
              meetup: {
                ...titled,
                publishAt: {
                  year: 2026,
                  month: 10,
                  day: 3,
                  hours: 19,
                  minutes: 45,
                },
              },
            },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:d:t:03102026`),
      );

      expect(sentMessages(calls).at(-1)).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Публикация</b>\n<i>Настолки</i>\n\nВо сколько опубликовать? Напиши время: ЧЧ:ММ",
          reply_markup: {
            force_reply: true,
            inline_keyboard: [
              [
                {
                  text: "Отмена",
                  callback_data: `v1:q:pd:${draftToken}:03102026:42`,
                },
              ],
            ],
          },
        },
      });

      await bot.handleUpdate(
        replyUpdate({
          text: "19:45",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      expect(execute).toHaveBeenLastCalledWith(
        expect.objectContaining({
          intent: "schedule-publication",
          value: "03.10.2026 19:45",
          meetupId: draft.id,
        }),
      );
    });

    it("keeps the publication moment when its time cannot be parsed", async () => {
      const titled = { ...draft, title: "Настолки" };
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup: titled }
          : { kind: "publication-scheduled", meetup: titled },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(
        callbackUpdate(`v1:manage:when:${draftToken}:d:t:03102026`),
      );
      await bot.handleUpdate(
        replyUpdate({
          text: "9 часов",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      expect(
        execute.mock.calls.some(
          ([request]) => request.intent === "schedule-publication",
        ),
      ).toBe(false);
      expect(
        calls.some((call) =>
          JSON.stringify(call.payload).includes(
            "Не получилось разобрать время",
          ),
        ),
      ).toBe(true);
    });
  });

  // Черновик получает «Название» сразу после создания (PER-907): переименовать
  // сходку можно до публикации, тем же вопросом, что и в «Управлении».
  describe("draft title", () => {
    const draft = draftMeetup();
    const token = uuidToToken(draft.id);

    it("renames the draft from its own row", async () => {
      const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
        request.intent === "view-meetup"
          ? { kind: "meetup-card", meetup: draft }
          : { kind: "draft", meetup: { ...draft, title: "Новое имя" } },
      );
      const { bot, calls } = createHarness(resolvedIdentity("admin"), {
        execute,
      });
      await bot.init();

      await bot.handleUpdate(callbackUpdate(`v1:manage:draft:${token}`));

      expect(buttonLabels(calls.at(-1))).toContain("🔖 Название");
      expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
        `v1:manage:draft:${token}:title`,
      );

      await bot.handleUpdate(callbackUpdate(`v1:manage:draft:${token}:title`));
      expect(sentMessages(calls).at(-1)).toMatchObject({
        method: "sendMessage",
        payload: {
          text: "<b>Название</b>\n<i>Без названия</i>\n\nКак называется сходка?",
        },
      });

      await bot.handleUpdate(
        replyUpdate({
          text: "Новое имя",
          fromId: 42,
          replyMessageId: lastQuestionId(calls),
          replyFromId: 1,
        }),
      );

      expect(execute).toHaveBeenCalledWith(
        expect.objectContaining({
          intent: "set-meetup-field",
          field: "title",
          value: "Новое имя",
          meetupId: draft.id,
        }),
      );
      // Принятый ответ возвращает черновик новым сообщением: подпись вопроса
      // снимает `answered` после отправки.
      const shown = calls.findLast(
        (call) =>
          call.method === "sendMessage" || call.method === "sendRichMessage",
      );
      expect(JSON.stringify(shown?.payload)).toContain("Новое имя");
    });
  });

  it("opens a published meetup as the card under a stale draft button", async () => {
    const meetup: MeetupSnapshot = { ...draftMeetup(), visibility: "visible" };
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:manage:draft:${uuidToToken(meetup.id)}`),
    );

    const shown = JSON.stringify(calls.at(-1)?.payload);
    expect(shown).toContain("v1:manage:open:");
    expect(shown).not.toContain("v1:manage:draft:");
  });

  it("asks for the moment from the status menu and schedules the answer", async () => {
    // Момент получает только сходка с названием (PER-457).
    const draft = { ...draftMeetup(), title: "Настолки" };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: draft }
        : {
            kind: "publication-scheduled",
            meetup: { ...draft, publishAt: moment },
          },
    );
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:publication:${token}`));
    expect(payloadText(calls.at(-1))).toContain(
      `"callback_data":"v1:manage:publish-later:${token}"`,
    );
    expect(payloadText(calls.at(-1))).not.toContain("v1:manage:unschedule");

    // Момент выбирают кнопками на экране без режима ответа; текстом его
    // спрашивает «Ввести дату».
    await bot.handleUpdate(callbackUpdate(`v1:manage:publish-later:${token}`));
    expect(calls.at(-1)?.method).toBe("editMessageText");
    expect(payloadText(calls.at(-1))).toContain("Когда опубликовать сходку?");
    expect(payloadText(calls.at(-1))).not.toContain("force_reply");

    await bot.handleUpdate(callbackUpdate(`v1:manage:when:${token}:p:t`));
    expect(sentMessages(calls).at(-1)?.method).toBe("sendMessage");
    expect(sendMessageText(sentMessages(calls).at(-1))).toContain(
      "Когда опубликовать сходку?",
    );
    expect(payloadText(sentMessages(calls).at(-1))).toContain(
      `v1:q:pm:${token}`,
    );

    await bot.handleUpdate(
      replyUpdate({
        text: "01.10.2026 19:30",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );
    expect(execute).toHaveBeenLastCalledWith({
      identity: admin,
      intent: "schedule-publication",
      value: "01.10.2026 19:30",
      meetupId: draft.id,
      requestId: expect.any(String),
      useCase: "update_meetup",
      deadlineAt: expect.any(Number),
    });
    expect(sendMessageText(sentMessages(calls).at(-1))).toContain(
      "<b>Публикация назначена на 01.10.2026 19:30</b>",
    );
    expect(JSON.stringify(sentMessages(calls).at(-1)?.payload)).toContain(
      `v1:manage:open:${token}`,
    );
    expectBoundary(records.at(-1), {
      level: "info",
      result: "ok",
      use_case: "update_meetup",
    });
  });

  it("recovers the moment question from the replied bot message after restart", async () => {
    const draft = draftMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: draft }
        : {
            kind: "publication-scheduled",
            meetup: { ...draft, publishAt: moment },
          },
    );
    const first = createHarness(resolvedIdentity("admin"), { execute });
    await first.bot.init();
    await first.bot.handleUpdate(callbackUpdate(`v1:manage:when:${token}:p:t`));
    const question = sentMessages(first.calls).at(-1);
    const questionText = sendMessageText(question);
    expect(questionText).not.toContain("Шаг:");
    expect(questionText).not.toContain("v1:manage");

    const restarted = createHarness(resolvedIdentity("admin"), { execute });
    await restarted.bot.init();
    await restarted.bot.handleUpdate(
      replyUpdate({
        text: "01.10.2026 19:30",
        fromId: 42,
        replyMessageId: lastQuestionId(first.calls),
        replyFromId: 1,
        replyText: questionText,
        replyMarkup: (
          question?.payload as { reply_markup?: unknown } | undefined
        )?.reply_markup,
      }),
    );

    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "schedule-publication",
        meetupId: tokenToUuid(token),
      }),
    );
  });

  it("answers a past moment and a published meetup with different frames", async () => {
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValueOnce({
        kind: "ask-publish-moment",
        meetup: draftMeetup(),
        retry: "past",
      })
      .mockResolvedValueOnce({
        kind: "publication-unavailable",
        meetup: publishedMeetup(),
      });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    const replyMarkup = cancel(`v1:q:pm:${token}:42`);
    const answer = () =>
      bot.handleUpdate(
        replyUpdate({
          text: "01.01.2020 10:00",
          fromId: 42,
          replyMessageId: 7,
          replyFromId: 1,
          replyText: "Когда опубликовать?",
          replyMarkup,
        }),
      );

    await answer();
    const retried = sentMessages(calls).at(-1);
    expect(sendMessageText(retried)).toContain("Это время уже прошло");
    // Отказ — исход без ForceReply: время вводят заново кнопкой.
    expect(JSON.stringify(retried?.payload)).not.toContain("force_reply");
    expect(JSON.stringify(retried?.payload)).toContain(
      `"text":"Ввести заново","callback_data":"v1:manage:publish-later:${token}"`,
    );
    const afterPast = calls.length;

    await answer();
    const answered = JSON.stringify(
      calls.slice(afterPast).map((call) => call.payload),
    );
    expect(answered).toContain(
      JSON.stringify(
        "<b>Сходка уже опубликована</b>\n\n<b>Настолки</b>\n\nНазначать публикацию больше не нужно.",
      ).slice(1, -1),
    );
    expect(answered).not.toContain("Это время уже прошло");
  });

  it("answers a stale publish-later button on a published meetup by current state", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: publishedMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:publish-later:${token}`));

    expect(execute).toHaveBeenCalledOnce();
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Сходка уже опубликована. Назначать публикацию больше не нужно.",
        ),
      },
    });
  });

  it("refuses the publish-later button on an untitled draft before asking for a moment", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: draftMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:publish-later:${token}`));

    expect(execute).toHaveBeenCalledOnce();
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "У сходки нет названия, а без него публикацию не назначить. Добавь название в «Управлении» сходкой.",
        ),
      },
    });
  });

  it("names the missing title when Meetups refuses a moment for a hidden meetup", async () => {
    // Название стёрли, пока висел вопрос о моменте: FAILED_PRECONDITION
    // назначения различается по перечитанному снимку, а не по тексту статуса.
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "publication-unavailable",
      meetup: draftMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    const replyMarkup = cancel(`v1:q:pm:${token}:42`);

    await bot.handleUpdate(
      replyUpdate({
        text: "05.10.2026 19:00",
        fromId: 42,
        replyMessageId: 7,
        replyFromId: 1,
        replyText: "Когда опубликовать?",
        replyMarkup,
      }),
    );

    const answered = JSON.stringify(calls.map((call) => call.payload));
    expect(answered).toContain("У сходки нет названия");
    expect(answered).not.toContain("Сходка уже опубликована");
  });

  it("cancels a scheduled publication straight from the status screen", async () => {
    const scheduled = scheduledDraft();
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup: scheduled }
        : {
            kind: "meetup-state-changed",
            action: "unschedule",
            meetup: unscheduledDraft(),
          },
    );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    // Снятие обратимо и наружу не выходит: кнопка «Статуса» — сразу команда с
    // версией показанного снимка, без подтверждения (решение владельца
    // 10 октября 2026 года).
    await bot.handleUpdate(callbackUpdate(`v1:manage:publication:${token}`));
    expect(payloadText(calls.at(-1))).toContain(
      `"callback_data":"v1:manage:confirm-unschedule:${token}:1"`,
    );
    expect(payloadText(calls.at(-1))).toContain("⏰ Перенести");

    // Кнопка, оставшаяся в чате до решения, по-прежнему открывает подтверждение.
    await bot.handleUpdate(callbackUpdate(`v1:manage:unschedule:${token}`));
    expect(execute).toHaveBeenCalledTimes(2);
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: "<b>Отменить отложенную публикацию?</b>\n\n<b>Настолки</b>",
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "✔️ Да, отменить публикацию",
                callback_data: `v1:manage:confirm-unschedule:${token}:1`,
              },
              {
                text: "✖️ Нет",
                callback_data: `v1:manage:publication:${token}`,
              },
            ],
          ],
        },
      },
    });

    await bot.handleUpdate(
      callbackUpdate(`v1:manage:confirm-unschedule:${token}`),
    );
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({
        intent: "change-meetup-state",
        action: "unschedule",
        meetupId: tokenToUuid(token),
      }),
    );
    expect(payloadText(calls.at(-1))).not.toContain("Публикация назначена");
  });

  it("does not ask to confirm cancelling a publication that is no longer scheduled", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: draftMeetup(),
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:unschedule:${token}`));

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: { text: refusalText("Отложенной публикации у сходки уже нет.") },
    });
  });
});

describe("past meetup date", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";
  const pastSchedule = {
    year: 2026,
    month: 9,
    day: 21,
    hours: 19,
    minutes: 30,
  };

  it("answers a past date with a confirmation frame that carries the date", async () => {
    const meetup = draftMeetup();
    const execute = vi.fn<Dispatcher["execute"]>(async () => ({
      kind: "confirm-past-schedule",
      meetup,
      schedule: pastSchedule,
    }));
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:when:${token}:c:t`));
    await bot.handleUpdate(
      replyUpdate({
        text: "21.09.2026 19:30",
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(sentMessages(calls).at(-1)).toMatchObject({
      method: "sendMessage",
      payload: {
        text: expect.stringContaining("21.09.2026 19:30 уже прошла"),
        reply_markup: {
          inline_keyboard: [
            [
              {
                text: "✔️ Да, сохранить дату",
                callback_data: `v1:manage:past:${token}:c:210920261930`,
              },
              {
                // «Нет» задаёт вопрос о дате заново.
                text: "✖️ Нет",
                callback_data: `v1:manage:past-retry:${token}:c`,
              },
            ],
          ],
        },
      },
    });
    expect(sendMessageText(sentMessages(calls).at(-1))).toContain(
      "уйдёт в архив",
    );
    expectBoundary(records.at(-1), {
      level: "info",
      result: "ok",
      use_case: "create_meetup",
    });
  });

  it("saves the confirmed date through the same form step", async () => {
    const meetup = draftMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "ask",
      field: "venue",
      meetup,
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate(`v1:manage:past:${token}:c:210920261930`),
    );

    expect(calls.map((call) => call.method)).toContain(
      "editMessageReplyMarkup",
    );
    expect(execute).toHaveBeenLastCalledWith({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: ADMIN_RIGHTS,
      },
      intent: "set-meetup-field",
      field: "schedule",
      value: "21.09.2026 19:30",
      meetupId: meetup.id,
      confirmedPast: true,
      requestId: expect.any(String),
      useCase: "create_meetup",
      deadlineAt: expect.any(Number),
    });
    expectBoundary(records.at(-1), {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "create_meetup",
    });
  });

  it("asks the date again within the edit flow on retry", async () => {
    const meetup = publishedMeetup();
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:past-retry:${token}:e`));

    expect(execute).toHaveBeenCalledOnce();
    expect(execute).toHaveBeenLastCalledWith(
      expect.objectContaining({ intent: "view-meetup" }),
    );
    // Кадр подтверждения правится в экран выбора даты: без режима ответа.
    const screen = calls.at(-1);
    expect(screen?.method).toBe("editMessageText");
    expect(JSON.stringify(screen?.payload)).toContain("Сейчас: дата не задана");
    expect(JSON.stringify(screen?.payload)).toContain(
      `v1:manage:when:${token}:e:x`,
    );
    expect(JSON.stringify(screen?.payload)).not.toContain("force_reply");
  });

  it("does not promise a place in the list for a meetup published into the archive", async () => {
    const meetup = { ...publishedMeetup(), schedule: pastSchedule };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "published",
      meetup,
      archived: true,
    });
    const { bot, calls } = createHarness(resolvedIdentity(), { execute });
    await bot.init();
    await bot.handleUpdate(callbackUpdate(`v1:manage:publish:${token}`));

    const edited = JSON.stringify(
      calls.find((call) => call.method === "editMessageText")?.payload,
    );
    expect(edited).toContain("сразу в архиве");
    expect(edited).not.toContain("видна в списке");
  });

  it("says an edited past date moved the meetup to the archive", async () => {
    const meetup = { ...publishedMeetup(), schedule: pastSchedule };
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-updated",
      meetup,
      archived: true,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    await bot.handleUpdate(
      callbackUpdate(`v1:manage:past:${token}:e:210920261930`),
    );

    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      JSON.stringify(
        "<b>Изменение сохранено</b>\n\n<b>Настолки</b>\n\nДата сходки уже прошла, поэтому она в архиве",
      ).slice(1, -1),
    );
  });
});

describe("broadcast frames", () => {
  const meetupToken = "AZLzpLXGfY6fChssPU5fYA";
  const broadcastToken = "AZnA3gAAAAAAAABfP4Lqmw";
  const body = "Переносим начало на вечер.";

  function previewConfirmation(text = body, fromId = 1) {
    return {
      text: "Выше — текст для подписчиков сходки «Настолки».",
      reply_to_message: {
        message_id: 8,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: fromId, is_bot: fromId === 1, first_name: "stub" },
        text,
      },
    };
  }

  it("moves the broadcast entry from the card into management", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const admin = createHarness(resolvedIdentity("admin"), { execute });
    const member = createHarness(resolvedIdentity("member"), { execute });
    await admin.bot.init();
    await member.bot.init();

    await admin.bot.handleUpdate(callbackUpdate(`v1:view:${meetupToken}`));
    await member.bot.handleUpdate(callbackUpdate(`v1:view:${meetupToken}`));

    // На карточке рассылки нет: она — ряд «Управления» (PER-910).
    expect(JSON.stringify(admin.calls)).not.toContain(`v1:bc:m:${meetupToken}`);
    expect(JSON.stringify(admin.calls)).toContain(
      `v1:manage:open:${meetupToken}`,
    );
    expect(JSON.stringify(member.calls)).not.toContain("v1:bc:");
    expect(JSON.stringify(member.calls)).not.toContain("v1:manage:open:");
  });

  it("offers the community announcement in management to an admin only", async () => {
    const admin = createHarness(resolvedIdentity("admin"));
    const member = createHarness(resolvedIdentity("member"));
    await admin.bot.init();
    await member.bot.init();

    await admin.bot.handleUpdate(callbackUpdate("v1:manage:g:m"));
    await member.bot.handleUpdate(callbackUpdate("v1:manage:g:m"));

    expect(JSON.stringify(admin.calls)).toContain("v1:bc:c");
    expect(JSON.stringify(member.calls)).not.toContain("v1:bc:c");
  });

  it("refuses the old management button to a non-admin without naming a service", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(resolvedIdentity("member"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));

    expect(execute).not.toHaveBeenCalled();
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText("Управление сходками доступно администратору."),
        reply_markup: {
          inline_keyboard: [
            [{ text: "‹ Сходки", callback_data: "v1:nav:hub" }],
          ],
        },
      },
    });
    expect(JSON.stringify(calls)).not.toContain("v1:manage:new:");
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "authorization",
      use_case: "create_meetup",
    });
    expect(records[0]?.fields.error).toBe("management_forbidden");
  });

  it("opens the management menu in place of the pressed screen", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));

    expect(calls.map((call) => call.method)).toEqual([
      "answerCallbackQuery",
      "editMessageText",
    ]);
    expect(calls[1]?.payload).toMatchObject({
      message_id: 9,
      text: "<b>Управление</b>\n\nСходки, заявки и участники сообщества — по группам.",
    });
  });

  // Решение владельца 10 октября 2026 года: девять пунктов разложены по
  // трём группам, у каждой — возврат в «Управление».
  it("offers the whole management to an admin through its groups", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    await bot.init();

    for (const group of ["m", "a", "p"]) {
      await bot.handleUpdate(callbackUpdate(`v1:manage:g:${group}`));
    }
    expect(calls[1]?.payload).toMatchObject({
      text: "<b>Сходки и объявления</b>\n\nНовые сходки, черновики и объявления всему сообществу.",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Создать сходку" }],
          [{ text: "Скрытые сходки", callback_data: "v1:manage:hidden" }],
          [{ text: "Объявление сообществу", callback_data: "v1:bc:c" }],
          [{ text: "‹ Управление", callback_data: "v1:manage:menu" }],
        ],
      },
    });
    expect(calls[3]?.payload).toMatchObject({
      text: "<b>Заявки и отказы</b>\n\nОчереди заявок и тех, кому отказано.",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Заявки", callback_data: "v1:cm:q" }],
          [{ text: "Заявки в аукцион", callback_data: "v1:aq:q" }],
          [{ text: "Отказанные", callback_data: "v1:cm:r" }],
          [{ text: "Отказанные в аукцион", callback_data: "v1:aq:r" }],
          [{ text: "‹ Управление", callback_data: "v1:manage:menu" }],
        ],
      },
    });
    expect(calls[5]?.payload).toMatchObject({
      text: "<b>Участники</b>\n\nКто в сообществе и с какими правами.",
      reply_markup: {
        inline_keyboard: [
          [{ text: "Состав сообщества", callback_data: "v1:community:list" }],
          [{ text: "Каналы прихода", callback_data: "v1:sc:l" }],
          [{ text: "‹ Управление", callback_data: "v1:manage:menu" }],
        ],
      },
    });
    const sent = JSON.stringify(calls);
    expect(sent).toContain("v1:manage:new:");
    expect(sent).toContain("v1:manage:hidden");
    expect(sent).toContain("v1:community:list");
    expect(sent).toContain("v1:bc:c");
  });

  it("does not ask a non-admin for an allowed username", async () => {
    const { bot, calls, records } = createHarness(resolvedIdentity("member"));
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:community:allow"));

    expect(JSON.stringify(calls)).not.toContain("force_reply");
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Управлять составом сообщества может только администратор.",
        ),
      },
    });
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "authorization",
      use_case: "manage_community",
    });
  });

  it("does not ask a person without the organizer right for broadcast text", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(
      resolvedIdentity("member", false, ["access-hub", "place-bids"]),
      { execute },
    );
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${meetupToken}`));

    expect(execute).not.toHaveBeenCalled();
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Писать подписчикам может только организатор сходки.",
        ),
      },
    });
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "authorization",
      use_case: "send_broadcast",
    });
  });

  it("previews the text and names how many people will receive it", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockImplementation(async (request) =>
        request.intent === "preview-broadcast"
          ? {
              kind: "broadcast-audience" as const,
              audience: request.audience,
              recipientCount: 3,
            }
          : { kind: "meetup-card" as const, meetup },
      );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${meetupToken}`));
    expect(sendMessageText(calls.at(-1))).toContain("«Настолки»");
    await bot.handleUpdate(
      replyUpdate({
        text: `  ${body}  `,
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    expect(
      execute.mock.calls.some(
        ([request]) => request.intent === "send-broadcast",
      ),
    ).toBe(false);
    expect(
      execute.mock.calls.filter(
        ([request]) => request.intent === "view-meetup",
      ),
    ).toHaveLength(1);
    expect(
      execute.mock.calls.filter(
        ([request]) => request.intent === "preview-broadcast",
      ),
    ).toHaveLength(1);
    const preview = sentMessages(calls).at(-2);
    const confirmation = sentMessages(calls).at(-1);
    expect(sendMessageText(preview)).toBe(body);
    const text = sendMessageText(confirmation) ?? "";
    expect(text).toContain("Отменить отправку будет нельзя");
    expect(text).toContain("«Настолки»");
    expect(text).toContain("включены сообщения организатора");
    expect(text).toContain("Его получит 3 человека.");
    expect(JSON.stringify(confirmation?.payload)).toContain("Да, отправить");
    expect(confirmation?.payload).toMatchObject({
      reply_parameters: { message_id: expect.any(Number) },
    });
    expect(JSON.stringify(confirmation?.payload)).toMatch(
      new RegExp(`v1:bc:ms:${meetupToken}:[A-Za-z0-9_-]{22}`),
    );
    expect(JSON.stringify(confirmation?.payload)).toContain("v1:bc:no");
  });

  it("warns that nobody will receive the announcement and still offers to send", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "broadcast-audience",
      audience: { kind: "community" },
      recipientCount: 0,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:bc:c"));
    await bot.handleUpdate(
      replyUpdate({
        text: body,
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const confirmation = sentMessages(calls).at(-1);
    const text = sendMessageText(confirmation) ?? "";
    expect(text).toContain("Сообщение никто не получит.");
    expect(text).toContain("включены объявления");
    expect(text).not.toContain("Его получит");
    expect(JSON.stringify(confirmation?.payload)).toContain("Да, отправить");
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "preview-broadcast",
        audience: { kind: "community" },
      }),
    );
  });

  it("does not offer to send when the audience count is unknown", async () => {
    const meetup = publishedMeetup();
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockImplementation(async (request) =>
        request.intent === "preview-broadcast"
          ? {
              kind: "dependency-rejected" as const,
              reason: "unavailable" as const,
            }
          : { kind: "meetup-card" as const, meetup },
      );
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${meetupToken}`));
    const questionId = lastQuestionId(calls);
    const beforeReply = calls.length;
    await bot.handleUpdate(
      replyUpdate({
        text: body,
        fromId: 42,
        replyMessageId: questionId,
        replyFromId: 1,
      }),
    );

    const frame = sentMessages(calls).at(-1);
    const text = sendMessageText(frame) ?? "";
    expect(text).toContain("Ничего не отправлено");
    expect(text).toContain("сколько человек получит сообщение");
    expect(JSON.stringify(frame?.payload)).not.toContain("Да, отправить");
    expect(
      calls
        .slice(beforeReply)
        .some((call) => call.method === "editMessageReplyMarkup"),
    ).toBe(false);
  });

  it("closes the question when the audience count cannot be retried", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "rejected",
      reason: "notifications-not-configured",
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:bc:c"));
    const beforeReply = calls.length;
    await bot.handleUpdate(
      replyUpdate({
        text: body,
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const frame = sentMessages(calls).at(-1);
    const text = sendMessageText(frame) ?? "";
    expect(text).toContain("Ничего не отправлено");
    expect(text).not.toContain("ещё раз");
    expect(JSON.stringify(frame?.payload)).not.toContain("Да, отправить");
    expect(
      calls
        .slice(beforeReply)
        .some((call) => call.method === "editMessageReplyMarkup"),
    ).toBe(true);
  });

  it("refuses a broadcast that is too long to send with a re-entry button", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:bc:c"));
    await bot.handleUpdate(
      replyUpdate({
        text: "я".repeat(4097),
        fromId: 42,
        replyMessageId: lastQuestionId(calls),
        replyFromId: 1,
      }),
    );

    const retry = sentMessages(calls).at(-1);
    expect(sendMessageText(retry)).toContain("длиннее 4096 символов");
    // Отказ — исход без ForceReply: рассылку вводят заново кнопкой.
    expect(JSON.stringify(retry?.payload)).not.toContain("force_reply");
    expect(JSON.stringify(retry?.payload)).toContain(
      '"text":"Ввести заново","callback_data":"v1:bc:c"',
    );
    // Прежний вопрос закрыт, а кнопка задаёт новый.
    expect(calls.at(-1)?.method).toBe("editMessageReplyMarkup");
    await bot.handleUpdate(callbackUpdate("v1:bc:c"));
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain("force_reply");
  });

  it("sends the previewed text with the key from the button once confirmed", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "broadcast-accepted",
      audience: { kind: "community" },
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        `v1:bc:cs:${broadcastToken}`,
        previewConfirmation(),
      ),
    );

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "send-broadcast",
        audience: { kind: "community" },
        broadcastId: tokenToUuid(broadcastToken),
        body,
      }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Объявление принято к отправке участникам сообщества.",
        ),
      },
    });
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "send_broadcast",
    });
  });

  // Бот не проверяет право на подтверждении: вызов мимо кадра получает отказ
  // Notifications, и человек видит E-01, а не отправленную рассылку.
  it("answers a Notifications refusal with the permission frame", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "dependency-rejected",
      reason: "forbidden",
    });
    const { bot, calls, records } = createHarness(resolvedIdentity("member"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        `v1:bc:ms:${meetupToken}:${broadcastToken}`,
        previewConfirmation(),
      ),
    );

    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({ intent: "send-broadcast" }),
    );
    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Писать подписчикам может только организатор сходки. Ничего не отправлено.",
        ),
      },
    });
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "authorization",
      use_case: "send_broadcast",
    });
  });

  it("tells a repeated confirmation that nothing is sent twice", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "broadcast-accepted",
      audience: { kind: "community" },
      repeated: true,
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        `v1:bc:cs:${broadcastToken}`,
        previewConfirmation(),
      ),
    );

    expect(calls.at(-1)).toMatchObject({
      method: "editMessageText",
      payload: {
        text: refusalText(
          "Это сообщение уже принято к отправке раньше. Второй раз оно не уйдёт.",
        ),
      },
    });
  });

  it("offers a retry with the same key when Notifications does not answer", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "dependency-rejected",
      reason: "unavailable",
    });
    const { bot, calls } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();
    const data = `v1:bc:ms:${meetupToken}:${broadcastToken}`;

    await bot.handleUpdate(callbackMessageUpdate(data, previewConfirmation()));

    const frame = calls.at(-1);
    expect(frame?.method).toBe("editMessageText");
    expect(JSON.stringify(frame?.payload)).toContain(data);
    expect(JSON.stringify(frame?.payload)).toContain(
      "второй раз сообщение не уйдёт",
    );
  });

  it("refuses a confirmation whose preview is not the bot's own message", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { bot, calls, records } = createHarness(resolvedIdentity("admin"), {
      execute,
    });
    await bot.init();

    await bot.handleUpdate(
      callbackMessageUpdate(
        `v1:bc:cs:${broadcastToken}`,
        previewConfirmation(body, 42),
      ),
    );
    await bot.handleUpdate(
      callbackMessageUpdate(`v1:bc:cs:${broadcastToken}`, {
        text: "без ответа",
      }),
    );

    expect(execute).not.toHaveBeenCalled();
    const frames = calls.filter((call) => call.method === "editMessageText");
    expect(frames).toHaveLength(2);
    expect(JSON.stringify(frames)).toContain("Ничего не отправлено");
    expectBoundary(records[0], {
      level: "warn",
      result: "error",
      operation: "callback_query",
      error_category: "invariant",
      use_case: "send_broadcast",
    });
  });
});

describe("meetup people and the organizer", () => {
  const leshaId = "0192f0a0-0000-7000-8000-00000000a001";
  const mashaId = "0192f0a0-0000-7000-8000-00000000a002";
  const token = "AZLzpLXGfY6fChssPU5fYA";

  // Identity называет только тех, кого подтвердил Meetups (ADR-076, п. 10):
  // фейк отвечает ником по id, остальным — отказом.
  function namingIdentity(
    holder: Holder,
    names: Readonly<Record<string, OrganizerUsernameResult>>,
    rights?: readonly AccessRight[],
  ) {
    const resolveOrganizerUsername = vi.fn<
      OrganizerResolver["resolveOrganizerUsername"]
    >(async (_, contact) => names[contact.identityId] ?? { kind: "not-found" });
    return {
      identity: {
        ...resolvedIdentity(holder, false, rights),
        resolveOrganizerUsername,
      },
      resolveOrganizerUsername,
    };
  }

  async function viewCard(
    meetup: MeetupSnapshot,
    identity: IdentityResolver & Partial<OrganizerResolver>,
    presentation?: "rich" | "plain",
  ) {
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-card", meetup });
    const harness = createHarness(
      identity,
      { execute },
      [],
      undefined,
      presentation,
    );
    await harness.bot.init();
    await harness.bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    const card = harness.calls.find(
      (call) => call.method === "editMessageText",
    );
    return {
      payload: JSON.stringify(card?.payload),
      records: harness.records,
    };
  }

  it("names the organizers and the author by the usernames Identity confirms", async () => {
    const { identity, resolveOrganizerUsername } = namingIdentity("member", {
      [leshaId]: { kind: "resolved", telegramUsername: "lesha" },
      [mashaId]: { kind: "resolved", telegramUsername: "masha" },
    });
    const { payload, records } = await viewCard(
      { ...publishedMeetup(), organizers: [leshaId, mashaId] },
      identity,
    );

    expect(payload).toContain("Организаторы: @lesha, @masha");
    expect(payload).toContain("Автор: @lesha");
    // Автор стоит и в составе: один человек — один вопрос, и каждый — с
    // id сходки, без которого Identity отвечает INVALID_ARGUMENT (PER-747).
    expect(resolveOrganizerUsername).toHaveBeenCalledTimes(2);
    expect(resolveOrganizerUsername).toHaveBeenCalledWith(
      { identityId: resolvedId, rights: expect.any(Array) },
      { meetupId: tokenToUuid(token), identityId: leshaId },
      expect.anything(),
    );
    expect(JSON.stringify(records)).not.toContain("lesha");
  });

  it("leaves out a person Identity does not name and keeps the card", async () => {
    const { identity } = namingIdentity("member", {
      [leshaId]: { kind: "unavailable", cause: new Error("down") },
      [mashaId]: { kind: "resolved", telegramUsername: "masha" },
    });
    const { payload } = await viewCard(
      { ...publishedMeetup(), organizers: [leshaId, mashaId] },
      identity,
    );

    expect(payload).toContain("Организатор: @masha");
    expect(payload).not.toContain("Автор:");
    expect(payload).toContain("Настолки");
  });

  it("opens the card without people when Identity refuses everyone", async () => {
    const { identity } = namingIdentity("member", {});
    const { payload } = await viewCard(
      { ...publishedMeetup(), organizers: [leshaId] },
      identity,
    );

    expect(payload).not.toContain("Организатор");
    expect(payload).not.toContain("Автор:");
    expect(payload).toContain("Настолки");
  });

  it("names the viewer without asking Identity", async () => {
    const { identity, resolveOrganizerUsername } = namingIdentity("member", {});
    const { payload } = await viewCard(
      {
        ...publishedMeetup(),
        author: resolvedId,
        organizers: [resolvedId],
      },
      identity,
    );

    expect(payload).toContain("Ты организатор этой сходки");
    expect(payload).toContain("Ты автор этой сходки");
    expect(resolveOrganizerUsername).not.toHaveBeenCalled();
  });

  it("names the people in the plain card", async () => {
    const { identity } = namingIdentity("member", {
      [leshaId]: { kind: "resolved", telegramUsername: "lesha" },
    });
    const { payload } = await viewCard(
      { ...publishedMeetup(), organizers: [leshaId] },
      identity,
      "plain",
    );

    expect(payload).toContain("Организатор: @lesha");
    expect(payload).toContain("Автор: @lesha");
  });

  it("keeps the people on the card redrawn after a state change", async () => {
    const meetup = { ...publishedMeetup(), organizers: [leshaId] };
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "view-meetup"
        ? { kind: "meetup-card", meetup }
        : {
            kind: "meetup-state-changed",
            action: "hold",
            meetup: { ...meetup, lifecycle: "held" as const },
          },
    );
    const { identity } = namingIdentity("admin", {
      [leshaId]: { kind: "resolved", telegramUsername: "lesha" },
    });
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    // Исход отметки ведёт в «Управление» (PER-910), а карточку с людьми
    // открывает «‹ Сходка».
    await bot.handleUpdate(callbackUpdate(`v1:manage:confirm-hold:${token}`));
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      `v1:manage:open:${token}`,
    );
    await bot.handleUpdate(callbackUpdate(`v1:view:${token}`));
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain("Автор: @lesha");
  });

  it("shows the management buttons to an organizer from the roster", async () => {
    const { identity } = namingIdentity("member", {});
    const { payload } = await viewCard(
      { ...draftMeetup(), title: "Настолки", organizers: [resolvedId] },
      identity,
    );

    expect(payload).toContain(`v1:manage:open:${token}`);
    expect(payload).not.toContain(`v1:bc:m:${token}`);
    expect(payload).toContain("скрыта");
    // Свой черновик организатор видит в «Сходках»: «Скрытые сходки» живут в
    // «Управлении», которого у него нет (ADR-076, п. 9).
    expect(payload).toContain('"callback_data":"v1:nav:hub"');
    expect(payload).not.toContain("v1:manage:hidden");
  });

  it("hides the management buttons on a meetup the member does not organize", async () => {
    const { identity } = namingIdentity("member", {});
    const { payload } = await viewCard(
      { ...publishedMeetup(), organizers: [leshaId] },
      identity,
    );

    expect(payload).not.toContain("v1:manage:");
    expect(payload).not.toContain("v1:bc:m:");
  });

  it("does not take a roster entry without the right for the organizer", async () => {
    const { identity } = namingIdentity("member", {}, [
      "access-hub",
      "place-bids",
    ]);
    const { payload } = await viewCard(
      { ...publishedMeetup(), organizers: [resolvedId] },
      identity,
    );

    expect(payload).not.toContain("v1:manage:");
  });

  it("refuses a forged management press on a foreign meetup before the edit screen", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), organizers: [leshaId] },
    });
    const { identity } = namingIdentity("member", {});
    const { bot, calls, records } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:edit:${token}`));

    const payload = JSON.stringify(calls.at(-1)?.payload);
    expect(payload).toContain("Это действие доступно организатору сходки.");
    expect(payload).not.toContain("Запланирована · видна в списке");
    expect(execute).toHaveBeenCalledTimes(1);
    expect(records).toContainEqual(
      expect.objectContaining({
        level: "warn",
        fields: expect.objectContaining({
          error_category: "authorization",
          error: "meetup_action_forbidden",
        }),
      }),
    );
  });

  it("answers a forged press on a hidden foreign meetup as on an absent one", async () => {
    // Чужую скрытую сходку Meetups не отдаёт (ADR-076, п. 9): бот отвечает
    // тем же кадром, что на отсутствующую, и существования не выдаёт.
    const execute = vi
      .fn<Dispatcher["execute"]>()
      .mockResolvedValue({ kind: "meetup-not-found" });
    const { identity } = namingIdentity("member", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:status:${token}`));
    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${token}`));
    await bot.handleUpdate(callbackUpdate(`v1:mm:add:${token}`));

    const texts = calls
      .filter((call) => call.method === "editMessageText")
      .map((call) => (call.payload as { text?: string }).text);
    expect(texts).toHaveLength(3);
    for (const text of texts) {
      expect(text).toContain("Сходка не найдена или больше недоступна.");
    }
  });

  it("lets an organizer start writing to the subscribers of their meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), organizers: [resolvedId] },
    });
    const { identity } = namingIdentity("member", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${token}`));

    expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain(
      "Писать подписчикам может только организатор сходки.",
    );
    expect(calls.at(-1)?.method).toBe("sendMessage");
  });

  it("refuses an organizer writing to the subscribers of another meetup", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...publishedMeetup(), organizers: [leshaId] },
    });
    const { identity } = namingIdentity("member", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:bc:m:${token}`));

    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Писать подписчикам может только организатор сходки.",
    );
  });

  it("lets a member create a meetup from the meetups list", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { identity } = namingIdentity("member", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:new:${token}:s`));

    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Как называется сходка?",
    );
    expect(execute).not.toHaveBeenCalled();
  });

  it("returns an organizer from their draft to the meetups list", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...draftMeetup(), organizers: [resolvedId] },
    });
    const { identity } = namingIdentity("member", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:draft:${token}`));

    const payload = JSON.stringify(calls.at(-1)?.payload);
    expect(payload).toContain(`v1:manage:draft:${token}:venue`);
    expect(payload).toContain('"callback_data":"v1:nav:hub"');
    expect(payload).not.toContain("v1:manage:hidden");
  });

  it("returns the administrator from a draft to the hidden list", async () => {
    const execute = vi.fn<Dispatcher["execute"]>().mockResolvedValue({
      kind: "meetup-card",
      meetup: { ...draftMeetup(), organizers: [leshaId] },
    });
    const { identity } = namingIdentity("admin", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate(`v1:manage:draft:${token}`));

    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"callback_data":"v1:manage:hidden"',
    );
  });

  it("keeps the community announcement for the administrator", async () => {
    const execute = vi.fn<Dispatcher["execute"]>();
    const { identity } = namingIdentity("member", {});
    const { bot, calls } = createHarness(identity, { execute });
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:bc:c"));

    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Объявления сообществу доступны администратору.",
    );
    expect(execute).not.toHaveBeenCalled();
  });
});

describe("source channels", () => {
  function channels(
    lists: readonly (readonly SourceChannel[])[],
    changed = true,
  ) {
    const sourceChannels =
      vi.fn<SourceChannelAdministrator["sourceChannels"]>();
    for (const list of lists) {
      sourceChannels.mockResolvedValueOnce({ kind: "ok", value: list });
    }
    const createSourceChannel = vi
      .fn<SourceChannelAdministrator["createSourceChannel"]>()
      .mockResolvedValue({ kind: "ok", value: changed });
    return {
      ...resolvedIdentity("admin"),
      sourceChannels,
      createSourceChannel,
    };
  }

  function answer(text: string, calls: readonly RecordedCall[]): Update {
    return replyUpdate({
      text,
      fromId: 42,
      replyMessageId: lastQuestionId(calls),
      replyFromId: 1,
    });
  }

  function lastSent(calls: readonly RecordedCall[]): string {
    return JSON.stringify(
      calls.findLast((call) => call.method === "sendMessage")?.payload,
    );
  }

  it("opens from management with a link ready to forward", async () => {
    const identity = channels([[{ code: "tg_ads", label: "Реклама" }]]);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:sc:l"));

    expect(identity.sourceChannels).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: resolvedId }),
      expect.objectContaining({ useCase: "manage_community" }),
    );
    const text = JSON.stringify(calls.at(-1)?.payload);
    expect(text).toContain("Реклама · tg_ads");
    expect(text).toContain("https://t.me/stub_bot?start=s_tg_ads");
  });

  it("does not open the screen or ask a question for a non-administrator", async () => {
    const identity = {
      ...channels([[]]),
      ...resolvedIdentity("member"),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:sc:l"));
    await bot.handleUpdate(callbackUpdate("v1:sc:a"));

    expect(identity.sourceChannels).not.toHaveBeenCalled();
    expect(JSON.stringify(calls)).not.toContain("force_reply");
    expect(JSON.stringify(calls)).toContain(
      "Вести каналы прихода может только администратор.",
    );
  });

  it("creates a channel by code, then label, and shows it with its link", async () => {
    const identity = channels([[{ code: "tg_ads", label: "Реклама" }]]);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:sc:a"));
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      '"force_reply":true',
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain("v1:q:cc");

    // Код вне алфавита переспрашивается до вопроса о подписи.
    await bot.handleUpdate(answer("tg ads", calls));
    expect(lastSent(calls)).toContain("<b>Такой код в ссылку не встанет</b>");
    expect(lastSent(calls)).not.toContain("force_reply");
    expect(lastSent(calls)).toContain(
      '"text":"Ввести заново","callback_data":"v1:sc:a"',
    );

    // «Ввести заново» начинает цепочку с кода.
    await bot.handleUpdate(callbackUpdate("v1:sc:a"));
    await bot.handleUpdate(answer(" tg_ads ", calls));
    expect(lastSent(calls)).toContain("Как подписать канал?");
    expect(identity.createSourceChannel).not.toHaveBeenCalled();

    await bot.handleUpdate(answer("Реклама", calls));

    expect(identity.createSourceChannel).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: resolvedId }),
      { code: "tg_ads", label: "Реклама" },
      expect.objectContaining({ useCase: "manage_community" }),
    );
    const screen = JSON.stringify(calls.at(-1)?.payload);
    expect(screen).toContain("Канал заведён.");
    expect(screen).toContain("https://t.me/stub_bot?start=s_tg_ads");
  });

  it("refuses the label with a re-entry button when Identity rejects it", async () => {
    const identity = {
      ...channels([]),
      createSourceChannel: vi
        .fn<SourceChannelAdministrator["createSourceChannel"]>()
        .mockResolvedValue({ kind: "invalid" }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:sc:a"));
    await bot.handleUpdate(answer("tg_ads", calls));
    await bot.handleUpdate(answer("x".repeat(65), calls));

    expect(lastSent(calls)).toContain(
      "<b>Подпись — одна строка до 64 символов</b>",
    );
    expect(lastSent(calls)).not.toContain("force_reply");
    // Отказ по подписи возвращает к первому вопросу цепочки — коду.
    expect(lastSent(calls)).toContain(
      '"text":"Ввести заново","callback_data":"v1:sc:a"',
    );
    expect(identity.sourceChannels).not.toHaveBeenCalled();
  });

  it("refuses the label with a re-entry button when Identity is unavailable", async () => {
    const identity = {
      ...channels([]),
      createSourceChannel: vi
        .fn<SourceChannelAdministrator["createSourceChannel"]>()
        .mockResolvedValue({ kind: "unavailable", cause: new Error("down") }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:sc:a"));
    await bot.handleUpdate(answer("tg_ads", calls));
    await bot.handleUpdate(answer("Реклама", calls));

    expect(lastSent(calls)).toContain("<b>Канал не сохранился</b>");
    expect(lastSent(calls)).not.toContain("force_reply");
    expect(lastSent(calls)).toContain(
      '"text":"Ввести заново","callback_data":"v1:sc:a"',
    );
    expect(identity.sourceChannels).not.toHaveBeenCalled();
  });

  it("says the channel is saved when only the list fails afterwards", async () => {
    const identity = {
      ...channels([]),
      sourceChannels: vi
        .fn<SourceChannelAdministrator["sourceChannels"]>()
        .mockResolvedValue({ kind: "unavailable", cause: new Error("down") }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:sc:a"));
    await bot.handleUpdate(answer("tg_ads", calls));
    await bot.handleUpdate(answer("Реклама", calls));

    expect(identity.createSourceChannel).toHaveBeenCalled();
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      "Канал заведён, но список не загрузился.",
    );
  });

  it("answers /start with a source payload like a plain /start", async () => {
    const plain = createHarness(resolvedIdentity());
    await plain.bot.init();
    await plain.bot.handleUpdate(messageUpdate("/start"));

    const sourced = createHarness(resolvedIdentity());
    await sourced.bot.init();
    await sourced.bot.handleUpdate(messageUpdate("/start s_tg_ads"));
    await sourced.bot.handleUpdate(messageUpdate("/start s_"));

    expect(sourced.calls.map((call) => call.payload)).toEqual([
      ...plain.calls.map((call) => call.payload),
      ...plain.calls.map((call) => call.payload),
    ]);
  });

  // «Правила и FAQ» в хабе — в корне аукциона у сходки, без команды
  // (ADR-064, пункт 4): `/faq` — незнакомая команда, и на неё подсказка.
  it("does not open the FAQ on /faq on the hub surface", async () => {
    const { bot, calls } = createHarness(resolvedIdentity());
    await bot.init();
    calls.length = 0;

    await bot.handleUpdate(messageUpdate("/faq"));

    expect(calls.map(sendMessageText)).toEqual([strayText]);
  });

  it("opens the hub FAQ for an admitted member and keeps the auction return", async () => {
    const { bot, calls, records } = createHarness(resolvedIdentity());
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(auctionFaqData("AZLzpLXGfY6fChssPU5fYA")),
    );

    const rendered = calls.findLast(
      (call) => call.method === "editMessageText",
    )?.payload;
    expect(JSON.stringify(rendered)).toContain("<b>Правила и FAQ</b>");
    expect(JSON.stringify(rendered)).toContain("‹ Аукцион");
    expect(records.at(-1)?.fields.use_case).toBe("view_auction");
  });
});

// PER-534: пункты «Управления» по правам, очередь аукциона рядом с очередью
// сообщества и выдача модерации аукциона из состава.
describe("auction queue and moderation", () => {
  const moderatorRights: readonly AccessRight[] = [
    "access-hub",
    "place-bids",
    "admit-bidders",
  ];
  const guest: ApplicationCard = {
    applicationId: "0192f3a4-b5c6-7d8e-9f0a-00000000a001",
    identityId: "0192f3a4-b5c6-7d8e-9f0a-0000c0de0001",
    telegramUserId: 77n,
    telegramUsername: "guest",
    firstName: "Гость",
    circle: "public",
    source: { kind: "none" },
    createdAtMs: Date.parse("2026-10-02T11:05:00.123Z"),
  };
  const cursor = `${uuidToToken(guest.applicationId)}:${guest.createdAtMs.toString(36)}`;
  const memberId = "0192f3a4-b5c6-7d8e-9f0a-0000c0de0002";

  function queue(rights: readonly AccessRight[], holder: Holder = "member") {
    return {
      ...resolvedIdentity(holder, false, rights),
      readApplicationQueue: vi
        .fn<ApplicationModerator["readApplicationQueue"]>()
        .mockResolvedValue({
          kind: "ok",
          value: { card: { application: guest, position: 1 }, total: 1 },
        }),
      admitApplication: vi
        .fn<ApplicationModerator["admitApplication"]>()
        .mockResolvedValue({
          kind: "ok",
          value: { already: false, outcome: "admitted" },
        }),
      declineApplication: vi
        .fn<ApplicationModerator["declineApplication"]>()
        .mockResolvedValue({
          kind: "ok",
          value: { already: false, outcome: "declined" },
        }),
      refusedApplications: vi
        .fn<ApplicationAdministrator["refusedApplications"]>()
        .mockResolvedValue({ kind: "ok", value: [] }),
    };
  }

  // Одна видимая группа тоже идёт кнопкой (решение владельца по прогону
  // 14.10, №49): пункт стоит в своей группе при любых правах, и возврат
  // ведёт в неё.
  it("shows the moderator only the auction items of management", async () => {
    const identity = queue(moderatorRights);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));
    expect(labelsOf(calls.at(-1)?.payload)).toEqual([
      "Заявки и отказы",
      "‹ Меню",
    ]);

    // PER-636: у каждой кнопки очереди — число; очередь модератора отдаёт одну
    // заявку и ни одного отказа.
    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));
    expect(labelsOf(calls.at(-1)?.payload)).toEqual([
      "Заявки в аукцион (1)",
      "Отказанные в аукцион (0)",
      "‹ Управление",
    ]);

    await bot.handleUpdate(callbackUpdate("v1:aq:r"));
    expect(labelsOf(calls.at(-1)?.payload).at(-1)).toBe("‹ Заявки и отказы");
  });

  it("puts /manage into the chat commands by right, and not of a plain member", async () => {
    const moderator = createHarness(queue(moderatorRights), listing());
    await moderator.bot.init();
    await moderator.bot.handleUpdate(messageUpdate("/start"));
    expect(
      moderator.commands.find((call) => call.method === "setMyCommands")
        ?.payload,
    ).toMatchObject({ commands: managerCommands });

    // Участнику без права управления своего списка чата не ставили, и бот
    // его не трогает (PER-592).
    const member = createHarness(queue(MEMBER_RIGHTS), listing());
    await member.bot.init();
    await member.bot.handleUpdate(messageUpdate("/start"));
    expect(member.commands).toEqual([]);
  });

  // Ведение аукциона (ADR-070, PER-654) живёт в корне аукциона сходки, а не в
  // «Управлении»: одна запись run_auctions не даёт ни «Управления», ни
  // `/manage`, ни «Создать сходку», а подделанное создание отказывает до
  // Meetups (решение владельца 20.10.2026).
  it("opens neither management nor /manage nor a new meetup to a holder of the right to run auctions alone", async () => {
    // Одно право вести аукцион, без права заводить сходки: «Создать сходку»
    // пускает `organize-meetups` (ADR-076, п. 1), а не `run-auctions`.
    const runner: readonly AccessRight[] = [
      "access-hub",
      "place-bids",
      "run-auctions",
    ];
    const execute = vi.fn<Dispatcher["execute"]>(async (request) =>
      request.intent === "claim-pending-attendance"
        ? { kind: "attendance-claims", claims: [] }
        : request.intent === "list-visible-meetups"
          ? { kind: "meetup-list", meetups: [] }
          : Promise.reject(new Error(`unexpected ${request.intent}`)),
    );
    const { bot, calls, commands } = createHarness(
      resolvedIdentity("member", false, runner),
      { execute },
    );
    await bot.init();

    await bot.handleUpdate(messageUpdate("/menu"));
    expect(JSON.stringify(calls.at(-1))).not.toContain("v1:manage:menu");
    await bot.handleUpdate(messageUpdate("/start"));
    expect(commands).toEqual([]);

    await bot.handleUpdate(
      callbackUpdate("v1:manage:new:AZLzpLXGfY6fChssPU5fYA"),
    );
    expect(JSON.stringify(calls.at(-1))).toContain(
      "Это действие тебе недоступно.",
    );
    expect(execute.mock.calls.map(([request]) => request.intent)).toEqual([
      "list-visible-meetups",
      "claim-pending-attendance",
      "list-visible-meetups",
    ]);
    expect(execute).toHaveBeenCalledWith(
      expect.objectContaining({
        intent: "claim-pending-attendance",
        normalizedUsername: "",
      }),
    );
  });

  it("offers the administrator both queues side by side", async () => {
    const { bot, calls } = createHarness(resolvedIdentity("admin"));
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));

    const labels = labelsOf(calls.at(-1)?.payload);
    expect(labels.indexOf("Заявки в аукцион")).toBe(
      labels.indexOf("Заявки") + 1,
    );
    expect(labels).toContain("Отказанные в аукцион");
  });

  it("reads the auction queue for the moderator and admits into it", async () => {
    const identity = queue(moderatorRights);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:aq:q"));
    expect(identity.readApplicationQueue).toHaveBeenLastCalledWith(
      expect.anything(),
      "auction",
      undefined,
      expect.anything(),
    );
    expect(JSON.stringify(calls.at(-1)?.payload)).toContain(
      `{"text":"✔️ Допустить","callback_data":"v1:aq:qa:${cursor}"}`,
    );

    await bot.handleUpdate(callbackUpdate(`v1:aq:qa:${cursor}`));
    expect(identity.admitApplication).toHaveBeenCalledWith(
      expect.anything(),
      guest.applicationId,
      expect.anything(),
    );
    expect(identity.readApplicationQueue).toHaveBeenLastCalledWith(
      expect.anything(),
      "auction",
      expect.anything(),
      expect.anything(),
    );
  });

  it("lists the refused of the auction queue only", async () => {
    const identity = queue(moderatorRights);
    const { bot } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:aq:r"));

    expect(identity.refusedApplications).toHaveBeenCalledWith(
      expect.anything(),
      "auction",
      expect.anything(),
    );
  });

  // Выдать нельзя — штатный ответ контракта: запись границы не считает его
  // сбоем.
  it("records a refused grant to a non-member as a regular answer", async () => {
    const identity = moderation(false);
    identity.grantRightRecord.mockResolvedValue({ kind: "not-member" });
    const { bot, calls, records } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:cm:mg:${uuidToToken(memberId)}:m0`),
    );

    expect(calls[0]?.payload).toMatchObject({
      text: "Выдать нельзя: человек не участник сообщества.",
    });
    expectBoundary(records[0], {
      level: "info",
      result: "ok",
      operation: "callback_query",
      use_case: "manage_community",
    });
  });

  it.each([
    [
      "the auction queue without the moderation right",
      MEMBER_RIGHTS,
      "v1:aq:q",
    ],
    [
      "a decision in the auction queue without the right",
      MEMBER_RIGHTS,
      `v1:aq:qy:${cursor}`,
    ],
    ["the community queue by an auction moderator", moderatorRights, "v1:cm:q"],
    [
      "the community refusals by an auction moderator",
      moderatorRights,
      "v1:cm:r",
    ],
  ])(
    "refuses a forged press on %s before Identity",
    async (_, rights, data) => {
      const identity = queue(rights);
      const { bot, calls, records } = createHarness(identity);
      await bot.init();

      await bot.handleUpdate(callbackUpdate(data));

      expect(identity.readApplicationQueue).not.toHaveBeenCalled();
      expect(identity.declineApplication).not.toHaveBeenCalled();
      expect(identity.refusedApplications).not.toHaveBeenCalled();
      expect(labelsOf(calls.at(-1)?.payload)).toEqual(["‹ Сходки"]);
      expectBoundary(records[0], {
        level: "warn",
        result: "error",
        operation: "callback_query",
        error_category: "authorization",
        use_case: "manage_community",
      });
    },
  );

  function moderation(auctionModeration: boolean, auctionRunning = false) {
    const read = (
      moderates: boolean,
      runs = auctionRunning,
    ): CommunityMemberResult => ({
      kind: "ok",
      value: {
        identityId: memberId,
        telegramUsername: "member",
        circle: "member",
        auctionModeration: moderates,
        auctionRunning: runs,
      },
    });
    return {
      ...resolvedIdentity("admin"),
      grantRightRecord: vi
        .fn<RightRecordAdministrator["grantRightRecord"]>()
        .mockResolvedValue({ kind: "ok", value: true }),
      revokeRightRecord: vi
        .fn<RightRecordAdministrator["revokeRightRecord"]>()
        .mockResolvedValue({ kind: "ok", value: true }),
      communityMember: vi
        .fn<CommunityAdministrator["communityMember"]>()
        .mockResolvedValue(read(auctionModeration)),
      read,
    };
  }

  it("grants the moderation from the member card and shows the card re-read", async () => {
    const identity = moderation(false);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:cm:v:${uuidToToken(memberId)}:m0`),
    );
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Выдать модерацию");

    identity.communityMember.mockResolvedValue(identity.read(true));
    await bot.handleUpdate(
      callbackUpdate(`v1:cm:mg:${uuidToToken(memberId)}:m0`),
    );

    expect(identity.grantRightRecord).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: resolvedId }),
      memberId,
      "admit-bidders",
      expect.anything(),
    );
    expect(calls.at(-2)?.payload).toMatchObject({ text: "Модерация выдана." });
    expect(calls.at(-1)?.payload).toMatchObject({
      text: expect.stringContaining("Модерация аукциона: есть"),
    });
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Снять модерацию");
  });

  it("revokes the moderation from the member card", async () => {
    const identity = moderation(true);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    identity.communityMember.mockResolvedValue(identity.read(false));
    await bot.handleUpdate(
      callbackUpdate(`v1:cm:mv:${uuidToToken(memberId)}:o0`),
    );

    expect(identity.revokeRightRecord).toHaveBeenCalledWith(
      expect.anything(),
      memberId,
      "admit-bidders",
      expect.anything(),
    );
    expect(calls.at(-2)?.payload).toMatchObject({
      text: "Модерация отозвана.",
    });
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Выдать модерацию");
    expect(labelsOf(calls.at(-1)?.payload)).toContain("‹ Состав");
  });

  // Ведение аукциона (ADR-070, PER-654) выдаёт с той же карточки тот же
  // держатель права управлять составом, записью run_auctions.
  it("grants running the auction from the member card and shows the card re-read", async () => {
    const identity = moderation(false);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:cm:v:${uuidToToken(memberId)}:m0`),
    );
    expect(labelsOf(calls.at(-1)?.payload)).toContain(
      "Выдать ведение аукциона",
    );

    identity.communityMember.mockResolvedValue(identity.read(false, true));
    await bot.handleUpdate(
      callbackUpdate(`v1:cm:ag:${uuidToToken(memberId)}:m0`),
    );

    expect(identity.grantRightRecord).toHaveBeenCalledWith(
      expect.objectContaining({ identityId: resolvedId }),
      memberId,
      "run-auctions",
      expect.anything(),
    );
    expect(calls.at(-2)?.payload).toMatchObject({
      text: "Ведение аукциона выдано.",
    });
    expect(calls.at(-1)?.payload).toMatchObject({
      text: expect.stringContaining("Ведение аукциона: есть"),
    });
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Снять ведение аукциона");
  });

  it("revokes running the auction from the member card", async () => {
    const identity = moderation(false, true);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    identity.communityMember.mockResolvedValue(identity.read(false, false));
    await bot.handleUpdate(
      callbackUpdate(`v1:cm:av:${uuidToToken(memberId)}:m0`),
    );

    expect(identity.revokeRightRecord).toHaveBeenCalledWith(
      expect.anything(),
      memberId,
      "run-auctions",
      expect.anything(),
    );
    expect(calls.at(-2)?.payload).toMatchObject({
      text: "Ведение аукциона снято.",
    });
    expect(labelsOf(calls.at(-1)?.payload)).toContain(
      "Выдать ведение аукциона",
    );
  });

  // Кнопка появляется и пропадает вместе с правом: «Управление» читает права
  // заново на каждое нажатие.
  it("shows the auction queue once the right is granted and hides it once revoked", async () => {
    let rights: readonly AccessRight[] = MEMBER_RIGHTS;
    const identity: IdentityResolver = {
      resolve: async () => ({
        kind: "resolved",
        identityId: memberId,
        rights,
        blocked: false,
      }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(messageUpdate("/menu"));
    expect(JSON.stringify(calls.at(-1))).not.toContain("v1:manage:menu");

    rights = moderatorRights;
    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Заявки в аукцион");

    rights = MEMBER_RIGHTS;
    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));
    expect(labelsOf(calls.at(-1)?.payload)).toEqual(["‹ Сходки"]);
  });

  // Без права управлять составом пункта и кнопок нет, а поддельное нажатие
  // бот пропускает к Identity: право решает он и отказывает, ничего не меняя
  // (PER-547).
  it("lets Identity refuse a forged moderation press", async () => {
    const identity = {
      ...moderation(false),
      ...resolvedIdentity("member", false, moderatorRights),
    };
    identity.grantRightRecord.mockResolvedValue({ kind: "forbidden" });
    identity.communityMember.mockResolvedValue({ kind: "forbidden" });
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:cm:mg:${uuidToToken(memberId)}:m0`),
    );

    expect(identity.grantRightRecord).toHaveBeenCalledOnce();
    expect(calls.at(-2)?.payload).toMatchObject({
      text: "Выдавать модерацию аукциона может тот, кто управляет составом.",
    });
    expect(calls.at(-1)?.payload).toMatchObject({
      text: refusalText(
        "Управлять составом сообщества может только администратор.",
      ),
    });
    expect(labelsOf(calls.at(-1)?.payload)).toEqual(["‹ Состав"]);
  });

  it("lets Identity refuse a forged press granting running the auction", async () => {
    const identity = {
      ...moderation(false),
      ...resolvedIdentity("member", false, moderatorRights),
    };
    identity.grantRightRecord.mockResolvedValue({ kind: "forbidden" });
    identity.communityMember.mockResolvedValue({ kind: "forbidden" });
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(
      callbackUpdate(`v1:cm:ag:${uuidToToken(memberId)}:m0`),
    );

    expect(identity.grantRightRecord).toHaveBeenCalledWith(
      expect.anything(),
      memberId,
      "run-auctions",
      expect.anything(),
    );
    expect(calls.at(-2)?.payload).toMatchObject({
      text: "Выдавать ведение аукциона может тот, кто управляет составом.",
    });
    expect(labelsOf(calls.at(-1)?.payload)).toEqual(["‹ Состав"]);
  });

  it("offers no community item without the right to manage it", async () => {
    const identity = resolvedIdentity("member", false, moderatorRights);
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:menu"));

    expect(JSON.stringify(calls.at(-1)?.payload)).not.toContain(
      "v1:community:list",
    );
  });
});

// PER-636: на кнопках очередей видно, где ждут заявки. Числа берутся
// существующими чтениями Identity, идут параллельно, а отказ одного чтения
// оставляет его кнопку без числа.
describe("application queue counters", () => {
  const waiting: ApplicationCard = {
    applicationId: "0192f3a4-b5c6-7d8e-9f0a-00000000b001",
    identityId: "0192f3a4-b5c6-7d8e-9f0a-0000c0de0001",
    telegramUserId: 77n,
    telegramUsername: "ivan_p",
    firstName: "Иван",
    circle: "public",
    source: { kind: "none" },
    createdAtMs: Date.parse("2026-10-02T11:05:00.123Z"),
  };
  const refused: RefusedApplication = {
    applicationId: "0192f3a4-b5c6-7d8e-9f0a-00000000b002",
    identityId: "0192f3a4-b5c6-7d8e-9f0a-0000c0de0002",
    telegramUserId: 78n,
    telegramUsername: "petr",
    circle: "member",
    outcome: "declined",
    decidedAt: { year: 2026, month: 10, day: 2, hours: 14, minutes: 5 },
  };
  const cursor = `${uuidToToken(waiting.applicationId)}:${waiting.createdAtMs.toString(36)}`;

  // Число каждой очереди своё: сколько ждёт и сколько отказано.
  function counted(byQueue: {
    community: { waiting: number; refused: number };
    auction: { waiting: number; refused: number };
  }) {
    const list = (size: number) => Array.from({ length: size }, () => refused);
    return {
      ...resolvedIdentity("admin"),
      readApplicationQueue: vi
        .fn<ApplicationModerator["readApplicationQueue"]>()
        .mockImplementation(async (_actor, queue) => ({
          kind: "ok",
          value: {
            card: { application: waiting, position: 1 },
            total: byQueue[queue].waiting,
          },
        })),
      admitApplication: vi
        .fn<ApplicationModerator["admitApplication"]>()
        .mockResolvedValue({
          kind: "ok",
          value: { already: false, outcome: "admitted" },
        }),
      declineApplication: vi
        .fn<ApplicationModerator["declineApplication"]>()
        .mockResolvedValue({
          kind: "ok",
          value: { already: false, outcome: "declined" },
        }),
      refusedApplications: vi
        .fn<ApplicationAdministrator["refusedApplications"]>()
        .mockImplementation(async (_actor, queue) => ({
          kind: "ok",
          value: list(byQueue[queue].refused),
        })),
    };
  }

  it("shows the number of waiting and refused on every queue button", async () => {
    const identity = counted({
      community: { waiting: 2, refused: 1 },
      auction: { waiting: 3, refused: 0 },
    });
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));

    expect(labelsOf(calls.at(-1)?.payload)).toEqual([
      "Заявки (2)",
      "Заявки в аукцион (3)",
      "Отказанные (1)",
      "Отказанные в аукцион (0)",
      "‹ Управление",
    ]);
    for (const queue of ["community", "auction"] as const) {
      expect(identity.readApplicationQueue).toHaveBeenCalledWith(
        expect.anything(),
        queue,
        undefined,
        expect.anything(),
      );
      expect(identity.refusedApplications).toHaveBeenCalledWith(
        expect.anything(),
        queue,
        expect.anything(),
      );
    }
  });

  it("keeps a button without a number when its read fails", async () => {
    const identity = {
      ...resolvedIdentity("admin"),
      readApplicationQueue: vi
        .fn<ApplicationModerator["readApplicationQueue"]>()
        .mockResolvedValue({ kind: "unavailable", cause: new Error("down") }),
      refusedApplications: vi
        .fn<ApplicationAdministrator["refusedApplications"]>()
        .mockResolvedValue({ kind: "forbidden" }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));

    expect(labelsOf(calls.at(-1)?.payload)).toEqual([
      "Заявки",
      "Заявки в аукцион",
      "Отказанные",
      "Отказанные в аукцион",
      "‹ Управление",
    ]);
  });

  // Решение закрывает заявку — очередь становится короче на одну, и кнопка
  // показывает новое число. Отказ идёт через подтверждение, поэтому шагов два.
  it.each([
    ["допуска", ["qa"]],
    ["отказа", ["qd", "qy"]],
  ] as const)("changes the number after %s", async (_decision, steps) => {
    let total = 2;
    const identity = {
      ...resolvedIdentity("admin"),
      readApplicationQueue: vi
        .fn<ApplicationModerator["readApplicationQueue"]>()
        .mockImplementation(async () => ({
          kind: "ok",
          value: { card: { application: waiting, position: 1 }, total },
        })),
      admitApplication: vi
        .fn<ApplicationModerator["admitApplication"]>()
        .mockImplementation(async () => {
          total = 1;
          return { kind: "ok", value: { already: false, outcome: "admitted" } };
        }),
      declineApplication: vi
        .fn<ApplicationModerator["declineApplication"]>()
        .mockImplementation(async () => {
          total = 1;
          return { kind: "ok", value: { already: false, outcome: "blocked" } };
        }),
      refusedApplications: vi
        .fn<ApplicationAdministrator["refusedApplications"]>()
        .mockResolvedValue({ kind: "ok", value: [] }),
    };
    const { bot, calls } = createHarness(identity);
    await bot.init();

    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Заявки (2)");

    for (const step of steps) {
      await bot.handleUpdate(callbackUpdate(`v1:cm:${step}:${cursor}`));
    }

    await bot.handleUpdate(callbackUpdate("v1:manage:g:a"));
    expect(labelsOf(calls.at(-1)?.payload)).toContain("Заявки (1)");
  });
});
