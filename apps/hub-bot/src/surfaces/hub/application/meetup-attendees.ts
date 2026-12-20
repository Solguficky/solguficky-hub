import { rpcMeta } from "../../../core/rpc-metadata.js";
import type {
  MeetupAttendeesResult,
  MeetupAttendeesSnapshot,
  MeetupFailure,
  Meetups,
} from "../meetups/port.js";
import type {
  ExecuteRequest,
  ExecuteResult,
  MeetupAttendeesSummary,
  Person,
} from "./types.js";

export type AttendeesRequest = Extract<
  ExecuteRequest,
  {
    intent:
      | "view-meetup-attendees"
      | "add-meetup-attendee"
      | "remove-meetup-attendee"
      | "decline-own-attendance"
      | "return-own-attendance"
      | "claim-pending-attendance"
      | "acknowledge-claimed-attendance";
  }
>;

export function attendeesSummaryOf(
  attendees: MeetupAttendeesSnapshot,
): MeetupAttendeesSummary {
  return {
    count: attendees.identityIds.length + attendees.normalizedUsernames.length,
    viewerState: attendees.viewerState,
  };
}

// Состав пришедших на сходку (ADR-088, пп. 2–5; PER-962). Юзкейсы ходят только
// в Meetups; текущие ники привязанных и поиск/разбор ника делает представление
// через Identity (apps/hub-bot/AGENTS.md).
export function createMeetupAttendees(meetups: Meetups) {
  return async (request: AttendeesRequest): Promise<ExecuteResult> => {
    const meta = rpcMeta(request);
    switch (request.intent) {
      case "view-meetup-attendees": {
        if (meetups.getAttendees === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const [meetupResult, attendeesResult] = await Promise.all([
          meetups.get(request.identity, request.meetupId, meta),
          meetups.getAttendees(request.identity, request.meetupId, meta),
        ]);
        if (
          meetupResult.kind === "not-found" ||
          attendeesResult.kind === "not-found"
        ) {
          return { kind: "meetup-not-found" };
        }
        if (meetupResult.kind !== "ok") return dependencyFailure(meetupResult);
        if (attendeesResult.kind !== "ok") {
          return dependencyFailure(attendeesResult);
        }
        return {
          kind: "meetup-attendees",
          meetup: meetupResult.meetup,
          attendees: attendeesResult.attendees,
        };
      }
      case "add-meetup-attendee": {
        if (meetups.addAttendee === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const result = await meetups.addAttendee(
          request.identity,
          request.meetupId,
          request.target,
          meta,
        );
        return mutationResult(
          meetups,
          request.identity,
          request.meetupId,
          result,
          meta,
        );
      }
      case "remove-meetup-attendee": {
        if (meetups.removeAttendee === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const result = await meetups.removeAttendee(
          request.identity,
          request.meetupId,
          request.target,
          meta,
        );
        return mutationResult(
          meetups,
          request.identity,
          request.meetupId,
          result,
          meta,
        );
      }
      case "decline-own-attendance": {
        if (meetups.declineOwnAttendance === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const result = await meetups.declineOwnAttendance(
          request.identity,
          request.meetupId,
          meta,
        );
        return mutationResult(
          meetups,
          request.identity,
          request.meetupId,
          result,
          meta,
        );
      }
      case "return-own-attendance": {
        if (meetups.returnOwnAttendance === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const result = await meetups.returnOwnAttendance(
          request.identity,
          request.meetupId,
          meta,
        );
        return mutationResult(
          meetups,
          request.identity,
          request.meetupId,
          result,
          meta,
        );
      }
      case "claim-pending-attendance": {
        if (meetups.claimPendingAttendance === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const result = await meetups.claimPendingAttendance(
          request.identity,
          request.normalizedUsername,
          meta,
        );
        return result.kind === "ok"
          ? { kind: "attendance-claims", claims: result.claims }
          : dependencyFailure(result);
      }
      case "acknowledge-claimed-attendance": {
        if (meetups.acknowledgeClaimedAttendance === undefined) {
          return { kind: "rejected", reason: "meetups-not-configured" };
        }
        const result = await meetups.acknowledgeClaimedAttendance(
          request.identity,
          request.claims,
          meta,
        );
        return result.kind === "ok"
          ? { kind: "attendance-claims-acknowledged" }
          : dependencyFailure(result);
      }
      default: {
        const _exhaustive: never = request;
        return _exhaustive;
      }
    }
  };
}

// После принятой команды дочитываем снимок сходки, чтобы экран «Пришедшие»
// получил её актуальное название и состояние. При отказе команды сходка не
// читается: отказ не раскрывает скрытую или отсутствующую сходку. Если сама
// мутация прошла, а дочитывание сходки не ответило, возвращаем успех без
// `meetup`, чтобы не выдавать сохранённую запись за ошибку.
async function mutationResult(
  meetups: Meetups,
  identity: Person,
  meetupId: string,
  result: MeetupAttendeesResult,
  meta: ReturnType<typeof rpcMeta>,
): Promise<ExecuteResult> {
  if (result.kind === "not-found") return { kind: "meetup-not-found" };
  if (result.kind !== "ok") return dependencyFailure(result);
  const meetupResult = await meetups.get(identity, meetupId, meta);
  return {
    kind: "meetup-attendees",
    attendees: result.attendees,
    ...(meetupResult.kind === "ok" ? { meetup: meetupResult.meetup } : {}),
  };
}

function dependencyFailure(
  result: MeetupFailure | { kind: "not-found" },
): ExecuteResult {
  if (result.kind === "not-found") return { kind: "meetup-not-found" };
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
