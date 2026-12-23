import type { RpcMetadata } from "../../../core/rpc-metadata.js";
import type { Person } from "../application/types.js";
import type { TextEntity } from "./text.js";

export type MeetupCalendarDate = {
  year: number;
  month: number;
  day: number;
};

export type MeetupSchedule = MeetupCalendarDate & {
  hours: number;
  minutes: number;
};

// Вид файла — то, чем Telegram его прислал (PER-443): `file_id` фото нельзя
// отправить документом и наоборот. `document` — любой файл, который не фото,
// в том числе прикреплённый до появления вида: его вид не записан.
export type MaterialFileKind = "photo" | "document";

export type MeetupMaterialSource =
  | { kind: "message-link"; url: string }
  | { kind: "file"; fileId: string; fileKind: MaterialFileKind };

export type MeetupMaterial = {
  id: string;
  title: string;
  source: MeetupMaterialSource;
};

export type MeetupSnapshot = {
  id: string;
  // Внутренний идентификатор автора в Identity, а не Telegram-атрибут: ник
  // карточка спрашивает у Identity отдельно (PER-404).
  author: string;
  title: string;
  titleEntities?: TextEntity[];
  descriptionEntities?: TextEntity[];
  description: string;
  venue: string;
  schedule?: MeetupSchedule;
  // Календарная дата расписания без времени — сохраняется у любого расписания
  // с датой, в том числе когда времени нет (`day`, `dayStart` без времени,
  // `interval`, `tentative`): шёпот `/attach` не должен принимать датированную
  // сходку за сходку без даты (PER-957). Отсутствие и её, и `schedule` —
  // настоящая сходка без даты.
  scheduleDate?: MeetupCalendarDate;
  lifecycle: "planned" | "held" | "cancelled";
  visibility: "hidden" | "visible";
  // Версия агрегата, из которой принято решение: команда изменения или перехода
  // несёт её обратно как `expected_version`, и Meetups сравнивает её в предикате
  // записи (PER-78).
  version: number;
  materials: readonly MeetupMaterial[];
  // Назначенный момент отложенной публикации в часовом поясе сообщества.
  // Meetups отдаёт мгновение UTC, а адаптер переводит его в местное время
  // сообщества: человек вводит момент в этом поясе и должен увидеть его тем же,
  // а не сдвинутым на разницу поясов. Отсутствие — «публикация не назначена».
  publishAt?: MeetupSchedule;
  // Состав организаторов (ADR-076, п. 3): внутренние идентификаторы Identity
  // в порядке вступления. Автор — отдельное поле и записью состава сам по себе
  // не является. Отношение «организатор» — запись здесь и право
  // `organize-meetups` смотрящего вместе (п. 4): одна запись его не даёт.
  organizers: readonly string[];
};

export type MeetupSummary = {
  id: string;
  title: string;
  titleEntities?: TextEntity[];
  schedule?: MeetupCalendarDate;
  // Скрытую сходку Meetups отдаёт только автору, людям из состава и
  // администратору (ADR-022, ADR-076, п. 9):
  // по этому полю бот помечает её в списке и собирает раздел «Скрытые»,
  // не повторяя само правило видимости.
  visibility: "hidden" | "visible";
};

// Архив различает три исхода вручную (Archive.fs, PER-229): "held"/"cancelled"
// приходят как есть, а "past" — это lifecycle "planned" внутри архивного
// ответа, где само присутствие в списке уже означает, что дата прошла.
export type ArchivedMeetupSummary = MeetupSummary & {
  status: "held" | "cancelled" | "past";
};

export type MeetupFailure =
  | { kind: "forbidden" }
  // `precondition` отмечает FAILED_PRECONDITION: запрос корректен, но домен
  // не позволяет действие в текущем состоянии сходки. Без флага это
  // INVALID_ARGUMENT — неисполнимо само значение. Коды разведены контрактом
  // намеренно (integration.md), и кадр отказа выбирается по ним, а не по тексту.
  // Текст отказа лежит только в `cause` и уходит в запись границы, а не
  // человеку: строки, которую экран мог бы подставить в ответ, нет (PER-397).
  | { kind: "invalid"; cause: unknown; precondition?: true }
  | { kind: "conflict" }
  | { kind: "timeout"; cause: unknown }
  | { kind: "unavailable"; cause: unknown };

export type MeetupResult =
  | { kind: "ok"; meetup: MeetupSnapshot }
  | MeetupFailure;

export type MeetupGetResult = MeetupResult | { kind: "not-found" };

export type MeetupListResult =
  | { kind: "ok"; meetups: readonly MeetupSummary[] }
  | MeetupFailure;

export type ArchivedMeetupListResult =
  | { kind: "ok"; meetups: readonly ArchivedMeetupSummary[] }
  | MeetupFailure;

// Состояние самого смотрящего в составе пришедших (ADR-088, п. 5; PER-959):
// `none` — нет ни строки, ни отметки отказа; `attending` — строка в привязанном
// составе; `declined` — стоит отметка «Я не был», и человек может вернуть себя.
export type MeetupAttendanceViewerState = "none" | "attending" | "declined";

// Состав пришедших одной сходки (ADR-088, п. 1 и 4): привязанные участники —
// внутренние identity_id, непривязанные — нормализованные Telegram-ники без `@`
// в нижнем регистре. Текущие ники привязанных бот получает у Identity батчем.
export type MeetupAttendeesSnapshot = {
  identityIds: readonly string[];
  normalizedUsernames: readonly string[];
  viewerState: MeetupAttendanceViewerState;
};

export type MeetupAttendeesResult =
  | { kind: "ok"; attendees: MeetupAttendeesSnapshot }
  | { kind: "not-found" }
  | MeetupFailure;

// Неподтверждённая привязка по нику при входе (ADR-088, п. 6; PER-963): пара
// `meetup_id` и непрозрачный токен этой привязки, который возвращается в
// `AcknowledgeClaimedAttendance` после показа экрана.
export type PendingAttendanceClaim = {
  meetupId: string;
  claimToken: string;
};

export type MeetupAttendanceClaimsResult =
  | { kind: "ok"; claims: readonly PendingAttendanceClaim[] }
  | MeetupFailure;

export type MeetupAttendanceAckResult = { kind: "ok" } | MeetupFailure;

export type AddMeetupAttendeeTarget =
  | {
      kind: "bound";
      identityId: string;
      // Нормализованный текущий ник добавляемого участника: Meetups той же
      // командой убирает совпавшую непривязанную строку (ADR-088, п. 3).
      currentNormalizedUsername?: string;
    }
  | { kind: "unbound"; normalizedUsername: string };

export type RemoveMeetupAttendeeTarget =
  | { kind: "bound"; identityId: string }
  | { kind: "unbound"; normalizedUsername: string };

export type MeetupAttendeesPort = {
  getAttendees(
    person: Person,
    meetupId: string,
    meta?: RpcMetadata,
  ): Promise<MeetupAttendeesResult>;
  addAttendee(
    person: Person,
    meetupId: string,
    target: AddMeetupAttendeeTarget,
    meta?: RpcMetadata,
  ): Promise<MeetupAttendeesResult>;
  removeAttendee(
    person: Person,
    meetupId: string,
    target: RemoveMeetupAttendeeTarget,
    meta?: RpcMetadata,
  ): Promise<MeetupAttendeesResult>;
  declineOwnAttendance(
    person: Person,
    meetupId: string,
    meta?: RpcMetadata,
  ): Promise<MeetupAttendeesResult>;
  returnOwnAttendance(
    person: Person,
    meetupId: string,
    meta?: RpcMetadata,
  ): Promise<MeetupAttendeesResult>;
  claimPendingAttendance(
    person: Person,
    normalizedUsername: string,
    meta?: RpcMetadata,
  ): Promise<MeetupAttendanceClaimsResult>;
  acknowledgeClaimedAttendance(
    person: Person,
    claims: readonly PendingAttendanceClaim[],
    meta?: RpcMetadata,
  ): Promise<MeetupAttendanceAckResult>;
};

// `expectedVersion` — версия карточки, которую человек видел, когда начал
// действие, а не перечитанная перед командой: иначе устаревший экран не давал
// бы конфликта вовсе (integration.md, PER-393).
export type AttachMaterialRequest = {
  person: Person;
  meetupId: string;
  material: MeetupMaterial;
  expectedVersion: number;
  meta?: RpcMetadata;
};

export type RemoveMaterialRequest = {
  person: Person;
  meetupId: string;
  materialId: string;
  expectedVersion: number;
  meta?: RpcMetadata;
};

export type ReorderMaterialsRequest = {
  person: Person;
  meetupId: string;
  materialIds: readonly string[];
  expectedVersion: number;
  meta?: RpcMetadata;
};

export type Meetups = {
  listVisible(person: Person, meta?: RpcMetadata): Promise<MeetupListResult>;
  listArchived(
    person: Person,
    meta?: RpcMetadata,
  ): Promise<ArchivedMeetupListResult>;
  createDraft(
    person: Person,
    id: string,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  get(person: Person, id: string, meta?: RpcMetadata): Promise<MeetupGetResult>;
  changeAttributes(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  setSchedule(
    person: Person,
    meetup: MeetupSnapshot,
    schedule: MeetupSchedule,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  publish(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
    silent?: boolean,
  ): Promise<MeetupResult>;
  unpublish(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  cancel(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  markHeld(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  // Состав организаторов (ADR-076, п. 6): назначить человека по
  // `identityId`, снять другого и выйти самому. Версия — та, что видел человек.
  appointOrganizer(
    person: Person,
    meetup: MeetupSnapshot,
    identityId: string,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  dismissOrganizer(
    person: Person,
    meetup: MeetupSnapshot,
    identityId: string,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  leaveOrganizers(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  // Момент — местная дата и время сообщества; в мгновение его переводит Meetups.
  schedulePublication(
    person: Person,
    meetup: MeetupSnapshot,
    moment: MeetupSchedule,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  cancelPublication(
    person: Person,
    meetup: MeetupSnapshot,
    meta?: RpcMetadata,
  ): Promise<MeetupResult>;
  attachMaterial(request: AttachMaterialRequest): Promise<MeetupResult>;
  removeMaterial(request: RemoveMaterialRequest): Promise<MeetupResult>;
  reorderMaterials(request: ReorderMaterialsRequest): Promise<MeetupResult>;
} & Partial<MeetupAttendeesPort>;
