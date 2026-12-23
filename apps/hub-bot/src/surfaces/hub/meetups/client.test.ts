import { create } from "@bufbuild/protobuf";
import { Code, ConnectError } from "@connectrpc/connect";
import { describe, expect, it, vi } from "vitest";
import { AccessRight } from "../../../../gen/identity/v1/access_pb.js";
import {
  MeetupLifecycle,
  MeetupMaterialFileKind,
  MeetupMaterialSchema,
  MeetupVisibility,
  TextEntityKind,
} from "../../../../gen/meetups/v1/meetups_pb.js";
import {
  AcknowledgeClaimedAttendanceResponseSchema,
  ClaimPendingAttendanceResponseSchema,
  ListArchivedMeetupsResponseSchema,
  ListVisibleMeetupsResponseSchema,
  MeetupAttendanceViewerState,
  MeetupAttendeesSchema,
  MeetupSnapshotSchema,
  MeetupSummarySchema,
  PendingAttendanceClaimSchema,
} from "../../../../gen/meetups/v1/meetups_service_pb.js";
import { createMeetupsAdapter } from "./client.js";
import type { MeetupSnapshot } from "./port.js";

const person = { identityId: "viewer-id", rights: [] };

function storedMeetup(version: number): MeetupSnapshot {
  return {
    id: "meetup-id",
    author: "author-id",
    organizers: [],
    title: "Настолки",
    description: "",
    venue: "",
    lifecycle: "planned",
    visibility: "hidden",
    version,
    materials: [],
  };
}

type ListVisibleMeetupsRpc = Parameters<
  typeof createMeetupsAdapter
>[0]["listVisibleMeetups"];

function rpcWithList(listVisibleMeetups: ListVisibleMeetupsRpc) {
  return {
    listVisibleMeetups,
    createMeetupDraft: vi.fn(),
    changeMeetupAttributes: vi.fn(),
    setMeetupSchedule: vi.fn(),
    publishMeetup: vi.fn(),
    unpublishMeetup: vi.fn(),
    cancelMeetup: vi.fn(),
    attachMaterial: vi.fn(),
    reorderMaterials: vi.fn(async () => {
      throw new Error("unexpected reorderMaterials");
    }),
    removeMaterial: vi.fn(),
    markMeetupHeld: vi.fn(),
    appointMeetupOrganizer: vi.fn(),
    dismissMeetupOrganizer: vi.fn(),
    leaveMeetupOrganizers: vi.fn(),
    scheduleMeetupPublication: vi.fn(),
    cancelMeetupPublication: vi.fn(),
    getMeetup: vi.fn(),
    listArchivedMeetups: vi.fn(),
    getMeetupAttendees: vi.fn(),
    addMeetupAttendee: vi.fn(),
    removeMeetupAttendee: vi.fn(),
    declineOwnAttendance: vi.fn(),
    returnOwnAttendance: vi.fn(),
    claimPendingAttendance: vi.fn(),
    acknowledgeClaimedAttendance: vi.fn(),
  };
}

describe("Meetups client", () => {
  it("sends the complete target order with the shown version", async () => {
    const base = rpcWithList(vi.fn());
    const reorderMaterials = vi.fn(async () =>
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.VISIBLE,
        version: 8n,
      }),
    );
    const adapter = createMeetupsAdapter({ ...base, reorderMaterials });
    expect(
      await adapter.reorderMaterials({
        person,
        meetupId: "meetup-id",
        materialIds: ["second", "first"],
        expectedVersion: 7,
      }),
    ).toMatchObject({ kind: "ok", meetup: { version: 8 } });
    expect(reorderMaterials).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        id: "meetup-id",
        materialIds: ["second", "first"],
        expectedVersion: 7n,
      }),
      expect.anything(),
    );
  });
  it("passes the viewer to Meetups and maps every returned meetup", async () => {
    const listVisibleMeetups = vi.fn(async () =>
      create(ListVisibleMeetupsResponseSchema, {
        meetups: [
          create(MeetupSummarySchema, {
            id: "meetup-with-date",
            title: "Настолки",
            visibility: MeetupVisibility.VISIBLE,
            schedule: {
              form: {
                case: "fixed",
                value: {
                  precision: {
                    case: "day",
                    value: { year: 2026, month: 8, day: 15 },
                  },
                },
              },
            },
          }),
          create(MeetupSummarySchema, {
            id: "meetup-without-date",
            title: "Без даты",
            visibility: MeetupVisibility.HIDDEN,
            schedule: { form: { case: "noDate", value: {} } },
          }),
        ],
      }),
    );
    const meetups = createMeetupsAdapter(rpcWithList(listVisibleMeetups));

    await expect(
      meetups.listVisible(person, { requestId: "request-1" }),
    ).resolves.toEqual({
      kind: "ok",
      meetups: [
        {
          id: "meetup-with-date",
          title: "Настолки",
          schedule: { year: 2026, month: 8, day: 15 },
          visibility: "visible",
        },
        {
          id: "meetup-without-date",
          title: "Без даты",
          visibility: "hidden",
        },
      ],
    });
    expect(listVisibleMeetups).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
      },
      { timeoutMs: 3_000, headers: { "x-request-id": "request-1" } },
    );
  });

  it("passes the viewer's rights to Meetups as Identity derived them", async () => {
    const listVisibleMeetups = vi.fn(async () =>
      create(ListVisibleMeetupsResponseSchema, { meetups: [] }),
    );
    const meetups = createMeetupsAdapter(rpcWithList(listVisibleMeetups));
    const viewer = {
      identityId: "viewer-id",
      rights: ["access-hub", "place-bids", "manage-meetups"] as const,
    };

    await meetups.listVisible(viewer, { requestId: "request-1" });

    expect(listVisibleMeetups).toHaveBeenCalledWith(
      {
        viewer: {
          identityId: "viewer-id",
          rights: [
            AccessRight.ACCESS_HUB,
            AccessRight.PLACE_BIDS,
            AccessRight.MANAGE_MEETUPS,
          ],
        },
      },
      { timeoutMs: 3_000, headers: { "x-request-id": "request-1" } },
    );
  });

  it("carries use_case next to the request id", async () => {
    const listVisibleMeetups = vi.fn(async () =>
      create(ListVisibleMeetupsResponseSchema, { meetups: [] }),
    );
    const meetups = createMeetupsAdapter(rpcWithList(listVisibleMeetups));

    await meetups.listVisible(person, {
      requestId: "request-1",
      useCase: "start",
    });
    expect(listVisibleMeetups).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
      },
      {
        timeoutMs: 3_000,
        headers: { "x-request-id": "request-1", "x-use-case": "start" },
      },
    );
  });

  it("sends no use_case header when the edge produced none", async () => {
    const listVisibleMeetups = vi.fn(async () =>
      create(ListVisibleMeetupsResponseSchema, { meetups: [] }),
    );
    const meetups = createMeetupsAdapter(rpcWithList(listVisibleMeetups));

    await meetups.listVisible(person, { requestId: "request-1" });
    expect(listVisibleMeetups).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
      },
      { timeoutMs: 3_000, headers: { "x-request-id": "request-1" } },
    );
  });

  it("does not call Meetups once the action budget is spent", async () => {
    const listVisibleMeetups = vi.fn();
    const meetups = createMeetupsAdapter(rpcWithList(listVisibleMeetups));

    const result = await meetups.listVisible(person, {
      deadlineAt: Date.now() - 1,
    });

    expect(result.kind).not.toBe("ok");
    expect(listVisibleMeetups).not.toHaveBeenCalled();
  });

  it("keeps an unavailable response distinct from an empty list", async () => {
    const meetups = createMeetupsAdapter(
      rpcWithList(() =>
        Promise.reject(new ConnectError("down", Code.Unavailable)),
      ),
    );

    await expect(meetups.listVisible(person)).resolves.toMatchObject({
      kind: "unavailable",
    });
  });

  it("maps a missing or hidden meetup to not-found", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.getMeetup.mockRejectedValue(new ConnectError("hidden", Code.NotFound));
    const meetups = createMeetupsAdapter(rpc);

    await expect(meetups.get(person, "meetup-id")).resolves.toEqual({
      kind: "not-found",
    });
  });

  it("maps UTF-16 spans in both directions", async () => {
    const rpc = rpcWithList(vi.fn());
    const wire = {
      kind: TextEntityKind.CUSTOM_EMOJI,
      offset: 1,
      length: 2,
      customEmojiId: "123",
    };
    const pre = {
      kind: TextEntityKind.PRE,
      offset: 0,
      length: 3,
      language: "ts",
    };
    rpc.changeMeetupAttributes.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        title: "A🎲",
        titleEntities: [wire],
        description: "foo",
        descriptionEntities: [pre],
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.HIDDEN,
        version: 8n,
      }),
    );
    const titleEntities = [
      {
        type: "custom_emoji" as const,
        offset: 1,
        length: 2,
        custom_emoji_id: "123",
      },
    ];
    const descriptionEntities = [
      { type: "pre" as const, offset: 0, length: 3, language: "ts" },
    ];
    const result = await createMeetupsAdapter(rpc).changeAttributes(person, {
      ...storedMeetup(7),
      title: "A🎲",
      titleEntities,
      description: "foo",
      descriptionEntities,
    });
    expect(rpc.changeMeetupAttributes.mock.calls[0]?.[0]).toMatchObject({
      titleEntities: [wire],
      descriptionEntities: [pre],
    });
    expect(result).toMatchObject({
      meetup: { titleEntities, descriptionEntities },
    });
  });

  it("carries the aggregate version in both directions", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.changeMeetupAttributes.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        title: "Настолки",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.HIDDEN,
        version: 8n,
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    const result = await meetups.changeAttributes(person, storedMeetup(7));

    expect(rpc.changeMeetupAttributes).toHaveBeenCalledWith(
      expect.objectContaining({ id: "meetup-id", expectedVersion: 7n }),
      expect.anything(),
    );
    expect(result).toMatchObject({ kind: "ok", meetup: { version: 8 } });
  });

  it("carries the author and the organizer roster from the wire into the snapshot", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.changeMeetupAttributes.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        author: "0192f0a0-0000-7000-8000-00000000a001",
        organizers: [
          "0192f0a0-0000-7000-8000-00000000a001",
          "0192f0a0-0000-7000-8000-00000000a002",
        ],
        title: "Настолки",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.HIDDEN,
        version: 8n,
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    const result = await meetups.changeAttributes(person, storedMeetup(7));

    expect(result).toMatchObject({
      kind: "ok",
      meetup: {
        author: "0192f0a0-0000-7000-8000-00000000a001",
        organizers: [
          "0192f0a0-0000-7000-8000-00000000a001",
          "0192f0a0-0000-7000-8000-00000000a002",
        ],
      },
    });
  });

  it("keeps the calendar date of a snapshot without time in scheduleDate", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.getMeetup
      .mockResolvedValueOnce(
        create(MeetupSnapshotSchema, {
          id: "meetup-day",
          lifecycle: MeetupLifecycle.PLANNED,
          visibility: MeetupVisibility.VISIBLE,
          version: 1n,
          schedule: {
            form: {
              case: "fixed",
              value: {
                precision: {
                  case: "day",
                  value: { year: 2026, month: 12, day: 21 },
                },
              },
            },
          },
        }),
      )
      .mockResolvedValueOnce(
        create(MeetupSnapshotSchema, {
          id: "meetup-day-start",
          lifecycle: MeetupLifecycle.PLANNED,
          visibility: MeetupVisibility.VISIBLE,
          version: 1n,
          schedule: {
            form: {
              case: "tentative",
              value: {
                precision: {
                  case: "dayStart",
                  value: { date: { year: 2026, month: 12, day: 22 } },
                },
              },
            },
          },
        }),
      );
    const meetups = createMeetupsAdapter(rpc);

    const day = await meetups.get(person, "meetup-day");
    const dayStart = await meetups.get(person, "meetup-day-start");

    expect(day).toMatchObject({
      kind: "ok",
      meetup: {
        scheduleDate: { year: 2026, month: 12, day: 21 },
      },
    });
    expect(day.kind === "ok" && day.meetup.schedule).toBeUndefined();
    expect(dayStart).toMatchObject({
      kind: "ok",
      meetup: {
        scheduleDate: { year: 2026, month: 12, day: 22 },
      },
    });
    expect(dayStart.kind === "ok" && dayStart.meetup.schedule).toBeUndefined();
  });

  it("keeps a version conflict distinct from an unavailable response", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.setMeetupSchedule.mockRejectedValue(
      new ConnectError("the meetup changed concurrently", Code.Aborted),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(
      meetups.setSchedule(person, storedMeetup(7), {
        year: 2026,
        month: 10,
        day: 3,
        hours: 19,
        minutes: 30,
      }),
    ).resolves.toEqual({ kind: "conflict" });

    expect(rpc.setMeetupSchedule).toHaveBeenCalledWith(
      expect.objectContaining({ expectedVersion: 7n }),
      expect.anything(),
    );
  });

  it("sends the publication moment as local community time with the version", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.scheduleMeetupPublication.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.HIDDEN,
        version: 8n,
        scheduledPublishAt: "2026-10-01T16:30:00Z",
      }),
    );
    rpc.cancelMeetupPublication.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.HIDDEN,
        version: 9n,
      }),
    );
    const meetups = createMeetupsAdapter(rpc, 3_000, "Europe/Moscow");

    const scheduled = await meetups.schedulePublication(
      person,
      storedMeetup(7),
      { year: 2026, month: 10, day: 1, hours: 19, minutes: 30 },
    );
    const cancelled = await meetups.cancelPublication(person, storedMeetup(8));

    expect(rpc.scheduleMeetupPublication).toHaveBeenCalledWith(
      expect.objectContaining({
        id: "meetup-id",
        expectedVersion: 7n,
        moment: {
          date: { year: 2026, month: 10, day: 1 },
          time: { hours: 19, minutes: 30 },
        },
      }),
      expect.anything(),
    );
    expect(scheduled).toMatchObject({
      kind: "ok",
      meetup: {
        version: 8,
        publishAt: { year: 2026, month: 10, day: 1, hours: 19, minutes: 30 },
      },
    });
    expect(rpc.cancelMeetupPublication).toHaveBeenCalledWith(
      expect.objectContaining({ id: "meetup-id", expectedVersion: 8n }),
      expect.anything(),
    );
    expect(cancelled.kind === "ok" && cancelled.meetup.publishAt).toBe(
      undefined,
    );
  });

  // Контракт разводит коды намеренно (integration.md): прошедший момент и
  // опубликованная сходка ведут на разные кадры, и различие не должно
  // теряться в адаптере.
  it("keeps a past moment apart from a meetup that cannot be scheduled", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.scheduleMeetupPublication
      .mockRejectedValueOnce(
        new ConnectError("moment in the past", Code.InvalidArgument),
      )
      .mockRejectedValueOnce(
        new ConnectError("already published", Code.FailedPrecondition),
      );
    const meetups = createMeetupsAdapter(rpc);
    const moment = { year: 2026, month: 1, day: 1, hours: 10, minutes: 0 };

    const past = await meetups.schedulePublication(
      person,
      storedMeetup(7),
      moment,
    );
    const published = await meetups.schedulePublication(
      person,
      storedMeetup(7),
      moment,
    );

    expect(past).toEqual({
      kind: "invalid",
      cause: expect.objectContaining({ code: Code.InvalidArgument }),
    });
    expect(published).toEqual({
      kind: "invalid",
      cause: expect.objectContaining({ code: Code.FailedPrecondition }),
      precondition: true,
    });
  });

  it("maps ordered message and file materials from a meetup snapshot", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.getMeetup.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        title: "Настолки",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.VISIBLE,
        materials: [
          create(MeetupMaterialSchema, {
            id: "message-id",
            title: "Опрос",
            source: {
              source: {
                case: "messageLink",
                value: "https://t.me/c/42/7",
              },
            },
          }),
          create(MeetupMaterialSchema, {
            id: "file-id",
            title: "Афиша",
            source: { source: { case: "fileId", value: "bot-file-id" } },
          }),
        ],
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(meetups.get(person, "meetup-id")).resolves.toMatchObject({
      kind: "ok",
      meetup: {
        materials: [
          {
            id: "message-id",
            title: "Опрос",
            source: {
              kind: "message-link",
              url: "https://t.me/c/42/7",
            },
          },
          {
            id: "file-id",
            title: "Афиша",
            source: {
              kind: "file",
              fileId: "bot-file-id",
              fileKind: "document",
            },
          },
        ],
      },
    });
  });

  it("carries the photo kind of a file both ways and reads a file without it as a document", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.getMeetup.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.VISIBLE,
        materials: [
          create(MeetupMaterialSchema, {
            id: "poster-id",
            title: "Афиша",
            source: {
              source: { case: "fileId", value: "photo-file-id" },
              fileKind: MeetupMaterialFileKind.PHOTO,
            },
          }),
          create(MeetupMaterialSchema, {
            id: "old-id",
            title: "Старый файл",
            source: { source: { case: "fileId", value: "old-file-id" } },
          }),
        ],
      }),
    );
    rpc.attachMaterial.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        lifecycle: MeetupLifecycle.PLANNED,
        visibility: MeetupVisibility.VISIBLE,
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(meetups.get(person, "meetup-id")).resolves.toMatchObject({
      meetup: {
        materials: [
          { source: { fileId: "photo-file-id", fileKind: "photo" } },
          { source: { fileId: "old-file-id", fileKind: "document" } },
        ],
      },
    });

    await meetups.attachMaterial({
      person,
      meetupId: "meetup-id",
      material: {
        id: "material-id",
        title: "Афиша",
        source: { kind: "file", fileId: "photo-file-id", fileKind: "photo" },
      },
      expectedVersion: 4,
    });

    expect(rpc.attachMaterial).toHaveBeenCalledWith(
      expect.objectContaining({
        source: {
          source: { case: "fileId", value: "photo-file-id" },
          fileKind: MeetupMaterialFileKind.PHOTO,
        },
      }),
      { timeoutMs: 3_000 },
    );
  });

  it("sends a silent first publication when asked and keeps the default notifying", async () => {
    const rpc = rpcWithList(vi.fn());
    const response = create(MeetupSnapshotSchema, {
      id: "meetup-id",
      lifecycle: MeetupLifecycle.PLANNED,
      visibility: MeetupVisibility.VISIBLE,
    });
    rpc.publishMeetup.mockResolvedValue(response);
    const meetups = createMeetupsAdapter(rpc);
    const meetup = storedMeetup(3);

    await meetups.publish(person, meetup);
    await meetups.publish(person, meetup, undefined, true);

    expect(rpc.publishMeetup).toHaveBeenNthCalledWith(
      1,
      {
        viewer: { identityId: "viewer-id", rights: [] },
        id: "meetup-id",
        expectedVersion: 3n,
        silent: false,
      },
      { timeoutMs: 3_000 },
    );
    expect(rpc.publishMeetup).toHaveBeenNthCalledWith(
      2,
      {
        viewer: { identityId: "viewer-id", rights: [] },
        id: "meetup-id",
        expectedVersion: 3n,
        silent: true,
      },
      { timeoutMs: 3_000 },
    );
  });

  it("sends attach and remove material requests with caller ids and the shown version", async () => {
    const rpc = rpcWithList(vi.fn());
    const response = create(MeetupSnapshotSchema, {
      id: "meetup-id",
      lifecycle: MeetupLifecycle.PLANNED,
      visibility: MeetupVisibility.VISIBLE,
    });
    rpc.attachMaterial.mockResolvedValue(response);
    rpc.removeMaterial.mockResolvedValue(response);
    const meetups = createMeetupsAdapter(rpc);

    await meetups.attachMaterial({
      person,
      meetupId: "meetup-id",
      material: {
        id: "material-id",
        title: "Афиша",
        source: { kind: "file", fileId: "bot-file-id", fileKind: "document" },
      },
      expectedVersion: 4,
    });
    await meetups.removeMaterial({
      person,
      meetupId: "meetup-id",
      materialId: "material-id",
      expectedVersion: 5,
    });

    expect(rpc.attachMaterial).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
        id: "meetup-id",
        materialId: "material-id",
        title: "Афиша",
        source: {
          source: { case: "fileId", value: "bot-file-id" },
          fileKind: MeetupMaterialFileKind.UNSPECIFIED,
        },
        expectedVersion: 4n,
      },
      { timeoutMs: 3_000 },
    );
    expect(rpc.removeMaterial).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
        id: "meetup-id",
        materialId: "material-id",
        expectedVersion: 5n,
      },
      { timeoutMs: 3_000 },
    );
  });

  it("maps archived meetups to their human-distinguishable status", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.listArchivedMeetups.mockResolvedValue(
      create(ListArchivedMeetupsResponseSchema, {
        meetups: [
          create(MeetupSummarySchema, {
            id: "held-meetup",
            title: "Состоявшаяся",
            lifecycle: MeetupLifecycle.HELD,
            visibility: MeetupVisibility.VISIBLE,
          }),
          create(MeetupSummarySchema, {
            id: "cancelled-meetup",
            title: "Отменённая",
            lifecycle: MeetupLifecycle.CANCELLED,
            visibility: MeetupVisibility.VISIBLE,
          }),
          create(MeetupSummarySchema, {
            id: "past-meetup",
            title: "Прошедшая",
            lifecycle: MeetupLifecycle.PLANNED,
            visibility: MeetupVisibility.VISIBLE,
          }),
        ],
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(meetups.listArchived(person)).resolves.toEqual({
      kind: "ok",
      meetups: [
        {
          id: "held-meetup",
          title: "Состоявшаяся",
          visibility: "visible",
          status: "held",
        },
        {
          id: "cancelled-meetup",
          title: "Отменённая",
          visibility: "visible",
          status: "cancelled",
        },
        {
          id: "past-meetup",
          title: "Прошедшая",
          visibility: "visible",
          status: "past",
        },
      ],
    });
    expect(rpc.listArchivedMeetups).toHaveBeenCalledWith(
      { viewer: { identityId: "viewer-id", rights: [] } },
      { timeoutMs: 3_000 },
    );
  });

  it("sends a mark-held request carrying the caller's expected version", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.markMeetupHeld.mockResolvedValue(
      create(MeetupSnapshotSchema, {
        id: "meetup-id",
        lifecycle: MeetupLifecycle.HELD,
        visibility: MeetupVisibility.VISIBLE,
        version: 3n,
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(
      meetups.markHeld(person, storedMeetup(2)),
    ).resolves.toMatchObject({ kind: "ok", meetup: { lifecycle: "held" } });
    expect(rpc.markMeetupHeld).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
        id: "meetup-id",
        expectedVersion: 2n,
      },
      { timeoutMs: 3_000 },
    );
  });
  // Состав организаторов (PER-749): человек по identity_id, версия — того
  // снимка, по которому решали; FAILED_PRECONDITION — инвариант состава.
  it("sends the organizer roster commands with the expected version", async () => {
    const rpc = rpcWithList(vi.fn());
    const snapshot = create(MeetupSnapshotSchema, {
      id: "meetup-id",
      lifecycle: MeetupLifecycle.PLANNED,
      visibility: MeetupVisibility.VISIBLE,
      version: 3n,
      organizers: ["person-id"],
    });
    rpc.appointMeetupOrganizer.mockResolvedValue(snapshot);
    rpc.dismissMeetupOrganizer.mockResolvedValue(snapshot);
    rpc.leaveMeetupOrganizers.mockResolvedValue(snapshot);
    const meetups = createMeetupsAdapter(rpc);

    await expect(
      meetups.appointOrganizer(person, storedMeetup(2), "person-id"),
    ).resolves.toMatchObject({
      kind: "ok",
      meetup: { organizers: ["person-id"] },
    });
    await meetups.dismissOrganizer(person, storedMeetup(2), "other-id");
    await meetups.leaveOrganizers(person, storedMeetup(2));

    const viewer = { identityId: "viewer-id", rights: [] };
    expect(rpc.appointMeetupOrganizer).toHaveBeenCalledWith(
      { viewer, id: "meetup-id", identityId: "person-id", expectedVersion: 2n },
      { timeoutMs: 3_000 },
    );
    expect(rpc.dismissMeetupOrganizer).toHaveBeenCalledWith(
      { viewer, id: "meetup-id", identityId: "other-id", expectedVersion: 2n },
      { timeoutMs: 3_000 },
    );
    expect(rpc.leaveMeetupOrganizers).toHaveBeenCalledWith(
      { viewer, id: "meetup-id", expectedVersion: 2n },
      { timeoutMs: 3_000 },
    );
  });

  it("reads the last organizer refusal as a precondition", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.leaveMeetupOrganizers.mockRejectedValue(
      new ConnectError("last in roster", Code.FailedPrecondition),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(
      meetups.leaveOrganizers(person, storedMeetup(2)),
    ).resolves.toMatchObject({ kind: "invalid", precondition: true });
  });

  it("reads and mutates meetup attendees and maps viewer state", async () => {
    const rpc = rpcWithList(vi.fn());
    const attendees = create(MeetupAttendeesSchema, {
      identityIds: ["id-1", "id-2"],
      normalizedUsernames: ["guest_nick"],
      viewerState: MeetupAttendanceViewerState.ATTENDING,
    });
    rpc.getMeetupAttendees.mockResolvedValue(attendees);
    rpc.addMeetupAttendee.mockResolvedValue(attendees);
    rpc.removeMeetupAttendee.mockResolvedValue(
      create(MeetupAttendeesSchema, {
        identityIds: ["id-1"],
        normalizedUsernames: [],
        viewerState: MeetupAttendanceViewerState.NONE,
      }),
    );
    rpc.declineOwnAttendance.mockResolvedValue(
      create(MeetupAttendeesSchema, {
        identityIds: ["id-2"],
        normalizedUsernames: ["guest_nick"],
        viewerState: MeetupAttendanceViewerState.DECLINED,
      }),
    );
    rpc.returnOwnAttendance.mockResolvedValue(attendees);
    const meetups = createMeetupsAdapter(rpc);

    await expect(meetups.getAttendees(person, "meetup-id")).resolves.toEqual({
      kind: "ok",
      attendees: {
        identityIds: ["id-1", "id-2"],
        normalizedUsernames: ["guest_nick"],
        viewerState: "attending",
      },
    });
    await meetups.addAttendee(person, "meetup-id", {
      kind: "bound",
      identityId: "id-2",
      currentNormalizedUsername: "alice",
    });
    await meetups.addAttendee(person, "meetup-id", {
      kind: "unbound",
      normalizedUsername: "bob",
    });
    await meetups.removeAttendee(person, "meetup-id", {
      kind: "bound",
      identityId: "id-2",
    });
    await meetups.removeAttendee(person, "meetup-id", {
      kind: "unbound",
      normalizedUsername: "guest_nick",
    });
    await expect(
      meetups.declineOwnAttendance(person, "meetup-id"),
    ).resolves.toMatchObject({
      kind: "ok",
      attendees: { viewerState: "declined" },
    });
    await expect(
      meetups.returnOwnAttendance(person, "meetup-id"),
    ).resolves.toMatchObject({
      kind: "ok",
      attendees: { viewerState: "attending" },
    });

    const viewer = { identityId: "viewer-id", rights: [] };
    expect(rpc.addMeetupAttendee).toHaveBeenNthCalledWith(
      1,
      {
        viewer,
        meetupId: "meetup-id",
        identityId: "id-2",
        normalizedUsername: "",
        currentNormalizedUsername: "alice",
      },
      { timeoutMs: 3_000 },
    );
    expect(rpc.addMeetupAttendee).toHaveBeenNthCalledWith(
      2,
      {
        viewer,
        meetupId: "meetup-id",
        identityId: "",
        normalizedUsername: "bob",
        currentNormalizedUsername: "",
      },
      { timeoutMs: 3_000 },
    );
    expect(rpc.removeMeetupAttendee).toHaveBeenNthCalledWith(
      1,
      {
        viewer,
        meetupId: "meetup-id",
        identityId: "id-2",
        normalizedUsername: "",
      },
      { timeoutMs: 3_000 },
    );
    expect(rpc.removeMeetupAttendee).toHaveBeenNthCalledWith(
      2,
      {
        viewer,
        meetupId: "meetup-id",
        identityId: "",
        normalizedUsername: "guest_nick",
      },
      { timeoutMs: 3_000 },
    );
  });

  it("maps attendee RPC error codes and rejects unspecified viewer state", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.getMeetupAttendees.mockRejectedValueOnce(
      new ConnectError("missing", Code.NotFound),
    );
    rpc.addMeetupAttendee.mockRejectedValueOnce(
      new ConnectError("declined", Code.FailedPrecondition),
    );
    rpc.removeMeetupAttendee.mockRejectedValueOnce(
      new ConnectError("denied", Code.PermissionDenied),
    );
    rpc.declineOwnAttendance.mockResolvedValueOnce(
      create(MeetupAttendeesSchema, {
        viewerState: MeetupAttendanceViewerState.UNSPECIFIED,
      }),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(meetups.getAttendees(person, "meetup-id")).resolves.toEqual({
      kind: "not-found",
    });
    await expect(
      meetups.addAttendee(person, "meetup-id", {
        kind: "bound",
        identityId: "id-1",
      }),
    ).resolves.toMatchObject({ kind: "invalid", precondition: true });
    await expect(
      meetups.removeAttendee(person, "meetup-id", {
        kind: "bound",
        identityId: "id-1",
      }),
    ).resolves.toEqual({ kind: "forbidden" });
    await expect(
      meetups.declineOwnAttendance(person, "meetup-id"),
    ).resolves.toMatchObject({ kind: "unavailable" });
  });

  it("claims pending attendance and acknowledges shown claims", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.claimPendingAttendance.mockResolvedValue(
      create(ClaimPendingAttendanceResponseSchema, {
        claims: [
          create(PendingAttendanceClaimSchema, {
            meetupId: "meetup-1",
            claimToken: "token-1",
          }),
          create(PendingAttendanceClaimSchema, {
            meetupId: "meetup-2",
            claimToken: "token-2",
          }),
        ],
      }),
    );
    rpc.acknowledgeClaimedAttendance.mockResolvedValue(
      create(AcknowledgeClaimedAttendanceResponseSchema, {}),
    );
    const meetups = createMeetupsAdapter(rpc);
    const viewer = { identityId: "viewer-id", rights: ["access-hub"] as const };

    await expect(
      meetups.claimPendingAttendance(viewer, "alice_tg"),
    ).resolves.toEqual({
      kind: "ok",
      claims: [
        { meetupId: "meetup-1", claimToken: "token-1" },
        { meetupId: "meetup-2", claimToken: "token-2" },
      ],
    });
    expect(rpc.claimPendingAttendance).toHaveBeenCalledWith(
      {
        viewer: {
          identityId: "viewer-id",
          rights: [AccessRight.ACCESS_HUB],
        },
        normalizedUsername: "alice_tg",
      },
      { timeoutMs: 3_000 },
    );

    await expect(
      meetups.acknowledgeClaimedAttendance(person, [
        { meetupId: "meetup-1", claimToken: "token-1" },
      ]),
    ).resolves.toEqual({ kind: "ok" });
    expect(rpc.acknowledgeClaimedAttendance).toHaveBeenCalledWith(
      {
        viewer: { identityId: "viewer-id", rights: [] },
        claims: [{ meetupId: "meetup-1", claimToken: "token-1" }],
      },
      { timeoutMs: 3_000 },
    );
  });

  it("maps claim and acknowledgement failures without turning them into claims", async () => {
    const rpc = rpcWithList(vi.fn());
    rpc.claimPendingAttendance.mockRejectedValueOnce(
      new ConnectError("no right", Code.PermissionDenied),
    );
    rpc.claimPendingAttendance.mockRejectedValueOnce(
      new ConnectError("invalid nick", Code.InvalidArgument),
    );
    rpc.acknowledgeClaimedAttendance.mockRejectedValueOnce(
      new ConnectError("down", Code.Unavailable),
    );
    const meetups = createMeetupsAdapter(rpc);

    await expect(
      meetups.claimPendingAttendance(person, "alice_tg"),
    ).resolves.toEqual({ kind: "forbidden" });
    await expect(
      meetups.claimPendingAttendance(person, "Bad"),
    ).resolves.toMatchObject({ kind: "invalid" });
    await expect(
      meetups.acknowledgeClaimedAttendance(person, [
        { meetupId: "meetup-1", claimToken: "token-1" },
      ]),
    ).resolves.toMatchObject({ kind: "unavailable" });
  });
});
