import { rpcMeta } from "../../../core/rpc-metadata.js";
import {
  type CommunityDay,
  communityDay,
  isBeforeDay,
} from "../community-time.js";
import type {
  MeetupSchedule,
  MeetupSnapshot,
  Meetups,
} from "../meetups/port.js";
import type {
  ExecuteRequest,
  ExecuteResult,
  FormField,
  MeetupStateAction,
  Person,
} from "./types.js";

/// Сегодняшний день сообщества на момент запроса. Часы внедряются снаружи:
/// граница «прошедшей» даты должна совпадать с той, по которой Meetups
/// уводит сходку в архив, а в тестах — не зависеть от дня прогона.
export type CommunityToday = () => CommunityDay;

export function utcToday(): CommunityDay {
  return communityDay(new Date(), "UTC");
}

export const rejectedValueText =
  "Это значение не подошло. Попробуй написать его иначе.";

export function createMeetupForm(
  meetups: Meetups,
  today: CommunityToday = utcToday,
) {
  return async (
    request: Extract<
      ExecuteRequest,
      {
        intent:
          | "set-meetup-field"
          | "update-meetup-field"
          | "publish-meetup"
          | "schedule-publication"
          | "change-meetup-state";
      }
    >,
  ): Promise<ExecuteResult> => {
    switch (request.intent) {
      case "set-meetup-field":
      case "update-meetup-field": {
        const editing = request.intent === "update-meetup-field";
        // Решение принимается по снимку, прочитанному здесь же, и он же едет
        // обратно как `expected_version`: команда, собранная по устаревшему
        // снимку, получает отказ, а не тихую перезапись чужой правки (PER-78).
        const current =
          request.intent === "set-meetup-field" && request.fresh === true
            ? await snapshotOrDraft(meetups, request)
            : await currentSnapshot(meetups, request);
        if (current.kind === "rejected") return current.result;
        if (editing && current.meetup.lifecycle === "cancelled") {
          return {
            kind: "edit-unavailable",
            reason: "cancelled",
            meetup: current.meetup,
          };
        }
        if (request.field === "schedule") {
          const schedule = parseSchedule(request.value);
          if (schedule === undefined) {
            return {
              kind: editing ? "edit-ask" : "ask",
              field: "schedule",
              meetup: current.meetup,
              error:
                "Не получилось разобрать дату. Напиши, например: 21.09.2026 19:30",
            };
          }
          // Прошедшую дату Meetups принимает: архив — производное правило
          // чтения, и сходка просто сразу окажется в нём. Бот не запрещает
          // такую дату, а спрашивает, потому что чаще это опечатка (PER-342).
          const past = isBeforeDay(schedule, today());
          if (past && request.confirmedPast !== true) {
            return {
              kind: "confirm-past-schedule",
              meetup: current.meetup,
              schedule,
              ...(editing ? { editing: true as const } : {}),
            };
          }
          const scheduled = await meetups.setSchedule(
            request.identity,
            current.meetup,
            schedule,
            rpcMeta(request),
          );
          if (scheduled.kind === "invalid") {
            return scheduled.precondition
              ? failure(scheduled)
              : invalidField(
                  request.field,
                  current.meetup,
                  scheduled.cause,
                  editing,
                );
          }
          if (scheduled.kind === "conflict") {
            return conflict(meetups, request, {
              field: request.field,
              input: request.value,
              ...(editing ? { editing } : {}),
            });
          }
          if (editing) {
            if (scheduled.kind !== "ok") return failure(scheduled);
            return past
              ? {
                  kind: "meetup-updated",
                  meetup: scheduled.meetup,
                  field: "schedule",
                  archived: true,
                }
              : {
                  kind: "meetup-updated",
                  meetup: scheduled.meetup,
                  field: "schedule",
                };
          }
          return toDraft(scheduled);
        }
        const changed = { ...current.meetup, [request.field]: request.value };
        if (request.field === "title")
          changed.titleEntities = request.entities ?? [];
        if (request.field === "description")
          changed.descriptionEntities = request.entities ?? [];
        const updated = await meetups.changeAttributes(
          request.identity,
          changed,
          rpcMeta(request),
        );
        if (updated.kind === "invalid") {
          return updated.precondition
            ? failure(updated)
            : invalidField(
                request.field,
                current.meetup,
                updated.cause,
                editing,
              );
        }
        if (updated.kind === "conflict") {
          return conflict(meetups, request, {
            field: request.field,
            input: request.value,
            ...(editing ? { editing } : {}),
          });
        }
        if (editing) {
          return updated.kind === "ok"
            ? {
                kind: "meetup-updated",
                meetup: updated.meetup,
                field: request.field,
              }
            : failure(updated);
        }
        return toDraft(updated);
      }
      case "publish-meetup": {
        const current = await currentSnapshot(meetups, request);
        if (current.kind === "rejected") return current.result;
        // Повтор на видимой сходке Meetups принимает успехом без события
        // (ADR-031, I5), но человеку это уже не новость: второе нажатие и
        // нажатие на устаревшем предпросмотре получают карточку по текущему
        // состоянию (E-04, E-09). Команда уходит и тогда — право решает Meetups.
        // Признак, а не отдельный вид результата: тот же intent зовёт кнопка
        // статуса, и она рисует оба исхода одной карточкой.
        const repeated = current.meetup.visibility === "visible";
        // Выбор несёт версию, которую человек видел: публикация уходит с ней,
        // и правка между экраном и кнопкой даёт конфликт. Повтор на видимой
        // сходке версию не сверяет — он и так ничего не меняет.
        const published = await meetups.publish(
          request.identity,
          request.expectedVersion === undefined || repeated
            ? current.meetup
            : { ...current.meetup, version: request.expectedVersion },
          rpcMeta(request),
          request.silent === true,
        );
        if (published.kind === "conflict") {
          return conflict(meetups, request);
        }
        return mapPublished(published, repeated, today());
      }
      case "schedule-publication": {
        const current = await currentSnapshot(meetups, request);
        if (current.kind === "rejected") return current.result;
        const moment = parseSchedule(request.value);
        if (moment === undefined) {
          return {
            kind: "ask-publish-moment",
            meetup: current.meetup,
            retry: "unparsed",
          };
        }
        // Прошедший момент бот не отсекает по своим часам: решает Meetups в
        // поясе сообщества, и отказ приходит INVALID_ARGUMENT. Тот же код
        // означает момент, который пояс не представляет (переход на летнее
        // время, дата за пределами календаря сервиса), поэтому текст кадра
        // называет обе причины, а не только прошедшее время.
        const scheduled = await meetups.schedulePublication(
          request.identity,
          current.meetup,
          moment,
          rpcMeta(request),
        );
        if (scheduled.kind === "ok") {
          return { kind: "publication-scheduled", meetup: scheduled.meetup };
        }
        if (scheduled.kind === "invalid" && scheduled.precondition !== true) {
          return {
            kind: "ask-publish-moment",
            meetup: current.meetup,
            retry: "past",
          };
        }
        if (scheduled.kind === "invalid" || scheduled.kind === "conflict") {
          // Отказ по состоянию сходки и конфликт версий отвечают по
          // перечитанному снимку: показанный человеку экран устарел (E-04).
          const fresh = await currentSnapshot(meetups, request);
          if (fresh.kind === "rejected") return fresh.result;
          return scheduled.kind === "invalid"
            ? { kind: "publication-unavailable", meetup: fresh.meetup }
            : {
                kind: "ask-publish-moment",
                meetup: fresh.meetup,
                retry: "conflict",
              };
        }
        return failure(scheduled);
      }
      case "change-meetup-state": {
        const current = await meetups.get(
          request.identity,
          request.meetupId,
          rpcMeta(request),
        );
        if (current.kind === "not-found") return { kind: "meetup-not-found" };
        if (current.kind !== "ok") return failure(current);
        // Команда уходит с версией, которую человек видел на подтверждении:
        // правка между экраном и «Да» даёт конфликт (PER-472). Решение «уже в
        // этом состоянии» принимается по свежему снимку раньше: повтор того же
        // действия отвечает «уже», а не конфликтом.
        const target =
          request.expectedVersion === undefined
            ? current.meetup
            : { ...current.meetup, version: request.expectedVersion };
        if (request.action === "hold") {
          // Повтор — успех без события (домен, MarkMeetupHeld); отдельного
          // ветвления «уже состоялась» не заводим и отдаём как есть.
          const changed = await meetups.markHeld(
            request.identity,
            target,
            rpcMeta(request),
          );
          if (changed.kind === "conflict") {
            return conflict(meetups, request, { action: request.action });
          }
          return changed.kind === "ok"
            ? {
                kind: "meetup-state-changed",
                action: request.action,
                meetup: changed.meetup,
              }
            : failure(changed);
        }
        if (current.meetup.lifecycle === "cancelled") {
          return {
            kind: "meetup-state-unchanged",
            reason: "already-cancelled",
            meetup: current.meetup,
          };
        }
        if (
          request.action === "unschedule" &&
          current.meetup.publishAt === undefined
        ) {
          return {
            kind: "meetup-state-unchanged",
            reason: "not-scheduled",
            meetup: current.meetup,
          };
        }
        if (
          request.action === "unpublish" &&
          current.meetup.visibility === "hidden"
        ) {
          return {
            kind: "meetup-state-unchanged",
            reason: "already-hidden",
            meetup: current.meetup,
          };
        }
        // Версия читается тем же снимком, что и решение о повторе выше: команда
        // изменения состояния несёт `expected_version` наравне с остальными
        // (PER-78), и конфликт с ней обрабатывается тем же путём, что и у формы.
        const changed =
          request.action === "unpublish"
            ? await meetups.unpublish(
                request.identity,
                target,
                rpcMeta(request),
              )
            : request.action === "unschedule"
              ? await meetups.cancelPublication(
                  request.identity,
                  target,
                  rpcMeta(request),
                )
              : await meetups.cancel(
                  request.identity,
                  target,
                  rpcMeta(request),
                );
        if (changed.kind === "conflict") {
          return conflict(meetups, request, { action: request.action });
        }
        return changed.kind === "ok"
          ? {
              kind: "meetup-state-changed",
              action: request.action,
              meetup: changed.meetup,
            }
          : failure(changed);
      }
      default: {
        const _exhaustive: never = request;
        return { kind: "rejected", reason: String(_exhaustive) };
      }
    }
  };
}

type FormRequest = Extract<
  ExecuteRequest,
  {
    intent:
      | "set-meetup-field"
      | "update-meetup-field"
      | "publish-meetup"
      | "schedule-publication"
      | "change-meetup-state";
  }
>;

/// Снимок, по которому принимается решение, или готовый отказ. Чтение одно на
/// команду: тем же снимком собирается целевое состояние и берётся версия.
async function currentSnapshot(
  meetups: Meetups,
  request: FormRequest,
): Promise<
  | { kind: "meetup"; meetup: MeetupSnapshot }
  | { kind: "rejected"; result: ExecuteResult }
> {
  const current = await meetups.get(
    request.identity,
    request.meetupId,
    rpcMeta(request),
  );
  if (current.kind === "not-found") {
    return {
      kind: "rejected",
      result: { kind: "dependency-rejected", reason: "unavailable" },
    };
  }
  if (current.kind !== "ok") {
    return { kind: "rejected", result: failure(current) };
  }
  return { kind: "meetup", meetup: current.meetup };
}

/// Название новой сходки: черновик рождается ответом на вопрос о нём, а не
/// нажатием «Создать сходку» (прогон 14.10, №14 и №54), — «Отмена» до ответа
/// не оставляет «Без названия» в «Скрытых». Id сходки бот родил до вопроса, и
/// создание идемпотентно по нему: повтор ответа после сбоя записи названия
/// находит тот же черновик без названия и дописывает его, второго не будет.
/// Сходку, у которой название уже есть или которая опубликована, ответ не
/// трогает: это старая кнопка, и переименовать готовую сходку она не должна.
/// Чужой черновик Meetups не отдаёт, и создание с его id получило бы отказ.
async function snapshotOrDraft(
  meetups: Meetups,
  request: FormRequest,
): Promise<
  | { kind: "meetup"; meetup: MeetupSnapshot }
  | { kind: "rejected"; result: ExecuteResult }
> {
  const current = await meetups.get(
    request.identity,
    request.meetupId,
    rpcMeta(request),
  );
  if (current.kind === "ok") {
    const { meetup } = current;
    return meetup.title === "" && meetup.visibility === "hidden"
      ? { kind: "meetup", meetup }
      : { kind: "rejected", result: { kind: "meetup-exists", meetup } };
  }
  if (current.kind !== "not-found") {
    return { kind: "rejected", result: failure(current) };
  }
  const created = await meetups.createDraft(
    request.identity,
    request.meetupId,
    rpcMeta(request),
  );
  return created.kind === "ok"
    ? { kind: "meetup", meetup: created.meetup }
    : { kind: "rejected", result: failure(created) };
}

/// Конфликт версий: команда не применена, и человеку показывают текущее
/// состояние рядом с сохранённым вводом. Сам ввод повторно не отправляется —
/// его подтверждают заново по обновлённым данным (PER-78).
async function conflict(
  meetups: Meetups,
  request: FormRequest,
  saved?:
    | { field: FormField; input: string; editing?: boolean }
    | { action: MeetupStateAction },
): Promise<ExecuteResult> {
  const current = await currentSnapshot(meetups, request);
  if (current.kind === "rejected") return current.result;

  return {
    kind: "conflict",
    meetup: current.meetup,
    ...(saved ?? {}),
  };
}

function parseSchedule(value: string): MeetupSchedule | undefined {
  const match = /^(\d{2})\.(\d{2})\.(\d{4})\s+(\d{2}):(\d{2})$/.exec(
    value.trim(),
  );
  if (match === null) return undefined;
  const [, dayRaw, monthRaw, yearRaw, hoursRaw, minutesRaw] = match;
  const schedule = {
    year: Number(yearRaw),
    month: Number(monthRaw),
    day: Number(dayRaw),
    hours: Number(hoursRaw),
    minutes: Number(minutesRaw),
  };
  const date = new Date(
    Date.UTC(
      schedule.year,
      schedule.month - 1,
      schedule.day,
      schedule.hours,
      schedule.minutes,
    ),
  );
  if (
    date.getUTCFullYear() !== schedule.year ||
    date.getUTCMonth() + 1 !== schedule.month ||
    date.getUTCDate() !== schedule.day ||
    schedule.hours > 23 ||
    schedule.minutes > 59
  )
    return undefined;
  return schedule;
}

// Форма спрашивает только название: остальные поля человек заполняет с
// черновика в своём порядке.
function toDraft(
  result: Awaited<ReturnType<Meetups["createDraft"]>>,
): ExecuteResult {
  if (result.kind !== "ok") return failure(result);
  return { kind: "draft", meetup: result.meetup };
}

function mapPublished(
  result: Awaited<ReturnType<Meetups["publish"]>>,
  repeated: boolean,
  today: CommunityDay,
): ExecuteResult {
  if (result.kind !== "ok") return failure(result);
  // Ответ о публикации не обещает место в «Сходках», которого у сходки нет:
  // с прошедшей датой она сразу в архиве (PER-342).
  const schedule = result.meetup.schedule;
  const archived = schedule !== undefined && isBeforeDay(schedule, today);
  return {
    kind: "published",
    meetup: result.meetup,
    ...(repeated ? { repeated: true as const } : {}),
    ...(archived ? { archived: true as const } : {}),
  };
}

function failure(
  result: Exclude<Awaited<ReturnType<Meetups["createDraft"]>>, { kind: "ok" }>,
): ExecuteResult {
  if (result.kind === "invalid") {
    return {
      kind: "dependency-rejected",
      reason: "invalid",
      cause: result.cause,
      ...(result.precondition ? { precondition: true as const } : {}),
    };
  }
  return { kind: "dependency-rejected", reason: result.kind };
}

// Meetups не принял само значение: шаг повторяется, как при неразобранной
// дате (E-02). Текст отказа сервиса человеку не показывается — он на английском
// и несёт код gRPC, — а уходит в запись границы через `rejected` (PER-397).
function invalidField(
  field: FormField,
  meetup: MeetupSnapshot,
  cause: unknown,
  editing = false,
): ExecuteResult {
  return {
    kind: editing ? "edit-ask" : "ask",
    field,
    meetup,
    error: rejectedValueText,
    rejected: cause,
  };
}

export function formatSchedule(meetup: MeetupSnapshot): string {
  const value = meetup.schedule;
  if (value === undefined) return "дата не задана";
  return formatLocalMoment(value);
}

/// Местные дата и время в виде `ДД.ММ.ГГГГ ЧЧ:ММ` — тот же вид, в котором их
/// вводят: расписание сходки и момент публикации читаются одинаково.
export function formatLocalMoment(value: MeetupSchedule): string {
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(value.day)}.${pad(value.month)}.${value.year} ${pad(value.hours)}:${pad(value.minutes)}`;
}

export type { Person };
