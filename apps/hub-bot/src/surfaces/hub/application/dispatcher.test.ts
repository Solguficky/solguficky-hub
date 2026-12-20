import { describe, expect, it } from "vitest";
import type { MeetupSnapshot, Meetups } from "../meetups/port.js";
import type { Notifications } from "../notifications/port.js";
import { createDispatcher } from "./dispatcher.js";

describe("dispatcher", () => {
  it("renders the start response without telegram types", async () => {
    const dispatcher = createDispatcher();
    const result = await dispatcher.execute({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: [],
      },
      intent: "start",
    });
    expect(result).toEqual({
      kind: "message",
      text: expect.stringContaining("Привет."),
    });
  });

  it("renders the same start response when a deep link is present", async () => {
    const dispatcher = createDispatcher();
    const result = await dispatcher.execute({
      identity: {
        identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
        rights: [],
      },
      intent: "start",
      deepLink: {
        kind: "meetup",
        payload: "m_AZLzpLXGfY6fChssPU5fYA",
      },
    });
    expect(result).toEqual({
      kind: "message",
      text: expect.stringContaining("Привет."),
    });
  });

  it("returns exactly the visible list supplied by Meetups", async () => {
    const listVisible = async () => ({
      kind: "ok" as const,
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Настолки",
          visibility: "visible" as const,
        },
      ],
    });
    const notUsed = async (): Promise<never> => {
      throw new Error("not used");
    };
    const meetups: Meetups = {
      listVisible,
      listArchived: notUsed,
      createDraft: notUsed,
      get: notUsed,
      changeAttributes: notUsed,
      setSchedule: notUsed,
      publish: notUsed,
      unpublish: notUsed,
      cancel: notUsed,
      markHeld: notUsed,
      appointOrganizer: notUsed,
      dismissOrganizer: notUsed,
      leaveOrganizers: notUsed,
      schedulePublication: notUsed,
      cancelPublication: notUsed,
      attachMaterial: notUsed,
      removeMaterial: notUsed,
      reorderMaterials: notUsed,
    };
    const dispatcher = createDispatcher(meetups);

    await expect(
      dispatcher.execute({
        identity: {
          identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
          rights: [],
        },
        intent: "list-visible-meetups",
      }),
    ).resolves.toEqual({
      kind: "meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Настолки",
          visibility: "visible",
        },
      ],
    });
  });

  it("returns exactly the archived list supplied by Meetups", async () => {
    const notUsed = async (): Promise<never> => {
      throw new Error("not used");
    };
    const listArchived = async () => ({
      kind: "ok" as const,
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Настолки",
          visibility: "visible" as const,
          status: "past" as const,
        },
      ],
    });
    const meetups: Meetups = {
      listVisible: notUsed,
      listArchived,
      createDraft: notUsed,
      get: notUsed,
      changeAttributes: notUsed,
      setSchedule: notUsed,
      publish: notUsed,
      unpublish: notUsed,
      cancel: notUsed,
      markHeld: notUsed,
      appointOrganizer: notUsed,
      dismissOrganizer: notUsed,
      leaveOrganizers: notUsed,
      schedulePublication: notUsed,
      cancelPublication: notUsed,
      attachMaterial: notUsed,
      removeMaterial: notUsed,
      reorderMaterials: notUsed,
    };
    const dispatcher = createDispatcher(meetups);

    await expect(
      dispatcher.execute({
        identity: {
          identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
          rights: [],
        },
        intent: "list-archived-meetups",
      }),
    ).resolves.toEqual({
      kind: "archived-meetup-list",
      meetups: [
        {
          id: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
          title: "Настолки",
          visibility: "visible",
          status: "past",
        },
      ],
    });
  });

  it("does not disclose a meetup hidden by the read path", async () => {
    const notUsed = async (): Promise<never> => {
      throw new Error("not used");
    };
    for (const failure of [{ kind: "not-found" }] as const) {
      const meetups: Meetups = {
        listVisible: notUsed,
        listArchived: notUsed,
        createDraft: notUsed,
        get: async () => failure,
        changeAttributes: notUsed,
        setSchedule: notUsed,
        publish: notUsed,
        unpublish: notUsed,
        cancel: notUsed,
        markHeld: notUsed,
        appointOrganizer: notUsed,
        dismissOrganizer: notUsed,
        leaveOrganizers: notUsed,
        schedulePublication: notUsed,
        cancelPublication: notUsed,
        attachMaterial: notUsed,
        removeMaterial: notUsed,
        reorderMaterials: notUsed,
      };
      await expect(
        createDispatcher(meetups).execute({
          identity: {
            identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
            rights: [],
          },
          intent: "view-meetup",
          meetupId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
        }),
      ).resolves.toEqual({ kind: "meetup-not-found" });
    }
  });

  it("keeps an authorization failure distinct from a missing meetup", async () => {
    const notUsed = async (): Promise<never> => {
      throw new Error("not used");
    };
    const meetups: Meetups = {
      listVisible: notUsed,
      listArchived: notUsed,
      createDraft: notUsed,
      get: async () => ({ kind: "forbidden" }),
      changeAttributes: notUsed,
      setSchedule: notUsed,
      publish: notUsed,
      unpublish: notUsed,
      cancel: notUsed,
      markHeld: notUsed,
      appointOrganizer: notUsed,
      dismissOrganizer: notUsed,
      leaveOrganizers: notUsed,
      schedulePublication: notUsed,
      cancelPublication: notUsed,
      attachMaterial: notUsed,
      removeMaterial: notUsed,
      reorderMaterials: notUsed,
    };
    await expect(
      createDispatcher(meetups).execute({
        identity: {
          identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
          rights: [],
        },
        intent: "view-meetup",
        meetupId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce",
      }),
    ).resolves.toEqual({ kind: "dependency-rejected", reason: "forbidden" });
  });

  it("attaches attendees summary on view-meetup, publish, cancel, and card subscription", async () => {
    const notUsed = async (): Promise<never> => {
      throw new Error("not used");
    };
    const meetupId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce";
    const identity = {
      identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
      rights: ["access-hub", "manage-meetups"] as const,
    };
    const snapshot: MeetupSnapshot = {
      id: meetupId,
      author: identity.identityId,
      title: "Настолки",
      description: "",
      venue: "",
      lifecycle: "planned",
      visibility: "visible",
      version: 2,
      materials: [],
      organizers: [identity.identityId],
    };
    const meetups: Meetups = {
      listVisible: notUsed,
      listArchived: notUsed,
      createDraft: notUsed,
      get: async () => ({ kind: "ok", meetup: snapshot }),
      changeAttributes: notUsed,
      setSchedule: notUsed,
      publish: async () => ({ kind: "ok", meetup: snapshot }),
      unpublish: notUsed,
      cancel: async () => ({
        kind: "ok",
        meetup: { ...snapshot, lifecycle: "cancelled" },
      }),
      markHeld: notUsed,
      appointOrganizer: notUsed,
      dismissOrganizer: notUsed,
      leaveOrganizers: notUsed,
      schedulePublication: notUsed,
      cancelPublication: notUsed,
      attachMaterial: notUsed,
      removeMaterial: notUsed,
      reorderMaterials: notUsed,
      getAttendees: async () => ({
        kind: "ok",
        attendees: {
          identityIds: [identity.identityId],
          normalizedUsernames: ["guest_1"],
          viewerState: "attending",
        },
      }),
    };
    const preferences = {
      subscribed: true,
      categories: { changes: true, material: true, organizer: true },
    };
    const notifications: Notifications = {
      getGlobalPreferences: notUsed,
      getMeetupPreferences: async () => ({ kind: "ok", preferences }),
      setSubscription: async () => ({ kind: "ok", preferences }),
      setGlobalCategory: notUsed,
      setMeetupCategory: notUsed,
      getAuctionNotifications: notUsed,
      setAuctionNotifications: notUsed,
      broadcastToMeetupSubscribers: notUsed,
      broadcastToCommunity: notUsed,
      previewMeetupBroadcast: notUsed,
      previewCommunityBroadcast: notUsed,
      reportReleaseNotes: notUsed,
      listReleaseSummaries: notUsed,
      getReleaseSummary: notUsed,
    };
    const dispatcher = createDispatcher(meetups, notifications);
    const expectedAttendees = { count: 2, viewerState: "attending" };

    const viewed = await dispatcher.execute({
      identity,
      intent: "view-meetup",
      meetupId,
    });
    expect(viewed).toMatchObject({
      kind: "meetup-card",
      attendees: expectedAttendees,
    });

    const published = await dispatcher.execute({
      identity,
      intent: "publish-meetup",
      meetupId,
      notify: false,
    });
    expect(published).toMatchObject({
      kind: "published",
      attendees: expectedAttendees,
    });

    const cancelled = await dispatcher.execute({
      identity,
      intent: "change-meetup-state",
      meetupId,
      action: "cancel",
    });
    expect(cancelled).toMatchObject({
      kind: "meetup-state-changed",
      action: "cancel",
      attendees: expectedAttendees,
    });

    const subscribed = await dispatcher.execute({
      identity,
      intent: "set-meetup-subscription",
      meetupId,
      subscribed: true,
      withCard: true,
    });
    expect(subscribed).toMatchObject({
      kind: "meetup-card",
      attendees: expectedAttendees,
    });
  });
});
