import { InlineKeyboard } from "grammy";
import type {
  CommunityMemberMatch,
  ResolveAttendeeByUsernameResult,
} from "../../identity/port.js";
import type {
  MeetupAttendeesSnapshot,
  MeetupSnapshot,
} from "../../meetups/port.js";
import { uuidToToken } from "../meetup-deep-link.js";
import {
  normalizedUsernamePattern,
  removableUsernamePattern,
} from "../parse-callback.js";
import {
  attendeesManageData,
  attendeesRemoveData,
  attendeesViewData,
  bullet,
  buttonText,
  escapeHtml,
  nextRow,
  outcomeText,
  type Parent,
  pagedTitle,
  paginate,
  plural,
  removeLabel,
  screenText,
  submenuText,
  toAttendeesManage,
  toCard,
  toMeetupManage,
  truncateWellFormed,
  withNav,
  withPager,
} from "./kit.js";
import { meetupTitleLabel } from "./meetup.js";
import type { ShownScreen } from "./show.js";

// Состав пришедших на сходку (ADR-088, пп. 2–5; решения D-2 и D-4 эпика
// PER-898; PER-962; PER-973):
// - просмотр `meetup-attendees` (открывается с карточки сходки) показывает
//   привязанных участников («ты», `@ник`, нейтральную подпись без ника) и
//   непривязанных по нику, а самому участнику — «Я не был» / «Вернуться в
//   состав»;
// - правка `meetup-attendees-manage` (открывается из «Управления» сходкой)
//   показывает размер состава и контекст сходки, ведёт в поиск участников,
//   добавление по нику и отдельный подэкран удаления `meetup-attendees-remove`.

/** «Я не был» на экране просмотра: 29 байт. */
export function declineOwnAttendanceData(token: string): string {
  return `v1:at:d:${token}`;
}

/** «Я не был» на экране привязки по нику (PER-963): 31 байт. */
export function declineClaimedAttendanceData(token: string): string {
  return `v1:at:cl:${token}`;
}

/** Листание экрана привязки по нику (PER-963): до 12 байт. */
export function attendanceClaimPageData(page: number): string {
  return `v1:at:cp:${page}`;
}

/** «Вернуться в состав» на экране просмотра: 29 байт. */
export function returnOwnAttendanceData(token: string): string {
  return `v1:at:r:${token}`;
}

/** «Найти участника» на экране правки: 29 байт. */
export function askAttendeeSearchData(token: string): string {
  return `v1:at:s:${token}`;
}

/** «Добавить по нику» на экране правки: 29 байт. */
export function askAttendeeUsernameData(token: string): string {
  return `v1:at:n:${token}`;
}

/** Выбор участника из результатов поиска: 54 байта. */
export function addAttendeeBoundData(
  token: string,
  personToken: string,
): string {
  return `v1:at:ab:${token}:${personToken}`;
}

/** Удаление привязанной строки на экране правки: 54–59 байт. */
export function removeAttendeeBoundData(
  token: string,
  personToken: string,
  page?: number,
): string {
  const data = `v1:at:rb:${token}:${personToken}`;
  return page === undefined || page === 0 ? data : `${data}:${page}`;
}

// Номер страницы для длинного непривязанного ника не помещается в callback
// двоеточием: база уже до 63 байт. Пишем его хвостом из заглавных букв
// (A=1, …, Z=26, AA=27, …), которых в нормализованном нике не бывает.
function unboundPageSuffix(page: number): string {
  let rest = page;
  let suffix = "";
  while (rest > 0) {
    rest -= 1;
    suffix = String.fromCharCode(65 + (rest % 26)) + suffix;
    rest = Math.floor(rest / 26);
  }
  return suffix;
}

/** Удаление непривязанной строки по нику: до 63 байт без страницы, до 64 с ней. */
export function removeAttendeeUnboundData(
  token: string,
  normalizedUsername: string,
  page?: number,
): string {
  const data = `v1:at:u:${token}:${normalizedUsername}`;
  if (page === undefined || page === 0) return data;
  const withPage = `${data}${unboundPageSuffix(page)}`;
  // На предельном 32-символьном нике и далёкой странице (больше 26) хвост не
  // помещается в 64 байта: без страницы важнее не потерять саму кнопку.
  return Buffer.byteLength(withPage, "utf8") <= 64 ? withPage : data;
}

export const attendeeSearchPrompt =
  "Кого найти? Напиши часть ника в Telegram с @ или без.";

export const attendeeUsernamePrompt =
  "Кого добавить по нику? Отправь ник в Telegram с @ или без.";

export const attendeesDegradedNote =
  "Ники привязанных участников сейчас не загрузились — они показаны без имён.";

export const attendeesCancelledAddText =
  "Сходка отменена. Добавлять пришедших в отменённую сходку нельзя.";

export const attendeeDeclinedBySelfText =
  "Человек отметил «Я не был». Вписать его заново нельзя — вернуться в состав он может только сам.";

export const declineStaleText =
  "Тебя уже нет в составе. Кнопка устарела — открой список, чтобы увидеть актуальный состав.";

export const returnCancelledText =
  "Сходка отменена. Вернуться в состав отменённой сходки нельзя.";

export const returnUnavailableText =
  "Вернуться в состав нельзя. Отметки «Я не был» на этой сходке нет — возможно, кнопка устарела.";

export const attendeeSearchFailedText =
  "Не получилось поискать участников. Это на моей стороне. Попробуй ещё раз через минуту.";

export const attendeeUsernameFailedText =
  "Не получилось проверить ник. Это на моей стороне. Пришли ник ещё раз через минуту.";

export const attendeeSearchInvalidText =
  "Это не похоже на часть ника Telegram. Используй латинские буквы, цифры и подчёркивание, до 32 символов.";

export const attendeeUsernameInvalidText =
  "Это не похоже на ник Telegram. Ник присылают с @ или без.";

export const attendeeSearchStaleText =
  "Данные поиска устарели. Ник или статус участника успели измениться — найди его снова.";

export const attendeesPreconditionUnknownText =
  "Сейчас это действие недоступно. Проверь актуальное состояние сходки и состава и попробуй снова.";

/**
 * Приводит введённую подстроку поиска или Telegram-ник к виду запроса Identity
 * (без пробелов по краям и ведущих `@`, 1–32 символа `[A-Za-z0-9_]`).
 */
export function normalizeAttendeeInput(text: string): string | undefined {
  const cleaned = text.trim().replace(/^@+/, "").trim();
  return removableUsernamePattern.test(cleaned) ? cleaned : undefined;
}

/**
 * Отбирает кандидатов поиска: убирает уже входящих в состав и профили с
 * повторяющимся ником (неоднозначный ник нельзя отличить на кнопках).
 */
export function filterSearchCandidates(
  matches: readonly CommunityMemberMatch[],
  existingIdentityIds: ReadonlySet<string>,
): {
  candidates: CommunityMemberMatch[];
  ambiguousCount: number;
  alreadyCount: number;
} {
  const counts = new Map<string, number>();
  for (const match of matches) {
    const key = match.telegramUsername.toLowerCase();
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const candidates: CommunityMemberMatch[] = [];
  let ambiguousCount = 0;
  let alreadyCount = 0;
  for (const match of matches) {
    if (existingIdentityIds.has(match.identityId)) {
      alreadyCount += 1;
      continue;
    }
    if ((counts.get(match.telegramUsername.toLowerCase()) ?? 0) > 1) {
      ambiguousCount += 1;
      continue;
    }
    candidates.push(match);
  }
  candidates.sort((left, right) =>
    left.telegramUsername
      .toLowerCase()
      .localeCompare(right.telegramUsername.toLowerCase()),
  );
  return { candidates, ambiguousCount, alreadyCount };
}

/** Ник из update Telegram в форме `^[a-z0-9_]{1,32}$`; нет или не по форме — пусто. */
export function normalizeTelegramUsername(
  username: string | undefined,
): string {
  if (username === undefined) return "";
  const normalized = username.trim().replace(/^@+/, "").toLowerCase();
  return normalizedUsernamePattern.test(normalized) ? normalized : "";
}

export type AttendanceClaimItem = {
  meetupId: string;
  title: string;
};

/** Предел длины названия в строке списка экрана привязки: 8 строк по 180 знаков. */
const attendanceClaimTitleLimit = 180;

export function attendanceClaimTitleLabel(title: string): string {
  return title.length > attendanceClaimTitleLimit
    ? `${truncateWellFormed(title, attendanceClaimTitleLimit)}…`
    : title;
}

export type AttendanceClaimView = {
  /** Все сходки привязки; экран режет их на страницы по восемь. */
  items: readonly AttendanceClaimItem[];
  /** Номер страницы с нуля; за пределом списка открывается последняя. */
  page?: number;
  /** Куда ведёт переход с экрана: меню или исходная цель deep link. */
  continueTo: Parent;
  note?: string;
};

/**
 * Экран «Тебя отметили на N сходках» (ADR-088, п. 6; PER-963): заголовок
 * называет число привязок и страницу, в теле — пояснение и до восьми сходок
 * текущей страницы, в клавиатуре по кнопке «Я не был · <название>» на каждую,
 * листание «←»/«→» и переход к меню или цели ссылки.
 */
export function attendanceClaimScreen(view: AttendanceClaimView): ShownScreen {
  const page = paginate(view.items, view.page ?? 0);
  const keyboard = new InlineKeyboard();
  for (const item of page.items) {
    nextRow(keyboard).text(
      buttonText(`Я не был · ${item.title}`),
      declineClaimedAttendanceData(uuidToToken(item.meetupId)),
    );
  }
  withPager(keyboard, page, attendanceClaimPageData);
  const countLabel = plural(view.items.length, [
    "сходке",
    "сходках",
    "сходках",
  ]);
  const paragraphs: string[] = [];
  if (view.note !== undefined && view.note !== "") {
    paragraphs.push(escapeHtml(view.note));
  }
  paragraphs.push(
    "Тебя вписали в состав пришедших. Если тебя там не было, нажми «Я не был».",
  );
  if (page.items.length > 0) {
    paragraphs.push(
      page.items
        .map((item) =>
          bullet(escapeHtml(attendanceClaimTitleLabel(item.title))),
        )
        .join("\n"),
    );
  }
  return {
    id: "attendance-claim",
    text: screenText(
      pagedTitle(`Тебя отметили на ${countLabel}`, page),
      ...paragraphs,
    ),
    keyboard: withNav(keyboard, view.continueTo),
    format: "HTML",
  };
}

export type AttendeeItem =
  | {
      kind: "bound";
      identityId: string;
      self: boolean;
      telegramUsername?: string;
      /** Подтвердил ли Identity отсутствие ника (false при деградации/пропуске). */
      resolved: boolean;
      /** Порядковый номер среди безымянных (для различимости и кнопки удаления). */
      unnamedIndex?: number;
    }
  | {
      kind: "unbound";
      normalizedUsername: string;
    };

/**
 * Упорядочивает состав пришедших детерминированно:
 * 1. сам смотрящий («ты»);
 * 2. привязанные с ником по алфавиту без учёта регистра;
 * 3. привязанные без ника по `identityId` (нумерованные для различимости);
 * 4. непривязанные строки по нику по алфавиту.
 */
export function buildAttendeeItems(
  attendees: MeetupAttendeesSnapshot,
  viewerId: string,
  usernames: ReadonlyMap<string, string | undefined>,
): AttendeeItem[] {
  const selfItems: AttendeeItem[] = [];
  const namedBound: Extract<AttendeeItem, { kind: "bound" }>[] = [];
  const unnamedBoundIds: string[] = [];

  for (const identityId of attendees.identityIds) {
    if (identityId === viewerId) {
      selfItems.push({
        kind: "bound",
        identityId,
        self: true,
        resolved: true,
      });
      continue;
    }
    const resolved = usernames.has(identityId);
    const username = usernames.get(identityId);
    if (username !== undefined && username !== "") {
      namedBound.push({
        kind: "bound",
        identityId,
        self: false,
        telegramUsername: username,
        resolved: true,
      });
    } else {
      unnamedBoundIds.push(identityId);
    }
    void resolved;
  }

  namedBound.sort((left, right) =>
    (left.telegramUsername ?? "")
      .toLowerCase()
      .localeCompare((right.telegramUsername ?? "").toLowerCase()),
  );
  unnamedBoundIds.sort();

  const unnamedBound: Extract<AttendeeItem, { kind: "bound" }>[] =
    unnamedBoundIds.map((identityId, index) => ({
      kind: "bound",
      identityId,
      self: false,
      resolved: usernames.has(identityId),
      unnamedIndex: index + 1,
    }));

  const unbound: Extract<AttendeeItem, { kind: "unbound" }>[] = [
    ...attendees.normalizedUsernames,
  ]
    .sort((left, right) => left.localeCompare(right))
    .map((normalizedUsername) => ({
      kind: "unbound",
      normalizedUsername,
    }));

  return [...selfItems, ...namedBound, ...unnamedBound, ...unbound];
}

/** Точный размер состава из ответа Meetups: привязанные и строки по нику. */
export function attendeeCountOf(attendees: MeetupAttendeesSnapshot): number {
  return attendees.identityIds.length + attendees.normalizedUsernames.length;
}

/**
 * Нейтральный исход добавления по нику (PER-973): заголовок «Ник в списке»
 * не обещает новой строки, потому что повторяемая команда Meetups не говорит,
 * создана ли она этим вызовом. Счётчик берётся из ответа Meetups.
 */
export function attendeeAddedOutcome(
  kind: "bound" | "unbound",
  count: number,
): string {
  const explanation =
    kind === "bound"
      ? "Строка привязана к профилю участника сообщества."
      : "Когда человек откроет бот сообщества, строка привяжется к его профилю.";
  return `Ник в списке. Всего в составе: ${count}.\n${explanation}`;
}

function viewItemLabel(item: AttendeeItem): string {
  if (item.kind === "unbound") {
    return `@${item.normalizedUsername}`;
  }
  if (item.self) return "ты";
  if (item.telegramUsername !== undefined) return `@${item.telegramUsername}`;
  const place = item.unnamedIndex ?? 1;
  return item.resolved ? `участник №${place}, без ника` : `участник №${place}`;
}

function manageItemLabel(item: AttendeeItem): string {
  if (item.kind === "unbound") {
    return `@${item.normalizedUsername} · не в боте`;
  }
  return viewItemLabel(item);
}

function removeButtonLabel(item: AttendeeItem): string {
  if (item.kind === "unbound") {
    return buttonText(removeLabel(`Убрать @${item.normalizedUsername}`));
  }
  if (item.self) return removeLabel("Убрать себя");
  if (item.telegramUsername !== undefined) {
    return buttonText(removeLabel(`Убрать @${item.telegramUsername}`));
  }
  const place = item.unnamedIndex ?? 1;
  return buttonText(
    removeLabel(
      item.resolved
        ? `Убрать участника №${place} (без ника)`
        : `Убрать участника №${place}`,
    ),
  );
}

export type AttendeesView = {
  meetup: MeetupSnapshot;
  attendees: MeetupAttendeesSnapshot;
  viewerId: string;
  usernames: ReadonlyMap<string, string | undefined>;
  identityDegraded: boolean;
  requestedPage: number;
};

/**
 * Экран просмотра состава пришедших (`meetup-attendees`, родитель — карточка).
 * Доступен всем, кто видит сходку; кнопки «Я не был» и «Вернуться в состав»
 * видит только сам привязанный участник по своему `viewerState`.
 * Порядок рядов по дизайн-коду: действия экрана, листание, навигация.
 */
export function attendeesScreen(view: AttendeesView): ShownScreen {
  const { meetup, attendees, viewerId, usernames, identityDegraded } = view;
  const token = uuidToToken(meetup.id);
  const items = buildAttendeeItems(attendees, viewerId, usernames);
  const page = paginate(items, view.requestedPage);
  const keyboard = new InlineKeyboard();

  if (attendees.viewerState === "attending") {
    nextRow(keyboard).text("Я не был", declineOwnAttendanceData(token));
  } else if (
    attendees.viewerState === "declined" &&
    meetup.lifecycle !== "cancelled"
  ) {
    nextRow(keyboard).text(
      "Вернуться в состав",
      returnOwnAttendanceData(token),
    );
  }
  withPager(keyboard, page, (to) => attendeesViewData(token, to));

  const paragraphs: string[] = [];
  if (items.length === 0) {
    paragraphs.push("Пока никого не отметили.");
  } else {
    if (page.pageCount > 1) {
      paragraphs.push(`Всего: ${items.length}`);
    }
    paragraphs.push(
      page.items
        .map((item) => bullet(escapeHtml(viewItemLabel(item))))
        .join("\n"),
    );
  }
  if (identityDegraded) {
    paragraphs.push(attendeesDegradedNote);
  }
  if (attendees.viewerState === "declined") {
    paragraphs.push(
      meetup.lifecycle === "cancelled"
        ? "Ты отметил «Я не был» на этой сходке."
        : "Ты отметил «Я не был». Организаторы не смогут снова вписать тебя, но ты можешь вернуться сам.",
    );
  }

  return {
    id: "meetup-attendees",
    text: submenuText(
      pagedTitle("Пришедшие", page),
      meetupTitleLabel(meetup.title),
      ...paragraphs,
    ),
    keyboard: withNav(keyboard, toCard(token)),
    format: "HTML",
  };
}

/**
 * Экран правки состава пришедших в «Управлении» сходкой
 * (`meetup-attendees-manage`, родитель — «Управление»).
 * С-3А столбиком (PER-973): заголовок `Пришедшие (N)` с числом состава,
 * список до восьми строк на страницу, кнопки добавления и входа в удаление
 * столбиком, листание и возврат — 4 ряда без листания, 5 с листанием.
 */
export function attendeesManageScreen(view: AttendeesView): ShownScreen {
  const { meetup, attendees, viewerId, usernames, identityDegraded } = view;
  const token = uuidToToken(meetup.id);
  const items = buildAttendeeItems(attendees, viewerId, usernames);
  const page = paginate(items, view.requestedPage);
  const keyboard = new InlineKeyboard();

  if (meetup.lifecycle !== "cancelled") {
    nextRow(keyboard).text("Найти участника", askAttendeeSearchData(token));
    nextRow(keyboard).text("Добавить по нику", askAttendeeUsernameData(token));
  }
  if (items.length > 0) {
    nextRow(keyboard).text(
      removeLabel("Убрать из состава"),
      attendeesRemoveData(token, page.page),
    );
  }

  withPager(keyboard, page, (to) => attendeesManageData(token, to));

  const paragraphs: string[] = [];
  if (items.length === 0) {
    paragraphs.push(
      meetup.lifecycle === "cancelled"
        ? "Состав пуст. Добавлять пришедших в отменённую сходку нельзя."
        : "Пока никого не отметили. Найди участников бота или добавь человека по нику.",
    );
  } else {
    paragraphs.push(
      page.items
        .map((item) => bullet(escapeHtml(manageItemLabel(item))))
        .join("\n"),
    );
    if (meetup.lifecycle === "cancelled") {
      paragraphs.push(
        "Сходка отменена: добавлять новых нельзя, но можно убрать лишние строки.",
      );
    }
  }
  if (identityDegraded) {
    paragraphs.push(attendeesDegradedNote);
  }

  return {
    id: "meetup-attendees-manage",
    text: submenuText(
      pagedTitle(`Пришедшие (${items.length})`, page),
      meetupTitleLabel(meetup.title),
      ...paragraphs,
    ),
    keyboard: withNav(keyboard, toMeetupManage(token)),
    format: "HTML",
  };
}

const searchLimit = 8;

/**
 * Подэкран удаления состава (`meetup-attendees-remove`, родитель — правка
 * пришедших; PER-973): выбор одного человека кнопкой на текущей странице
 * списка, сохранение страницы при возврате «‹ Пришедшие» без изменений.
 */
export function attendeesRemoveScreen(view: AttendeesView): ShownScreen {
  const { meetup, attendees, viewerId, usernames, identityDegraded } = view;
  const token = uuidToToken(meetup.id);
  const items = buildAttendeeItems(attendees, viewerId, usernames);
  const page = paginate(items, view.requestedPage);
  const keyboard = new InlineKeyboard();

  for (const item of page.items) {
    const data =
      item.kind === "bound"
        ? removeAttendeeBoundData(
            token,
            uuidToToken(item.identityId),
            page.page,
          )
        : removeAttendeeUnboundData(token, item.normalizedUsername, page.page);
    nextRow(keyboard).text(removeButtonLabel(item), data);
  }

  withPager(keyboard, page, (to) => attendeesRemoveData(token, to));

  const paragraphs: string[] = [];
  if (items.length === 0) {
    paragraphs.push("В составе некого убирать: список пуст.");
  } else {
    paragraphs.push(
      `Выбери, кого убрать из списка (${items.length}). При нескольких страницах открывается текущая страница списка.`,
    );
  }
  if (identityDegraded) {
    paragraphs.push(attendeesDegradedNote);
  }

  return {
    id: "meetup-attendees-remove",
    text: submenuText(
      pagedTitle("Убрать из состава", page),
      meetupTitleLabel(meetup.title),
      ...paragraphs,
    ),
    keyboard: withNav(keyboard, toAttendeesManage(token, page.page)),
    format: "HTML",
  };
}

/**
 * Результаты поиска участников сообщества (`meetup-attendees-search`).
 * Показывает до 8 участников, ещё не входящих в состав; нажатие на кнопку
 * сразу добавляет человека в состав пришедших.
 */
export function attendeesSearchScreen(view: {
  meetup: MeetupSnapshot;
  query: string;
  candidates: readonly CommunityMemberMatch[];
  ambiguousSkipped?: boolean;
}): ShownScreen {
  const token = uuidToToken(view.meetup.id);
  const shown = view.candidates.slice(0, searchLimit);
  const keyboard = new InlineKeyboard();
  for (const member of shown) {
    nextRow(keyboard).text(
      buttonText(`@${member.telegramUsername}`),
      addAttendeeBoundData(token, uuidToToken(member.identityId)),
    );
  }
  nextRow(keyboard).text("Искать снова", askAttendeeSearchData(token));

  const paragraphs = [
    `По запросу «${escapeHtml(view.query)}» нашлись участники сообщества. Нажми на человека, чтобы добавить в состав.`,
  ];
  if (view.candidates.length > searchLimit) {
    paragraphs.push(
      `Показаны первые ${searchLimit} из ${view.candidates.length} — уточни запрос, если нужного человека нет.`,
    );
  }
  if (view.ambiguousSkipped === true) {
    paragraphs.push(
      "Профили с повторяющимся ником скрыты: попроси человека написать боту, чтобы уточнить профиль.",
    );
  }

  return {
    id: "meetup-attendees-search",
    text: submenuText(
      "Выбор участника",
      meetupTitleLabel(view.meetup.title),
      ...paragraphs,
    ),
    keyboard: withNav(keyboard, toAttendeesManage(token)),
    format: "HTML",
  };
}

/** Экран исхода с возвратом в указанного родителя и опциональной кнопкой действия. */
export function attendeesOutcomeScreen(options: {
  outcome: string;
  subject?: string;
  parent: Parent;
  action?: { label: string; data: string };
  secondaryAction?: { label: string; data: string };
}): ShownScreen {
  const keyboard = new InlineKeyboard();
  if (options.action !== undefined) {
    keyboard.text(options.action.label, options.action.data);
  }
  if (options.secondaryAction !== undefined) {
    nextRow(keyboard).text(
      options.secondaryAction.label,
      options.secondaryAction.data,
    );
  }
  return {
    id: "outcome",
    text: outcomeText(options.outcome, options.subject),
    keyboard: withNav(keyboard, options.parent),
    format: "HTML",
  };
}

/** Текст отказа Identity при точном разборе ника (ADR-088, п. 3). */
export function attendeeUsernameRefusalText(
  result: Extract<
    ResolveAttendeeByUsernameResult,
    { kind: "username-unresolved" | "not-member" | "blocked" }
  >,
): string {
  switch (result.kind) {
    case "username-unresolved":
      return "Ник не определяет человека. Этот ник сейчас у нескольких профилей: попроси человека написать боту и попробуй снова.";
    case "not-member":
      return "Этот человек не в сообществе. В состав можно добавить только участника сообщества или ник человека, который ещё не открывал бот.";
    case "blocked":
      return "Профиль заблокирован. Добавить его в состав пришедших нельзя.";
    default: {
      const _exhaustive: never = result;
      return _exhaustive;
    }
  }
}
