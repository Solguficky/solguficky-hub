import { pictogram } from "../../../core/pictograms.js";
import type { Dispatcher } from "../application/dispatcher.js";
import { type CommunityDay, isBeforeDay } from "../community-time.js";
import type { MeetupSummary } from "../meetups/port.js";
import {
  allMeetupsInBotButton,
  type WhisperAction,
  type WhisperAnswer,
  type WhisperButton,
  type WhisperCommand,
  type WhisperFrame,
  type WhisperRequest,
  type WhisperRow,
  whisperActionData,
  whisperFailure,
} from "./community-whisper.js";
import {
  meetupStartLink,
  tokenToUuid,
  uuidToToken,
} from "./meetup-deep-link.js";
import { dayLabel, escapeHtml, screenText } from "./screens/kit.js";
import { meetupTitleLabel } from "./screens/meetup.js";

// `/meetups` в чате сообщества (PER-683; развилка D-2 плана эпика PER-679):
// ближайшие сходки шёпотом, по ссылке в бот на каждую — карточка открывается
// в личке, экраны в чате не живут (решение владельца Q-5, 2026-11-14). Дата и
// полное название стоят в теле нумерованными строками, а кнопка-ссылка несёт
// только номер (PER-938): на телефоне длинная подпись обрезалась, и две сходки
// с одинаковым началом названия становились неразличимы. Рядом со ссылкой в
// том же ряду — колокольчик подписки без текста (PER-686, PER-914; ADR-078,
// п. 5): подписка меняется тем же `SetSubscription`, что в карточке лички, и
// шёпот правится на месте тем же кадром, что даёт повтор команды. С PER-957
// видимые сходки без даты идут ниже датированных с пометкой «без даты», а
// нижним рядом всегда стоит ссылка «Все сходки» в раздел «Сходки» — и на
// пустом списке тоже.

/** Столько сходок шёпот называет; остальные — за ссылкой «Все сходки». */
export const whisperMeetupLimit = 5;

// Предел названия в строке тела: пять таких строк с датами и заголовком
// укладываются в предел сообщения Telegram 4096 знаков. Форма бота и так
// ограничивает название 200 знаками; предел здесь — защита от данных,
// пришедших мимо формы, чтобы длинное имя не отняло у человека весь шёпот.
const whisperTitleLimit = 300;

/** Полное название строки шёпота в пределах, безопасных для тела сообщения. */
export function whisperTitle(title: string): string {
  const normalized = title.replace(/\s+/g, " ").trim();
  const symbols = Array.from(normalized);
  return symbols.length <= whisperTitleLimit
    ? normalized
    : `${symbols.slice(0, whisperTitleLimit - 1).join("")}…`;
}

/** Имя действия подписки в данных кнопки шёпота. */
export const subscriptionAction = "sub";

const title = "Ближайшие сходки";

type Whisperable = MeetupSummary & { schedule?: CommunityDay };

/**
 * Что из видимого человеку можно шепнуть (ADR-078, п. 4; PER-957): только
 * опубликованные сходки — видимые и не отменённые (отменённые в видимый
 * список Meetups не приходят), сначала с датой не раньше сегодняшнего дня
 * сообщества по возрастанию, ниже — без даты с пометкой «без даты». Скрытую
 * Meetups отдаёт автору, составу и администратору, но она может остаться
 * скрытой и дальше — в шёпот она не идёт ни у кого. Прошедшие датированные
 * тоже не идут, как у `/next`.
 */
export function whisperableMeetups(
  meetups: readonly MeetupSummary[],
  today: CommunityDay,
): Whisperable[] {
  const visible = meetups.filter((meetup) => meetup.visibility === "visible");
  const dated = visible.filter(
    (meetup): meetup is MeetupSummary & { schedule: CommunityDay } =>
      meetup.schedule !== undefined && !isBeforeDay(meetup.schedule, today),
  );
  const undated = visible.filter((meetup) => meetup.schedule === undefined);
  return [
    ...dated.sort((left, right) =>
      isBeforeDay(left.schedule, right.schedule)
        ? -1
        : isBeforeDay(right.schedule, left.schedule)
          ? 1
          : 0,
    ),
    ...undated,
  ];
}

// Строка списка: дата или пометка «без даты», затем полное название.
function whisperLine(
  meetup: Whisperable,
  today: CommunityDay,
  index: number,
): string {
  const when =
    meetup.schedule === undefined
      ? "без даты"
      : dayLabel(meetup.schedule, today);
  return `${index + 1}. ${when} · ${escapeHtml(
    whisperTitle(meetupTitleLabel(meetup.title)),
  )}`;
}

/**
 * Кадр списка. `subscribed` — подписка по сходке: сходка без записи —
 * Notifications не ответил, — и переключателя у неё нет, как у карточки.
 *
 * Дата и полное название стоят в теле нумерованными строками (PER-938), а
 * кнопка-ссылка несёт только номер: на телефоне длинная подпись обрезалась,
 * и две сходки с одинаковым началом длинного названия становились
 * неразличимы. Номер в теле и номер на кнопке — одна и та же строка списка.
 * Ссылка и её колокольчик стоят одним рядом (PER-914), а сам колокольчик
 * несёт только значок, без текста: так видно, к какой сходке относится
 * действие, и подпись ничего не обрезает. Нижним рядом всегда — ссылка «Все
 * сходки» (PER-957), в том числе на пустом списке.
 */
export function meetupsWhisperFrame(
  meetups: readonly Whisperable[],
  today: CommunityDay,
  botUsername: string,
  subscribed: Readonly<Record<string, boolean>> = {},
): WhisperFrame {
  const allButton = allMeetupsInBotButton(botUsername);
  if (meetups.length === 0) {
    return {
      id: "whisper-meetups",
      text: screenText(title, "Ближайших сходок нет."),
      buttons: [allButton],
    };
  }
  const shown = meetups.slice(0, whisperMeetupLimit);
  // Название приходит от человека и уходит в HTML: экранируется, как в
  // любом теле экрана. Дата форматируется кодом и безопасна.
  const lines = shown.map((meetup, index) => whisperLine(meetup, today, index));
  const buttons: (WhisperButton | WhisperRow)[] = shown.map((meetup, index) => {
    const link: WhisperButton = {
      label: String(index + 1),
      url: meetupStartLink(botUsername, meetup.id),
    };
    const state = subscribed[meetup.id];
    if (state === undefined) return link;
    // Кнопка несёт целевое состояние, а не переворот: повтор нажатия ставит
    // то же значение (как `v1:notify:sub` карточки).
    const toggle: WhisperButton = {
      label: state ? pictogram.off : pictogram.on,
      data: whisperActionData(
        subscriptionAction,
        `${uuidToToken(meetup.id)}:${state ? "0" : "1"}`,
      ),
    };
    return [link, toggle];
  });
  buttons.push(allButton);
  return {
    id: "whisper-meetups",
    text: screenText(title, lines.join("\n")),
    buttons,
  };
}

export function meetupsWhisper(dispatcher: Dispatcher): WhisperCommand {
  return {
    useCase: "find_meetup",
    async answer(request) {
      const listed = await listWhisperable(dispatcher, request);
      if (listed.kind === "failed") return listed;
      return frameOf(dispatcher, request, listed.meetups, {});
    },
  };
}

// Аргумент кнопки подписки: токен сходки и целевое состояние.
const subscriptionArgument = /^([A-Za-z0-9_-]{22}):([01])$/;

/**
 * Переключатель подписки на шёпоте (PER-686). Сходка проверяется до записи:
 * подписка меняется только у той, что шёпот мог показать, — подделанная кнопка
 * скрытой, прошедшей или невидимой человеку сходки подписки не меняет, а
 * шёпот показывает текущий список.
 */
export function subscriptionWhisper(dispatcher: Dispatcher): WhisperAction {
  return {
    useCase: "manage_notifications",
    async answer(request) {
      const listed = await listWhisperable(dispatcher, request);
      if (listed.kind === "failed") return listed;
      const matched = subscriptionArgument.exec(request.argument);
      const meetupId =
        matched?.[1] === undefined ? undefined : tokenToUuid(matched[1]);
      if (
        meetupId === undefined ||
        !listed.meetups.some((meetup) => meetup.id === meetupId)
      ) {
        const shown = await frameOf(dispatcher, request, listed.meetups, {});
        return shown.kind === "frame"
          ? { ...shown, refused: "meetup is not whisperable" }
          : shown;
      }
      const changed = await dispatcher.execute({
        identity: request.person,
        intent: "set-meetup-subscription",
        meetupId,
        subscribed: matched?.[2] === "1",
        ...request.meta,
      });
      // Намерение лички пишет подписку до чтения сходки: сходку, которую
      // скрыли между списком и записью, оно не находит уже после записи.
      // Исход тогда известен Notifications — шёпот показывает текущий список
      // с прочитанным состоянием, а не недоступность.
      if (changed.kind === "meetup-not-found") {
        const fresh = await listWhisperable(dispatcher, request);
        if (fresh.kind === "failed") return fresh;
        const shown = await frameOf(dispatcher, request, fresh.meetups, {});
        return shown.kind === "frame"
          ? { ...shown, refused: "meetup is not whisperable" }
          : shown;
      }
      if (changed.kind !== "meetup-card" || changed.subscribed === undefined) {
        return whisperFailure("meetup subscription rejected", changed);
      }
      return frameOf(dispatcher, request, listed.meetups, {
        [meetupId]: changed.subscribed,
      });
    },
  };
}

async function listWhisperable(
  dispatcher: Dispatcher,
  request: WhisperRequest,
): Promise<
  | { kind: "listed"; meetups: Whisperable[] }
  | Extract<WhisperAnswer, { kind: "failed" }>
> {
  const result = await dispatcher.execute({
    identity: request.person,
    intent: "list-visible-meetups",
    ...request.meta,
  });
  return result.kind === "meetup-list"
    ? {
        kind: "listed",
        meetups: whisperableMeetups(result.meetups, request.today),
      }
    : whisperFailure("meetup list rejected", result);
}

// Подписку читает только у названных сходок; `known` — то, что уже ответила
// запись, и второй раз его не читают.
async function frameOf(
  dispatcher: Dispatcher,
  request: WhisperRequest,
  meetups: readonly Whisperable[],
  known: Readonly<Record<string, boolean>> = {},
): Promise<WhisperAnswer> {
  const unknown = meetups
    .slice(0, whisperMeetupLimit)
    .map((meetup) => meetup.id)
    .filter((id) => !Object.hasOwn(known, id));
  const read =
    unknown.length === 0
      ? undefined
      : await dispatcher.execute({
          identity: request.person,
          intent: "read-meetup-subscriptions",
          meetupIds: unknown,
          ...request.meta,
        });
  const subscribed = {
    ...(read?.kind === "meetup-subscriptions" ? read.subscribed : {}),
    ...known,
  };
  return {
    kind: "frame",
    frame: meetupsWhisperFrame(
      meetups,
      request.today,
      request.botUsername,
      subscribed,
    ),
  };
}
