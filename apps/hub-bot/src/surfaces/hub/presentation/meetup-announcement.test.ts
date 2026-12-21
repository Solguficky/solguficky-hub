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
import type { AnnouncementPostRecord } from "./announcement-posts-kv.js";
import type { CommunityChat } from "./community-chat.js";
import { announcementMaterialId } from "./meetup-announcement.js";
import { uuidToToken } from "./meetup-deep-link.js";
import {
  announceMeetupData,
  announcementLinkData,
  announcementResendConfirmData,
  announcementResendData,
  newAnnouncementData,
} from "./parse-callback.js";

// Анонс сходки (PER-925): сценарии на харнесс без Telegram. Проверяют вход по
// кругу прав и состоянию сходки, пост с подписью и кнопкой, материал
// `message-link`, защиту от повтора и сведение после сбоя между шагами.

const resolvedId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd";
const communityChatId = -1001234567890;
const memberRights: readonly AccessRight[] = [
  "access-hub",
  "place-bids",
  "organize-meetups",
];
const body = "Сходка в пятницу!";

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
    materials: [],
    ...overrides,
  };
}

type SetupOptions = {
  rights?: readonly AccessRight[];
  withChat?: boolean;
  chatId?: number;
  initial?: MeetupSnapshot;
  failAttach?: boolean | "once";
  respond?: (method: string, payload: unknown) => unknown;
  registryUnavailable?: boolean;
  registryReadMissing?: boolean;
  registryReadUnavailable?: boolean;
  registryForceExists?: boolean;
  identityRef?: { id: string };
  /** Готовые записи реестра: список «Анонсы» читает их как опубликованные. */
  records?: readonly AnnouncementPostRecord[];
  now?: () => number;
  today?: () => { year: number; month: number; day: number };
  communityTimeZone?: string;
};

function setup(options: SetupOptions = {}) {
  const rights = options.rights ?? memberRights;
  const provenance: AnnouncementPostRecord[] = [...(options.records ?? [])];
  let meetup = options.initial ?? meetupOf();
  let viewFails = false;
  const attached: string[] = [];
  const attachRequests: ExecuteRequest[] = [];
  const execute = vi.fn(
    async (request: ExecuteRequest): Promise<ExecuteResult> => {
      if (request.intent === "view-meetup") {
        return viewFails
          ? { kind: "dependency-rejected", reason: "unavailable" }
          : { kind: "meetup-card", meetup };
      }
      if (request.intent === "attach-material") {
        attachRequests.push(request);
        if (
          options.failAttach === true ||
          (options.failAttach === "once" && attachRequests.length === 1)
        ) {
          return { kind: "dependency-rejected", reason: "unavailable" };
        }
        attached.push(request.material.id);
        meetup = {
          ...meetup,
          materials: [...meetup.materials, request.material],
        };
        return { kind: "material-attached", meetup };
      }
      return { kind: "meetup-not-found" };
    },
  );
  const chat: CommunityChat = {
    chatId: options.chatId ?? communityChatId,
    registerCommands: async () => {},
    gate: async (_ctx, next) => next(),
  };
  const harness = createHarness(
    {
      resolve: async () => ({
        kind: "resolved" as const,
        identityId: options.identityRef?.id ?? resolvedId,
        rights,
        blocked: false,
      }),
    },
    { execute },
    [],
    noopTracing(),
    undefined,
    options.today,
    {
      ...(options.withChat === false ? {} : { communityChat: chat }),
      ...(options.now === undefined ? {} : { now: options.now }),
      ...(options.communityTimeZone === undefined
        ? {}
        : { communityTimeZone: options.communityTimeZone }),
      announcementPostsRegistry: {
        async remember(record) {
          if (options.registryUnavailable === true) {
            return { kind: "unavailable", cause: "kv down" };
          }
          if (options.registryForceExists === true) {
            provenance.push(record);
            return { kind: "exists" };
          }
          if (provenance.length > 0) return { kind: "exists" };
          provenance.push(record);
          return { kind: "stored" };
        },
        async read(chatId, messageId) {
          if (options.registryReadUnavailable === true) {
            return { kind: "unavailable", cause: "kv down" };
          }
          if (options.registryReadMissing === true) return { kind: "missing" };
          const record = provenance.find(
            (each) => each.chatId === chatId && each.messageId === messageId,
          );
          return record === undefined
            ? { kind: "missing" }
            : { kind: "found", record, seq: 1 };
        },
        async commitEdit() {
          return true;
        },
        async close() {},
      },
      ...(options.respond === undefined ? {} : { respond: options.respond }),
    },
  );
  return {
    ...harness,
    attached,
    attachRequests,
    provenance,
    meetup: () => meetup,
    setVersion: (version: number) => {
      meetup = { ...meetup, version };
    },
    setViewFails: (fails: boolean) => {
      viewFails = fails;
    },
    token: uuidToToken(meetup.id),
  };
}

function callbackUpdate(
  data: string,
  message: Record<string, unknown> = {},
): Update {
  return {
    update_id: 2,
    callback_query: {
      id: "callback-1",
      chat_instance: "chat-1",
      from: { id: 42, is_bot: false, first_name: "tester" },
      data,
      message: {
        message_id: 9,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        ...message,
      },
    },
  } as Update;
}

function callbackUpdateAs(
  data: string,
  firstName: string,
  message: Record<string, unknown> = {},
  fromId = 42,
): Update {
  const update = callbackUpdate(data, message) as {
    callback_query: { from: { first_name: string; id: number } };
  };
  update.callback_query.from.first_name = firstName;
  update.callback_query.from.id = fromId;
  return update as Update;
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
  entities?: readonly TestEntity[],
): Update {
  return {
    update_id: 3,
    message: {
      message_id: 10,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: { id: 42, is_bot: false, first_name: "Организатор" },
      text,
      ...(entities === undefined ? {} : { entities }),
      reply_to_message: {
        message_id: replyMessageId,
        date: 0,
        chat: { id: 42, type: "private", first_name: "tester" },
        from: { id: botInfo.id, is_bot: true, first_name: "stub" },
        text: "Текст анонса",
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

function findLastData(
  calls: readonly RecordedCall[],
  prefix: string,
): { data: string; messageId: number } | undefined {
  for (let index = calls.length - 1; index >= 0; index -= 1) {
    const call = calls[index] as RecordedCall;
    const payload = call.payload as {
      reply_markup?: { inline_keyboard?: { callback_data?: string }[][] };
    };
    const rows = payload.reply_markup?.inline_keyboard;
    for (const button of rows?.flat() ?? []) {
      if (button.callback_data?.startsWith(prefix) === true) {
        // Харнесс отвечает на sendMessage номером 100 + номер вызова.
        return { data: button.callback_data, messageId: 101 + index };
      }
    }
  }
  return undefined;
}

function findCancelWithKey(calls: readonly RecordedCall[]): string {
  for (const call of calls) {
    const rows = (
      call.payload as {
        reply_markup?: { inline_keyboard?: { callback_data?: string }[][] };
      }
    ).reply_markup?.inline_keyboard;
    for (const button of rows?.flat() ?? []) {
      const data = button.callback_data;
      if (
        data?.startsWith("v1:ma:no:") === true &&
        data.split(":").length === 5
      ) {
        return data;
      }
    }
  }
  throw new Error("cancel with key not found");
}

function lastQuestionId(calls: readonly RecordedCall[]): number {
  const index = calls.findLastIndex((call) => call.method === "sendMessage");
  return 100 + index + 1;
}

function wellFormed(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      index += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

async function startNewAnnouncement(harness: ReturnType<typeof setup>) {
  await harness.bot.handleUpdate(
    callbackUpdate(announceMeetupData(harness.token)),
  );
  await harness.bot.handleUpdate(
    callbackUpdate(newAnnouncementData(harness.token)),
  );
}

async function openConfirmation(harness: ReturnType<typeof setup>) {
  await startNewAnnouncement(harness);
  const questionId = lastQuestionId(harness.calls);
  await harness.bot.handleUpdate(replyUpdate(body, questionId));
  return findData(harness.calls, "v1:ma:cf:");
}

function customEmojiRefusal(): GrammyError {
  return new GrammyError(
    "Bad Request: CUSTOM_EMOJI_NOT_ALLOWED",
    {
      ok: false,
      error_code: 400,
      description: "CUSTOM_EMOJI_NOT_ALLOWED",
    },
    "sendMessage",
    {},
  );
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

describe("анонс сходки в чате сообщества", () => {
  // PER-937: вход «Анонсы» живёт в «Управлении» сходкой, а не на карточке, и
  // у отменённой сходки он остаётся честным ответом «новый недоступен».
  const hasEntry = (calls: readonly RecordedCall[]): boolean =>
    calls.some((call) => JSON.stringify(call.payload).includes("v1:ma:an:"));
  const entryOnManagement = async (
    h: ReturnType<typeof setup>,
  ): Promise<boolean> => {
    await h.bot.handleUpdate(callbackUpdate(`v1:manage:open:${h.token}`));
    return hasEntry(h.calls);
  };

  it("вход в «Управлении» есть только у того, кто ведёт сходку, и только у опубликованной или отменённой", async () => {
    expect(await entryOnManagement(setup())).toBe(true);
    expect(
      await entryOnManagement(
        setup({ initial: meetupOf({ lifecycle: "cancelled" }) }),
      ),
    ).toBe(true);
    expect(
      await entryOnManagement(
        setup({ initial: meetupOf({ visibility: "hidden" }) }),
      ),
    ).toBe(false);
    expect(await entryOnManagement(setup({ withChat: false }))).toBe(false);
    expect(await entryOnManagement(setup({ rights: [] }))).toBe(false);

    // Карточка кнопку больше не несёт — её ряд освободился под четыре ряда.
    const card = setup();
    await card.bot.handleUpdate(callbackUpdate(`v1:view:${card.token}`));
    expect(hasEntry(card.calls)).toBe(false);
  });

  const firstMaterialId = "0199c0de-0000-7000-8000-0000000000a1";
  const secondMaterialId = "0199c0de-0000-7000-8000-0000000000a2";
  const firstPostId = 41;
  const secondPostId = 42;
  const firstPostUrl = `https://t.me/c/1234567890/${firstPostId}`;
  const secondPostUrl = `https://t.me/c/1234567890/${secondPostId}`;

  const twoPosts = (overrides: Partial<MeetupSnapshot> = {}): MeetupSnapshot =>
    meetupOf({
      materials: [
        {
          id: firstMaterialId,
          title: "Анонс 1",
          source: { kind: "message-link", url: firstPostUrl },
        },
        {
          id: secondMaterialId,
          title: "Анонс 2",
          source: { kind: "message-link", url: secondPostUrl },
        },
      ],
      ...overrides,
    });

  const recordOf = (
    messageId: number,
    extra: Partial<AnnouncementPostRecord> = {},
  ): AnnouncementPostRecord => ({
    chatId: communityChatId,
    messageId,
    meetupId: meetupOf().id,
    signature: "Анна",
    keyboard: {
      text: "Открыть сходку",
      url: "https://t.me/test_bot?start=m_1",
    },
    ...extra,
  });

  const today = () => ({ year: 2026, month: 12, day: 9 });

  function screenButtons(call: RecordedCall): {
    text: string;
    callback_data?: string;
    url?: string;
  }[] {
    return (
      (
        call.payload as {
          reply_markup?: {
            inline_keyboard: {
              text: string;
              callback_data?: string;
              url?: string;
            }[][];
          };
        }
      ).reply_markup?.inline_keyboard.flat() ?? []
    );
  }

  function lastScreenWith(calls: readonly RecordedCall[], needle: string) {
    const call = calls.findLast((candidate) =>
      String((candidate.payload as { text?: string }).text ?? "").includes(
        needle,
      ),
    );
    expect(call).toBeDefined();
    return call as RecordedCall;
  }

  it("перечисляет два анонса по дате и превью и открывает выбранный пост", async () => {
    const h = setup({
      initial: twoPosts(),
      today,
      now: () => Date.UTC(2026, 11, 9, 15),
      records: [
        recordOf(firstPostId, {
          publishedAt: Date.UTC(2026, 11, 8, 12),
          preview: "Первый анонс",
        }),
        recordOf(secondPostId, {
          publishedAt: Date.UTC(2026, 11, 9, 12),
          preview: "Второй анонс",
        }),
      ],
    });
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));

    const list = lastScreenWith(h.calls, "Выбери анонс");
    const listButtons = screenButtons(list);
    expect(listButtons.map((button) => button.text)).toContain(
      "8 декабря · «Первый анонс»",
    );
    expect(listButtons.map((button) => button.text)).toContain(
      "9 декабря · «Второй анонс»",
    );
    // Дублирующего списка в теле нет: только короткая подсказка (PER-958).
    const listText = String((list.payload as { text?: string }).text ?? "");
    expect(listText).not.toContain("Первый анонс");
    expect(listText).not.toContain("Второй анонс");
    expect(listButtons.some((button) => button.text === "Новый анонс")).toBe(
      true,
    );

    const first = listButtons.find(
      (button) => button.text === "8 декабря · «Первый анонс»",
    );
    expect(first?.callback_data).toBe(
      `v1:ma:it:${h.token}:${uuidToToken(firstMaterialId)}`,
    );
    await h.bot.handleUpdate(callbackUpdate(first?.callback_data ?? ""));

    const item = lastScreenWith(h.calls, "Пост в чате сообщества от 8 декабря");
    const itemButtons = screenButtons(item);
    expect(itemButtons).toContainEqual({
      text: "Открыть в чате",
      url: firstPostUrl,
    });
    expect(itemButtons).toContainEqual({
      text: "Изменить текст",
      callback_data: `v1:ma:et:${h.token}:${uuidToToken(firstMaterialId)}`,
    });
    expect(itemButtons).toContainEqual({
      text: "‹ Анонсы",
      callback_data: `v1:ma:an:${h.token}`,
    });
  });

  it("старая запись без даты и превью показывается фолбэком «Анонс #N»", async () => {
    const h = setup({
      initial: twoPosts(),
      today,
      records: [recordOf(firstPostId)],
    });
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));

    const list = lastScreenWith(h.calls, "Выбери анонс");
    const labels = screenButtons(list).map((button) => button.text);
    expect(labels).toContain("Анонс #1");
    // Второй материал без записи реестра в список не попадает.
    expect(labels.filter((label) => label.startsWith("Анонс"))).toHaveLength(1);
  });

  it("не дублирует один пост в списке, если его ссылка прикреплена дважды", async () => {
    const h = setup({
      initial: meetupOf({
        materials: [
          {
            id: firstMaterialId,
            title: "Анонс 1",
            source: { kind: "message-link", url: firstPostUrl },
          },
          {
            id: secondMaterialId,
            title: "Дубль ссылки",
            source: { kind: "message-link", url: firstPostUrl },
          },
        ],
      }),
      today,
      records: [
        recordOf(firstPostId, {
          publishedAt: Date.UTC(2026, 11, 8, 12),
          preview: "Первый анонс",
        }),
      ],
    });
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));

    const list = lastScreenWith(h.calls, "Выбери анонс");
    const items = screenButtons(list).filter((button) =>
      button.callback_data?.startsWith("v1:ma:it:"),
    );
    expect(items).toHaveLength(1);
    expect(items[0]?.text).toBe("8 декабря · «Первый анонс»");
  });

  it("добавляет время в кнопку, только если в один день больше одного анонса", async () => {
    const h = setup({
      initial: twoPosts(),
      today,
      communityTimeZone: "Europe/Moscow",
      records: [
        recordOf(firstPostId, {
          publishedAt: Date.UTC(2026, 11, 8, 10),
          preview: "Первый анонс",
        }),
        recordOf(secondPostId, {
          publishedAt: Date.UTC(2026, 11, 8, 15),
          preview: "Второй анонс",
        }),
      ],
    });
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));

    const list = lastScreenWith(h.calls, "Выбери анонс");
    const labels = screenButtons(list).map((button) => button.text);
    expect(labels).toContain("8 декабря, 13:00 · «Первый анонс»");
    expect(labels).toContain("8 декабря, 18:00 · «Второй анонс»");
  });

  it("обрезает длинную кнопку списка по границе Unicode-символа", async () => {
    const h = setup({
      initial: meetupOf({
        materials: [
          {
            id: firstMaterialId,
            title: "Анонс 1",
            source: { kind: "message-link", url: firstPostUrl },
          },
        ],
      }),
      today,
      records: [
        recordOf(firstPostId, {
          publishedAt: Date.UTC(2026, 11, 8, 12),
          preview: "🎲".repeat(26),
        }),
      ],
    });
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));

    const list = lastScreenWith(h.calls, "Выбери анонс");
    const item = screenButtons(list).find((button) =>
      button.callback_data?.startsWith("v1:ma:it:"),
    );
    expect(item?.text).toBeDefined();
    const label = item?.text ?? "";
    expect(label.length).toBeLessThanOrEqual(64);
    expect(label.endsWith("…")).toBe(true);
    expect(wellFormed(label)).toBe(true);
  });

  it("у отменённой сходки «Нового анонса» нет, а существующий пост открывается", async () => {
    const h = setup({
      initial: twoPosts({ lifecycle: "cancelled" }),
      today,
      records: [
        recordOf(firstPostId, {
          publishedAt: Date.UTC(2026, 11, 8, 12),
          preview: "Первый анонс",
        }),
      ],
    });
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));

    const list = lastScreenWith(h.calls, "Выбери анонс");
    const buttons = screenButtons(list);
    expect(buttons.some((button) => button.text === "Новый анонс")).toBe(false);
    expect(
      buttons.some((button) => button.text === "8 декабря · «Первый анонс»"),
    ).toBe(true);
    expect(String((list.payload as { text?: string }).text ?? "")).toContain(
      "Новый анонс отменённой сходки опубликовать нельзя",
    );
  });

  it("пост уходит от бота с футером и кнопкой в бот, материал ведёт на него", async () => {
    const h = setup({
      now: () => Date.UTC(2026, 11, 11, 9),
      today: () => ({ year: 2026, month: 12, day: 11 }),
      communityTimeZone: "Europe/Moscow",
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));

    const post = h.calls.find(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(post).toBeDefined();
    const payload = post?.payload as {
      text?: string;
      reply_markup?: { inline_keyboard: { text: string; url?: string }[][] };
    };
    expect(payload.text).toBe(`${body}\n\n<i>— tester</i>`);
    expect(payload.reply_markup?.inline_keyboard.flat()[0]?.url).toContain(
      "?start=m_",
    );
    expect(h.attachRequests).toHaveLength(1);
    const request = h.attachRequests[0];
    if (request?.intent !== "attach-material")
      throw new Error("no attach request");
    expect(request.material.title).toBe(
      "Анонс от 11 декабря · «Сходка в пятницу!»",
    );
    expect(request.material.source).toEqual({
      kind: "message-link",
      url: expect.stringMatching(/^https:\/\/t\.me\/c\/1234567890\/[1-9]\d*$/),
    });
    expect(request.material.id).toBe(
      announcementMaterialId(h.meetup().id, confirm.split(":")[5] ?? ""),
    );
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          "Анонс опубликован в чате сообщества и добавлен в «Материалы» сходки",
        ),
      ),
    ).toBe(true);
    expect(h.provenance).toHaveLength(1);
  });

  it("название материала берёт первую непустую строку текста и не повторяет название сходки", async () => {
    const h = setup({
      now: () => Date.UTC(2026, 11, 11, 9),
      today: () => ({ year: 2026, month: 12, day: 11 }),
      communityTimeZone: "Europe/Moscow",
    });
    await startNewAnnouncement(h);
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(
      replyUpdate("\n  Первая строка анонса\nВторая строка", questionId),
    );
    const confirm = findData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdate(
        confirm,
        previewMessage("Первая строка анонса\nВторая строка"),
      ),
    );
    expect(
      h.attachRequests[0]?.intent === "attach-material" &&
        h.attachRequests[0].material.title,
    ).toBe("Анонс от 11 декабря · «Первая строка анонса»");
    expect(h.provenance[0]?.preview).toBe("Первая строка анонса");
  });

  it("оформление автора проходит предпросмотр и публикацию", async () => {
    const h = setup();
    const text = "жирно\nцитата и ссылка 🎲";
    const entities: TestEntity[] = [
      { type: "bold", offset: 0, length: 5 },
      { type: "blockquote", offset: 6, length: 6 },
      { type: "text_link", offset: 15, length: 6, url: "https://e.org" },
      {
        type: "custom_emoji",
        offset: 22,
        length: 2,
        custom_emoji_id: "5368324170671202286",
      },
    ];
    await startNewAnnouncement(h);
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate(text, questionId, entities));

    const html =
      '<b>жирно</b>\n<blockquote>цитата</blockquote> и <a href="https://e.org">ссылка</a> <tg-emoji emoji-id="5368324170671202286">🎲</tg-emoji>';
    const preview = h.calls.find(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { text?: string }).text === html,
    );
    expect(preview).toBeDefined();
    const previewPayload = preview?.payload as { parse_mode?: string };
    expect(previewPayload.parse_mode).toBe("HTML");

    const confirm = findData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdate(confirm, previewMessage(text, entities)),
    );
    const post = h.calls.find(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(post).toBeDefined();
    const postPayload = post?.payload as { text?: string };
    expect(postPayload.text).toBe(`${html}\n\n<i>— tester</i>`);
    expect(h.provenance[0]?.source).toEqual({ text, entities });
    expect(h.attachRequests).toHaveLength(1);
  });

  it("показывает предпросмотр базовыми emoji, если Telegram не принял custom emoji", async () => {
    let failed = false;
    const h = setup({
      respond: (method, payload) => {
        const text = (payload as { text?: string }).text ?? "";
        if (method === "sendMessage" && text.includes("<tg-emoji") && !failed) {
          failed = true;
          return customEmojiRefusal();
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
    await startNewAnnouncement(h);
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate(text, questionId, entities));

    const previews = h.calls
      .filter(
        (call) =>
          call.method === "sendMessage" &&
          (call.payload as { chat_id?: number }).chat_id !== communityChatId,
      )
      .map((call) => (call.payload as { text?: string }).text)
      .filter((each) => each?.includes("Игры"));
    expect(previews).toEqual([
      '<b>Игры</b> <tg-emoji emoji-id="1">🎲</tg-emoji>',
      "<b>Игры</b> 🎲",
    ]);
    expect(
      h.records.some(
        (record) =>
          record.message === "announcement custom emoji fallback" &&
          record.fields.operation === "publish preview",
      ),
    ).toBe(true);

    const confirm = findData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdate(
        confirm,
        previewMessage(
          text,
          entities.filter((entity) => entity.type !== "custom_emoji"),
        ),
      ),
    );
    const post = h.calls.find(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(post).toBeDefined();
    const postPayload = post?.payload as { text?: string };
    expect(postPayload.text).toBe("<b>Игры</b> 🎲\n\n<i>— tester</i>");
    expect(h.attachRequests).toHaveLength(1);
  });

  it("подтверждает предпросмотр, если Telegram молча снял custom emoji", async () => {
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
    await startNewAnnouncement(h);
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate(text, questionId, entities));
    const confirm = findData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdate(
        confirm,
        previewMessage(text, [{ type: "bold", offset: 0, length: 4 }]),
      ),
    );
    const post = h.calls.find(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(post).toBeDefined();
    const postPayload = post?.payload as { text?: string };
    expect(postPayload.text).toBe("<b>Игры</b> 🎲\n\n<i>— tester</i>");
    expect(h.attachRequests).toHaveLength(1);
  });

  it("повторяет публикацию без custom emoji, если Telegram его не принял", async () => {
    let communitySends = 0;
    const h = setup({
      respond: (method, payload) => {
        if (
          method === "sendMessage" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          communitySends += 1;
          if (communitySends === 1) return customEmojiRefusal();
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
    await startNewAnnouncement(h);
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate(text, questionId, entities));
    const confirm = findData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdate(confirm, previewMessage(text, entities)),
    );

    const posts = h.calls.filter(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(posts).toHaveLength(2);
    const firstPost = posts[0]?.payload as { text?: string };
    const secondPost = posts[1]?.payload as { text?: string };
    expect(firstPost.text).toContain('<tg-emoji emoji-id="1">🎲</tg-emoji>');
    expect(secondPost.text).toBe("<b>Игры</b> 🎲\n\n<i>— tester</i>");
    expect(h.attachRequests).toHaveLength(1);
  });

  it("двойное нажатие, повтор после таймаута и повторная доставка update не дают второго поста и материала", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    const update = callbackUpdate(confirm, previewMessage());
    await h.bot.handleUpdate(update);
    await h.bot.handleUpdate(update);
    await h.bot.handleUpdate({ ...update, update_id: 99 });

    const posts = h.calls.filter(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(posts).toHaveLength(1);
    expect(h.attached).toHaveLength(1);
  });

  it("подделанная кнопка без чата сообщества ничего не публикует", async () => {
    const h = setup({ withChat: false });
    await startNewAnnouncement(h);
    expect(h.attached).toHaveLength(0);
    expect(
      h.calls.some(
        (call) =>
          (call.payload as { chat_id?: number }).chat_id === communityChatId,
      ),
    ).toBe(false);
  });

  it("отказ Telegram по правам чата даёт отказ и не прикрепляет материал", async () => {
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
    const h = setup({
      respond: (method, payload) => {
        if (
          method === "sendMessage" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          throw refusal;
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    expect(h.attachRequests).toHaveLength(0);
    expect(
      h.records.some(
        (record) => record.message === "meetup announcement denied by telegram",
      ),
    ).toBe(true);
  });

  it("сбой записи материала сводится нажатием на кнопку кадра повтора без второго поста", async () => {
    const h = setup({ failAttach: "once" });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    expect(h.attached).toHaveLength(0);
    expect(h.attachRequests).toHaveLength(1);
    // Берём кнопку именно из выданного кадра повтора, а не исходный update.
    const retry = findLastData(h.calls, "v1:ma:cf:");
    expect(retry).toBeDefined();
    await h.bot.handleUpdate(
      callbackUpdate(retry?.data ?? "", { message_id: retry?.messageId ?? 9 }),
    );
    const posts = h.calls.filter(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(posts).toHaveLength(1);
    expect(h.attached).toHaveLength(1);
    expect(h.attachRequests).toHaveLength(2);
  });

  it("повтор с новым сообщением без предпросмотра находит номер поста по ключу", async () => {
    const h = setup({
      failAttach: "once",
      respond: (method) => {
        if (method === "editMessageText") {
          throw new GrammyError(
            "Bad Request: message can't be edited",
            {
              ok: false,
              error_code: 400,
              description: "message can't be edited",
            },
            "editMessageText",
            {},
          );
        }
        return undefined;
      },
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const retry = findLastData(h.calls, "v1:ma:cf:");
    expect(retry).toBeDefined();
    // В сообщении кнопки нет reply_to_message: исходный предпросмотр недоступен.
    await h.bot.handleUpdate(
      callbackUpdate(retry?.data ?? "", { message_id: retry?.messageId ?? 9 }),
    );
    expect(h.attached).toHaveLength(1);
    expect(
      h.calls.filter(
        (call) =>
          call.method === "sendMessage" &&
          (call.payload as { chat_id?: number }).chat_id === communityChatId,
      ),
    ).toHaveLength(1);
  });

  it("название сходки экранируется в вопросе с разметкой HTML", async () => {
    const h = setup({
      initial: meetupOf({ title: "Настолки <b> & друзья" }),
    });
    await startNewAnnouncement(h);
    const question = h.calls
      .filter((call) => call.method === "sendMessage")
      .map((call) => String((call.payload as { text?: string }).text ?? ""))
      .find((text) => text.includes("Напиши текст анонса"));
    expect(question).toContain("Настолки &lt;b&gt; &amp; друзья");
  });

  it("участник без права править материалы не видит входа и не публикует по подделанной кнопке", async () => {
    const h = setup({ rights: ["access-hub", "place-bids"] });
    await h.bot.handleUpdate(callbackUpdate(`v1:view:${h.token}`));
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("v1:ma:an:"),
      ),
    ).toBe(false);
    // Подделанный вход «Анонсы» отказывает до экрана: права нет.
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));
    expect(h.attachRequests).toHaveLength(0);
    expect(
      h.calls.some(
        (call) =>
          (call.payload as { chat_id?: number }).chat_id === communityChatId,
      ),
    ).toBe(false);
  });

  it("простая группа не даёт входа: ссылки на пост там нет", async () => {
    const h = setup({ chatId: -12345 });
    await h.bot.handleUpdate(callbackUpdate(`v1:view:${h.token}`));
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("v1:ma:an:"),
      ),
    ).toBe(false);
    await h.bot.handleUpdate(callbackUpdate(announceMeetupData(h.token)));
    await h.bot.handleUpdate(callbackUpdate(newAnnouncementData(h.token)));
    expect(h.attachRequests).toHaveLength(0);
  });

  it("предпросмотр с чужим отпечатком не публикует", async () => {
    const h = setup();
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(
      callbackUpdate(confirm, {
        reply_to_message: {
          message_id: 5,
          date: 100,
          from: { id: botInfo.id, is_bot: true, first_name: "stub" },
          text: "Другой текст",
        },
      }),
    );
    expect(h.attachRequests).toHaveLength(0);
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "предпросмотр устарел",
        ),
      ),
    ).toBe(true);
  });

  it("слишком длинный анонс отвергается до поста", async () => {
    const h = setup();
    await startNewAnnouncement(h);
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(replyUpdate("x".repeat(4096), questionId));
    await startNewAnnouncement(h);
    expect(() => findData(h.calls, "v1:ma:cf:")).toThrow();
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "не помещается в сообщение Telegram",
        ),
      ),
    ).toBe(true);
  });

  it("конфликт версии после поста дозаписывает материал, а не публикует второй пост", async () => {
    const h = setup({ failAttach: "once" });
    const confirm = await openConfirmation(h);
    const update = callbackUpdate(confirm, previewMessage());
    await h.bot.handleUpdate(update);
    expect(
      h.attachRequests[0]?.intent === "attach-material" &&
        h.attachRequests[0].expectedVersion,
    ).toBe(1);
    h.setVersion(2);
    await h.bot.handleUpdate({ ...update, update_id: 100 });
    expect(
      h.attachRequests[1]?.intent === "attach-material" &&
        h.attachRequests[1].expectedVersion,
    ).toBe(2);
    expect(
      h.calls.filter(
        (call) =>
          call.method === "sendMessage" &&
          (call.payload as { chat_id?: number }).chat_id === communityChatId,
      ),
    ).toHaveLength(1);
    expect(h.attached).toHaveLength(1);
  });

  it("«Нет» после сбоя записи материала не утверждает, что пост не ушёл", async () => {
    const h = setup({ failAttach: true });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const cancel = findCancelWithKey(h.calls);
    await h.bot.handleUpdate(callbackUpdate(cancel));
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Пост уже опубликован",
        ),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "никуда не ушёл",
        ),
      ),
    ).toBe(false);
  });

  it("сбой привязки по ссылке возвращает кадр проверки чата, а не ложный повтор привязки", async () => {
    const h = setup({ ...networkLoss(), failAttach: true });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const linkButton = findLastData(h.calls, "v1:ma:lk:");
    await h.bot.handleUpdate(callbackUpdate(linkButton?.data ?? ""));
    await h.bot.handleUpdate(
      replyUpdate("https://t.me/c/1234567890/42", lastQuestionId(h.calls)),
    );
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Проверь чат сообщества",
        ),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Повтори нажатие — материал запишется",
        ),
      ),
    ).toBe(false);
  });

  it("отказ чтения сходки при явной повторной отправке сохраняет неопределённость", async () => {
    const h = setup(networkLoss());
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const resendButton = findLastData(h.calls, "v1:ma:rs:");
    await h.bot.handleUpdate(callbackUpdate(resendButton?.data ?? ""));
    const confirmResend = findLastData(h.calls, "v1:ma:rr:");
    h.setViewFails(true);
    await h.bot.handleUpdate(callbackUpdate(confirmResend?.data ?? ""));
    expect(communityPosts(h.calls)).toBe(1);
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Проверь чат сообщества",
        ),
      ),
    ).toBe(true);
  });

  function networkLoss(options: SetupOptions = {}): SetupOptions {
    return {
      ...options,
      respond: (method, payload) => {
        if (
          method === "sendMessage" &&
          (payload as { chat_id?: number }).chat_id === communityChatId
        ) {
          throw new Error("network lost after send");
        }
        return options.respond?.(method, payload);
      },
    };
  }

  function communityPosts(calls: readonly RecordedCall[]): number {
    return calls.filter(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    ).length;
  }

  it("неизвестный исход отправки не публикует второй пост по той же кнопке", async () => {
    const h = setup(networkLoss());
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    expect(communityPosts(h.calls)).toBe(1);
    expect(h.attachRequests).toHaveLength(0);
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "Проверь чат сообщества",
        ),
      ),
    ).toBe(true);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    await h.bot.handleUpdate({
      ...callbackUpdate(confirm, previewMessage()),
      update_id: 200,
    });
    expect(communityPosts(h.calls)).toBe(1);
  });

  it("пост прикрепляется по ссылке с проверкой источника без новой публикации", async () => {
    let now = Date.UTC(2026, 11, 11, 9);
    const h = setup({
      ...networkLoss(),
      now: () => now,
      today: () => ({ year: 2026, month: 12, day: 11 }),
      communityTimeZone: "Europe/Moscow",
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    // Ссылку присылают на следующий день, а материал получает дату публикации.
    now = Date.UTC(2026, 11, 12, 10);
    const key = confirm.split(":")[5] ?? "";
    const linkButton = findLastData(h.calls, "v1:ma:lk:");
    expect(linkButton?.data).toBe(announcementLinkData(h.token, key));
    await h.bot.handleUpdate(callbackUpdate(linkButton?.data ?? ""));
    const questionId = lastQuestionId(h.calls);
    await h.bot.handleUpdate(
      replyUpdate("https://t.me/c/1234567890/42", questionId),
    );
    expect(h.attachRequests).toHaveLength(1);
    expect(
      h.attachRequests[0]?.intent === "attach-material" &&
        h.attachRequests[0].material.title,
    ).toBe("Анонс от 11 декабря · «Сходка в пятницу!»");
    expect(
      h.attachRequests[0]?.intent === "attach-material" &&
        h.attachRequests[0].material.source,
    ).toEqual({
      kind: "message-link",
      url: "https://t.me/c/1234567890/42",
    });
    expect(communityPosts(h.calls)).toBe(1);
    expect(h.attached).toHaveLength(1);
  });

  it("ссылка из другого чата не прикрепляется", async () => {
    const h = setup(networkLoss());
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const linkButton = findLastData(h.calls, "v1:ma:lk:");
    await h.bot.handleUpdate(callbackUpdate(linkButton?.data ?? ""));
    await h.bot.handleUpdate(
      replyUpdate("https://t.me/c/999/42", lastQuestionId(h.calls)),
    );
    expect(h.attachRequests).toHaveLength(0);
  });

  it("новая отправка идёт только после явного подтверждения и не повторяется двойным нажатием", async () => {
    const h = setup(networkLoss());
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const key = confirm.split(":")[5] ?? "";
    const resendButton = findLastData(h.calls, "v1:ma:rs:");
    expect(resendButton?.data).toBe(announcementResendData(h.token, key));
    await h.bot.handleUpdate(callbackUpdate(resendButton?.data ?? ""));
    expect(communityPosts(h.calls)).toBe(1);
    const confirmResend = findLastData(h.calls, "v1:ma:rr:");
    expect(confirmResend?.data).toBe(
      announcementResendConfirmData(
        h.token,
        key,
        confirmResend?.data.split(":")[5] ?? "",
      ),
    );
    await h.bot.handleUpdate(callbackUpdate(confirmResend?.data ?? ""));
    expect(communityPosts(h.calls)).toBe(2);
    await h.bot.handleUpdate(callbackUpdate(confirmResend?.data ?? ""));
    expect(communityPosts(h.calls)).toBe(2);
  });

  it("отмена при неизвестном исходе не утверждает, что публикации не было", async () => {
    const h = setup(networkLoss());
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const cancel = findCancelWithKey(h.calls);
    await h.bot.handleUpdate(callbackUpdate(cancel));
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "пост мог быть опубликован",
        ),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        String((call.payload as { text?: string }).text ?? "").includes(
          "никуда не ушёл",
        ),
      ),
    ).toBe(false);
  });

  it("records provenance at send time, before the material is attached", async () => {
    const h = setup({ failAttach: "once" });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    // После первой отправки пост уже в чате, хотя материал не записался.
    expect(h.provenance).toHaveLength(1);
    expect(h.provenance[0]).toMatchObject({
      chatId: communityChatId,
      signature: "tester",
    });
    expect(h.provenance[0]?.messageId).toBeGreaterThan(0);
    expect(h.provenance[0]?.keyboard.url).toContain("?start=m_");
  });

  it("keeps the original signature when another organizer retries the attach", async () => {
    const identityRef = { id: resolvedId };
    const otherId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce";
    const h = setup({
      failAttach: "once",
      identityRef,
      initial: meetupOf({ organizers: [resolvedId, otherId] }),
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const original = h.provenance[0];
    expect(original).toBeDefined();
    const retry = findLastData(h.calls, "v1:ma:cf:");
    expect(retry).toBeDefined();
    // Другой организатор: свой Identity и свой Telegram id.
    identityRef.id = otherId;
    await h.bot.handleUpdate(
      callbackUpdateAs(
        retry?.data ?? "",
        "Борис",
        { message_id: retry?.messageId ?? 9 },
        99,
      ),
    );
    expect(h.attached).toHaveLength(1);
    expect(h.provenance).toHaveLength(1);
    expect(h.provenance[0]?.signature).toBe(original?.signature);
    expect(h.provenance[0]?.keyboard).toEqual(original?.keyboard);
  });

  it("says honestly when provenance could not be saved", async () => {
    const h = setup({ registryUnavailable: true });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    expect(h.provenance).toHaveLength(0);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          "правка может остаться недоступной",
        ),
      ),
    ).toBe(true);
  });

  it("reports the true success outcome on a retry that does not resend the post", async () => {
    const h = setup({ failAttach: "once" });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    expect(h.provenance).toHaveLength(1);
    const sent = h.calls.filter(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(sent).toHaveLength(1);

    const retry = findLastData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdateAs(retry?.data ?? "", "Борис", {
        message_id: retry?.messageId ?? 9,
      }),
    );
    expect(h.attached).toHaveLength(1);
    const sentAfter = h.calls.filter(
      (call) =>
        call.method === "sendMessage" &&
        (call.payload as { chat_id?: number }).chat_id === communityChatId,
    );
    expect(sentAfter).toHaveLength(1);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          "Анонс опубликован в чате сообщества и добавлен в «Материалы» сходки",
        ),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("не сохранились"),
      ),
    ).toBe(false);
  });

  it("reports a genuinely missing record without claiming a temporary failure", async () => {
    const h = setup({ failAttach: "once", registryReadMissing: true });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    const retry = findLastData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdateAs(retry?.data ?? "", "Борис", {
        message_id: retry?.messageId ?? 9,
      }),
    );
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          "данные для правки не сохранились",
        ),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("Попробуй позже"),
      ),
    ).toBe(false);
  });

  it("treats an already-existing provenance record as a successful publication", async () => {
    const h = setup({ registryForceExists: true });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes(
          "Анонс опубликован в чате сообщества и добавлен в «Материалы» сходки",
        ),
      ),
    ).toBe(true);
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("не сохранились"),
      ),
    ).toBe(false);
  });

  it("does not declare provenance lost when the registry read fails temporarily", async () => {
    let now = Date.UTC(2026, 11, 11, 9);
    const h = setup({
      failAttach: "once",
      registryReadUnavailable: true,
      now: () => now,
      today: () => ({ year: 2026, month: 12, day: 11 }),
      communityTimeZone: "Europe/Moscow",
    });
    const confirm = await openConfirmation(h);
    await h.bot.handleUpdate(callbackUpdate(confirm, previewMessage()));
    now = Date.UTC(2026, 11, 12, 10);
    const retry = findLastData(h.calls, "v1:ma:cf:");
    await h.bot.handleUpdate(
      callbackUpdateAs(retry?.data ?? "", "Борис", {
        message_id: retry?.messageId ?? 9,
      }),
    );
    expect(
      h.calls.some((call) =>
        JSON.stringify(call.payload).includes("Попробуй позже"),
      ),
    ).toBe(true);
    expect(h.attachRequests).toHaveLength(2);
    expect(
      h.attachRequests[0]?.intent === "attach-material" &&
        h.attachRequests[0].material.title,
    ).toBe("Анонс от 11 декабря · «Сходка в пятницу!»");
    expect(
      h.attachRequests[1]?.intent === "attach-material" &&
        h.attachRequests[1].material.title,
    ).toBe("Анонс от 11 декабря · «Сходка в пятницу!»");
  });
});
