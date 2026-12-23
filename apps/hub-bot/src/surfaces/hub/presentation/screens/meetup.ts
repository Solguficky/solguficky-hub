import { InlineKeyboard } from "grammy";
import type { AuctionSummaryView } from "../../../../auction-ui/index.js";
import {
  adminLabel,
  createMeetupLabel,
  emptyDescription,
  extensionsLabel,
  marked,
  pictogram,
} from "../../../../core/pictograms.js";
import type {
  AuctionCancelConsequence,
  MeetupAttendeesSummary,
  MeetupContact,
  MeetupPeople,
  MeetupStateAction,
} from "../../application/types.js";
import {
  type CommunityDay,
  communityLocalTime,
  isBeforeDay,
} from "../../community-time.js";
import type {
  ArchivedMeetupSummary,
  MeetupMaterial,
  MeetupSnapshot,
  MeetupSummary,
} from "../../meetups/port.js";
import {
  descriptionHtml,
  plainDescription,
  richDescription,
} from "../description-markup.js";
import { uuidToToken } from "../meetup-deep-link.js";
import { telegramTextLimit } from "../notification-message.js";
import {
  announceMeetupData,
  announcementEditTextData,
  announcementItemData,
  announcementsData,
  newAnnouncementData,
} from "../parse-callback.js";
import { auctionCancelConsequence, auctionStateLine } from "./auction-stage.js";
import {
  attendeesManageData,
  attendeesViewData,
  buttonText,
  cancelLabel,
  confirmKeyboard,
  dayLabel,
  escapeHtml,
  extensionsData,
  heading,
  meetupManageData,
  nextRow,
  organizersData,
  type Page,
  type Parent,
  pagedTitle,
  pageSize,
  paginate,
  publicationData,
  readableDay,
  readableMoment,
  screenText,
  shortDayLabel,
  subjectLine,
  submenuText,
  titleHtml,
  toArchive,
  toCard,
  toHidden,
  toManage,
  toMeetupManage,
  toMeetups,
  toMenu,
  truncateWellFormed,
  withNav,
  withPager,
} from "./kit.js";
import {
  type MaterialsOrigin,
  materialsAddData,
  materialsEdgeData,
  materialsFileData,
  materialsListData,
  materialsMoveData,
  materialsOrderData,
  materialsRemoveData,
} from "./materials-data.js";
import type { ScreenPhoto, ShownScreen } from "./show.js";

// Экраны сходки: списки, карточка и её подэкраны. Каждая функция — чистый
// сборщик: по данным возвращает экран, который отправит единый отправитель.

/** Сколько материалов карточка перечисляет сама; остальное — в «Материалах». */
const materialCardLimit = 20;
const materialDisplayTitleLimit = 80;
// Предел текста rich-сообщения Bot API (32768 символов).
const richTextLimit = 32768;

// Черновик получает название вторым шагом формы, и брошенный на первом вопросе
// остаётся с пустым: Telegram не принимает кнопку без текста, а строка списка
// и карточка без подписи не читаются.
export function meetupTitleLabel(title: string): string {
  return title.trim() === "" ? "Без названия" : title;
}

/**
 * Родитель карточки — список, в котором сходка стоит сейчас, а не путь, которым
 * человек пришёл. Отменённая, состоявшаяся и прошедшая — в архиве, и скрытость
 * здесь ничего не меняет; скрытая из остальных — в «Скрытых» у администратора,
 * а у организатора — в «Сходках»: свои черновики он видит в общем списке с
 * пометкой «скрыта», а «Скрытые сходки» живут в «Управлении», которого у него
 * нет (ADR-076, п. 9; PER-748).
 */
export function meetupParent(
  meetup: Pick<MeetupSnapshot, "lifecycle" | "visibility" | "schedule">,
  today: CommunityDay,
  administrator = true,
): Parent {
  const past =
    meetup.schedule !== undefined && isBeforeDay(meetup.schedule, today);
  if (meetup.lifecycle !== "planned" || past) return toArchive;
  return hiddenParent(meetup.visibility === "hidden", administrator);
}

function hiddenParent(hidden: boolean, administrator: boolean): Parent {
  return hidden && administrator ? toHidden : toMeetups;
}

// Подпись кнопки списка сходок (С-1А): «№ · дата · начало…конец», не длиннее
// 33 знаков, как в макете; начало и конец названия видны на узком экране.
const listButtonLimit = 33;
const listSeparator = " · ";
const listEllipsis = "…";
const prefixStopWords = new Set([
  "а",
  "без",
  "в",
  "во",
  "для",
  "до",
  "за",
  "и",
  "из",
  "или",
  "к",
  "на",
  "над",
  "не",
  "но",
  "о",
  "об",
  "от",
  "под",
  "по",
  "при",
  "про",
  "с",
  "со",
  "у",
]);
const suffixStopTokens = new Set(["—", "–", "-", "•"]);
// Минимальное начало, которое остаётся, если целому последнему слову нужно
// занять больше половины бюджета подписи (например, «Петербург»).
const minimumSuffixStart = 3;
const graphemeSegmenter = new Intl.Segmenter("ru", {
  granularity: "grapheme",
});

function pointsLength(value: string): number {
  return [...value].length;
}

function graphemes(value: string): string[] {
  return Array.from(graphemeSegmenter.segment(value), ({ segment }) => segment);
}

function takeStart(value: string, limit: number): string {
  const budget = Math.max(0, limit);
  let kept = "";
  let used = 0;
  for (const segment of graphemes(value)) {
    const size = pointsLength(segment);
    if (used + size > budget) break;
    kept += segment;
    used += size;
  }
  return kept;
}

function takeEnd(value: string, limit: number): string {
  const budget = Math.max(0, limit);
  let kept = "";
  let used = 0;
  for (const segment of graphemes(value).reverse()) {
    const size = pointsLength(segment);
    if (used + size > budget) break;
    kept = segment + kept;
    used += size;
  }
  return kept;
}

function fitPrefix(tokens: readonly string[], budget: number): string {
  const chosen: string[] = [];
  let used = 0;
  for (const token of tokens) {
    const add =
      chosen.length === 0 ? pointsLength(token) : pointsLength(token) + 1;
    if (used + add > budget) {
      if (chosen.length === 0 && budget > 0) {
        chosen.push(takeStart(token, budget));
      }
      break;
    }
    chosen.push(token);
    used += add;
  }
  while (
    chosen.length > 1 &&
    prefixStopWords.has((chosen.at(-1) ?? "").toLowerCase())
  ) {
    chosen.pop();
  }
  return chosen.join(" ");
}

function fitSuffix(
  tokens: readonly string[],
  halfBudget: number,
  maxBudget: number,
): string {
  let last = tokens.length - 1;
  while (last >= 0 && suffixStopTokens.has(tokens[last] ?? "")) {
    last -= 1;
  }
  if (last < 0) return "";
  const lastToken = tokens[last] ?? "";
  if (pointsLength(lastToken) > halfBudget) {
    const parts = lastToken.split(/[-‑–—]/u);
    const unit = parts.length > 1 ? (parts.at(-1) ?? lastToken) : lastToken;
    if (pointsLength(unit) > halfBudget && pointsLength(unit) <= maxBudget) {
      return unit;
    }
  }
  const chosen: string[] = [];
  let used = 0;
  for (let index = last; index >= 0; index -= 1) {
    const token = tokens[index] ?? "";
    if (suffixStopTokens.has(token)) {
      if (chosen.length === 0) continue;
      break;
    }
    const add =
      chosen.length === 0 ? pointsLength(token) : pointsLength(token) + 1;
    if (used + add <= halfBudget) {
      chosen.unshift(token);
      used += add;
      continue;
    }
    if (chosen.length === 0 && halfBudget > 0) {
      const tail = token.split(/[-‑–—]/u).at(-1) ?? token;
      chosen.unshift(
        pointsLength(tail) <= halfBudget ? tail : takeEnd(token, halfBudget),
      );
    }
    break;
  }
  return chosen.join(" ");
}

/**
 * Серединная обрезка подписи кнопки списка сходок (С-1А): начало и конец
 * названия остаются видны, город в конце названия не теряется. Предел —
 * знаки, а не единицы UTF-16; срез идёт по целым графемам, чтобы не разрезать
 * эмодзи организатора.
 */
function truncateMiddle(value: string, limit: number): string {
  const normalized = value.replace(/\s+/gu, " ").trim();
  if (pointsLength(normalized) <= limit) return normalized;
  if (limit <= 1) return listEllipsis;
  const tokens = normalized.split(" ").filter((token) => token !== "");
  if (tokens.length === 0) return listEllipsis;
  const budget = limit - 1;
  const halfBudget = Math.ceil(budget / 2);
  const maxSuffixBudget = Math.max(halfBudget, budget - minimumSuffixStart);
  const suffix = fitSuffix(tokens, halfBudget, maxSuffixBudget);
  const prefix = fitPrefix(tokens, budget - pointsLength(suffix));
  if (prefix !== "") return `${prefix}${listEllipsis}${suffix}`;
  return `${takeStart(normalized, budget)}${listEllipsis}`;
}

function meetupButton(
  meetup: MeetupSummary,
  today: CommunityDay,
  number?: number,
): [text: string, data: string] {
  const title = meetupTitleLabel(meetup.title);
  const data = `v1:view:${uuidToToken(meetup.id)}`;
  if (number === undefined) {
    return [
      buttonText(
        meetup.schedule === undefined
          ? title
          : `${dayLabel(meetup.schedule, today)} · ${title}`,
      ),
      data,
    ];
  }
  const prefix =
    meetup.schedule === undefined
      ? `${number}${listSeparator}`
      : `${number}${listSeparator}${shortDayLabel(meetup.schedule, today)}${listSeparator}`;
  const titleLimit = Math.max(1, listButtonLimit - pointsLength(prefix));
  return [buttonText(`${prefix}${truncateMiddle(title, titleLimit)}`), data];
}

function listLine(
  meetup: MeetupSummary,
  today: CommunityDay,
  marks?: string | readonly string[],
  number?: number,
): string {
  const title = titleHtml(meetup);
  const list =
    marks === undefined ? [] : typeof marks === "string" ? [marks] : marks;
  const tail = list.length === 0 ? "" : ` (${list.join(", ")})`;
  const marker = number === undefined ? "•" : `${number}.`;
  return meetup.schedule === undefined
    ? `${marker} ${title}${tail}`
    : `${marker} ${readableDay(meetup.schedule, today)} — ${title}${tail}`;
}

function listRows(
  page: Page<MeetupSummary>,
  today: CommunityDay,
  keyboard = new InlineKeyboard(),
  numbered = false,
): InlineKeyboard {
  const first = page.page * pageSize + 1;
  for (const [index, meetup] of page.items.entries()) {
    keyboard
      .text(
        ...meetupButton(meetup, today, numbered ? first + index : undefined),
      )
      .row();
  }
  return keyboard;
}

function listKeyboard(
  page: Page<MeetupSummary>,
  today: CommunityDay,
  pager: (page: number) => string,
  parent: Parent,
  numbered = false,
): InlineKeyboard {
  return withNav(
    withPager(
      listRows(page, today, new InlineKeyboard(), numbered),
      page,
      pager,
    ),
    parent,
  );
}

/**
 * «Сходки» — основной раздел (прежде «Ближайшие сходки»), ребёнок корневого
 * меню (PER-592), последний ряд — «‹ Меню». Первым рядом, над списком, —
 * действия раздела: «🗂 Архив», его дочерний экран, а держателю права заводить
 * сходки слева от него «✨ Создать» (PER-900, PER-957; подпись сокращена по
 * прогону 20.11 — PER-907). Список один, без секций: датированные по
 * возрастанию, ниже без даты с пометкой «Без даты». `newMeetupToken` — id
 * будущей сходки, рождённый при отрисовке.
 */
export function meetupsScreen(
  meetups: readonly MeetupSummary[],
  requestedPage: number,
  today: CommunityDay,
  newMeetupToken?: string,
): ShownScreen {
  const title = "Сходки";
  // Датированные идут первыми по возрастанию даты, без даты — ниже, в
  // порядке Meetups; страница режется по этому порядку.
  const dated = meetups.filter(
    (meetup): meetup is MeetupSummary & { schedule: CommunityDay } =>
      meetup.schedule !== undefined,
  );
  const ordered = [
    ...dated.sort((left, right) =>
      isBeforeDay(left.schedule, right.schedule)
        ? -1
        : isBeforeDay(right.schedule, left.schedule)
          ? 1
          : 0,
    ),
    ...meetups.filter((meetup) => meetup.schedule === undefined),
  ];
  const page = paginate(ordered, requestedPage);
  // Скрытую сходку видят только автор, люди из состава и администратор
  // (ADR-022, ADR-076, п. 9); без пометки она читалась бы в общем списке как
  // опубликованная. Пометка «Без даты» отличает сходки без даты внутри
  // единого списка (PER-957).
  const lines = page.items.map((meetup, index) =>
    listLine(
      meetup,
      today,
      [
        ...(meetup.visibility === "hidden" ? ["скрыта"] : []),
        ...(meetup.schedule === undefined ? ["Без даты"] : []),
      ],
      page.page * pageSize + index + 1,
    ),
  );
  return {
    id: "meetups",
    text:
      meetups.length === 0
        ? screenText(
            title,
            "Пока ни одной запланированной сходки нет.",
            newMeetupToken === undefined
              ? "Когда организатор создаст новую, она появится здесь."
              : `Новую создаёт кнопка «${createMeetupLabel}»: сначала это черновик, участники увидят сходку после публикации.`,
          )
        : screenText(pagedTitle(title, page), lines.join("\n")),
    keyboard: withNav(
      withPager(
        listRows(
          page,
          today,
          sectionActions(new InlineKeyboard(), newMeetupToken),
          true,
        ),
        page,
        (to) => `v1:nav:hub:${to}`,
      ),
      toMenu,
    ),
    format: "HTML",
  };
}

// Ряд действий «Сходок» одним рядом первым, над списком: «✨ Создать» и
// «🗂 Архив» — пара дизайн-кода (PER-957). Подпись создания короче прежней
// «➕ Создать сходку»: та обрезалась на телефоне (PER-907). Данные кнопки
// создания прежние, поэтому старая кнопка без знака работает как раньше.
function sectionActions(
  keyboard: InlineKeyboard,
  newMeetupToken: string | undefined,
): InlineKeyboard {
  if (newMeetupToken !== undefined) {
    keyboard.text(createMeetupLabel, `v1:manage:new:${newMeetupToken}:s`);
  }
  return keyboard
    .text(marked(pictogram.history, toArchive.name), toArchive.data)
    .row();
}

const archiveStatusLabels: Record<ArchivedMeetupSummary["status"], string> = {
  held: "состоялась",
  cancelled: "отменена",
  past: "прошла",
};

// Порядок задаёт Meetups (ListArchivedMeetups: новейшая дата первой, без даты —
// последними), поэтому архив не группируется и не пересортировывается.
export function archiveScreen(
  meetups: readonly ArchivedMeetupSummary[],
  requestedPage: number,
  today: CommunityDay,
): ShownScreen {
  const title = "Архив";
  const page = paginate(meetups, requestedPage);
  return {
    id: "archive",
    text:
      meetups.length === 0
        ? screenText(
            title,
            "Архив пока пуст.",
            "Сюда попадают отменённые, состоявшиеся и прошедшие сходки.",
          )
        : screenText(
            pagedTitle(title, page),
            page.items
              .map((meetup, index) =>
                listLine(
                  meetup,
                  today,
                  archiveStatusLabels[meetup.status],
                  page.page * pageSize + index + 1,
                ),
              )
              .join("\n"),
          ),
    keyboard: listKeyboard(
      page,
      today,
      (to) => `v1:nav:archive:${to}`,
      toMeetups,
      true,
    ),
    format: "HTML",
  };
}

// Незаконченный черновик и снятая с публикации сходка в контракте не
// различаются, поэтому раздел говорит о скрытых, а не о черновиках.
export function hiddenScreen(
  meetups: readonly MeetupSummary[],
  requestedPage: number,
  today: CommunityDay,
  // Родитель — группа «Сходки и объявления» (`manageItemParent`).
  parent: Parent = toManage,
): ShownScreen {
  const title = "Скрытые сходки";
  const hidden = meetups.filter((meetup) => meetup.visibility === "hidden");
  const page = paginate(hidden, requestedPage);
  return {
    id: "hidden",
    text:
      hidden.length === 0
        ? screenText(
            title,
            "Скрытых сходок нет.",
            "Здесь появляются черновики и сходки, снятые с публикации.",
          )
        : screenText(
            pagedTitle(title, page),
            page.items.map((meetup) => listLine(meetup, today)).join("\n"),
          ),
    keyboard: listKeyboard(
      page,
      today,
      (to) => `v1:manage:hidden:${to}`,
      parent,
    ),
    format: "HTML",
  };
}

export function materialTitle(material: MeetupMaterial, index: number): string {
  const title = material.title.trim();
  return title === "" ? `Материал ${index}` : title;
}

function displayMaterialTitle(material: MeetupMaterial, index: number): string {
  const title = materialTitle(material, index);
  return title.length <= materialDisplayTitleLimit
    ? title
    : `${truncateWellFormed(title, materialDisplayTitleLimit - 1)}…`;
}

// Строки людей карточки (ADR-076, п. 10): организаторы из состава в порядке
// вступления и отдельной строкой автор. Человека, которого назвать нечем, в
// строке нет; некого назвать — строки нет, без заглушки (PER-404).
function peopleLines(people: MeetupPeople | undefined): string[] {
  if (people === undefined) return [];
  const names = people.organizers.map((contact) =>
    contact.kind === "self" ? "ты" : contactName(contact),
  );
  const onlySelf =
    people.organizers.length === 1 && people.organizers[0]?.kind === "self";
  const organizers =
    names.length === 0
      ? []
      : onlySelf
        ? ["Ты организатор этой сходки"]
        : [
            `${names.length === 1 ? "Организатор" : "Организаторы"}: ${names.join(", ")}`,
          ];
  const author =
    people.author === undefined
      ? []
      : [
          people.author.kind === "self"
            ? "Ты автор этой сходки"
            : `Автор: ${contactName(people.author)}`,
        ];
  return [...organizers, ...author];
}

function contactName(
  contact: Extract<MeetupContact, { kind: "username" }>,
): string {
  return `@${escapeHtml(contact.telegramUsername)}`;
}

export function descriptionMessage(meetup: MeetupSnapshot) {
  return meetup.descriptionEntities?.length
    ? descriptionHtml(meetup.description, meetup.descriptionEntities, {
        customEmoji: true,
      })
    : plainDescription(meetup.description);
}

function renderDescription(meetup: MeetupSnapshot, presentation: string) {
  const html = descriptionMessage(meetup);
  return presentation === "rich" ? richDescription(html) : html;
}

/**
 * Строки карточки без заголовка и материалов: статус, люди, когда, где и
 * описание. Текст уже экранирован. Видимость — «видна» или «скрыта» — в
 * статусе видит только тот, кто управляет сходкой: остальным скрытая сходка
 * не показывается вовсе, а «видна» ничего им не говорит (решение владельца
 * 10 октября 2026 года).
 */
function cardLines(
  meetup: MeetupSnapshot,
  people: MeetupPeople | undefined,
  today: CommunityDay,
  manageable: boolean,
  presentation: "rich" | "plain",
  extensions: readonly string[] = [],
  /**
   * `false` — «Управление» показывает то же тело карточки, но статус и момент
   * публикации у него стоят строкой подменю, и второй раз их нет (PER-937).
   */
  includeStatus = true,
  attendeesCount?: number,
): string[] {
  const lifecycle =
    meetup.lifecycle === "cancelled"
      ? "отменена"
      : meetup.lifecycle === "held"
        ? "состоялась"
        : "запланирована";
  const visibility = meetup.visibility === "hidden" ? "скрыта" : "видна";
  return [
    ...(includeStatus
      ? [
          manageable
            ? `Статус: ${lifecycle}, ${visibility}`
            : `Статус: ${lifecycle}`,
          // Назначенный момент стоит сразу под статусом: «скрыта» без него
          // читается как «черновик забыт», а с ним — как «ждёт публикации».
          ...(meetup.publishAt === undefined
            ? []
            : [
                `Публикация назначена на ${readableMoment(meetup.publishAt, today)}`,
              ]),
        ]
      : []),
    // Люди стоят под статусом: организаторы, затем автор и счётчик пришедших (D-4).
    ...peopleLines(people),
    ...(attendeesCount !== undefined && attendeesCount > 0
      ? [`Были: ${attendeesCount}`]
      : []),
    "",
    marked(
      pictogram.when,
      `Когда: ${meetup.schedule === undefined ? "дата не задана" : readableMoment(meetup.schedule, today)}`,
    ),
    marked(
      pictogram.where,
      `Где: ${meetup.venue === "" ? "не указано" : escapeHtml(meetup.venue)}`,
    ),
    "",
    ...(extensions.length === 0 ? [] : [...extensions, ""]),
    meetup.description === ""
      ? emptyDescription
      : renderDescription(meetup, presentation),
  ];
}

// Пометка файла в списке материалов карточки (PER-594): фото, которое уже стоит
// постером над заголовком, пометки не несёт; фото без постера — в обычной
// карточке, после отказа Telegram или сверх предела постеров — «(фото)»,
// документ — «(файл)».
function fileMark(
  source: Extract<MeetupMaterial["source"], { kind: "file" }>,
  shown: ReadonlySet<string>,
): string {
  if (source.fileKind !== "photo") return " (файл)";
  return shown.has(source.fileId) ? "" : " (фото)";
}

// Строки расширений сходки — блок после «Когда» и «Где»: сейчас одна, строка
// аукциона (PER-594). Без аукциона блока нет. Экран «Управление» зовёт её тем
// же телом карточки (PER-937).
function auctionLines(view: {
  auction?: AuctionSummaryView | undefined;
  timeZone?: string | undefined;
  today: CommunityDay;
}): string[] {
  return view.auction === undefined
    ? []
    : [
        escapeHtml(
          auctionStateLine(view.auction, view.timeZone ?? "UTC", view.today),
        ),
      ];
}

// `shown` — файлы, которые карточка показала постерами над заголовком.
// `budget` — предел длины блока в знаках: описание формы допускает 3000
// знаков, а названия материалов — до 200 каждое, и список из двадцати
// заголовков вместе с описанием перевалил бы предел сообщения Telegram в 4096.
// Что не поместилось, называет хвост «…и ещё N», а полный список открывается
// разделом «Материалы» (PER-937, находка внешнего ревью).
function materialLines(
  meetup: MeetupSnapshot,
  shown: ReadonlySet<string> = new Set(),
  budget = Number.POSITIVE_INFINITY,
): string[] {
  if (meetup.materials.length === 0) return [];
  const header = marked(pictogram.materials, "Материалы:");
  // Место под хвост: он есть всегда, когда что-то не влезло.
  const tailReserve = 60;
  // Остаток меньше заголовка с хвостом — блока нет вовсе: он не должен
  // добавлять экрану ни одного знака сверх бюджета (находка внешнего ревью,
  // PER-937).
  if (Number.isFinite(budget) && budget < 1 + header.length + tailReserve) {
    return [];
  }
  const lines: string[] = [];
  const cap = Math.min(meetup.materials.length, materialCardLimit);
  let used = 1 + header.length;
  for (let index = 0; index < cap; index++) {
    const material = meetup.materials[index];
    if (material === undefined) break;
    const label = escapeHtml(displayMaterialTitle(material, index + 1));
    const line =
      material.source.kind === "message-link"
        ? `${index + 1}. <a href="${escapeHtml(material.source.url)}">${label}</a>`
        : `${index + 1}. ${label}${fileMark(material.source, shown)}`;
    const remaining = meetup.materials.length - index - 1;
    const reserve = Number.isFinite(budget) && remaining > 0 ? tailReserve : 0;
    if (used + 1 + line.length + reserve > budget) break;
    lines.push(line);
    used += 1 + line.length;
  }
  const hidden = meetup.materials.length - lines.length;
  return [
    "",
    header,
    ...lines,
    ...(hidden > 0 ? [`…и ещё ${hidden}. Открой раздел «Материалы».`] : []),
  ];
}

// Постеры карточки (дизайн-код, «Карточка сходки»): материалы-фото в порядке
// коллекции. Потолок держит карточку обозримой; остальные открываются из
// «Материалов».
const posterLimit = 10;

function posters(meetup: MeetupSnapshot): ScreenPhoto[] {
  return meetup.materials
    .flatMap((material) =>
      material.source.kind === "file" && material.source.fileKind === "photo"
        ? [material.source.fileId]
        : [],
    )
    .slice(0, posterLimit)
    .map((fileId, index) => ({ id: `p${index + 1}`, fileId }));
}

// Один постер стоит фотографией, несколько — каруселью: у карусели из одного
// кадра листать нечего.
function posterBlock(photos: readonly ScreenPhoto[]): string | undefined {
  const images = photos.map(
    (photo) => `<img src="tg://photo?id=${photo.id}"/>`,
  );
  if (images.length === 0) return undefined;
  return images.length === 1
    ? images[0]
    : `<tg-slideshow>${images.join("")}</tg-slideshow>`;
}

export type CardView = {
  meetup: MeetupSnapshot;
  people?: MeetupPeople | undefined;
  /** Нет — Notifications не ответил, и состояние подписки не показывается. */
  subscribed?: boolean | undefined;
  /**
   * Смотрящий управляет сходкой — организатор из состава или администратор
   * (ADR-076, п. 4): виден один вход «🛠 Управление».
   */
  manageable: boolean;
  /**
   * Смотрящий — администратор: скрытая сходка возвращает в его «Скрытые».
   * `false` — организатору, в «Сходки». Нет — как администратору.
   */
  administrator?: boolean;
  presentation: "rich" | "plain";
  today: CommunityDay;
  /**
   * `false` — карточка без постеров: так она приходит повторно, когда Telegram
   * не принял сообщение с фото, например файл больше недоступен.
   */
  posters?: boolean;
  /**
   * Аукцион сходки для строки его состояния (PER-594). Нет — аукциона нет,
   * бот без Auction или Auction не ответил: строки нет, без заглушки.
   */
  auction?: AuctionSummaryView;
  /** Пояс сообщества: в нём строка аукциона называет срок торгов. */
  timeZone?: string;
  /**
   * Сводка состава пришедших (D-4; PER-962): на карточке строка «Были: N» при
   * непустом составе и кнопка перехода на экран «Пришедшие» (также при отметке
   * «Я не был», чтобы человек мог вернуться в состав даже на пустом списке).
   */
  attendees?: MeetupAttendeesSummary;
};

// Без подписки карточка объясняет, что она даёт: кнопка настроек сходки
// появляется только после подписки, и иначе связь между ними не видна.
const unsubscribedHint =
  "Подпишись, чтобы получать изменения, материалы и сообщения организатора этой сходки.";

// Кнопки карточки — входы в разделы сходки, и каждая несёт знак своего
// раздела, тот же, что в тексте (решение владельца по прогону 14 октября 2026
// года, PER-644). Вход управления на карточке один и несёт знак 🛠 (PER-669,
// PER-910): всё остальное управление живёт за ним. Возврат «‹ …» знака не
// несёт.
const manageLabel = adminLabel("Управление");
const materialsLabel = (count: number) =>
  marked(pictogram.materials, `Материалы (${count})`);
// Внутри «Управления» знака 🛠 у кнопок нет (PER-910), но смысловые
// пиктограммы словаря у действий есть (PER-957): «✉️ Рассылка» и
// «👥 Организаторы» — его ряды. «Написать подписчикам» осталось подписью
// действия в вопросе и подтверждении рассылки (PER-937).
const broadcastLabel = marked(pictogram.mailing, "Рассылка");
const organizersLabel = marked(pictogram.organizers, "Организаторы");
export const subscribeLabel = marked(pictogram.on, "Подписаться на сходку");
export const unsubscribeLabel = marked(pictogram.off, "Отписаться");
export const meetupNotificationsLabel = marked(
  pictogram.settings,
  "Уведомления сходки",
);
// У карточки ведущего пара подписки несёт короткую подпись (PER-937): четыре
// ряда карточки не вмещают «Уведомления сходки» рядом с «Отписаться».
const organizerNotificationsLabel = marked(pictogram.settings, "Уведомления");

/**
 * Карточка сходки. Под ней не больше пяти рядов: материалы и расширения,
 * подписка с её настройками, вход «Управление» и возврат. Файлы открываются
 * из «Материалов», а всё остальное управление живёт за одним входом (PER-910).
 */
export function cardScreen(view: CardView): ShownScreen {
  const { meetup, manageable, presentation, today } = view;
  const token = uuidToToken(meetup.id);
  const keyboard = new InlineKeyboard();
  const editable = manageable && meetup.lifecycle !== "cancelled";
  if (editable || meetup.materials.length > 0) {
    keyboard.text(
      materialsLabel(meetup.materials.length),
      materialsListData("card", token),
    );
  }
  // Расширения сходки (PER-605; ADR-064, дополнение 2026-10-12) стоят в ряду
  // материалов: оба — содержимое сходки, и отдельным рядом они вывели бы
  // карточку организатора за пять рядов. Кнопка одна у всех и без состояния:
  // включённое расширение, включение и «расширений нет» показывает меню за
  // ней. Состояние аукциона карточка несёт строкой текста (PER-594), и сбой
  // Auction убирает только её.
  keyboard.text(extensionsLabel, extensionsData(token));
  nextRow(keyboard);
  // Дочерний экран «Пришедшие» (D-4; PER-962): показывается при непустом
  // составе или когда у смотрящего стоит отметка «Я не был» (иначе после
  // выхода последнего человека вернуться было бы неоткуда). Карточка держит
  // потолок в пять рядов.
  if (
    view.attendees !== undefined &&
    (view.attendees.count > 0 || view.attendees.viewerState === "declined")
  ) {
    keyboard
      .text(
        view.attendees.count > 0
          ? `Пришедшие (${view.attendees.count})`
          : "Пришедшие",
        attendeesViewData(token),
      )
      .row();
  }
  // Кнопка подписки рисуется только тогда, когда Notifications ответил:
  // состояние на ней — факт, а не заглушка. Настройки сходки решают, что
  // присылать по подписке, поэтому без подписки их входа нет. Когда
  // Notifications не ответил, вход остаётся: иначе один моргнувший ответ
  // отрезает экран целиком. У ведущего пара подписки короче (PER-937): четыре
  // ряда карточки не вмещают «Уведомления сходки» рядом с «Отписаться».
  const notificationsLabel = manageable
    ? organizerNotificationsLabel
    : meetupNotificationsLabel;
  if (view.subscribed === false) {
    keyboard.text(subscribeLabel, `v1:notify:sub:${token}:1`).row();
  } else {
    if (view.subscribed === true) {
      keyboard.text(unsubscribeLabel, `v1:notify:sub:${token}:0`);
    }
    keyboard.text(notificationsLabel, `v1:notify:settings:${token}`).row();
  }
  // Вход управления один (PER-910): поля, публикация, завершение и отмена,
  // рассылка и состав живут за ним. Он виден и у отменённой сходки — там
  // остаются рассылка и организаторы.
  if (manageable) {
    keyboard.text(manageLabel, meetupManageData(token)).row();
  }
  // Постеры — только в богатой карточке: обычное сообщение несёт либо текст,
  // либо файл, и с файлом оно перестало бы правиться на месте.
  const photos =
    presentation === "rich" && view.posters !== false ? posters(meetup) : [];
  const title = titleHtml(meetup);
  // Подсказка о подписке стоит под карточкой. Автору и организатору из
  // состава её нет: сообщения организатора этой сходки — их собственные
  // (прогон 14.10, №101).
  const hint =
    view.subscribed === false &&
    view.people?.author?.kind !== "self" &&
    view.people?.organizers.some((contact) => contact.kind === "self") !== true
      ? unsubscribedHint
      : undefined;
  const facts = cardLines(
    meetup,
    view.people,
    today,
    manageable,
    presentation,
    auctionLines(view),
    true,
    view.attendees?.count,
  );
  const posterText = posterBlock(photos);
  // Описание до 3000 знаков и двадцать названий материалов вместе перевалили
  // бы предел сообщения Telegram: список режется по остатку бюджета, полный
  // остаётся в «Материалах» (PER-937, находка внешнего ревью).
  const baseLength = cardText({
    title,
    body: facts,
    hint,
    presentation,
    posters: posterText,
  }).length;
  const body = [
    ...facts,
    ...materialLines(
      meetup,
      new Set(
        photos.flatMap((photo) => ("fileId" in photo ? [photo.fileId] : [])),
      ),
      telegramTextLimit - baseLength - 1,
    ),
  ];
  return {
    id: "card",
    text: cardText({
      title,
      body,
      hint,
      presentation,
      posters: posterText,
    }),
    keyboard: withNav(
      keyboard,
      meetupParent(meetup, today, view.administrator ?? true),
    ),
    format: presentation === "rich" ? "rich" : "HTML",
    ...(photos.length === 0 ? {} : { media: photos }),
  };
}

// Текст карточки и черновика: заголовок с телом, подсказка. Заголовок и тело
// уже экранированы, подсказка — нет. Исход действия карточка не несёт: он —
// свой экран (PER-472).
function cardText(parts: {
  title: string;
  body: readonly string[];
  hint?: string | undefined;
  presentation: "rich" | "plain";
  /**
   * Готовый блок постеров богатой карточки: стоит первым, над заголовком
   * (решение владельца 10 октября 2026 года).
   */
  posters?: string | undefined;
}): string {
  const { title, body, presentation, hint } = parts;
  // Подсказка в богатой карточке идёт тем же абзацем через пустую строку, как
  // блок материалов: отдельный `<p>` клиент ставит вплотную к последней строке
  // (прогон 14.10, №101).
  if (presentation === "rich") {
    const lines = hint === undefined ? body : [...body, "", escapeHtml(hint)];
    // Цитата или блок кода описания разрезают абзац (PER-902): пустой абзац
    // не рисуется. Переносы у края абзаца не снимаются: ими richDescription
    // оставляет пустые строки вокруг блоков (PER-954). Склейка не добавляет
    // `<br>` после открытого блока абзаца — иначе перед материалами и
    // подсказкой появлялась бы лишняя пустая строка.
    const joined = lines.reduce(
      (text, line, index) =>
        index === 0
          ? line
          : `${text}${text.endsWith("<p>") ? "" : "<br>"}${line}`,
      "",
    );
    const paragraphs = `<p>${joined}</p>`.replaceAll("<p></p>", "");
    return `${parts.posters ?? ""}<h1>${title}</h1>${paragraphs}`;
  }
  const card = `<b>${title}</b>\n\n${body.join("\n")}`;
  return hint === undefined ? card : `${card}\n\n${escapeHtml(hint)}`;
}

// Компактная шапка «Управления» и черновика (PER-971): одна строка людей —
// организаторы, автор и счётчик пришедших, — а не отдельные абзацы карточки.
function compactPeopleLine(
  people: MeetupPeople | undefined,
  attendeesCount?: number,
): string | undefined {
  const parts: string[] = [];
  if (people !== undefined) {
    const names = people.organizers.map((contact) =>
      contact.kind === "self" ? "ты" : contactName(contact),
    );
    if (names.length > 0) {
      parts.push(
        `${names.length === 1 ? "Организатор" : "Организаторы"}: ${names.join(", ")}`,
      );
    }
    if (people.author !== undefined) {
      parts.push(
        `Автор: ${people.author.kind === "self" ? "ты" : contactName(people.author)}`,
      );
    }
  }
  if (attendeesCount !== undefined) parts.push(`Были: ${attendeesCount}`);
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** Видимая длина HTML для предела Telegram: без тегов, сущности — один знак. */
function visibleHtmlLength(html: string): number {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#\d+|#x[0-9a-fA-F]+|[a-zA-Z]+);/g, "x").length;
}

// В rich-сообщении буквальный перевод строки внутри поля не рисуется:
// пользовательский текст с переносами после `escapeHtml` становится `<br>`.
function richLineBreaks(escaped: string): string {
  return escaped.replace(/\r?\n/g, "<br>");
}

function compactHeaderLines(view: {
  meetup: MeetupSnapshot;
  today: CommunityDay;
  people?: MeetupPeople | undefined;
  auction?: AuctionSummaryView | undefined;
  timeZone?: string | undefined;
  attendeesCount?: number | undefined;
  draft?: boolean;
  rich?: boolean;
}): string[] {
  const { meetup, today } = view;
  const state =
    view.draft === true && meetup.lifecycle === "planned"
      ? "Черновик · скрыта"
      : manageStateLine(meetup);
  const lines = [state];
  if (meetup.publishAt !== undefined) {
    lines.push(
      marked(
        pictogram.postpone,
        `Публикация: ${readableMoment(meetup.publishAt, today)}`,
      ),
    );
  }
  lines.push(
    marked(
      pictogram.when,
      `Когда: ${meetup.schedule === undefined ? "дата не задана" : readableMoment(meetup.schedule, today)}`,
    ),
  );
  const venue = meetup.venue === "" ? "не указано" : escapeHtml(meetup.venue);
  lines.push(
    marked(
      pictogram.where,
      `Где: ${view.rich === true ? richLineBreaks(venue) : venue}`,
    ),
  );
  const people = compactPeopleLine(view.people, view.attendeesCount);
  if (people !== undefined) lines.push(people);
  if (view.draft !== true) lines.push(...auctionLines(view));
  return lines;
}

// Тело полного описания для rich-блока: `richDescription` рассчитан на
// вставку внутрь `<p>` и сам закрывает/открывает абзац вокруг блоков.
function richDescriptionBody(meetup: MeetupSnapshot): string {
  return `<p>${richDescription(descriptionMessage(meetup))}</p>`.replaceAll(
    "<p></p>",
    "",
  );
}

function richDescriptionSection(meetup: MeetupSnapshot): string {
  return `<details><summary>${marked(pictogram.description, "Описание (развернуть)")}</summary>${richDescriptionBody(meetup)}</details>`;
}

// Строка списка материалов «Управления» и черновика: полное название без
// обрезки до 80 знаков и знак вида материала (PER-971). `(фото)`/`(файл)` из
// карточки здесь не нужны: вид уже назван знаком. В rich переводы строк
// названия рисуются `<br>`, в plain остаются переносами.
function summaryMaterialLine(
  material: MeetupMaterial,
  index: number,
  rich: boolean,
): string {
  const escaped = escapeHtml(materialTitle(material, index));
  const label = rich ? richLineBreaks(escaped) : escaped;
  const sign = materialKindSign(material);
  return material.source.kind === "message-link"
    ? `${index}. ${sign} <a href="${escapeHtml(material.source.url)}">${label}</a>`
    : `${index}. ${sign} ${label}`;
}

function summaryMaterialTail(hidden: number): string {
  return `…и ещё ${hidden}. Открой раздел «Материалы».`;
}

// Список материалов обычного сообщения (plain fallback): полные названия,
// режется только по остатку видимого текста Telegram 4096 с отсылкой в
// «Материалы». Сначала проверяется весь список целиком, без хвоста.
function summaryMaterialLines(
  meetup: MeetupSnapshot,
  budget: number,
): string[] {
  if (meetup.materials.length === 0) return [];
  const header = `${marked(pictogram.materials, `Материалы (${meetup.materials.length})`)}:`;
  const allLines = meetup.materials.map((material, index) =>
    summaryMaterialLine(material, index + 1, false),
  );
  const full = [header, ...allLines];
  if (Number.isFinite(budget) && visibleHtmlLength(full.join("\n")) <= budget) {
    return full;
  }
  if (!Number.isFinite(budget)) return full;
  const lines: string[] = [];
  let blockLength = visibleHtmlLength(header);
  for (let index = 0; index < allLines.length; index++) {
    const line = allLines[index];
    if (line === undefined) break;
    const candidateLength = blockLength + 1 + visibleHtmlLength(line);
    const remaining = allLines.length - index - 1;
    const reserve =
      remaining > 0 ? 1 + visibleHtmlLength(summaryMaterialTail(remaining)) : 0;
    if (candidateLength + reserve > budget) break;
    lines.push(line);
    blockLength = candidateLength;
  }
  const hidden = allLines.length - lines.length;
  const tail = summaryMaterialTail(hidden);
  const withTail = [header, ...lines, tail];
  return visibleHtmlLength(withTail.join("\n")) <= budget ? withTail : [];
}

// Секция материалов rich-сообщения: сворачиваемый `<details>` с полными
// названиями; сначала берётся весь список целиком, а при реальном превышении
// предела rich-текста 32768 он режется с фактическим хвостом; полный список
// остаётся в разделе «Материалы» карточки или черновика.
function richSummaryMaterialSection(
  meetup: MeetupSnapshot,
  budget: number,
): string {
  if (meetup.materials.length === 0) return "";
  const summary = marked(
    pictogram.materials,
    `Материалы (${meetup.materials.length})`,
  );
  const open = `<details><summary>${summary}</summary><p>`;
  const close = "</p></details>";
  const sectionOf = (lines: readonly string[]) =>
    `${open}${lines.join("<br>")}${close}`;
  const allLines = meetup.materials.map((material, index) =>
    summaryMaterialLine(material, index + 1, true),
  );
  const full = sectionOf(allLines);
  if (full.length <= budget) return full;
  const lines: string[] = [];
  for (let index = 0; index < allLines.length; index++) {
    const line = allLines[index];
    if (line === undefined) break;
    const candidateLines = [...lines, line];
    const remaining = allLines.length - index - 1;
    const candidate = sectionOf(
      remaining > 0
        ? [...candidateLines, summaryMaterialTail(remaining)]
        : candidateLines,
    );
    if (candidate.length > budget) break;
    lines.push(line);
  }
  const hidden = allLines.length - lines.length;
  if (hidden === 0) return sectionOf(lines);
  const withTail = sectionOf([...lines, summaryMaterialTail(hidden)]);
  return withTail.length <= budget ? withTail : "";
}

/**
 * Черновик формы создания (PER-937, PER-971): компактная шапка наверху,
 * полное описание и материалы в сворачиваемых секциях rich-сообщения или их
 * полным текстом в plain-режиме. Под ней — поля парами с едиными
 * пиктограммами, материалы и публикация. Выйти можно в любой момент:
 * черновик остаётся в «Скрытых» администратора, а у организатора — в
 * «Сходках» с пометкой «скрыта».
 */
export function draftScreen(view: {
  meetup: MeetupSnapshot;
  presentation: "rich" | "plain";
  today: CommunityDay;
  people?: MeetupPeople | undefined;
  administrator?: boolean;
}): ShownScreen {
  const { meetup, presentation, today } = view;
  const token = uuidToToken(meetup.id);
  const keyboard = new InlineKeyboard()
    .text(marked(pictogram.title, "Название"), `v1:manage:draft:${token}:title`)
    .text(
      marked(pictogram.description, "Описание"),
      `v1:manage:draft:${token}:description`,
    )
    .row()
    .text(
      marked(pictogram.when, "Дата и время"),
      `v1:manage:draft:${token}:schedule`,
    )
    .text(marked(pictogram.where, "Место"), `v1:manage:draft:${token}:venue`)
    .row()
    // Материалы прикрепляются до публикации тем же шагом, что с карточки
    // (PER-913). Возврат с их экрана — «‹ Черновик», поэтому домен `md`.
    .text(
      materialsLabel(meetup.materials.length),
      materialsListData("draft", token),
    )
    .row()
    // `d` — источник выбора: «Отмена» под ним вернёт на черновик. При
    // назначенном моменте пара называет перенос, а не отложенную публикацию.
    .text(
      marked(pictogram.publish, "Опубликовать"),
      `v1:manage:republish:${token}:d`,
    )
    .text(
      marked(
        pictogram.postpone,
        meetup.publishAt === undefined ? "Отложить" : "Перенести",
      ),
      // `d` — источник вопроса: «Отмена» под ним вернёт на черновик.
      `v1:manage:publish-later:${token}:d`,
    );
  const title = titleHtml(meetup);
  const headerLines = compactHeaderLines({
    meetup,
    today,
    people: view.people,
    draft: true,
    rich: presentation === "rich",
  });
  if (presentation === "rich") {
    const parts = [`<h1>${title}</h1>`, `<p>${headerLines.join("<br>")}</p>`];
    parts.push(
      meetup.description === ""
        ? `<p><em>${emptyDescription}</em></p>`
        : richDescriptionSection(meetup),
    );
    if (meetup.materials.length > 0) {
      const section = richSummaryMaterialSection(
        meetup,
        richTextLimit - parts.join("").length,
      );
      if (section !== "") parts.push(section);
    }
    return {
      id: "draft",
      text: parts.join(""),
      keyboard: withNav(
        keyboard,
        hiddenParent(true, view.administrator ?? true),
      ),
      format: "rich",
    };
  }
  const base = [
    `<b>${title}</b>`,
    headerLines.join("\n"),
    meetup.description === "" ? emptyDescription : descriptionMessage(meetup),
  ].join("\n\n");
  const materials = summaryMaterialLines(
    meetup,
    telegramTextLimit - visibleHtmlLength(base) - 2,
  );
  return {
    id: "draft",
    text: materials.length === 0 ? base : `${base}\n\n${materials.join("\n")}`,
    keyboard: withNav(keyboard, hiddenParent(true, view.administrator ?? true)),
    format: "HTML",
  };
}

// Строка состояния «Управления» (PER-910): слова дизайн-кода — «Запланирована»,
// «Состоялась», «Отменена» и «видна в списке» или «скрыта». У отменённой
// видимость ничего не значит: она в архиве.
function manageStateLine(
  meetup: Pick<MeetupSnapshot, "lifecycle" | "visibility">,
): string {
  if (meetup.lifecycle === "cancelled") return "Отменена";
  const lifecycle =
    meetup.lifecycle === "held" ? "Состоялась" : "Запланирована";
  return `${lifecycle} · ${meetup.visibility === "hidden" ? "скрыта" : "видна в списке"}`;
}

/**
 * «Управление» сходкой (PER-910, PER-937, PER-971): единственный вход её
 * управления. Компактная шапка наверху — статус, публикация, дата, место,
 * люди, «Были: N» и строка аукциона; полное описание и материалы — в
 * сворачиваемых секциях rich-сообщения или полным текстом в plain-режиме.
 * Действия не зависят от раскрытия секций: «Редактировать» (подэкран с
 * четырьмя полями), «Статус и публикация» (обратимая публикация сверху,
 * необратимые завершение и отмена снизу), «Анонсы» с рассылкой и состав.
 * У отменённой сходки остаются «Анонсы» и рассылка с составом, у скрытой нет
 * ни анонсов, ни рассылки. За «Анонсами» — список постов сходки и правка их
 * текста (PER-940).
 */
export type ManageView = {
  meetup: MeetupSnapshot;
  people?: MeetupPeople | undefined;
  /** Аукцион сходки для строки его состояния: тот же, что у карточки. */
  auction?: AuctionSummaryView | undefined;
  today: CommunityDay;
  timeZone?: string | undefined;
  /** Чат сообщества задан: вход «Анонсы» есть у опубликованной и отменённой. */
  announce: boolean;
  /** Сводка состава пришедших для строки «Были: N» в шапке (D-4). */
  attendees?: MeetupAttendeesSummary;
  /** Режим представления процесса: rich со сворачиваемыми секциями или plain. */
  presentation?: "rich" | "plain" | undefined;
};

export function meetupManageScreen(view: ManageView): ShownScreen {
  const { meetup, today, announce } = view;
  const presentation = view.presentation ?? "plain";
  const token = uuidToToken(meetup.id);
  const keyboard = new InlineKeyboard();
  // У отменённой сходки полей, публикации и завершения нет: Meetups их и не
  // примет, а честнее не показывать входы в отказ.
  if (meetup.lifecycle !== "cancelled") {
    keyboard
      .text(marked(pictogram.edit, "Изменить"), `v1:manage:fields:${token}`)
      .text(marked(pictogram.status, "Статус"), publicationData(token))
      .row();
  }
  // Анонс и рассылка — один ряд. У скрытой сходки нет ни нового анонса
  // (решение владельца 09.12.2026, PER-937), ни рассылки (PER-954): писать
  // подписчикам не о чем. У отменённой «Анонсы» открывают список: новый
  // анонс там недоступен, а существующие правятся (PER-940), рассылка
  // остаётся — сообщить об отмене законный повод.
  const broadcastAvailable =
    meetup.lifecycle === "cancelled" || meetup.visibility === "visible";
  if (announce && broadcastAvailable) {
    keyboard
      .text(
        marked(pictogram.announcements, "Анонсы"),
        announceMeetupData(token),
      )
      .text(broadcastLabel, `v1:bc:m:${token}`)
      .row();
  } else if (broadcastAvailable) {
    keyboard.text(broadcastLabel, `v1:bc:m:${token}`).row();
  }
  // Написать подписчикам можно и об отменённой сходке: сообщить им об отмене
  // — законный повод, и Notifications жизненный цикл при рассылке не
  // фильтрует. Состав отменённой сходки тоже открыт: снятие и выход Meetups
  // принимает и у неё.
  keyboard.text(organizersLabel, organizersData(token)).row();
  // Правка состава пришедших (ADR-088, п. 2; PER-962): доступна организатору и
  // администратору на Planned, Held, скрытой и Cancelled (на отменённой —
  // удаление строк без добавления). Счётчик — по макету PER-971.
  const attendeesLabel =
    view.attendees !== undefined && view.attendees.count > 0
      ? `Пришедшие (${view.attendees.count})`
      : "Пришедшие";
  keyboard.text(attendeesLabel, attendeesManageData(token)).row();
  const headerLines = compactHeaderLines({
    meetup,
    today,
    people: view.people,
    auction: view.auction,
    timeZone: view.timeZone,
    attendeesCount: view.attendees?.count,
    rich: presentation === "rich",
  });
  if (presentation === "rich") {
    const parts = [
      "<h1>Управление</h1>",
      `<p><i>${titleHtml(meetup)}</i></p>`,
      `<p>${headerLines.join("<br>")}</p>`,
    ];
    parts.push(
      meetup.description === ""
        ? `<p><em>${emptyDescription}</em></p>`
        : richDescriptionSection(meetup),
    );
    if (meetup.materials.length > 0) {
      const section = richSummaryMaterialSection(
        meetup,
        richTextLimit - parts.join("").length,
      );
      if (section !== "") parts.push(section);
    }
    return {
      id: "meetup-manage",
      text: parts.join(""),
      keyboard: withNav(keyboard, toCard(token)),
      format: "rich",
    };
  }
  const base = submenuText(
    "Управление",
    meetup,
    headerLines.join("\n"),
    meetup.description === "" ? emptyDescription : descriptionMessage(meetup),
  );
  const materials = summaryMaterialLines(
    meetup,
    telegramTextLimit - visibleHtmlLength(base) - 2,
  );
  return {
    id: "meetup-manage",
    text: materials.length === 0 ? base : `${base}\n\n${materials.join("\n")}`,
    keyboard: withNav(keyboard, toCard(token)),
    format: "HTML",
  };
}

/** Возврат в «Анонсы» сходки (PER-940). */
export function toAnnouncements(token: string): Parent {
  return { name: "Анонсы", data: announceMeetupData(token) };
}

/**
 * Анонс сходки для списка «Анонсы» (PER-940): материал-ссылка, подтверждённый
 * записью KV. Момент публикации и превью необязательны — у записей до PER-940
 * их нет, и список показывает «Анонс #N».
 */
export type AnnouncementEntry = {
  materialToken: string;
  url: string;
  publishedAt?: number | undefined;
  preview?: string | undefined;
};

type AnnouncementMoment = CommunityDay & { hours: number; minutes: number };

function announcementMomentOf(
  publishedAt: number,
  timeZone: string,
): AnnouncementMoment | undefined {
  try {
    const local = communityLocalTime(
      new Date(publishedAt).toISOString(),
      timeZone,
    );
    return {
      year: local.year,
      month: local.month,
      day: local.day,
      hours: local.hours,
      minutes: local.minutes,
    };
  } catch {
    return undefined;
  }
}

function announcementDayKey(day: CommunityDay): string {
  return `${day.year}-${day.month}-${day.day}`;
}

function announcementTimeLabel(moment: AnnouncementMoment): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(moment.hours)}:${pad(moment.minutes)}`;
}

/**
 * Подпись строки списка — кнопка на всю ширину: «9 декабря · «превью»», а
 * если в этот день у сходки больше одного анонса, добавляется время:
 * «9 декабря, 14:30 · «превью»» (PER-958). Ведущего номера нет — порядок
 * задают дата и листание; старые записи без даты и превью называются
 * «Анонс #N», отсутствие одного из полей не прячет второе.
 */
function announcementLabel(
  entry: AnnouncementEntry,
  number: number,
  today: CommunityDay,
  timeZone: string,
  dayCounts: ReadonlyMap<string, number>,
): string {
  const moment =
    entry.publishedAt === undefined
      ? undefined
      : announcementMomentOf(entry.publishedAt, timeZone);
  const withTime =
    moment !== undefined &&
    (dayCounts.get(announcementDayKey(moment)) ?? 0) > 1;
  const date =
    moment === undefined
      ? undefined
      : withTime
        ? `${dayLabel(moment, today)}, ${announcementTimeLabel(moment)}`
        : dayLabel(moment, today);
  const preview =
    entry.preview === undefined || entry.preview.trim() === ""
      ? undefined
      : `«${entry.preview.trim()}»`;
  if (date === undefined && preview === undefined) return `Анонс #${number}`;
  return buttonText(
    [date, preview]
      .filter((part): part is string => part !== undefined)
      .join(" · "),
  );
}

/**
 * Экран «Анонсы» (PER-940): список постов сходки, подтверждённых реестром.
 * «Новый анонс» стоит только у опубликованной неотменённой сходки; у
 * отменённой список остаётся, чтобы править существующие посты. Возврат —
 * «‹ Управление».
 */
export function meetupAnnouncementsScreen(view: {
  meetup: MeetupSnapshot;
  entries: readonly AnnouncementEntry[];
  canCreate: boolean;
  requestedPage: number;
  today: CommunityDay;
  timeZone: string;
}): ShownScreen {
  const { meetup, entries, today, timeZone } = view;
  const token = uuidToToken(meetup.id);
  const page = paginate(entries, view.requestedPage);
  const first = page.page * pageSize;
  const dayCounts = new Map<string, number>();
  for (const entry of entries) {
    if (entry.publishedAt === undefined) continue;
    const moment = announcementMomentOf(entry.publishedAt, timeZone);
    if (moment === undefined) continue;
    const key = announcementDayKey(moment);
    dayCounts.set(key, (dayCounts.get(key) ?? 0) + 1);
  }
  const keyboard = new InlineKeyboard();
  for (const [index, entry] of page.items.entries()) {
    keyboard
      .text(
        announcementLabel(entry, first + index + 1, today, timeZone, dayCounts),
        announcementItemData(token, entry.materialToken),
      )
      .row();
  }
  withPager(keyboard, page, (target) => announcementsData(token, target));
  if (view.canCreate) {
    keyboard.text("Новый анонс", newAnnouncementData(token)).row();
  }
  const body =
    entries.length === 0
      ? ["Анонсов пока нет."]
      : ["Выбери анонс, чтобы открыть пост в чате или изменить его текст."];
  if (!view.canCreate) {
    body.push(
      "Новый анонс отменённой сходки опубликовать нельзя. Существующие посты открываются и правятся здесь.",
    );
  }
  return {
    id: "meetup-announcements",
    text: submenuText("Анонсы", meetup, ...body),
    keyboard: withNav(keyboard, toMeetupManage(token)),
    format: "HTML",
  };
}

/**
 * Подэкран выбранного анонса: ссылка на пост, правка текста и возврат в
 * список. Заголовок — «Анонс», предмет — название сходки.
 */
export function meetupAnnouncementScreen(view: {
  meetup: MeetupSnapshot;
  entry: AnnouncementEntry;
  number: number;
  today: CommunityDay;
  timeZone: string;
}): ShownScreen {
  const { meetup, entry, today, timeZone } = view;
  const token = uuidToToken(meetup.id);
  const day =
    entry.publishedAt === undefined
      ? undefined
      : announcementMomentOf(entry.publishedAt, timeZone);
  const date = day === undefined ? undefined : dayLabel(day, today);
  const preview =
    entry.preview === undefined || entry.preview.trim() === ""
      ? undefined
      : `«${escapeHtml(entry.preview.trim())}»`;
  return {
    id: "meetup-announcement",
    text: submenuText(
      "Анонс",
      meetup,
      date === undefined
        ? `Пост №${view.number} в чате сообщества.`
        : `Пост в чате сообщества от ${date}.`,
      preview,
    ),
    keyboard: withNav(
      new InlineKeyboard()
        .url("Открыть в чате", entry.url)
        .row()
        .text(
          "Изменить текст",
          announcementEditTextData(token, entry.materialToken),
        )
        .row(),
      toAnnouncements(token),
    ),
    format: "HTML",
  };
}

/**
 * «Редактировать» — подэкран полей «Управления» (PER-937): четыре поля парами,
 * каждое задаёт прежний вопрос правки с текущим значением. Возврат —
 * «‹ Управление».
 */
export function meetupEditScreen(meetup: MeetupSnapshot): ShownScreen {
  const token = uuidToToken(meetup.id);
  return {
    id: "meetup-edit",
    text: submenuText(
      "Редактировать",
      meetup,
      "Выбери поле: бот покажет текущее значение и спросит новое.",
    ),
    keyboard: withNav(
      new InlineKeyboard()
        .text(
          marked(pictogram.title, "Название"),
          `v1:manage:field:${token}:title`,
        )
        .text(
          marked(pictogram.description, "Описание"),
          `v1:manage:field:${token}:description`,
        )
        .row()
        .text(
          marked(pictogram.when, "Дата и время"),
          `v1:manage:field:${token}:schedule`,
        )
        .text(
          marked(pictogram.where, "Место"),
          `v1:manage:field:${token}:venue`,
        )
        .row(),
      toMeetupManage(token),
    ),
    format: "HTML",
  };
}

// Общая форма действий смены состояния: кадр подтверждения и повтор после
// конфликта версий говорят об одном и том же действии одними словами.
// Необратимость конечной стадии называет строка `irreversible`, и такое «Да»
// красное; скрытие и снятие отложенной публикации обратимы и цвета не несут
// (решение владельца 10 октября 2026 года).
export const stateActionCopy: Record<
  MeetupStateAction,
  {
    question: string;
    label: string;
    yes: string;
    confirmAction: string;
    irreversible?: string;
  }
> = {
  unpublish: {
    question: "Скрыть сходку из общего списка?",
    label: marked(pictogram.hide, "Скрыть"),
    yes: "Да, скрыть из списка",
    confirmAction: "confirm-unpublish",
  },
  cancel: {
    question: "Отменить сходку?",
    label: marked(pictogram.cancel, "Отменить"),
    yes: "Да, отменить сходку",
    confirmAction: "confirm-cancel",
    irreversible: "Отменить нельзя: отменённая сходка в план не возвращается.",
  },
  hold: {
    question: "Отметить сходку состоявшейся?",
    label: marked(pictogram.meetupHeld, "Состоялась"),
    yes: "Да, отметить состоявшейся",
    confirmAction: "confirm-hold",
    irreversible:
      "Отменить нельзя: состоявшаяся сходка в план не возвращается.",
  },
  unschedule: {
    question: "Отменить отложенную публикацию?",
    label: marked(pictogram.no, "Снять отложенную"),
    yes: "Да, отменить публикацию",
    confirmAction: "confirm-unschedule",
  },
};

/**
 * «Да» подтверждения смены состояния. Версия — та, которую человек видел:
 * правка между экраном и нажатием даёт конфликт, а не команду поверх неё
 * (PER-472). Самая длинная строка — `confirm-unschedule` с токеном и девятью
 * цифрами версии, 61 байт из 64.
 */
export function confirmStateCallback(
  action: MeetupStateAction,
  token: string,
  version: number,
): string {
  return `v1:manage:${stateActionCopy[action].confirmAction}:${token}:${version}`;
}

/**
 * «Статус и публикация» (PER-937) — прежние «Публикация» и «Завершить или
 * отменить» одним экраном: обратимая видимость и момент отложенной публикации
 * сверху, необратимые завершение и отмена снизу, каждое со своим
 * подтверждением с красным «Да». Старые данные `v1:manage:publication` и
 * `v1:manage:finish` из прошлых сообщений открывают его же.
 */
export function meetupStatusScreen(
  meetup: MeetupSnapshot,
  today: CommunityDay,
): ShownScreen {
  const token = uuidToToken(meetup.id);
  const keyboard = new InlineKeyboard();
  if (meetup.visibility === "visible") {
    keyboard
      .text(stateActionCopy.unpublish.label, `v1:manage:unpublish:${token}`)
      .row();
  } else {
    // Отложенность — выбор момента внутри публикации, а не отдельный сценарий
    // (ADR-024): кнопка стоит рядом с «Опубликовать», а назначенный момент
    // меняется тем же вопросом.
    keyboard
      .text(
        marked(pictogram.publish, "Опубликовать"),
        `v1:manage:republish:${token}`,
      )
      .text(
        marked(
          pictogram.postpone,
          meetup.publishAt === undefined ? "Отложить" : "Перенести",
        ),
        `v1:manage:publish-later:${token}`,
      )
      .row();
    if (meetup.publishAt !== undefined) {
      // Снятие отложенной публикации обратимо с того же экрана — момент
      // назначается заново — и наружу не выходит, поэтому без подтверждения
      // (решение владельца 10 октября 2026 года). Кнопка сразу несёт версию.
      keyboard
        .text(
          stateActionCopy.unschedule.label,
          confirmStateCallback("unschedule", token, meetup.version),
        )
        .row();
    }
  }
  if (meetup.lifecycle === "planned") {
    keyboard
      .text(stateActionCopy.hold.label, `v1:manage:hold:${token}`)
      .text(stateActionCopy.cancel.label, `v1:manage:cancel:${token}`)
      .row();
  }
  return {
    id: "meetup-status",
    text: submenuText(
      "Статус и публикация",
      meetup,
      manageStateLine(meetup),
      meetup.publishAt === undefined
        ? undefined
        : `Публикация назначена на ${readableMoment(meetup.publishAt, today)}`,
    ),
    keyboard: withNav(keyboard, toMeetupManage(token)),
    format: "HTML",
  };
}

/**
 * Выбор публикации (PER-844): сходка станет видна участникам. Оповещение о
 * новой сходке уходит только по первой кнопке и только при первой публикации;
 * возврат после снятия по-прежнему оповещает подписчиков самой сходки.
 * Кнопки несут версию, которую человек видит; «Отмена» возвращает туда, где
 * нажали «Опубликовать». С черновика бывает только первая публикация.
 */
export function publishConfirmScreen(confirm: {
  meetup: Pick<MeetupSnapshot, "id" | "title" | "version">;
  /** Где нажали «Опубликовать»: на черновике или в «Публикации». */
  origin: "draft" | "publication";
}): ShownScreen {
  const token = uuidToToken(confirm.meetup.id);
  const notifyData =
    confirm.origin === "draft"
      ? `v1:manage:publish:${token}:${confirm.meetup.version}`
      : `v1:manage:confirm-publish:${token}:${confirm.meetup.version}`;
  return {
    id: "publish-confirm",
    text: [
      heading("Опубликовать сходку?"),
      "",
      subjectLine(meetupTitleLabel(confirm.meetup.title)),
      "Сходка станет видна участникам. Оповещение о новой сходке уходит только по первой кнопке и только при первой публикации.",
    ].join("\n"),
    keyboard: publishChoiceKeyboard({
      notifyData,
      silentData: `${notifyData}:s`,
      cancelData:
        confirm.origin === "draft"
          ? `v1:manage:draft:${token}`
          : publicationData(token),
    }),
    format: "HTML",
  };
}

export function publishChoiceKeyboard(choice: {
  notifyData: string;
  silentData: string;
  cancelData: string;
}): InlineKeyboard {
  return new InlineKeyboard()
    .text("Опубликовать и оповестить", choice.notifyData)
    .row()
    .text("Опубликовать без оповещения", choice.silentData)
    .row()
    .text(cancelLabel, choice.cancelData);
}

/** Подтверждение смены состояния по снимку, который человек видит. */
export function stateConfirmScreen(confirm: {
  action: MeetupStateAction;
  meetup: Pick<MeetupSnapshot, "id" | "title" | "version">;
  /** Куда возвращает «Нет»: экран, с которого подтверждение открыто. */
  back: string;
  /** Отмена сходки с идущими торгами называет последствие для аукциона. */
  consequence?: AuctionCancelConsequence;
}): ShownScreen {
  const copy = stateActionCopy[confirm.action];
  const consequence = confirm.consequence;
  const token = uuidToToken(confirm.meetup.id);
  return {
    // Обратимое и необратимое подтверждения — разные записи каталога: по ним
    // линтер знает, обязан ли «Да» быть красным.
    id:
      copy.irreversible === undefined ? "state-confirm" : "state-final-confirm",
    text: [
      heading(copy.question),
      "",
      subjectLine(meetupTitleLabel(confirm.meetup.title)),
      ...(consequence === undefined
        ? []
        : [
            escapeHtml(
              auctionCancelConsequence(
                consequence.kind === "trading" ? consequence.sold : undefined,
              ),
            ),
          ]),
      ...(copy.irreversible === undefined ? [] : [copy.irreversible]),
    ].join("\n"),
    keyboard: confirmKeyboard({
      yes: copy.yes,
      yesData: confirmStateCallback(
        confirm.action,
        token,
        confirm.meetup.version,
      ),
      noData: confirm.back,
      irreversible: copy.irreversible !== undefined,
    }),
    format: "HTML",
  };
}

function materialKindSign(material: MeetupMaterial): string {
  if (material.source.kind === "message-link") return pictogram.link;
  return material.source.fileKind === "photo"
    ? pictogram.photo
    : pictogram.file;
}

/** Подпись полноширинной кнопки открытия: «№ · значок Название…» (PER-972). */
function materialOpenLabel(material: MeetupMaterial, number: number): string {
  return buttonText(
    `${number} · ${materialKindSign(material)} ${materialTitle(material, number)}`,
  );
}

function materialsBody(
  meetup: MeetupSnapshot,
  page: Page<MeetupMaterial>,
  first: number,
): string {
  if (meetup.materials.length === 0) return "Пока ничего не прикреплено.";
  return page.items
    .map(
      (material, index) =>
        `${first + index + 1}. ${materialKindSign(material)} ${escapeHtml(materialTitle(material, first + index + 1))}`,
    )
    .join("\n");
}

/**
 * Просмотр материалов (PER-972, С-4А): полноширинные кнопки открытия
 * `№ · значок Название` и пара действий организатора под списком
 * `[📎 Прикрепить] [↕️ Порядок]` (только при >= 1 материале; у участника и на
 * отменённой сходке пары нет).
 */
export function materialsScreen(
  meetup: MeetupSnapshot,
  canManage: boolean,
  requestedPage: number,
  origin: MaterialsOrigin,
): ShownScreen {
  const token = uuidToToken(meetup.id);
  const page = paginate(meetup.materials, requestedPage);
  const first = page.page * pageSize;
  const keyboard = new InlineKeyboard();
  // На отменённой сходке менять материалы нельзя: скрываем управляющие
  // кнопки (PER-939, PER-972).
  const canEdit = canManage && meetup.lifecycle !== "cancelled";
  for (const [index, material] of page.items.entries()) {
    const number = first + index + 1;
    const materialToken = uuidToToken(material.id);
    const openLabel = materialOpenLabel(material, number);
    if (material.source.kind === "message-link") {
      // С PER-940 правки текста поста здесь нет: она переехала в «Анонсы».
      keyboard.url(openLabel, material.source.url);
    } else {
      keyboard.text(openLabel, materialsFileData(origin, token, materialToken));
    }
    keyboard.row();
  }
  withPager(keyboard, page, (to) => materialsListData(origin, token, to));
  if (canEdit) {
    nextRow(keyboard);
    keyboard.text(
      marked(pictogram.materials, "Прикрепить"),
      materialsAddData(origin, token),
    );
    if (meetup.materials.length > 0) {
      keyboard.text(
        marked(pictogram.order, "Порядок"),
        materialsOrderData(
          origin,
          token,
          page.page > 0 ? page.page : undefined,
        ),
      );
    }
  }
  return {
    id: "materials",
    text: submenuText(
      pagedTitle("Материалы", page),
      meetup,
      materialsBody(meetup, page, first),
    ),
    keyboard: withNav(
      keyboard,
      origin === "draft"
        ? { name: "Черновик", data: `v1:manage:draft:${token}` }
        : toCard(token),
    ),
    format: "HTML",
  };
}

/**
 * Режим порядка и удаления «Материалы · порядок» (PER-972, С-4А): плотные
 * ряды `[N] [↑] [↓] [🗑]`, крайние стрелки остаются на месте, возврат —
 * канонический «‹ Материалы» в тот же источник и ту же страницу.
 */
export function materialsOrderScreen(
  meetup: MeetupSnapshot,
  canManage: boolean,
  requestedPage: number,
  origin: MaterialsOrigin,
): ShownScreen {
  const token = uuidToToken(meetup.id);
  const page = paginate(meetup.materials, requestedPage);
  const first = page.page * pageSize;
  const keyboard = new InlineKeyboard();
  const canEdit = canManage && meetup.lifecycle !== "cancelled";
  const canReorder = canEdit && /^[1-9]\d{0,8}$/.test(String(meetup.version));
  const pageNumber = page.page > 0 ? page.page : undefined;
  for (const [index, material] of page.items.entries()) {
    const number = first + index + 1;
    const materialToken = uuidToToken(material.id);
    if (material.source.kind === "message-link") {
      keyboard.url(String(number), material.source.url);
    } else {
      keyboard.text(
        String(number),
        materialsFileData(origin, token, materialToken),
      );
    }
    if (canReorder) {
      keyboard.text(
        "↑",
        first + index > 0
          ? materialsMoveData(
              origin,
              token,
              materialToken,
              "up",
              meetup.version,
            )
          : materialsEdgeData(origin, token),
      );
      keyboard.text(
        "↓",
        first + index < meetup.materials.length - 1
          ? materialsMoveData(
              origin,
              token,
              materialToken,
              "down",
              meetup.version,
            )
          : materialsEdgeData(origin, token),
      );
    }
    if (canEdit) {
      keyboard.text(
        pictogram.remove,
        materialsRemoveData(origin, token, materialToken, pageNumber),
      );
    }
    keyboard.row();
  }
  withPager(keyboard, page, (to) => materialsOrderData(origin, token, to));
  return {
    id: "material-order",
    text: submenuText(
      pagedTitle("Материалы · порядок", page),
      meetup,
      materialsBody(meetup, page, first),
    ),
    keyboard: withNav(keyboard, {
      name: "Материалы",
      data: materialsListData(origin, token, pageNumber),
    }),
    format: "HTML",
  };
}
