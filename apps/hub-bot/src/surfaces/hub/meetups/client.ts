import type { Client } from "@connectrpc/connect";
import { Code, ConnectError, createClient } from "@connectrpc/connect";
import {
  createGrpcTransport,
  Http2SessionManager,
} from "@connectrpc/connect-node";
import {
  MeetupLifecycle,
  MeetupMaterialFileKind,
  MeetupVisibility,
  type Schedule,
  TextEntityKind,
  type TextEntity as WireEntity,
} from "../../../../gen/meetups/v1/meetups_pb.js";
import {
  MeetupsService,
  MeetupAttendanceViewerState as WireAttendanceViewerState,
} from "../../../../gen/meetups/v1/meetups_service_pb.js";
import { wireViewer } from "../../../core/identity/access.js";
import {
  callHeaders,
  callTimeoutMs,
  presentServiceToken,
  type RpcMetadata,
} from "../../../core/rpc-metadata.js";
import { type RpcClientOptions, traceRpc } from "../../../core/tracing.js";
import type { Person } from "../application/types.js";
import { communityLocalTime } from "../community-time.js";
import type {
  ArchivedMeetupListResult,
  ArchivedMeetupSummary,
  MeetupAttendanceViewerState,
  MeetupAttendeesPort,
  MeetupAttendeesResult,
  MeetupAttendeesSnapshot,
  MeetupCalendarDate,
  MeetupFailure,
  MeetupListResult,
  MeetupMaterial,
  MeetupMaterialSource,
  MeetupResult,
  MeetupSnapshot,
  MeetupSummary,
  Meetups,
  PendingAttendanceClaim,
} from "./port.js";
import { formatting, type TextEntity } from "./text.js";

type MeetupsRpc = Pick<
  Client<typeof MeetupsService>,
  | "createMeetupDraft"
  | "changeMeetupAttributes"
  | "setMeetupSchedule"
  | "publishMeetup"
  | "unpublishMeetup"
  | "cancelMeetup"
  | "attachMaterial"
  | "removeMaterial"
  | "reorderMaterials"
  | "markMeetupHeld"
  | "appointMeetupOrganizer"
  | "dismissMeetupOrganizer"
  | "leaveMeetupOrganizers"
  | "scheduleMeetupPublication"
  | "cancelMeetupPublication"
  | "getMeetup"
  | "listVisibleMeetups"
  | "listArchivedMeetups"
  | "getMeetupAttendees"
  | "addMeetupAttendee"
  | "removeMeetupAttendee"
  | "declineOwnAttendance"
  | "returnOwnAttendance"
  | "claimPendingAttendance"
  | "acknowledgeClaimedAttendance"
>;

export type MeetupsClient = Meetups & MeetupAttendeesPort & { close(): void };

export function createMeetupsClient(
  baseUrl: string,
  {
    communityTimeZone,
    tracing,
    serviceToken,
    timeoutMs = 3_000,
  }: RpcClientOptions & { communityTimeZone: string },
): MeetupsClient {
  const sessionManager = new Http2SessionManager(baseUrl);
  const rpc = createClient(
    MeetupsService,
    createGrpcTransport({
      baseUrl,
      defaultTimeoutMs: timeoutMs,
      sessionManager,
      interceptors: [presentServiceToken(serviceToken), traceRpc(tracing)],
    }),
  );
  const client = createMeetupsAdapter(rpc, timeoutMs, communityTimeZone);
  return { ...client, close: () => sessionManager.abort() };
}

// Пояс по умолчанию нужен только тестам адаптера, которые не читают момент
// публикации: процесс собирает клиент через `createMeetupsClient`, а там пояс
// обязателен и проверен на старте (main.ts).
export function createMeetupsAdapter(
  rpc: MeetupsRpc,
  timeoutMs = 3_000,
  communityTimeZone = "UTC",
): Meetups & MeetupAttendeesPort {
  const snapshot = (value: Parameters<typeof toSnapshot>[0]) =>
    toSnapshot(value, communityTimeZone);
  const call = async (
    operation: () => Promise<MeetupSnapshot>,
  ): Promise<MeetupResult> => {
    try {
      return { kind: "ok", meetup: await operation() };
    } catch (cause) {
      if (
        cause instanceof ConnectError &&
        cause.code === Code.DeadlineExceeded
      ) {
        return { kind: "timeout", cause };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.PermissionDenied
      ) {
        return { kind: "forbidden" };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.InvalidArgument
      ) {
        return { kind: "invalid", cause };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.FailedPrecondition
      ) {
        return { kind: "invalid", cause, precondition: true };
      }
      // ABORTED — настоящий конфликт версий, а не недоступность зависимости:
      // команда собрана верно, но показанный снимок устарел (PER-78).
      if (cause instanceof ConnectError && cause.code === Code.Aborted) {
        return { kind: "conflict" };
      }
      return { kind: "unavailable", cause };
    }
  };
  // Отказы привязки и подтверждения показа: те же коды, что у состава, кроме
  // `NOT_FOUND` — его у этих методов нет.
  const callAttendanceRpc = async <T>(
    operation: () => Promise<T>,
  ): Promise<{ kind: "ok"; value: T } | MeetupFailure> => {
    try {
      return { kind: "ok", value: await operation() };
    } catch (cause) {
      if (
        cause instanceof ConnectError &&
        cause.code === Code.DeadlineExceeded
      ) {
        return { kind: "timeout", cause };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.PermissionDenied
      ) {
        return { kind: "forbidden" };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.InvalidArgument
      ) {
        return { kind: "invalid", cause };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.FailedPrecondition
      ) {
        return { kind: "invalid", cause, precondition: true };
      }
      return { kind: "unavailable", cause };
    }
  };
  const callAttendees = async (
    operation: () => Promise<MeetupAttendeesSnapshot>,
  ): Promise<MeetupAttendeesResult> => {
    try {
      return { kind: "ok", attendees: await operation() };
    } catch (cause) {
      if (
        cause instanceof ConnectError &&
        cause.code === Code.DeadlineExceeded
      ) {
        return { kind: "timeout", cause };
      }
      if (cause instanceof ConnectError && cause.code === Code.NotFound) {
        return { kind: "not-found" };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.PermissionDenied
      ) {
        return { kind: "forbidden" };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.InvalidArgument
      ) {
        return { kind: "invalid", cause };
      }
      if (
        cause instanceof ConnectError &&
        cause.code === Code.FailedPrecondition
      ) {
        return { kind: "invalid", cause, precondition: true };
      }
      return { kind: "unavailable", cause };
    }
  };
  const options = (meta?: RpcMetadata) => ({
    timeoutMs: callTimeoutMs(meta, timeoutMs),
    ...callHeaders(meta),
  });
  return {
    listVisible: async (person, meta): Promise<MeetupListResult> => {
      try {
        const response = await rpc.listVisibleMeetups(
          { viewer: viewer(person) },
          options(meta),
        );
        return { kind: "ok", meetups: response.meetups.map(toSummary) };
      } catch (cause) {
        if (
          cause instanceof ConnectError &&
          cause.code === Code.DeadlineExceeded
        ) {
          return { kind: "timeout", cause };
        }
        if (
          cause instanceof ConnectError &&
          cause.code === Code.PermissionDenied
        ) {
          return { kind: "forbidden" };
        }
        if (
          cause instanceof ConnectError &&
          cause.code === Code.InvalidArgument
        ) {
          return { kind: "invalid", cause };
        }
        return { kind: "unavailable", cause };
      }
    },
    listArchived: async (person, meta): Promise<ArchivedMeetupListResult> => {
      try {
        const response = await rpc.listArchivedMeetups(
          { viewer: viewer(person) },
          options(meta),
        );
        return { kind: "ok", meetups: response.meetups.map(toArchivedSummary) };
      } catch (cause) {
        if (
          cause instanceof ConnectError &&
          cause.code === Code.DeadlineExceeded
        ) {
          return { kind: "timeout", cause };
        }
        if (
          cause instanceof ConnectError &&
          cause.code === Code.PermissionDenied
        ) {
          return { kind: "forbidden" };
        }
        if (
          cause instanceof ConnectError &&
          cause.code === Code.InvalidArgument
        ) {
          return { kind: "invalid", cause };
        }
        return { kind: "unavailable", cause };
      }
    },
    createDraft: (person, id, meta) =>
      call(async () =>
        snapshot(
          await rpc.createMeetupDraft(
            { viewer: viewer(person), id },
            options(meta),
          ),
        ),
      ),
    get: async (person, id, meta) => {
      try {
        return {
          kind: "ok",
          meetup: snapshot(
            await rpc.getMeetup({ viewer: viewer(person), id }, options(meta)),
          ),
        };
      } catch (cause) {
        if (
          cause instanceof ConnectError &&
          cause.code === Code.DeadlineExceeded
        ) {
          return { kind: "timeout", cause };
        }
        if (cause instanceof ConnectError && cause.code === Code.NotFound) {
          return { kind: "not-found" };
        }
        if (
          cause instanceof ConnectError &&
          cause.code === Code.PermissionDenied
        ) {
          return { kind: "forbidden" };
        }
        if (
          cause instanceof ConnectError &&
          cause.code === Code.InvalidArgument
        ) {
          return { kind: "invalid", cause };
        }
        return { kind: "unavailable", cause };
      }
    },
    changeAttributes: (person, meetup, meta) =>
      call(async () =>
        snapshot(
          await rpc.changeMeetupAttributes(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
              title: meetup.title,
              description: meetup.description,
              titleEntities: (meetup.titleEntities ?? []).map(wireEntity),
              descriptionEntities: (meetup.descriptionEntities ?? []).map(
                wireEntity,
              ),
              venue: meetup.venue,
              kind: "",
              calendarLink: "",
            },
            options(meta),
          ),
        ),
      ),
    setSchedule: (person, meetup, schedule, meta) =>
      call(async () =>
        snapshot(
          await rpc.setMeetupSchedule(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
              schedule: {
                form: {
                  case: "fixed",
                  value: {
                    precision: {
                      case: "dayStart",
                      value: {
                        date: {
                          year: schedule.year,
                          month: schedule.month,
                          day: schedule.day,
                        },
                        time: {
                          hours: schedule.hours,
                          minutes: schedule.minutes,
                        },
                      },
                    },
                  },
                },
              },
            },
            options(meta),
          ),
        ),
      ),
    publish: (person, meetup, meta, silent) =>
      call(async () =>
        snapshot(
          await rpc.publishMeetup(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
              silent: silent === true,
            },
            options(meta),
          ),
        ),
      ),
    unpublish: (person, meetup, meta) =>
      call(async () =>
        snapshot(
          await rpc.unpublishMeetup(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    cancel: (person, meetup, meta) =>
      call(async () =>
        snapshot(
          await rpc.cancelMeetup(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    markHeld: (person, meetup, meta) =>
      call(async () =>
        snapshot(
          await rpc.markMeetupHeld(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    // Команды состава (ADR-076, п. 6) заданы целевым состоянием: повтор —
    // успех без события. FAILED_PRECONDITION у них — инвариант состава или
    // право назначаемого, и кадр выбирает экран по команде.
    appointOrganizer: (person, meetup, identityId, meta) =>
      call(async () =>
        snapshot(
          await rpc.appointMeetupOrganizer(
            {
              viewer: viewer(person),
              id: meetup.id,
              identityId,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    dismissOrganizer: (person, meetup, identityId, meta) =>
      call(async () =>
        snapshot(
          await rpc.dismissMeetupOrganizer(
            {
              viewer: viewer(person),
              id: meetup.id,
              identityId,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    leaveOrganizers: (person, meetup, meta) =>
      call(async () =>
        snapshot(
          await rpc.leaveMeetupOrganizers(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    schedulePublication: (person, meetup, moment, meta) =>
      call(async () =>
        snapshot(
          await rpc.scheduleMeetupPublication(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
              moment: {
                date: {
                  year: moment.year,
                  month: moment.month,
                  day: moment.day,
                },
                time: { hours: moment.hours, minutes: moment.minutes },
              },
            },
            options(meta),
          ),
        ),
      ),
    cancelPublication: (person, meetup, meta) =>
      call(async () =>
        snapshot(
          await rpc.cancelMeetupPublication(
            {
              viewer: viewer(person),
              id: meetup.id,
              expectedVersion: BigInt(meetup.version),
            },
            options(meta),
          ),
        ),
      ),
    attachMaterial: ({ person, meetupId, material, expectedVersion, meta }) =>
      call(async () =>
        snapshot(
          await rpc.attachMaterial(
            {
              viewer: viewer(person),
              id: meetupId,
              materialId: material.id,
              title: material.title,
              source: fromMaterialSource(material.source),
              expectedVersion: BigInt(expectedVersion),
            },
            options(meta),
          ),
        ),
      ),
    reorderMaterials: ({
      person,
      meetupId,
      materialIds,
      expectedVersion,
      meta,
    }) =>
      call(async () =>
        snapshot(
          await rpc.reorderMaterials(
            {
              viewer: viewer(person),
              id: meetupId,
              materialIds: [...materialIds],
              expectedVersion: BigInt(expectedVersion),
            },
            options(meta),
          ),
        ),
      ),
    removeMaterial: ({ person, meetupId, materialId, expectedVersion, meta }) =>
      call(async () =>
        snapshot(
          await rpc.removeMaterial(
            {
              viewer: viewer(person),
              id: meetupId,
              materialId,
              expectedVersion: BigInt(expectedVersion),
            },
            options(meta),
          ),
        ),
      ),
    getAttendees: (person, meetupId, meta) =>
      callAttendees(async () =>
        toAttendees(
          await rpc.getMeetupAttendees(
            { viewer: viewer(person), meetupId },
            options(meta),
          ),
        ),
      ),
    addAttendee: (person, meetupId, target, meta) =>
      callAttendees(async () =>
        toAttendees(
          await rpc.addMeetupAttendee(
            target.kind === "bound"
              ? {
                  viewer: viewer(person),
                  meetupId,
                  identityId: target.identityId,
                  normalizedUsername: "",
                  currentNormalizedUsername:
                    target.currentNormalizedUsername ?? "",
                }
              : {
                  viewer: viewer(person),
                  meetupId,
                  identityId: "",
                  normalizedUsername: target.normalizedUsername,
                  currentNormalizedUsername: "",
                },
            options(meta),
          ),
        ),
      ),
    removeAttendee: (person, meetupId, target, meta) =>
      callAttendees(async () =>
        toAttendees(
          await rpc.removeMeetupAttendee(
            target.kind === "bound"
              ? {
                  viewer: viewer(person),
                  meetupId,
                  identityId: target.identityId,
                  normalizedUsername: "",
                }
              : {
                  viewer: viewer(person),
                  meetupId,
                  identityId: "",
                  normalizedUsername: target.normalizedUsername,
                },
            options(meta),
          ),
        ),
      ),
    declineOwnAttendance: (person, meetupId, meta) =>
      callAttendees(async () =>
        toAttendees(
          await rpc.declineOwnAttendance(
            { viewer: viewer(person), meetupId },
            options(meta),
          ),
        ),
      ),
    returnOwnAttendance: (person, meetupId, meta) =>
      callAttendees(async () =>
        toAttendees(
          await rpc.returnOwnAttendance(
            { viewer: viewer(person), meetupId },
            options(meta),
          ),
        ),
      ),
    claimPendingAttendance: async (person, normalizedUsername, meta) => {
      const result = await callAttendanceRpc(() =>
        rpc.claimPendingAttendance(
          { viewer: viewer(person), normalizedUsername },
          options(meta),
        ),
      );
      return result.kind === "ok"
        ? { kind: "ok", claims: toPendingClaims(result.value.claims) }
        : result;
    },
    acknowledgeClaimedAttendance: async (person, claims, meta) => {
      const result = await callAttendanceRpc(() =>
        rpc.acknowledgeClaimedAttendance(
          {
            viewer: viewer(person),
            claims: claims.map(toWirePendingClaim),
          },
          options(meta),
        ),
      );
      return result.kind === "ok" ? { kind: "ok" } : result;
    },
  };
}

function toPendingClaims(
  claims: readonly {
    readonly meetupId: string;
    readonly claimToken: string;
  }[],
): PendingAttendanceClaim[] {
  return claims.map((claim) => ({
    meetupId: claim.meetupId,
    claimToken: claim.claimToken,
  }));
}

function toWirePendingClaim(claim: PendingAttendanceClaim) {
  return {
    meetupId: claim.meetupId,
    claimToken: claim.claimToken,
  };
}

function fromMaterialSource(source: MeetupMaterialSource) {
  return source.kind === "message-link"
    ? { source: { case: "messageLink" as const, value: source.url } }
    : {
        source: { case: "fileId" as const, value: source.fileId },
        fileKind:
          source.fileKind === "photo"
            ? MeetupMaterialFileKind.PHOTO
            : MeetupMaterialFileKind.UNSPECIFIED,
      };
}

const kinds = {
  bold: TextEntityKind.BOLD,
  italic: TextEntityKind.ITALIC,
  underline: TextEntityKind.UNDERLINE,
  strikethrough: TextEntityKind.STRIKETHROUGH,
  spoiler: TextEntityKind.SPOILER,
  code: TextEntityKind.CODE,
  pre: TextEntityKind.PRE,
  blockquote: TextEntityKind.BLOCKQUOTE,
  expandable_blockquote: TextEntityKind.EXPANDABLE_BLOCKQUOTE,
  text_link: TextEntityKind.TEXT_LINK,
  custom_emoji: TextEntityKind.CUSTOM_EMOJI,
} satisfies Record<TextEntity["type"], TextEntityKind>;

function wireEntity(entity: TextEntity) {
  return {
    kind: kinds[entity.type],
    offset: entity.offset,
    length: entity.length,
    url: entity.type === "text_link" ? entity.url : "",
    language: entity.type === "pre" ? (entity.language ?? "") : "",
    customEmojiId: entity.type === "custom_emoji" ? entity.custom_emoji_id : "",
  };
}

function spans(entities: readonly WireEntity[] = []) {
  return formatting(
    entities.map((entity) => ({
      ...entity,
      type: TextEntityKind[entity.kind]?.toLowerCase(),
      custom_emoji_id: entity.customEmojiId,
    })),
  );
}

function toSummary(
  value: Awaited<
    ReturnType<MeetupsRpc["listVisibleMeetups"]>
  >["meetups"][number],
): MeetupSummary {
  const summary: MeetupSummary = {
    id: value.id,
    title: value.title,
    ...(value.titleEntities?.length
      ? { titleEntities: spans(value.titleEntities) }
      : {}),
    visibility: toVisibility(value.visibility),
  };
  const date = scheduleDate(value.schedule);
  return date === undefined ? summary : { ...summary, schedule: date };
}

function toArchivedSummary(
  value: Awaited<
    ReturnType<MeetupsRpc["listArchivedMeetups"]>
  >["meetups"][number],
): ArchivedMeetupSummary {
  const summary = toSummary(value);
  // Meetups отдаёт в архив только held, cancelled и просроченную planned
  // (Archive.fs); внутри архивного ответа planned однозначно значит «прошедшая
  // и не отмечена состоявшейся» — отдельного статуса на это в контракте нет.
  const status =
    value.lifecycle === MeetupLifecycle.HELD
      ? "held"
      : value.lifecycle === MeetupLifecycle.CANCELLED
        ? "cancelled"
        : "past";
  return { ...summary, status };
}

function scheduleDate(
  schedule: Schedule | undefined,
): MeetupCalendarDate | undefined {
  const form = schedule?.form;
  if (form?.case !== "fixed" && form?.case !== "tentative") {
    return undefined;
  }
  const precision = form.value.precision;
  if (precision.case === "day") {
    return calendarDate(precision.value);
  }
  if (precision.case === "dayStart") {
    return precision.value.date === undefined
      ? undefined
      : calendarDate(precision.value.date);
  }
  if (precision.case === "interval") {
    return precision.value.start?.date === undefined
      ? undefined
      : calendarDate(precision.value.start.date);
  }
  return undefined;
}

function calendarDate(value: MeetupCalendarDate): MeetupCalendarDate {
  return { year: value.year, month: value.month, day: value.day };
}

// Права уходят в Meetups, как их вывел Identity (RFC-016): Meetups решает по
// праву вести сходки, а бот ничего не пересчитывает.
function viewer(person: Person) {
  return wireViewer(person);
}

function toSnapshot(
  value: Awaited<ReturnType<MeetupsRpc["createMeetupDraft"]>>,
  communityTimeZone: string,
): MeetupSnapshot {
  const snapshot: MeetupSnapshot = {
    id: value.id,
    author: value.author,
    title: value.title,
    ...(value.titleEntities?.length
      ? { titleEntities: spans(value.titleEntities) }
      : {}),
    description: value.description,
    ...(value.descriptionEntities?.length
      ? { descriptionEntities: spans(value.descriptionEntities) }
      : {}),
    venue: value.venue,
    lifecycle: toLifecycle(value.lifecycle),
    visibility: toVisibility(value.visibility),
    version: Number(value.version),
    materials: value.materials.map(toMaterial),
    organizers: [...value.organizers],
  };
  const scheduleDay = scheduleDate(value.schedule);
  if (scheduleDay !== undefined) {
    snapshot.scheduleDate = scheduleDay;
  }
  const fixed =
    value.schedule?.form.case === "fixed"
      ? value.schedule.form.value.precision
      : undefined;
  if (
    fixed?.case === "dayStart" &&
    fixed.value.date !== undefined &&
    fixed.value.time !== undefined
  ) {
    snapshot.schedule = { ...fixed.value.date, ...fixed.value.time };
  }
  if (value.scheduledPublishAt !== undefined) {
    snapshot.publishAt = communityLocalTime(
      value.scheduledPublishAt,
      communityTimeZone,
    );
  }
  return snapshot;
}

function toMaterial(
  value: Awaited<ReturnType<MeetupsRpc["getMeetup"]>>["materials"][number],
): MeetupMaterial {
  const source = value.source?.source;
  if (source?.case === "messageLink") {
    return {
      id: value.id,
      title: value.title,
      source: { kind: "message-link", url: source.value },
    };
  }
  if (source?.case === "fileId") {
    return {
      id: value.id,
      title: value.title,
      source: {
        kind: "file",
        fileId: source.value,
        // Вид без значения — файл не фото или прикреплён до PER-443.
        fileKind:
          value.source?.fileKind === MeetupMaterialFileKind.PHOTO
            ? "photo"
            : "document",
      },
    };
  }
  throw new Error(`Meetups returned material ${value.id} without a source`);
}

function toLifecycle(
  value: MeetupLifecycle,
): NonNullable<MeetupSnapshot["lifecycle"]> {
  switch (value) {
    case MeetupLifecycle.PLANNED:
      return "planned";
    case MeetupLifecycle.HELD:
      return "held";
    case MeetupLifecycle.CANCELLED:
      return "cancelled";
    default:
      throw new Error(`Meetups returned unsupported lifecycle ${value}`);
  }
}

function toVisibility(
  value: MeetupVisibility,
): NonNullable<MeetupSnapshot["visibility"]> {
  switch (value) {
    case MeetupVisibility.HIDDEN:
      return "hidden";
    case MeetupVisibility.VISIBLE:
      return "visible";
    default:
      throw new Error(`Meetups returned unsupported visibility ${value}`);
  }
}

function toAttendees(
  value: Awaited<ReturnType<MeetupsRpc["getMeetupAttendees"]>>,
): MeetupAttendeesSnapshot {
  return {
    identityIds: [...value.identityIds],
    normalizedUsernames: [...value.normalizedUsernames],
    viewerState: toAttendanceViewerState(value.viewerState),
  };
}

function toAttendanceViewerState(
  value: WireAttendanceViewerState,
): MeetupAttendanceViewerState {
  switch (value) {
    case WireAttendanceViewerState.NONE:
      return "none";
    case WireAttendanceViewerState.ATTENDING:
      return "attending";
    case WireAttendanceViewerState.DECLINED:
      return "declined";
    default:
      throw new Error(
        `Meetups returned unsupported attendance viewer state ${value}`,
      );
  }
}
