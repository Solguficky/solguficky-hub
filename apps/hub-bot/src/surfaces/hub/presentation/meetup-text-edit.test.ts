import { GrammyError } from "grammy";
import type { Update } from "grammy/types";
import { describe, expect, it, vi } from "vitest";
import {
  botInfo,
  createHarness,
  type RecordedCall,
} from "../../../../testkit/harness.js";
import type { AccessRight } from "../../../auction-ui/index.js";
import { noopTracing } from "../../../core/tracing.js";
import type { ExecuteRequest, ExecuteResult } from "../application/types.js";
import type { MeetupSnapshot } from "../meetups/port.js";
import type {
  AnnouncementPostRecord,
  AnnouncementPostRegistry,
} from "./announcement-posts-kv.js";
import type { CommunityChat } from "./community-chat.js";
import { uuidToToken } from "./meetup-deep-link.js";

// Правка текста поста (PER-926, решение владельца 2026-11-23): происхождение
// поста берётся только из постоянного реестра. Харнесс без Telegram проверяет
// подпись и кнопку, право в момент правки, две сходки, рестарт, старые ссылки,
// отказы KV и Bot API.

const resolvedId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd";
const communityChatId = -1001234567890;
const postId = 28;
const postLink = `https://t.me/c/1234567890/${postId}`;
const materialId = "0199c0de-0000-7000-8000-000000000001";
const otherMaterialId = "0199c0de-0000-7000-8000-000000000002";
const otherPostId = 29;
const body = "Новый текст анонса";
const recordedSignature = "Анна";
const editorName = "Борис";
const editNow = Date.UTC(2026, 11, 11, 11, 30);
const editFooter = `<i>— ${recordedSignature} · обновлено 11 декабря, 14:30</i>`;
const recordedKeyboard = {
  text: "Открыть сходку",
  url: "https://t.me/test_bot?start=m_original",
};

const memberRights: readonly AccessRight[] = [
  "access-hub",
  "place-bids",
  "organize-meetups",
];

function meetupOf(overrides: Partial<MeetupSnapshot> = {}): MeetupSnapshot {
  return {
    id: "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60",
    title: "Настолки",
    description: "Берём свои игры",
    venue: "Циферблат",
    lifecycle: "planned",
    visibility: "visible",
    author: "0192f0a0-0000-7000-8000-00000000a001",
    organizers: [resolvedId],
    version: 1,
    materials: [
      {
        id: materialId,
        title: "Анонс сходки",
        source: { kind: "message-link", url: postLink },
      },
    ],
    ...overrides,
  };
}

type RegistryMode = "ok" | "unavailable" | "missing";

type FakeRegistry = AnnouncementPostRegistry & {
  reads: number;
  writes: number;
  commits: AnnouncementPostRecord[];
  seq: number;
  bump(): void;
};

function createRegistry(
  options: {
    meetupId?: string;
    signature?: string;
    mode?: RegistryMode;
    source?: AnnouncementPostRecord["source"];
    messageIds?: readonly number[];
  } = {},
): FakeRegistry {
  const mode = options.mode ?? "ok";
  const record = {
    chatId: communityChatId,
    messageId: postId,
    meetupId: options.meetupId ?? meetupOf().id,
    signature: options.signature ?? recordedSignature,
    source: options.source,
    keyboard: recordedKeyboard,
  };
  const seqs = new Map<number, number>();
  const seqOf = (messageId: number) => seqs.get(messageId) ?? 1;
  return {
    reads: 0,
    writes: 0,
    commits: [],
    get seq() {
      return seqOf(postId);
    },
    bump() {
      seqs.set(postId, seqOf(postId) + 1);
    },
    async remember() {
      this.writes += 1;
      return { kind: "stored" };
    },
    async read(chatId, messageId) {
      this.reads += 1;
      if (mode === "unavailable") {
        return { kind: "unavailable", cause: "kv down" };
      }
      if (mode === "missing") return { kind: "missing" };
      const allowed = options.messageIds ?? [postId];
      if (chatId !== communityChatId || !allowed.includes(messageId)) {
        return { kind: "missing" };
      }
      return {
        kind: "found",
        record: { ...record, messageId },
        seq: seqOf(messageId),
      };
    },
    async commitEdit(committed, expectedSeq) {
      if (expectedSeq !== seqOf(committed.messageId)) return false;
      this.commits.push(committed);
      seqs.set(committed.messageId, expectedSeq + 1);
      return true;
    },
    async close() {},
  };
}

type SetupOptions = {
  rights?: readonly AccessRight[];
  withChat?: boolean;
  initial?: MeetupSnapshot;
  respond?: (method: string, payload: unknown) => unknown;
  registry?: AnnouncementPostRegistry;
  now?: () => number;
  today?: () => { year: number; month: number; day: number };
  communityTimeZone?: string;
};

function setup(options: SetupOptions = {}) {
  const rights = options.rights ?? memberRights;
  const meetup = options.initial ?? meetupOf();
  const execute = vi.fn(
    async (_request: ExecuteRequest): Promise<ExecuteResult> => ({
      kind: "meetup-card",
      meetup,
    }),
  );
  const chat: CommunityChat = {
    chatId: communityChatId,
    registerCommands: async () => {},
    gate: async (_ctx, next) => next(),
  };
  const harness = createHarness(
    {
      resolve: async () => ({
        kind: "resolved" as const,
        identityId: resolvedId,
        rights,
        blocked: false,
      }),
    },
    { execute },
    [],
    noopTracing(),
    undefined,
    options.today ?? (() => ({ year: 2026, month: 12, day: 11 })),
    {
      ...(options.withChat === false ? {} : { communityChat: chat }),
      announcementPostsRegistry: options.registry ?? createRegistry(),
      ...(options.respond === undefined ? {} : { respond: options.respond }),
      now: options.now ?? (() => editNow),
      communityTimeZone: options.communityTimeZone ?? "Europe/Moscow",
    },
  );
  return {
    ...harness,
    execute,
    token: uuidToToken(meetup.id),
    materialToken: uuidToToken(materialId),
  };
}

function callbackUpdate(
  data: string,
  message: Record<string, unknown> = {},
  fromId = 42,
): Update {
  return {
    update_id: 2,
    callback_query: {
      id: "callback-1",
      chat_instance: "chat-1",
      from: { id: fromId, is_bot: false, first_name: editorName },
      data,
      message: {
        message_id: 9,
        date: 0,
        chat: { id: fromId, type: "private", first_name: "tester" },
        ...message,
      },
    },
  } as Update;
}

type TestEntity = {
  type: string;
  offset: number;
  length: number;
  url?: string;
  custom_emoji_id?: string;
};

function replyUpdate(
  text: string,
  replyMessageId: number,
  fromId = 42,
  replyMarkup?: {
    inline_keyboard: { text: string; callback_data: string }[][];
  },
  entities?: readonly TestEntity[],
): Update {
  return {
    update_id: 3,
    message: {
      message_id: 10,
      date: 0,
      chat: { id: fromId, type: "private", first_name: "tester" },
      from: { id: fromId, is_bot: false, first_name: editorName },
      text,
      ...(entities === undefined ? {} : { entities }),
      reply_to_message: {
        message_id: replyMessageId,
        date: 0,
        chat: { id: fromId, type: "private", first_name: "tester" },
        from: { id: botInfo.id, is_bot: true, first_name: "stub" },
        text: "Вопрос",
        ...(replyMarkup === undefined ? {} : { reply_markup: replyMarkup }),
      },
    },
  } as Update;
}

function findData(calls: readonly RecordedCall[], prefix: string): string {
  for (const call of calls) {
    const rows = (
      call.payload as {
        reply_markup?: { inline_keyboard?: { callback_data?: string }[][] };
      }
    ).reply_markup?.inline_keyboard;
    for (const button of rows?.flat() ?? []) {
      if (button.callback_data?.startsWith(prefix) === true) {
        return button.callback_data;
      }
    }
  }
  throw new Error(`button ${prefix} not found`);
}

function lastQuestionId(calls: readonly RecordedCall[]): number {
  const index = calls.findLastIndex((call) => call.method === "sendMessage");
  return 100 + index + 1;
}

function previewMessage(
  text = body,
  entities?: readonly TestEntity[],
): Record<string, unknown> {
  return {
    text: "Подтверждение",
    reply_to_message: {
      message_id: 5,
      date: 100,
      from: { id: botInfo.id, is_bot: true, first_name: "stub" },
      text,
      ...(entities === undefined ? {} : { entities }),
    },
  };
}

function editCalls(calls: readonly RecordedCall[]): RecordedCall[] {
  return calls.filter(
    (call) =>
      call.method === "editMessageText" &&
      (call.payload as { chat_id?: number }).chat_id === communityChatId,
  );
}

async function openConfirmation(
  h: ReturnType<typeof setup>,
  answer = body,
): Promise<(text?: string) => Update> {
  return openConfirmationFor(h, h.materialToken, answer);
}

function lastEditConfirm(calls: readonly RecordedCall[]): {
  data: string;
  messageId: number;
} {
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index];
    if (call === undefined) continue;
    const rows = (
      call.payload as {
        reply_markup?: { inline_keyboard?: { callback_data?: string }[][] };
      }
    ).reply_markup?.inline_keyboard;
    for (const button of rows?.flat() ?? []) {
      if (button.callback_data?.startsWith("v1:ma:ee:") === true) {
        return { data: button.callback_data, messageId: 101 + index };
      }
    }
  }
  throw new Error("edit confirmation not found");
}

async function openConfirmationFor(
  h: ReturnType<typeof setup>,
  materialToken: string,
  answer = body,
  entities?: readonly TestEntity[],
  previewEntities = entities,
): Promise<(text?: string) => Update> {
  await h.bot.handleUpdate(
    callbackUpdate(`v1:ma:et:${h.token}:${materialToken}`),
  );
  const questionId = lastQuestionId(h.calls);
  await h.bot.handleUpdate(
    replyUpdate(answer, questionId, 42, undefined, entities),
  );
  const frame = lastEditConfirm(h.calls);
  return (text = answer) =>
    callbackUpdate(frame.data, {
      ...previewMessage(text, previewEntities),
      message_id: frame.messageId,
    });
}

function telegramError(description: string): GrammyError {
  return new GrammyError(
    `Bad Request: ${description}`,
    { ok: false, error_code: 400, description },
    "editMessageText",
    {},
  );
}

describe("meetup announcement text edit (PER-926)", () => {
  // PER-940: кнопка из «Материалов» больше не правит пост, а отвечает
  // подсказкой о переезде с возвратом «‹ Материалы».
  it("an old materials edit button points to «Управление → Анонсы»", async () => {
    const h = setup();
    await h.bot.handleUpdate(
      callbackUpdate(`v1:mm:et:${h.token}:${h.materialToken}`),
    );
    expect(editCalls(h.calls)).toHaveLength(0);
    const refusal = h.calls.findLast((call) =>
      String((call.payload as { text?: string }).text ?? "").includes(
        "переехала",
      ),
    );
    expect(refusal).toBeDefined();
    const buttons = (
      (refusal as RecordedCall).payload as {
        reply_markup?: {
          inline_keyboard: { text: string; callback_data?: string }[][];
        };
      }
    ).reply_markup?.inline_keyboard.flat();
    expect(buttons).toContainEqual({
      text: "‹ Материалы",
      callback_data: `v1:mm:list:${h.token}`,
    });
  });

  // PER-940: правка обновляет превью в записи реестра, не трогая момент
  // публикации, — список «Анонсы» показывает свежее начало. PER-958: момент
  // правки ложится в необязательное поле editedAt и в футер поста.
  it("updates the stored preview and edit moment on a confirmed edit", async () => {
    const registry = createRegistry();
    const h = setup({ registry, now: () => editNow });
    const confirm = await openConfirmation(h, "Свежий текст анонса");
    await h.bot.handleUpdate(confirm("Свежий текст анонса"));
    expect(registry.commits.at(-1)?.preview).toBe("Свежий текст анонса");
    expect(registry.commits.at(-1)?.editedAt).toBe(editNow);
    expect(registry.commits.at(-1)?.publishedAt).toBeUndefined();
  });

  it("stamps the confirmation moment in the footer and records it in the registry", async () => {
    let now = editNow;
    const registry = createRegistry();
    const h = setup({ registry, now: () => now });
    const confirm = await openConfirmation(h);
    now = Date.UTC(2026, 11, 11, 12, 45);
    await h.bot.handleUpdate(confirm());
    expect(editCalls(h.calls)[0]?.payload).toMatchObject({
      text: `${body}\n\n<i>— ${recordedSignature} · обновлено 11 декабря, 15:45</i>`,
    });
    expect(registry.commits.at(-1)?.editedAt).toBe(
      Date.UTC(2026, 11, 11, 12, 45),
    );
  });

  it("uses the recorded signature and keyboard, not the editor's name or current meetup", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    const edits = editCalls(h.calls);
    expect(edits).toHaveLength(1);
    expect(edits[0]?.payload).toMatchObject({
      chat_id: communityChatId,
      message_id: postId,
      text: `${body}\n\n${editFooter}`,
      parse_mode: "HTML",
    });
    const editPayload = edits[0]?.payload;
    expect(editPayload).toBeDefined();
    const markup = (
      editPayload as {
        reply_markup?: {
          inline_keyboard: { text: string; url?: string }[][];
        };
      }
    ).reply_markup;
    expect(markup?.inline_keyboard.flat()[0]).toEqual(recordedKeyboard);
    expect(
      h.execute.mock.calls.every(
        ([request]) =>
          request.intent !== "attach-material" &&
          request.intent !== "remove-material",
      ),
    ).toBe(true);
  });

  it("keeps the author's formatting through preview and edit", async () => {
    const h = setup();
    const text = "жирно\nцитата и ссылка";
    const entities: TestEntity[] = [
      { type: "bold", offset: 0, length: 5 },
      { type: "blockquote", offset: 6, length: 6 },
      { type: "text_link", offset: 15, length: 6, url: "https://e.org" },
    ];
    const confirm = await openConfirmationFor(
      h,
      h.materialToken,
      text,
      entities,
    );
    const html =
      '<b>жирно</b>\n<blockquote>цитата</blockquote> и <a href="https://e.org">ссылка</a>';
    const preview = h.calls.find(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { text?: string }).text === html,
    );
    expect(preview).toBeDefined();
    const previewPayload = preview?.payload as { parse_mode?: string };
    expect(previewPayload.parse_mode).toBe("HTML");
    await h.bot.handleUpdate(confirm());
    const edits = editCalls(h.calls);
    expect(edits).toHaveLength(1);
    const editPayload = edits[0]?.payload as { text?: string };
    expect(editPayload.text).toBe(`${html}\n\n${editFooter}`);
  });

  it("sends the stored body alone before the question and explains legacy posts", async () => {
    const source = {
      text: "🎲",
      entities: [
        {
          type: "custom_emoji" as const,
          offset: 0,
          length: 2,
          custom_emoji_id: "123",
        },
      ],
    };
    const h = setup({ registry: createRegistry({ source }) });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    const messages = h.calls.filter((c) => c.method === "sendMessage");
    expect(messages.at(-2)?.payload).toMatchObject({
      text: '<tg-emoji emoji-id="123">🎲</tg-emoji>',
      parse_mode: "HTML",
    });
    expect(messages.at(-1)?.payload).toMatchObject({
      text: expect.stringContaining("<b>Изменить текст</b>\n<i>"),
    });
    const old = setup();
    await old.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${old.token}:${old.materialToken}`),
    );
    expect(
      old.calls.findLast((c) => c.method === "sendMessage")?.payload,
    ).toMatchObject({ text: expect.stringContaining("не сохранён") });
  });
  it("carries custom emoji through preview and edit", async () => {
    const registry = createRegistry();
    const h = setup({ registry });
    const text = "Игры 🎲";
    const entities: TestEntity[] = [
      { type: "bold", offset: 0, length: 4 },
      {
        type: "custom_emoji",
        offset: 5,
        length: 2,
        custom_emoji_id: "5368324170671202286",
      },
    ];
    const confirm = await openConfirmationFor(
      h,
      h.materialToken,
      text,
      entities,
    );
    await h.bot.handleUpdate(confirm());
    expect(registry.commits.at(-1)?.source).toEqual({ text, entities });
    const editPayload = editCalls(h.calls)[0]?.payload as { text?: string };
    expect(editPayload.text).toBe(
      `<b>Игры</b> <tg-emoji emoji-id="5368324170671202286">🎲</tg-emoji>\n\n${editFooter}`,
    );
  });

  it("confirms an edit preview where Telegram silently dropped custom emoji", async () => {
    const h = setup({
      respond: (method, payload) => {
        if (
          method === "sendMessage" &&
          (payload as { text?: string }).text?.includes("<tg-emoji")
        ) {
          return {
            message_id: 77,
            date: 0,
            chat: { id: 42, type: "private", first_name: "tester" },
            text: "Игры 🎲",
            entities: [{ type: "bold", offset: 0, length: 4 }],
          };
        }
        return undefined;
      },
    });
    const text = "Игры 🎲";
    const entities: TestEntity[] = [
      { type: "bold", offset: 0, length: 4 },
      {
        type: "custom_emoji",
        offset: 5,
        length: 2,
        custom_emoji_id: "1",
      },
    ];
    const confirm = await openConfirmationFor(
      h,
      h.materialToken,
      text,
      entities,
      [{ type: "bold", offset: 0, length: 4 }],
    );
    await h.bot.handleUpdate(confirm());
    const edits = editCalls(h.calls);
    expect(edits).toHaveLength(1);
    const editPayload = edits[0]?.payload as { text?: string };
    expect(editPayload.text).toBe(`<b>Игры</b> 🎲\n\n${editFooter}`);
    expect(
      h.records.some(
        (record) => record.message === "material text edit confirmed",
      ),
    ).toBe(true);
  });

  it("falls back to the base emoji when Telegram refuses custom emoji on edit", async () => {
    let failed = false;
    const h = setup({
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { text?: string }).text?.includes("<tg-emoji") &&
          !failed
        ) {
          failed = true;
          return telegramError("CUSTOM_EMOJI_NOT_ALLOWED");
        }
        return undefined;
      },
    });
    const text = "Игры 🎲";
    const entities: TestEntity[] = [
      { type: "bold", offset: 0, length: 4 },
      {
        type: "custom_emoji",
        offset: 5,
        length: 2,
        custom_emoji_id: "1",
      },
    ];
    const confirm = await openConfirmationFor(
      h,
      h.materialToken,
      text,
      entities,
    );
    await h.bot.handleUpdate(confirm());
    const edits = editCalls(h.calls);
    expect(edits).toHaveLength(2);
    const firstEdit = edits[0]?.payload as { text?: string };
    const secondEdit = edits[1]?.payload as { text?: string };
    expect(firstEdit.text).toContain("<tg-emoji");
    expect(secondEdit.text).toBe(`<b>Игры</b> 🎲\n\n${editFooter}`);
    expect(
      h.records.some(
        (record) => record.message === "material text edit confirmed",
      ),
    ).toBe(true);
  });

  it("rechecks rights on confirmation so a former organizer cannot edit", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    h.execute.mockImplementation(async () => ({
      kind: "meetup-card",
      meetup: meetupOf({ organizers: [] }),
    }));
    await h.bot.handleUpdate(confirm());
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some((r) => r.message === "material text edit rejected"),
    ).toBe(true);
  });

  it("forged button without rights neither asks a question nor edits the post", async () => {
    const h = setup({ rights: ["access-hub"] });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some((r) => r.message === "material text edit rejected"),
    ).toBe(true);
  });

  it("allows editing for a cancelled meetup", async () => {
    const h = setup({ initial: meetupOf({ lifecycle: "cancelled" }) });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(editCalls(h.calls)).toHaveLength(1);
  });

  it("explains a Telegram refusal on a foreign post and keeps the material", async () => {
    const registry = createRegistry();
    const h = setup({
      registry,
      respond: (method) =>
        method === "editMessageText"
          ? telegramError("message can't be edited")
          : undefined,
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    // Подтверждённый отказ не сдвигает ревизию: материал остаётся доступным.
    expect(registry.seq).toBe(1);
    expect(
      h.records.some(
        (r) => r.message === "material text edit denied by telegram",
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("не принадлежит боту"),
      ),
    ).toBe(true);
  });

  it("gives a neutral refusal when the post was not found", async () => {
    const h = setup({
      respond: (method) =>
        method === "editMessageText"
          ? telegramError("message to edit not found")
          : undefined,
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(
      h.records.some((r) => r.message === "material text edit post not found"),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("Не удалось найти сообщение"),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("не принадлежит боту"),
      ),
    ).toBe(false);
  });

  it("stale preview cannot edit the post", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm("other"));
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some((r) => r.message === "material text edit preview stale"),
    ).toBe(true);
  });

  it("a link to a foreign chat cannot edit the post", async () => {
    const h = setup({
      initial: meetupOf({
        materials: [
          {
            id: materialId,
            title: "Чужая ссылка",
            source: { kind: "message-link", url: "https://t.me/c/999/1" },
          },
        ],
      }),
    });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some((r) => r.message === "material text edit foreign link"),
    ).toBe(true);
  });

  it("treats 'message is not modified' as success, not a retry loop", async () => {
    const h = setup({
      respond: (method) =>
        method === "editMessageText"
          ? telegramError("message is not modified")
          : undefined,
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(
      h.records.some((r) => r.message === "material text edit confirmed"),
    ).toBe(true);
  });

  it("refuses a non-text post without offering an endless retry", async () => {
    const h = setup({
      respond: (method) =>
        method === "editMessageText"
          ? telegramError("there is no text in the message to edit")
          : undefined,
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(
      h.records.some((r) => r.message === "material text edit non-text post"),
    ).toBe(true);
  });

  it("refuses an old material with no registry record", async () => {
    const h = setup({ registry: createRegistry({ mode: "missing" }) });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some(
        (r) => r.message === "material text edit unknown provenance",
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("не значится анонсом"),
      ),
    ).toBe(true);
  });

  it("refuses when the registry is unavailable", async () => {
    const h = setup({ registry: createRegistry({ mode: "unavailable" }) });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some(
        (r) => r.message === "material text edit registry unavailable",
      ),
    ).toBe(true);
  });

  it("refuses a post belonging to another meetup with another organizer", async () => {
    const h = setup({
      registry: createRegistry({
        meetupId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cf",
      }),
    });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some((r) => r.message === "material text edit meetup mismatch"),
    ).toBe(true);
  });

  it("refuses a confirmation frame from a previous process", async () => {
    const registry = createRegistry();
    const first = setup({ registry });
    const confirm = await openConfirmation(first);
    const calls = [...first.calls];
    const second = createHarness(
      {
        resolve: async () => ({
          kind: "resolved" as const,
          identityId: resolvedId,
          rights: memberRights,
          blocked: false,
        }),
      },
      { execute: first.execute },
      calls,
      noopTracing(),
      undefined,
      undefined,
      {
        communityChat: {
          chatId: communityChatId,
          registerCommands: async () => {},
          gate: async (_ctx, next) => next(),
        },
        announcementPostsRegistry: registry,
      },
    );
    await second.bot.handleUpdate(confirm());
    expect(editCalls(calls)).toHaveLength(0);
    expect(
      second.records.some(
        (r) => r.message === "material text edit preview conflict",
      ),
    ).toBe(true);
  });

  it("measures the length against the recorded signature, not the editor", async () => {
    const longSignature = "А".repeat(5000);
    const h = setup({ registry: createRegistry({ signature: longSignature }) });
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate("ok", questionId));
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("Ввести заново"),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("v1:ma:ee:"),
      ),
    ).toBe(false);
  });

  it("refuses a replayed confirmation after the post was already edited", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(editCalls(h.calls)).toHaveLength(1);
    await h.bot.handleUpdate(confirm());
    expect(editCalls(h.calls)).toHaveLength(1);
    expect(
      h.records.some(
        (r) => r.message === "material text edit preview conflict",
      ),
    ).toBe(true);
  });

  it("refuses a confirmation when the meetup version changed after preview", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    h.execute.mockImplementation(async () => ({
      kind: "meetup-card",
      meetup: meetupOf({ version: 2 }),
    }));
    await h.bot.handleUpdate(confirm());
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.records.some(
        (r) => r.message === "material text edit preview conflict",
      ),
    ).toBe(true);
  });

  it("No shows an outcome with retry for the same material", async () => {
    const h = setup();
    await openConfirmation(h);
    const decline = `v1:ma:nc:${h.token}:${h.materialToken}`;
    await h.bot.handleUpdate(callbackUpdate(decline));
    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("Текст поста не изменён"),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          `v1:ma:et:${h.token}:${h.materialToken}`,
        ),
      ),
    ).toBe(true);
    expect(
      h.records.some((r) => r.message === "material text edit declined"),
    ).toBe(true);
  });

  it("shows the meetup title safely in the confirmation frame", async () => {
    const h = setup({
      initial: meetupOf({ title: '<b>Злость</b> & "кавычки"' }),
    });
    await openConfirmation(h);
    const frame = h.calls.findLast(
      (call) =>
        call.method === "sendMessage" &&
        JSON.stringify(call.payload).includes("v1:ma:ee:"),
    );
    const framePayload = frame?.payload;
    expect(framePayload).toBeDefined();
    const text = String((framePayload as { text?: string }).text ?? "");
    expect(text).toContain("&lt;b&gt;Злость&lt;/b&gt;");
    expect(text).not.toContain("<b>Злость</b>");
  });

  it("retries from a different organizer with its own identity and id", async () => {
    const otherId = 99;
    const otherIdentity = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce";
    const registry = createRegistry();
    let identity = resolvedId;
    let current = meetupOf();
    const execute = vi.fn(
      async (_request: ExecuteRequest): Promise<ExecuteResult> => ({
        kind: "meetup-card",
        meetup: current,
      }),
    );
    const h = createHarness(
      {
        resolve: async () => ({
          kind: "resolved" as const,
          identityId: identity,
          rights: memberRights,
          blocked: false,
        }),
      },
      { execute },
      [],
      noopTracing(),
      undefined,
      undefined,
      {
        communityChat: {
          chatId: communityChatId,
          registerCommands: async () => {},
          gate: async (_ctx, next) => next(),
        },
        announcementPostsRegistry: registry,
      },
    );
    // Первая личность применяет правку; запись происхождения уже в реестре.
    await h.bot.handleUpdate(
      callbackUpdate(
        `v1:ma:et:${uuidToToken(current.id)}:${uuidToToken(materialId)}`,
      ),
    );
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate(body, questionId));
    const data = findData(h.calls, "v1:ma:ee:");
    const index = h.calls.findLastIndex((call) =>
      JSON.stringify(call.payload).includes("v1:ma:ee:"),
    );
    const messageId = 101 + index;
    await h.bot.handleUpdate(
      callbackUpdate(data, { ...previewMessage(), message_id: messageId }),
    );

    // Второй организатор со своим Identity и Telegram id повторяет то же
    // подтверждение: происхождение читается один раз и не перезаписывается.
    identity = otherIdentity;
    current = meetupOf({ organizers: [otherIdentity] });
    const readsBefore = registry.reads;
    const writesBefore = registry.writes;
    await h.bot.handleUpdate(
      callbackUpdate(
        data,
        { ...previewMessage(), message_id: messageId },
        otherId,
      ),
    );
    // Ровно одно чтение происхождения и ни одного повторного remember.
    expect(registry.reads - readsBefore).toBe(1);
    expect(registry.writes - writesBefore).toBe(0);
    expect(editCalls(h.calls)).toHaveLength(1);
  });

  function retryFrameId(calls: readonly RecordedCall[]): number {
    const index = calls.findLastIndex((call) =>
      JSON.stringify(call.payload).includes("v1:ma:rt"),
    );
    return 101 + index;
  }

  function pressRetry(h: ReturnType<typeof setup>, fromId = 42): Promise<void> {
    const id = retryFrameId(h.calls);
    return h.bot.handleUpdate(
      callbackUpdate(
        "v1:ma:rt",
        { ...previewMessage(), message_id: id },
        fromId,
      ),
    );
  }

  it("applies the same text on an explicit retry after a timeout", async () => {
    const registry = createRegistry();
    let failed = false;
    const h = setup({
      registry,
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { chat_id?: number }).chat_id === communityChatId &&
          !failed
        ) {
          failed = true;
          throw new Error("timeout");
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(
      h.records.some((r) => r.message === "material text edit outcome unknown"),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          "Результат правки не подтверждён",
        ),
      ),
    ).toBe(true);

    await pressRetry(h);
    expect(
      h.records.some((r) => r.message === "material text edit confirmed"),
    ).toBe(true);
    expect(registry.seq).toBe(2);
    expect(registry.commits.at(-1)?.editedAt).toBe(editNow);
    // Повтор несёт тот же футер с тем же моментом правки.
    expect(
      editCalls(h.calls).every(
        (call) =>
          (call.payload as { text?: string }).text ===
          `${body}\n\n${editFooter}`,
      ),
    ).toBe(true);
  });

  it("keeps the first attempt's footer on retry across New Year and retires the original confirmation", async () => {
    let now = Date.UTC(2026, 11, 31, 20, 59);
    let today = { year: 2026, month: 12, day: 31 };
    let failed = false;
    const registry = createRegistry();
    const h = setup({
      registry,
      now: () => now,
      today: () => today,
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { chat_id?: number }).chat_id === communityChatId &&
          !failed
        ) {
          failed = true;
          throw new Error("timeout");
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    const original = confirm();
    await h.bot.handleUpdate(original);
    const firstText = editCalls(h.calls)[0]?.payload as { text?: string };
    expect(firstText.text).toContain(
      `<i>— ${recordedSignature} · обновлено 31 декабря, 23:59</i>`,
    );

    now = Date.UTC(2026, 11, 31, 21, 1);
    today = { year: 2027, month: 1, day: 1 };
    await h.bot.handleUpdate(original);
    expect(editCalls(h.calls)).toHaveLength(1);
    await pressRetry(h);
    expect(editCalls(h.calls)).toHaveLength(2);
    const retryText = editCalls(h.calls)[1]?.payload as { text?: string };
    expect(retryText.text).toBe(firstText.text);
    expect(registry.commits.at(-1)?.editedAt).toBe(
      Date.UTC(2026, 11, 31, 20, 59),
    );
  });

  it("treats not modified on retry as a confirmed success", async () => {
    let calls = 0;
    const h = setup({
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          calls += 1;
          // Первый вызов теряется и создаёт кадр повтора; второй получает
          // Telegram подтверждает, что нужный текст уже применён.
          throw calls === 1
            ? new Error("timeout")
            : telegramError("message is not modified");
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    expect(
      h.records.some((r) => r.message === "material text edit outcome unknown"),
    ).toBe(true);
    await pressRetry(h);
    expect(calls).toBe(2);
    expect(
      h.records.some((r) => r.message === "material text edit confirmed"),
    ).toBe(true);
  });

  it("keeps the retry available after a second timeout", async () => {
    const h = setup({
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          throw new Error("timeout again");
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    await pressRetry(h);
    expect(
      h.records.some(
        (r) => r.message === "material text edit retry outcome unknown",
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) => JSON.stringify(call.payload).includes("v1:ma:rt")),
    ).toBe(true);
  });

  it("rejects a retry after a newer confirmed revision", async () => {
    const registry = createRegistry();
    const h = setup({
      registry,
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          throw new Error("timeout");
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    registry.bump();
    await pressRetry(h);
    expect(
      h.records.some(
        (r) => r.message === "material text edit retry superseded",
      ),
    ).toBe(true);
    expect(
      h.records.some((r) => r.message === "material text edit confirmed"),
    ).toBe(false);
  });

  it("serializes one post while another post can still be edited", async () => {
    let entered!: () => void;
    const firstReachedTelegram = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let editCallsCount = 0;
    const h = setup({
      registry: createRegistry({ messageIds: [postId, otherPostId] }),
      initial: meetupOf({
        materials: [
          {
            id: materialId,
            title: "Анонс",
            source: {
              kind: "message-link",
              url: `https://t.me/c/1234567890/${postId}`,
            },
          },
          {
            id: otherMaterialId,
            title: "Другой анонс",
            source: {
              kind: "message-link",
              url: `https://t.me/c/1234567890/${otherPostId}`,
            },
          },
        ],
      }),
      respond: (method, payload) => {
        if (
          method === "editMessageText" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          editCallsCount += 1;
          if (editCallsCount === 1) {
            entered();
            return gate;
          }
        }
        return undefined;
      },
    });
    const firstPress = await openConfirmationFor(h, h.materialToken);
    const secondPress = await openConfirmationFor(
      h,
      h.materialToken,
      "Второй текст",
    );
    const otherPress = await openConfirmationFor(
      h,
      uuidToToken(otherMaterialId),
      "Текст другого поста",
    );

    const firstPending = h.bot.handleUpdate(firstPress());
    // Барьер: первая правка дошла до Telegram и всё ещё ждёт ответа.
    await firstReachedTelegram;
    const secondPending = h.bot.handleUpdate(secondPress());
    const otherPending = h.bot.handleUpdate(otherPress());
    // Вторая правка того же поста ждёт очереди; другой пост уже обновился.
    await vi.waitFor(() => expect(editCallsCount).toBe(2));
    // Пока первый пост ждёт, обновился именно другой пост.
    expect(
      editCalls(h.calls).some(
        (call) =>
          (call.payload as { message_id?: number }).message_id === otherPostId,
      ),
    ).toBe(true);

    release();
    await Promise.all([firstPending, secondPending, otherPending]);
    expect(editCallsCount).toBe(2);
    expect(
      editCalls(h.calls).some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Второй текст",
        ),
      ),
    ).toBe(false);
    expect(
      h.records.some((r) => r.message === "material text edit confirmed"),
    ).toBe(true);
    expect(
      h.records.some(
        (r) => r.message === "material text edit preview conflict",
      ),
    ).toBe(true);
    expect(
      editCalls(h.calls).some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(body),
      ),
    ).toBe(true);
  });

  it("refuses a double press of the same confirmation", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(confirm());
    await h.bot.handleUpdate(confirm());
    expect(
      h.records.filter((r) => r.message === "material text edit confirmed"),
    ).toHaveLength(1);
    expect(
      h.records.some(
        (r) => r.message === "material text edit preview conflict",
      ),
    ).toBe(true);
  });

  function lastCallForChat(
    calls: readonly RecordedCall[],
    chatId: number,
  ): RecordedCall {
    const found = calls.findLast(
      (call) =>
        (call.method === "sendMessage" || call.method === "editMessageText") &&
        (call.payload as { chat_id?: number }).chat_id === chatId,
    );
    if (found === undefined) {
      throw new Error(`no message call for chat ${chatId}`);
    }
    return found;
  }

  function buttonsOf(call: RecordedCall): {
    text: string;
    url?: string;
    callback_data?: string;
  }[] {
    const rows = (
      call.payload as {
        reply_markup?: {
          inline_keyboard?: {
            text: string;
            url?: string;
            callback_data?: string;
          }[][];
        };
      }
    ).reply_markup?.inline_keyboard;
    return rows?.flat() ?? [];
  }

  it("rejects a text answer when another organizer edited the post after entry", async () => {
    const orgA = 42;
    const orgB = 99;
    const registry = createRegistry();
    const h = setup({ registry });

    // А и Б оба открывают редактор на V1 (seq = 1).
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgA),
    );
    const questionA = lastQuestionId(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgB),
    );
    const questionB = lastQuestionId(h.calls);

    // А вводит V2 и подтверждает — пост обновляется до V2 (seq = 2).
    await h.bot.handleUpdate(replyUpdate("Версия V2", questionA, orgA));
    const confirmA = lastEditConfirm(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmA.data,
        { ...previewMessage("Версия V2"), message_id: confirmA.messageId },
        orgA,
      ),
    );
    expect(editCalls(h.calls)).toHaveLength(1);
    expect(registry.seq).toBe(2);

    // Б вводит V3 позже — отказ до предпросмотра, пост остаётся V2.
    const callsBeforeB = h.calls.length;
    await h.bot.handleUpdate(replyUpdate("Версия V3", questionB, orgB));

    const callsForB = h.calls.slice(callsBeforeB);
    expect(editCalls(h.calls)).toHaveLength(1);
    expect(
      String(
        (editCalls(h.calls)[0]?.payload as { text?: string } | undefined)
          ?.text ?? "",
      ),
    ).toContain("Версия V2");
    expect(
      callsForB.some((call) =>
        JSON.stringify(call.payload).includes("v1:ma:ee:"),
      ),
    ).toBe(false);
    expect(
      h.records.some(
        (r) => r.message === "material text edit session conflict",
      ),
    ).toBe(true);
    const refusal = lastCallForChat(callsForB, orgB);
    expect(String((refusal.payload as { text?: string }).text ?? "")).toContain(
      "Пост или сходка изменились",
    );
    const buttons = buttonsOf(refusal);
    expect(buttons).toContainEqual({ text: "Открыть пост", url: postLink });
    expect(buttons).toContainEqual({
      text: "Изменить текст заново",
      callback_data: `v1:ma:et:${h.token}:${h.materialToken}`,
    });
    expect(buttons.some((b) => b.callback_data === `v1:ma:an:${h.token}`)).toBe(
      true,
    );
  });

  it("rejects an already prepared preview when another organizer edited the post first", async () => {
    const orgA = 42;
    const orgB = 99;
    const registry = createRegistry();
    const h = setup({ registry });

    // А и Б оба открывают V1 и оба успевают получить предпросмотр.
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgA),
    );
    const questionA = lastQuestionId(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgB),
    );
    const questionB = lastQuestionId(h.calls);

    await h.bot.handleUpdate(replyUpdate("Версия V2", questionA, orgA));
    const confirmA = lastEditConfirm(h.calls);
    await h.bot.handleUpdate(replyUpdate("Версия V3", questionB, orgB));
    const confirmB = lastEditConfirm(h.calls);

    // А подтверждает V2 первым.
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmA.data,
        { ...previewMessage("Версия V2"), message_id: confirmA.messageId },
        orgA,
      ),
    );
    expect(editCalls(h.calls)).toHaveLength(1);

    // Старый готовый предпросмотр Б отклоняется, пост остаётся V2.
    const callsBeforeB = h.calls.length;
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmB.data,
        { ...previewMessage("Версия V3"), message_id: confirmB.messageId },
        orgB,
      ),
    );

    expect(editCalls(h.calls)).toHaveLength(1);
    expect(
      h.records.some(
        (r) => r.message === "material text edit preview conflict",
      ),
    ).toBe(true);
    const refusal = lastCallForChat(h.calls.slice(callsBeforeB), orgB);
    const buttons = buttonsOf(refusal);
    expect(buttons).toContainEqual({ text: "Открыть пост", url: postLink });
    expect(buttons).toContainEqual({
      text: "Изменить текст заново",
      callback_data: `v1:ma:et:${h.token}:${h.materialToken}`,
    });
  });

  it("allows editing V2 after re-entering the editor on a fresh revision", async () => {
    const orgA = 42;
    const orgB = 99;
    const registry = createRegistry();
    const h = setup({ registry });

    // А переводит пост из V1 в V2.
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgA),
    );
    const questionA = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate("Версия V2", questionA, orgA));
    const confirmA = lastEditConfirm(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmA.data,
        { ...previewMessage("Версия V2"), message_id: confirmA.messageId },
        orgA,
      ),
    );
    expect(registry.seq).toBe(2);

    // Новый вход Б открывает V2 (seq = 2) и успешно сохраняет V4.
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgB),
    );
    const questionB = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate("Версия V4", questionB, orgB));
    const confirmB = lastEditConfirm(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmB.data,
        { ...previewMessage("Версия V4"), message_id: confirmB.messageId },
        orgB,
      ),
    );

    const edits = editCalls(h.calls);
    expect(edits).toHaveLength(2);
    expect(
      String((edits[1]?.payload as { text?: string } | undefined)?.text ?? ""),
    ).toContain("Версия V4");
    expect(registry.seq).toBe(3);
  });

  it("allows editing another post concurrently while one post changes", async () => {
    const orgA = 42;
    const orgB = 99;
    const orgC = 105;
    const registry = createRegistry({ messageIds: [postId, otherPostId] });
    const h = setup({
      registry,
      initial: meetupOf({
        materials: [
          {
            id: materialId,
            title: "Анонс 1",
            source: { kind: "message-link", url: postLink },
          },
          {
            id: otherMaterialId,
            title: "Анонс 2",
            source: {
              kind: "message-link",
              url: `https://t.me/c/1234567890/${otherPostId}`,
            },
          },
        ],
      }),
    });
    const otherToken = uuidToToken(otherMaterialId);

    // А и Б открывают пост 1, В открывает пост 2.
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgA),
    );
    const questionA = lastQuestionId(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`, {}, orgB),
    );
    const questionB = lastQuestionId(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${otherToken}`, {}, orgC),
    );
    const questionC = lastQuestionId(h.calls);

    // А меняет пост 1 на V2.
    await h.bot.handleUpdate(replyUpdate("Пост 1 V2", questionA, orgA));
    const confirmA = lastEditConfirm(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmA.data,
        { ...previewMessage("Пост 1 V2"), message_id: confirmA.messageId },
        orgA,
      ),
    );

    // В спокойно правит пост 2.
    await h.bot.handleUpdate(replyUpdate("Пост 2 V2", questionC, orgC));
    const confirmC = lastEditConfirm(h.calls);
    await h.bot.handleUpdate(
      callbackUpdate(
        confirmC.data,
        { ...previewMessage("Пост 2 V2"), message_id: confirmC.messageId },
        orgC,
      ),
    );

    // Б по посту 1 всё равно получает отказ.
    await h.bot.handleUpdate(replyUpdate("Пост 1 V3", questionB, orgB));

    const edits = editCalls(h.calls);
    expect(edits).toHaveLength(2);
    expect(
      edits.some(
        (call) =>
          (call.payload as { message_id?: number }).message_id ===
            otherPostId &&
          String((call.payload as { text?: string }).text ?? "").includes(
            "Пост 2 V2",
          ),
      ),
    ).toBe(true);
    expect(
      edits.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Пост 1 V3",
        ),
      ),
    ).toBe(false);
    expect(
      h.records.some(
        (r) => r.message === "material text edit session conflict",
      ),
    ).toBe(true);
  });

  it("refuses a text answer after process restart instead of bypassing the revision check", async () => {
    const registry = createRegistry();
    const first = setup({ registry });
    await first.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${first.token}:${first.materialToken}`),
    );
    const questionId = lastQuestionId(first.calls);
    const questionCall = first.calls.findLast(
      (call) => call.method === "sendMessage",
    );
    const cancelRow = (
      questionCall?.payload as
        | {
            reply_markup?: {
              inline_keyboard?: { text: string; callback_data: string }[][];
            };
          }
        | undefined
    )?.reply_markup?.inline_keyboard;
    expect(cancelRow).toBeDefined();

    // Пост изменился, а процесс перезапустился.
    registry.bump();
    const calls: RecordedCall[] = [];
    const second = createHarness(
      {
        resolve: async () => ({
          kind: "resolved" as const,
          identityId: resolvedId,
          rights: memberRights,
          blocked: false,
        }),
      },
      { execute: first.execute },
      calls,
      noopTracing(),
      undefined,
      undefined,
      {
        communityChat: {
          chatId: communityChatId,
          registerCommands: async () => {},
          gate: async (_ctx, next) => next(),
        },
        announcementPostsRegistry: registry,
      },
    );

    await second.bot.handleUpdate(
      replyUpdate("Текст после рестарта", questionId, 42, {
        inline_keyboard: cancelRow ?? [],
      }),
    );

    expect(editCalls(calls)).toHaveLength(0);
    expect(
      calls.some((call) => JSON.stringify(call.payload).includes("v1:ma:ee:")),
    ).toBe(false);
    expect(
      second.records.some((r) => r.message === "stale form answer handled"),
    ).toBe(true);
    const refusal = lastCallForChat(calls, 42);
    expect(buttonsOf(refusal)).toContainEqual({
      text: "Изменить текст заново",
      callback_data: `v1:ma:et:${first.token}:${first.materialToken}`,
    });
  });

  it("rejects a text answer when the meetup version changed after entry", async () => {
    const h = setup();
    await h.bot.handleUpdate(
      callbackUpdate(`v1:ma:et:${h.token}:${h.materialToken}`),
    );
    const questionId = lastQuestionId(h.calls);
    h.execute.mockImplementation(async () => ({
      kind: "meetup-card",
      meetup: meetupOf({ version: 2 }),
    }));

    await h.bot.handleUpdate(replyUpdate("Новый текст", questionId));

    expect(editCalls(h.calls)).toHaveLength(0);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("v1:ma:ee:"),
      ),
    ).toBe(false);
    expect(
      h.records.some(
        (r) => r.message === "material text edit session conflict",
      ),
    ).toBe(true);
  });
});
