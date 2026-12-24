import type { Transformer } from "grammy";
import type { UserFromGetMe } from "grammy/types";
import type { Presentation } from "../src/core/config.js";
import type { LogFields, Logger } from "../src/core/logging.js";
import { noopTracing, type Tracing } from "../src/core/tracing.js";
import { createBot as createAuctionBot } from "../src/surfaces/auction/bot.js";
import type { PortsFactory } from "../src/surfaces/auction/clients.js";
import type { Dispatcher } from "../src/surfaces/hub/application/dispatcher.js";
import { createDispatcher } from "../src/surfaces/hub/application/dispatcher.js";
import type {
  AccessRequester,
  AdministratorManager,
  ApplicationAdministrator,
  ApplicationModerator,
  CommunityAdministrator,
  IdentityResolver,
  MeetupAttendeeSearcher,
  MeetupAttendeeUsernameResolver,
  OrganizerCandidateFinder,
  OrganizerResolver,
  SourceChannelAdministrator,
} from "../src/surfaces/hub/identity/port.js";
import {
  type BotRuntime,
  createBot,
} from "../src/surfaces/hub/presentation/bot.js";
import {
  inspectCall,
  reportViolations,
  type ScreenSurface,
} from "./screen-lint.js";

// Харнесс обеих поверхностей без Telegram: `botInfo` подставляется, поэтому
// `bot.init()` не ходит в Bot API, а исходящие вызовы записывает трансформер
// grammY. Общий для L0 (`bot.test.ts`, соседи подменены) и L2
// (`tests/contour/bot-wire`, соседи настоящие): уровни различаются тем, что
// передано в порты, а не устройством харнесса. Запись вызовов и линтер экрана у
// поверхностей одни, бот — свой у каждой.

// Один id у обеих поверхностей: модель разговора ставит его в
// `reply_to_message.from`, а бот принимает ответ на вопрос только от себя
// (`ctx.me.id`). Другой id молча выглядел бы как «бот молчит».
export const botInfo: UserFromGetMe = {
  id: 1,
  is_bot: true,
  first_name: "stub",
  username: "stub_bot",
  can_join_groups: false,
  can_read_all_group_messages: false,
  supports_inline_queries: false,
  can_connect_to_business: false,
  has_main_web_app: false,
  has_topics_enabled: false,
  allows_users_to_create_topics: false,
  can_manage_bots: false,
  supports_join_request_queries: false,
};

export type ApiMethod = Parameters<Transformer>[1];
export type ApiPayload = Parameters<Transformer>[2];

export type RecordedCall = {
  method: ApiMethod;
  payload: ApiPayload;
};

export type LogRecord = {
  level: "debug" | "info" | "warn" | "error";
  message: string;
  fields: LogFields;
};

export const auctionBotInfo: UserFromGetMe = {
  ...botInfo,
  username: "stub_auction_bot",
};

// Отправляющие методы получают номер сообщения `100 + порядковый номер вызова`
// — соглашение модели разговора (`conversation.ts`): по нему она склеивает
// правку с отправкой, а `answer <n>` пульта находит вопрос. Правка номер несёт
// сама.
const sendingMethods: ReadonlySet<string> = new Set([
  "sendMessage",
  "sendRichMessage",
  "sendDocument",
  "sendPhoto",
  // Копия поста чата медиа ботов и публикация в него (PER-776).
  "copyMessage",
]);

// Блок фото в ответе на rich-сообщение с загрузкой: бот берёт `file_id`
// наибольшего размера в кэш, и без блока писал бы warn на каждой холодной
// карточке (`lot image file_id missing in response`).
// Блок на каждое фото сообщения, в порядке `media`: у карусели (PER-721)
// `file_id` второго и следующих фото свои — `large-2` и дальше.
const photoBlock = (index: number) => ({
  type: "photo",
  photo: [
    { file_id: "small", file_unique_id: "s", width: 90, height: 90 },
    {
      file_id: index === 0 ? "large" : `large-${index + 1}`,
      file_unique_id: "l",
      width: 800,
      height: 800,
    },
  ],
});

export type Respond = (method: ApiMethod, payload: ApiPayload) => unknown;

function apiAnswer(answer: unknown): never {
  return (
    typeof answer === "object" && answer !== null && "ok" in answer
      ? answer
      : { ok: true, result: answer }
  ) as never;
}

// Записывающий трансформер: вызов уходит в `calls`, экран сверяется с
// каталогом поверхности и дизайн-кодом в момент отправки — найденное снимает
// хук набора (`lint-setup.ts`) либо пульт, — а ответ Telegram подставляется.
// Запись списка команд чата — не экран: бот сверяет её после ответа на каждом
// действии (PER-592), и она уходит в свой журнал `commands`, если он передан,
// чтобы `calls` оставался разговором.
function recorder(
  surface: ScreenSurface,
  calls: RecordedCall[],
  respond?: Respond,
  commands?: RecordedCall[],
): Transformer {
  return (_prev, method, payload) => {
    const commandsCall =
      method === "setMyCommands" || method === "deleteMyCommands";
    (commandsCall && commands !== undefined ? commands : calls).push({
      method,
      payload,
    });
    reportViolations(inspectCall(surface, method, payload));
    // Ответ с полем `ok` — готовый ответ Bot API, в том числе отказ: из него
    // grammY сам соберёт GrammyError. Остальное — результат успешного вызова.
    const answer = respond?.(method, payload);
    // Обещание — медленный Telegram: ответ приходит, когда оно исполнится.
    if (answer instanceof Promise) return answer.then(apiAnswer);
    if (answer instanceof Error) return Promise.reject(answer);
    if (answer !== undefined) return Promise.resolve(apiAnswer(answer));
    // Харнесс аукциона отвечает чатом получателя, харнесс хаба — всегда 42:
    // так они отвечали до общего kit, и наборы обеих поверхностей на это
    // опираются.
    const chatId = (payload as { chat_id?: unknown }).chat_id;
    const chat = {
      id: surface === "auction" && typeof chatId === "number" ? chatId : 42,
      type: "private",
      first_name: "tester",
    };
    // Rich-сообщение и его правка отвечают сообщением: из него бот читает
    // `file_id` загруженного фото. Тип результата зависит от метода, и
    // фикстура его не знает — то же ослабление, что у `true` ниже.
    const rich = (payload as { rich_message?: { media?: unknown[] } })
      .rich_message;
    if (surface === "auction" && rich !== undefined) {
      // Правка отвечает тем же сообщением, отправка — новым номером по
      // соглашению модели разговора.
      const edited = (payload as { message_id?: unknown }).message_id;
      return Promise.resolve({
        ok: true,
        result: {
          message_id: typeof edited === "number" ? edited : 100 + calls.length,
          date: 0,
          chat,
          rich_message: {
            blocks: (rich.media ?? []).map((_, index) => photoBlock(index)),
          },
        } as never,
      });
    }
    if (
      surface === "auction"
        ? sendingMethods.has(method)
        : method === "sendMessage" || method === "copyMessage"
    ) {
      return Promise.resolve({
        ok: true,
        result: { message_id: 100 + calls.length, date: 0, chat } as never,
      });
    }
    return Promise.resolve({ ok: true, result: true as never });
  };
}

export function createCapturingLogger(): {
  logger: Logger;
  records: LogRecord[];
} {
  const records: LogRecord[] = [];
  const push =
    (level: LogRecord["level"]): Logger[LogRecord["level"]] =>
    (message, fields) => {
      records.push({ level, message, fields: fields ?? {} });
    };
  return {
    records,
    logger: {
      debug: push("debug"),
      info: push("info"),
      warn: push("warn"),
      error: push("error"),
    },
  };
}

/**
 * Что ещё получает бот: экраны аукциона и их память процесса, а также ответ
 * Telegram на вызов, которому мало `true`, — например, правка rich-сообщения
 * с загрузкой фото, из ответа которой бот берёт `file_id`.
 */
export type HarnessOptions = Partial<
  Pick<
    BotRuntime,
    | "auction"
    | "auctionParents"
    | "lotPhotos"
    | "communityTimeZone"
    | "auctionBotUsername"
    | "supportBotUsername"
    | "rewindUrl"
    | "chatCommandsSync"
    | "hall"
    | "build"
    | "files"
    | "favorites"
    | "proxyExplainer"
    | "live"
    | "mediaChat"
    | "communityChat"
    | "announcementPostsRegistry"
    | "now"
  >
> & {
  respond?: Respond;
};

/**
 * Вход на `/start` для фейка, у которого его нет: ответ выводится из его же
 * разрешения личности, как ответил бы Identity человеку с такой личностью —
 * заблокированному `blocked`, держателю права хаба «уже есть», остальным заявку.
 * Тест, которому важен сам вход, передаёт `requestAccess` явно.
 */
export function withEntry<
  T extends IdentityResolver & Partial<AccessRequester>,
>(identity: T): T & AccessRequester {
  if (identity.requestAccess !== undefined) {
    // Поле проверено строкой выше; сужение обобщённого `T` компилятор до
    // пересечения не доводит.
    return identity as T & AccessRequester;
  }
  return {
    ...identity,
    async requestAccess(input, meta) {
      const resolved = await identity.resolve(
        {
          telegramUserId: input.telegramUserId,
          ...(input.telegramUsername === undefined
            ? {}
            : { telegramUsername: input.telegramUsername }),
        },
        meta,
      );
      if (resolved.kind !== "resolved") return resolved;
      return {
        kind: "answered",
        identityId: resolved.identityId,
        rights: resolved.rights,
        outcome: resolved.blocked
          ? "blocked"
          : resolved.rights.includes("access-hub")
            ? "already-held"
            : "pending",
      };
    },
  };
}

/**
 * `calls` передаётся снаружи, когда рестарт процесса нужно показать в том же
 * чате: новый бот теряет память, а история сообщений у человека остаётся.
 */
export function createHarness(
  identity: IdentityResolver &
    Partial<AccessRequester> &
    Partial<CommunityAdministrator> &
    Partial<ApplicationAdministrator> &
    Partial<SourceChannelAdministrator> &
    Partial<ApplicationModerator> &
    Partial<AdministratorManager> &
    Partial<OrganizerResolver> &
    Partial<OrganizerCandidateFinder> &
    Partial<MeetupAttendeeSearcher> &
    Partial<MeetupAttendeeUsernameResolver>,
  dispatcher: Dispatcher = createDispatcher(),
  calls: RecordedCall[] = [],
  tracing: Tracing = noopTracing(),
  presentation?: "rich" | "plain",
  /** Закреплённый день сообщества: от него зависят заготовки дат. */
  today?: () => { year: number; month: number; day: number },
  options: HarnessOptions = {},
) {
  const { logger, records } = createCapturingLogger();
  const { respond, ...runtime } = options;
  const bot = createBot({
    token: "111:test-token",
    dispatcher,
    identity: withEntry(identity),
    logger,
    tracing,
    ...(presentation === undefined ? {} : { presentation }),
    ...(today === undefined ? {} : { today }),
    ...runtime,
  });
  bot.botInfo = botInfo;
  // Списки команд чата: см. `recorder`.
  const commands: RecordedCall[] = [];
  bot.api.config.use(recorder("hub", calls, respond, commands));
  return { bot, calls, records, commands };
}

/**
 * Харнесс поверхности аукциона. `calls` передаётся снаружи, когда рестарт
 * процесса нужно показать в том же чате: новый бот теряет память о вопросах и
 * кэш фото, а история сообщений у человека остаётся.
 */
export function createAuctionHarness(
  ports: PortsFactory,
  calls: RecordedCall[] = [],
  options: {
    presentation?: Presentation;
    timeZone?: string;
    // Имя бота поддержки без «@»: кадр ожидания допуска несёт ссылку (PER-625).
    supportBotUsername?: string;
    // Карточки финала (PER-336): поток и темп правок процесса.
    live?: Parameters<typeof createAuctionBot>[0]["live"];
  } = {},
) {
  const { logger, records } = createCapturingLogger();
  const bot = createAuctionBot({
    token: "111:test-token",
    environment: "prod",
    tracing: noopTracing(),
    ...(options.presentation === undefined
      ? {}
      : { presentation: options.presentation }),
    ports,
    logger,
    ...(options.supportBotUsername === undefined
      ? {}
      : { supportBotUsername: options.supportBotUsername }),
    timeZone: options.timeZone ?? "Europe/Moscow",
    botInfo: auctionBotInfo,
    ...(options.live === undefined ? {} : { live: options.live }),
  });
  bot.api.config.use(recorder("auction", calls));
  return { bot, calls, records, logger };
}
