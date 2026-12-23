import type { Update } from "grammy/types";
import { describe, expect, it } from "vitest";
import {
  createHarness,
  type RecordedCall,
} from "../../../../testkit/harness.js";
import type { AccessRight } from "../../../auction-ui/index.js";
import { createDispatcher } from "../application/dispatcher.js";
import type {
  IdentityResolver,
  MeetupAttendeeSearcher,
  MeetupAttendeeUsernameResolver,
  MeetupAttendeeUsernamesResult,
  OrganizerResolver,
  ResolveAttendeeByUsernameResult,
} from "../identity/port.js";
import type {
  AddMeetupAttendeeTarget,
  MeetupAttendeesResult,
  MeetupAttendeesSnapshot,
  MeetupSnapshot,
  Meetups,
  RemoveMeetupAttendeeTarget,
} from "../meetups/port.js";
import { uuidToToken } from "./meetup-deep-link.js";
import { attendeesManageData, attendeesViewData } from "./screens/kit.js";
import {
  addAttendeeBoundData,
  askAttendeeSearchData,
  askAttendeeUsernameData,
  declineOwnAttendanceData,
  removeAttendeeBoundData,
  removeAttendeeUnboundData,
  returnOwnAttendanceData,
} from "./screens/meetup-attendees.js";

// Состав пришедших на сходку в боте хаба (ADR-088, пп. 2–5; решения D-2 и D-4
// эпика PER-898; PER-962). Каждый тест идёт через `createHarness`, поэтому
// линтер экранов проверяет все отправленные и отредактированные сообщения.

const meetupId = "0192f0a0-0000-7000-8000-00000000f001";
const token = uuidToToken(meetupId);
const leshaId = "0192f0a0-0000-7000-8000-00000000f101";
const mashaId = "0192f0a0-0000-7000-8000-00000000f102";
const ninaId = "0192f0a0-0000-7000-8000-00000000f103";
const petyaId = "0192f0a0-0000-7000-8000-00000000f104";
const adminId = "0192f0a0-0000-7000-8000-00000000f105";
const outsiderOrgId = "0192f0a0-0000-7000-8000-00000000f106";

const MEMBER: readonly AccessRight[] = ["access-hub", "place-bids"];
const ORGANIZER: readonly AccessRight[] = [...MEMBER, "organize-meetups"];
const ADMIN: readonly AccessRight[] = [...ORGANIZER, "manage-meetups"];

type Viewer = { identityId: string; rights: readonly AccessRight[] };

const notUsed = async (): Promise<never> => {
  throw new Error("not used");
};

type FakeState = {
  meetup: MeetupSnapshot;
  boundIds: string[];
  unboundUsernames: string[];
  declinedIds: Set<string>;
  rights: Map<string, readonly AccessRight[]>;
  usernamesUnavailable?: boolean;
  usernamesEmptyResponse?: boolean;
  searchUnavailable?: boolean;
  resolveUnavailable?: boolean;
  extraSearchMatches?: readonly {
    identityId: string;
    telegramUsername: string;
  }[];
  getFails?: boolean;
  getFailAfterMutation?: boolean;
};

type RecordedMutation =
  | { kind: "add"; viewer: string; target: AddMeetupAttendeeTarget }
  | { kind: "remove"; viewer: string; target: RemoveMeetupAttendeeTarget }
  | { kind: "decline"; viewer: string }
  | { kind: "return"; viewer: string };

function snapshotOf(
  state: FakeState,
  viewerId: string,
): MeetupAttendeesSnapshot {
  const viewerState = state.boundIds.includes(viewerId)
    ? "attending"
    : state.declinedIds.has(viewerId)
      ? "declined"
      : "none";
  return {
    identityIds: [...state.boundIds],
    normalizedUsernames: [...state.unboundUsernames],
    viewerState,
  };
}

function fakeMeetups(state: FakeState) {
  const mutations: RecordedMutation[] = [];
  const holds = (id: string, right: AccessRight) =>
    state.rights.get(id)?.includes(right) ?? false;
  const manages = (viewer: string) =>
    holds(viewer, "manage-meetups") ||
    (state.meetup.organizers.includes(viewer) &&
      holds(viewer, "organize-meetups"));
  const precondition = (): MeetupAttendeesResult => ({
    kind: "invalid",
    cause: new Error("failed precondition"),
    precondition: true,
  });

  const meetups: Meetups = {
    listVisible: notUsed,
    listArchived: notUsed,
    createDraft: notUsed,
    async get() {
      if (state.getFails === true) {
        return { kind: "unavailable", cause: new Error("meetups get down") };
      }
      return { kind: "ok", meetup: state.meetup };
    },
    changeAttributes: notUsed,
    setSchedule: notUsed,
    publish: notUsed,
    unpublish: notUsed,
    cancel: notUsed,
    markHeld: notUsed,
    schedulePublication: notUsed,
    cancelPublication: notUsed,
    attachMaterial: notUsed,
    removeMaterial: notUsed,
    reorderMaterials: notUsed,
    appointOrganizer: notUsed,
    dismissOrganizer: notUsed,
    leaveOrganizers: notUsed,
    async getAttendees(person) {
      return { kind: "ok", attendees: snapshotOf(state, person.identityId) };
    },
    async addAttendee(person, _meetupId, target) {
      mutations.push({ kind: "add", viewer: person.identityId, target });
      if (!manages(person.identityId)) return { kind: "forbidden" };
      if (state.meetup.lifecycle === "cancelled") return precondition();
      if (target.kind === "bound") {
        if (state.declinedIds.has(target.identityId)) return precondition();
        if (!state.boundIds.includes(target.identityId)) {
          state.boundIds.push(target.identityId);
        }
        if (target.currentNormalizedUsername !== undefined) {
          state.unboundUsernames = state.unboundUsernames.filter(
            (name) => name !== target.currentNormalizedUsername,
          );
        }
      } else if (!state.unboundUsernames.includes(target.normalizedUsername)) {
        state.unboundUsernames.push(target.normalizedUsername);
      }
      return { kind: "ok", attendees: snapshotOf(state, person.identityId) };
    },
    async removeAttendee(person, _meetupId, target) {
      mutations.push({ kind: "remove", viewer: person.identityId, target });
      if (!manages(person.identityId)) return { kind: "forbidden" };
      if (target.kind === "bound") {
        state.boundIds = state.boundIds.filter(
          (id) => id !== target.identityId,
        );
      } else {
        state.unboundUsernames = state.unboundUsernames.filter(
          (name) => name !== target.normalizedUsername,
        );
      }
      return { kind: "ok", attendees: snapshotOf(state, person.identityId) };
    },
    async declineOwnAttendance(person) {
      mutations.push({ kind: "decline", viewer: person.identityId });
      if (state.declinedIds.has(person.identityId)) {
        if (state.getFailAfterMutation === true) state.getFails = true;
        return { kind: "ok", attendees: snapshotOf(state, person.identityId) };
      }
      if (!state.boundIds.includes(person.identityId)) {
        return precondition();
      }
      state.boundIds = state.boundIds.filter((id) => id !== person.identityId);
      state.declinedIds.add(person.identityId);
      if (state.getFailAfterMutation === true) state.getFails = true;
      return { kind: "ok", attendees: snapshotOf(state, person.identityId) };
    },
    async returnOwnAttendance(person) {
      mutations.push({ kind: "return", viewer: person.identityId });
      if (state.meetup.lifecycle === "cancelled") return precondition();
      if (!state.declinedIds.has(person.identityId)) return precondition();
      state.declinedIds.delete(person.identityId);
      if (!state.boundIds.includes(person.identityId)) {
        state.boundIds.push(person.identityId);
      }
      return { kind: "ok", attendees: snapshotOf(state, person.identityId) };
    },
  };

  return { meetups, mutations };
}

const directory: Record<string, { username?: string }> = {
  [leshaId]: { username: "lesha" },
  [mashaId]: { username: "Masha" },
  [ninaId]: { username: "nina" },
  [petyaId]: {}, // привязанный участник без публичного ника
  [adminId]: { username: "admin" },
  [outsiderOrgId]: { username: "other_org" },
};

function fakeIdentity(viewer: Viewer, state: FakeState) {
  const batchCalls: { meetupId: string; identityIds: readonly string[] }[] = [];
  const searchCalls: string[] = [];
  const resolveCalls: string[] = [];

  const resolver: IdentityResolver = {
    resolve: async () => ({
      kind: "resolved",
      identityId: viewer.identityId,
      rights: viewer.rights,
      blocked: false,
    }),
  };

  const organizers: OrganizerResolver = {
    async resolveOrganizerUsername(_viewer, contact) {
      const entry = directory[contact.identityId];
      return entry?.username === undefined
        ? { kind: "not-found" }
        : { kind: "resolved", telegramUsername: entry.username };
    },
  };

  const exactRefusals: Record<string, ResolveAttendeeByUsernameResult> = {
    ambiguous: { kind: "username-unresolved" },
    guest_only: { kind: "not-member" },
    banned_user: { kind: "blocked" },
  };

  const searcher: MeetupAttendeeSearcher = {
    async searchCommunityMembers(actor, query) {
      searchCalls.push(query);
      if (state.searchUnavailable === true) {
        return { kind: "unavailable", cause: new Error("search down") };
      }
      const rights = state.rights.get(actor.identityId) ?? [];
      if (
        !rights.includes("organize-meetups") &&
        !rights.includes("manage-meetups")
      ) {
        return { kind: "forbidden" };
      }
      const needle = query.toLowerCase();
      const matches = [
        ...Object.entries(directory)
          .filter(([, entry]) => entry.username?.toLowerCase().includes(needle))
          .map(([identityId, entry]) => ({
            identityId,
            telegramUsername: entry.username as string,
          })),
        ...(state.extraSearchMatches ?? []).filter((entry) =>
          entry.telegramUsername.toLowerCase().includes(needle),
        ),
      ];
      return { kind: "ok", matches };
    },
    async resolveAttendeeByUsername(actor, username) {
      resolveCalls.push(username);
      if (state.resolveUnavailable === true) {
        return { kind: "unavailable", cause: new Error("resolve down") };
      }
      const rights = state.rights.get(actor.identityId) ?? [];
      if (
        !rights.includes("organize-meetups") &&
        !rights.includes("manage-meetups")
      ) {
        return { kind: "forbidden" };
      }
      const normalized = username.toLowerCase();
      const refused = exactRefusals[normalized];
      if (refused !== undefined) return refused;
      const found = Object.entries(directory).find(
        ([, entry]) => entry.username?.toLowerCase() === normalized,
      );
      if (found !== undefined) {
        return {
          kind: "bound",
          identityId: found[0],
          normalizedUsername: normalized,
        };
      }
      return { kind: "unbound", normalizedUsername: normalized };
    },
  };

  const batchResolver: MeetupAttendeeUsernameResolver = {
    async resolveMeetupAttendeeUsernames(
      _viewer,
      query,
    ): Promise<MeetupAttendeeUsernamesResult> {
      batchCalls.push({
        meetupId: query.meetupId,
        identityIds: [...query.identityIds],
      });
      if (state.usernamesUnavailable === true) {
        return { kind: "unavailable", cause: new Error("identity down") };
      }
      if (state.usernamesEmptyResponse === true) {
        return { kind: "ok", attendees: [] };
      }
      return {
        kind: "ok",
        attendees: query.identityIds.map((identityId) => {
          const username = directory[identityId]?.username;
          return username === undefined
            ? { identityId }
            : { identityId, telegramUsername: username };
        }),
      };
    },
  };

  return {
    identity: { ...resolver, ...organizers, ...searcher, ...batchResolver },
    batchCalls,
    searchCalls,
    resolveCalls,
  };
}

function meetup(overrides: Partial<MeetupSnapshot> = {}): MeetupSnapshot {
  return {
    id: meetupId,
    author: leshaId,
    title: "Настолки",
    description: "",
    venue: "",
    lifecycle: "planned",
    visibility: "visible",
    version: 3,
    materials: [],
    organizers: [leshaId],
    ...overrides,
  };
}

async function started(
  as: Viewer,
  options: {
    meetup?: MeetupSnapshot;
    boundIds?: string[];
    unboundUsernames?: string[];
    declinedIds?: string[];
    usernamesUnavailable?: boolean;
  } = {},
) {
  const viewer = { ...as };
  const state: FakeState = {
    meetup: options.meetup ?? meetup(),
    boundIds: [...(options.boundIds ?? [])],
    unboundUsernames: [...(options.unboundUsernames ?? [])],
    declinedIds: new Set(options.declinedIds ?? []),
    rights: new Map<string, readonly AccessRight[]>([
      [leshaId, ORGANIZER],
      [mashaId, MEMBER],
      [ninaId, MEMBER],
      [petyaId, MEMBER],
      [adminId, ADMIN],
      [outsiderOrgId, ORGANIZER],
    ]),
    ...(options.usernamesUnavailable === undefined
      ? {}
      : { usernamesUnavailable: options.usernamesUnavailable }),
  };
  const { meetups, mutations } = fakeMeetups(state);
  const { identity, batchCalls, searchCalls, resolveCalls } = fakeIdentity(
    viewer,
    state,
  );
  const harness = createHarness(
    identity,
    createDispatcher(meetups),
    [],
    undefined,
    "plain",
  );
  await harness.bot.init();
  return {
    ...harness,
    viewer,
    state,
    meetups,
    identity,
    mutations,
    batchCalls,
    searchCalls,
    resolveCalls,
    switchTo(next: Viewer) {
      viewer.identityId = next.identityId;
      viewer.rights = next.rights;
    },
  };
}

let nextUpdateId = 4000;
const defaultUserId = 1001;

function press(
  data: string,
  options: {
    userId?: number;
    messageId?: number;
    replyMarkup?: {
      inline_keyboard: { text: string; callback_data?: string }[][];
    };
  } = {},
): Update {
  const userId = options.userId ?? defaultUserId;
  return {
    update_id: ++nextUpdateId,
    callback_query: {
      id: `cb-${nextUpdateId}`,
      from: { id: userId, is_bot: false, first_name: "Test" },
      chat_instance: "chat-1",
      data,
      message: {
        message_id: options.messageId ?? 10,
        date: 1_700_000_000,
        chat: { id: userId, type: "private", first_name: "Test" },
        text: "screen",
        ...(options.replyMarkup === undefined
          ? {}
          : { reply_markup: options.replyMarkup as never }),
      },
    },
  };
}

function reply(
  text: string,
  replyTo: {
    messageId: number;
    replyMarkup?: {
      inline_keyboard: { text: string; callback_data?: string }[][];
    };
  },
  userId = defaultUserId,
): Update {
  return {
    update_id: ++nextUpdateId,
    message: {
      message_id: ++nextUpdateId,
      date: 1_700_000_001,
      chat: { id: userId, type: "private", first_name: "Test" },
      from: { id: userId, is_bot: false, first_name: "Test" },
      text,
      reply_to_message: {
        message_id: replyTo.messageId,
        date: 1_700_000_000,
        chat: { id: userId, type: "private", first_name: "Test" },
        from: { id: 1, is_bot: true, first_name: "stub", username: "stub_bot" },
        text: "question",
        ...(replyTo.replyMarkup === undefined
          ? {}
          : { reply_markup: replyTo.replyMarkup }),
      } as never,
    },
  };
}

function lastScreen(calls: readonly RecordedCall[]) {
  const screen = [...calls]
    .reverse()
    .find(
      (call) =>
        call.method === "editMessageText" || call.method === "sendMessage",
    );
  const payload = (screen?.payload ?? {}) as {
    text?: string;
    reply_markup?: {
      inline_keyboard?: { text: string; callback_data?: string }[][];
    };
  };
  const keyboard = payload.reply_markup?.inline_keyboard ?? [];
  return {
    text: payload.text ?? "",
    rows: keyboard.map((row) => row.map((button) => button.text)),
    buttons: keyboard.flat(),
    keyboard,
  };
}

function lastSentMessageId(calls: readonly RecordedCall[]): number {
  const index = calls.findLastIndex((call) => call.method === "sendMessage");
  if (index === -1) throw new Error("no sendMessage recorded");
  return 100 + index + 1;
}

describe("meetup attendees viewing and degradation", () => {
  it("shows counter on card without calling Identity batch, then loads bound and unbound attendees on child screen", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      {
        boundIds: [mashaId, leshaId, petyaId],
        unboundUsernames: ["guest_petr"],
      },
    );

    await app.bot.handleUpdate(press(`v1:view:${token}`));
    const card = lastScreen(app.calls);
    expect(card.text).toContain("Были: 4");
    expect(card.rows).toContainEqual(["Пришедшие (4)"]);
    // D-4: батч ников Identity на открытии карточки НЕ вызывается.
    expect(app.batchCalls).toHaveLength(0);

    await app.bot.handleUpdate(press(attendeesViewData(token)));
    expect(app.batchCalls).toHaveLength(1);
    expect(app.batchCalls[0]).toEqual({
      meetupId,
      identityIds: [leshaId, petyaId],
    });
    const screen = lastScreen(app.calls);
    expect(screen.text).toContain("<b>Пришедшие</b>");
    expect(screen.text).toContain("• ты");
    expect(screen.text).toContain("• @lesha");
    expect(screen.text).toContain("• участник №1, без ника");
    expect(screen.text).toContain("• @guest_petr");
    expect(screen.rows).toEqual([["Я не был"], ["‹ Сходка"]]);
  });

  it("degrades cleanly without crashing when Identity attendee batch fails", async () => {
    const app = await started(
      { identityId: ninaId, rights: MEMBER },
      {
        boundIds: [leshaId, mashaId],
        unboundUsernames: ["newcomer"],
        usernamesUnavailable: true,
      },
    );

    await app.bot.handleUpdate(press(`v1:view:${token}`));
    expect(lastScreen(app.calls).text).toContain("Были: 3");

    await app.bot.handleUpdate(press(attendeesViewData(token)));
    const screen = lastScreen(app.calls);
    expect(screen.text).toContain("<b>Пришедшие</b>");
    expect(screen.text).toContain("• участник №1");
    expect(screen.text).toContain("• участник №2");
    expect(screen.text).toContain("• @newcomer");
    expect(screen.text).toContain(
      "Ники привязанных участников сейчас не загрузились",
    );
    // Посторонний участник не видит кнопок «Я не был» и «Вернуться в состав».
    expect(screen.rows).toEqual([["‹ Сходка"]]);
  });

  it("keeps entry button on card when viewer declined an otherwise empty list", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      { boundIds: [], declinedIds: [mashaId] },
    );

    await app.bot.handleUpdate(press(`v1:view:${token}`));
    const card = lastScreen(app.calls);
    expect(card.text).not.toContain("Были:");
    expect(card.rows).toContainEqual(["Пришедшие"]);

    await app.bot.handleUpdate(press(attendeesViewData(token)));
    const screen = lastScreen(app.calls);
    expect(screen.text).toContain("Пока никого не отметили.");
    expect(screen.rows).toEqual([["Вернуться в состав"], ["‹ Сходка"]]);
  });

  it("treats an incomplete Identity batch response as degraded instead of claiming no username", async () => {
    const app = await started(
      { identityId: ninaId, rights: MEMBER },
      { boundIds: [leshaId] },
    );
    app.state.usernamesEmptyResponse = true;

    await app.bot.handleUpdate(press(attendeesViewData(token)));
    const screen = lastScreen(app.calls);
    expect(screen.text).toContain("• участник №1");
    expect(screen.text).not.toContain("без ника");
    expect(screen.text).toContain(
      "Ники привязанных участников сейчас не загрузились",
    );
  });

  it("paginates more than eight attendees with actions placed above the pager", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      {
        boundIds: [mashaId],
        unboundUsernames: [
          "u01",
          "u02",
          "u03",
          "u04",
          "u05",
          "u06",
          "u07",
          "u08",
          "u09",
        ],
      },
    );

    await app.bot.handleUpdate(press(attendeesViewData(token)));
    const page1 = lastScreen(app.calls);
    expect(page1.text).toContain("Пришедшие · 1 из 2");
    expect(page1.rows[0]).toEqual(["Я не был"]);
    expect(page1.rows[1]).toEqual(["→"]);
    expect(page1.rows[2]).toEqual(["‹ Сходка"]);

    await app.bot.handleUpdate(press(attendeesViewData(token, 1)));
    const page2 = lastScreen(app.calls);
    expect(page2.text).toContain("Пришедшие · 2 из 2");
    expect(page2.text).toContain("• @u08");
    expect(page2.text).toContain("• @u09");
  });
});

describe("meetup attendees self-service", () => {
  it("lets attendee decline, blocks re-add by organizer, and lets attendee return", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      { boundIds: [mashaId, leshaId] },
    );

    // 1. Маша нажимает «Я не был»
    await app.bot.handleUpdate(press(declineOwnAttendanceData(token)));
    const afterDecline = lastScreen(app.calls);
    expect(app.state.boundIds).toEqual([leshaId]);
    expect(app.state.declinedIds.has(mashaId)).toBe(true);
    expect(afterDecline.text).not.toContain("• ты");
    expect(afterDecline.text).toContain("• @lesha");
    expect(afterDecline.rows).toEqual([["Вернуться в состав"], ["‹ Сходка"]]);

    // Повторное «Я не был» при уже стоящей отметке — идемпотентный OK
    await app.bot.handleUpdate(press(declineOwnAttendanceData(token)));
    expect(lastScreen(app.calls).rows).toEqual([
      ["Вернуться в состав"],
      ["‹ Сходка"],
    ]);

    // 2. Организатор Лёша пытается вернуть Машу через поиск и по нику — оба получают отказ
    app.switchTo({ identityId: leshaId, rights: ORGANIZER });
    const mashaPickData = addAttendeeBoundData(token, uuidToToken(mashaId));
    await app.bot.handleUpdate(
      press(mashaPickData, {
        replyMarkup: {
          inline_keyboard: [[{ text: "@Masha", callback_data: mashaPickData }]],
        },
      }),
    );
    expect(lastScreen(app.calls).text).toContain("Человек отметил «Я не был»");
    expect(app.state.boundIds).toEqual([leshaId]);

    await app.bot.handleUpdate(press(askAttendeeUsernameData(token)));
    const questionId = lastSentMessageId(app.calls);
    await app.bot.handleUpdate(reply("@Masha", { messageId: questionId }));
    expect(lastScreen(app.calls).text).toContain("Человек отметил «Я не был»");
    expect(app.state.boundIds).toEqual([leshaId]);

    // 3. Маша сама нажимает «Вернуться в состав»
    app.switchTo({ identityId: mashaId, rights: MEMBER });
    await app.bot.handleUpdate(press(returnOwnAttendanceData(token)));
    const afterReturn = lastScreen(app.calls);
    expect(app.state.boundIds).toContain(mashaId);
    expect(app.state.declinedIds.has(mashaId)).toBe(false);
    expect(afterReturn.text).toContain("• ты");
    expect(afterReturn.rows).toEqual([["Я не был"], ["‹ Сходка"]]);
  });

  it("shows explicit stale-button frame when declining without attendance or declined mark", async () => {
    const app = await started(
      { identityId: ninaId, rights: MEMBER },
      { boundIds: [leshaId] },
    );

    await app.bot.handleUpdate(press(declineOwnAttendanceData(token)));
    const screen = lastScreen(app.calls);
    expect(app.state.declinedIds.has(ninaId)).toBe(false);
    expect(screen.text).toContain("Тебя уже нет в составе");
    expect(screen.rows).toEqual([["‹ Пришедшие"]]);
  });

  it("reports success instead of error when post-decline meetup reread fails", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      { boundIds: [mashaId] },
    );
    app.state.getFailAfterMutation = true;

    await app.bot.handleUpdate(press(declineOwnAttendanceData(token)));
    const screen = lastScreen(app.calls);
    expect(app.state.declinedIds.has(mashaId)).toBe(true);
    expect(screen.text).toContain("Ты убран из состава");
    expect(screen.rows).toEqual([["‹ Пришедшие"]]);
  });

  it("shows a neutral refusal when meetup lifecycle cannot be reread after return precondition failure", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      { boundIds: [] },
    );
    app.state.getFails = true;

    await app.bot.handleUpdate(press(returnOwnAttendanceData(token)));
    const screen = lastScreen(app.calls);
    expect(screen.text).toContain("Сейчас это действие недоступно");
    expect(screen.text).not.toContain("Отметки «Я не был» на этой сходке нет");
  });

  it("allows declining on a cancelled meetup but hides and refuses returning", async () => {
    const app = await started(
      { identityId: mashaId, rights: MEMBER },
      {
        meetup: meetup({ lifecycle: "cancelled" }),
        boundIds: [mashaId],
      },
    );

    await app.bot.handleUpdate(press(declineOwnAttendanceData(token)));
    const afterDecline = lastScreen(app.calls);
    expect(afterDecline.rows).toEqual([["‹ Сходка"]]);
    expect(afterDecline.text).toContain(
      "Ты отметил «Я не был» на этой сходке.",
    );

    await app.bot.handleUpdate(press(returnOwnAttendanceData(token)));
    const afterReturn = lastScreen(app.calls);
    expect(afterReturn.text).toContain("Сходка отменена");
    expect(afterReturn.rows).toEqual([["‹ Пришедшие"]]);
  });
});

describe("meetup attendees editing, refusals, lifecycle and authorization", () => {
  it("lets organizer search members, click to add with current username, and remove bound/unbound rows on Held meetup", async () => {
    const app = await started(
      { identityId: leshaId, rights: ORGANIZER },
      {
        meetup: meetup({ lifecycle: "held" }),
        boundIds: [leshaId],
        unboundUsernames: ["masha", "old_guest"],
      },
    );

    await app.bot.handleUpdate(press(attendeesManageData(token)));
    const manage = lastScreen(app.calls);
    expect(manage.text).toContain("<b>Пришедшие</b>");
    expect(manage.text).toContain("• ты");
    expect(manage.text).toContain("• @masha · не в боте");
    expect(manage.rows).toEqual([
      ["🗑 Убрать себя"],
      ["🗑 Убрать @masha"],
      ["🗑 Убрать @old_guest"],
      ["Найти участника"],
      ["Добавить по нику"],
      ["‹ Управление"],
    ]);

    // Поиск участников сообщества
    await app.bot.handleUpdate(press(askAttendeeSearchData(token)));
    const questionId = lastSentMessageId(app.calls);
    await app.bot.handleUpdate(reply("ma", { messageId: questionId }));
    const search = lastScreen(app.calls);
    expect(search.text).toContain("Выбор участника");
    expect(search.rows).toEqual([
      ["@Masha"],
      ["Искать снова"],
      ["‹ Пришедшие"],
    ]);

    // Клик по найденному @Masha передаёт currentNormalizedUsername и гасит дубль unbound
    const pickButton = search.buttons.find((b) => b.text === "@Masha");
    expect(pickButton?.callback_data).toBe(
      addAttendeeBoundData(token, uuidToToken(mashaId)),
    );
    await app.bot.handleUpdate(
      press(pickButton?.callback_data ?? "", {
        replyMarkup: { inline_keyboard: search.keyboard },
      }),
    );
    expect(app.mutations.at(-1)).toEqual({
      kind: "add",
      viewer: leshaId,
      target: {
        kind: "bound",
        identityId: mashaId,
        currentNormalizedUsername: "masha",
      },
    });
    expect(app.state.boundIds).toContain(mashaId);
    expect(app.state.unboundUsernames).toEqual(["old_guest"]);

    // Удаление привязанной и непривязанной строк
    await app.bot.handleUpdate(
      press(removeAttendeeBoundData(token, uuidToToken(mashaId))),
    );
    expect(app.state.boundIds).toEqual([leshaId]);

    await app.bot.handleUpdate(
      press(removeAttendeeUnboundData(token, "old_guest")),
    );
    expect(app.state.unboundUsernames).toEqual([]);
  });

  it("lets admin add by exact username with auto-binding, unbound fallback, and explicit refusal frames", async () => {
    const app = await started({ identityId: adminId, rights: ADMIN });

    const submitUsername = async (raw: string) => {
      await app.bot.handleUpdate(press(askAttendeeUsernameData(token)));
      const qId = lastSentMessageId(app.calls);
      await app.bot.handleUpdate(reply(raw, { messageId: qId }));
      return lastScreen(app.calls);
    };

    // Найденный member — автопривязка в bound
    const bound = await submitUsername("@Nina");
    expect(bound.text).toContain("Участник добавлен в состав");
    expect(app.state.boundIds).toContain(ninaId);

    // Незнакомый ник — непривязанная строка
    const unbound = await submitUsername("fresh_person");
    expect(unbound.text).toContain("Человек добавлен по нику");
    expect(app.state.unboundUsernames).toContain("fresh_person");

    // Отказы Identity
    const ambiguous = await submitUsername("@ambiguous");
    expect(ambiguous.text).toContain("Ник не определяет человека");
    expect(ambiguous.rows).toEqual([["Ввести заново"], ["‹ Пришедшие"]]);

    const notMember = await submitUsername("@guest_only");
    expect(notMember.text).toContain("Этот человек не в сообществе");
    expect(notMember.rows).toEqual([["Ввести заново"], ["‹ Пришедшие"]]);

    const blocked = await submitUsername("@banned_user");
    expect(blocked.text).toContain("Профиль заблокирован");
    expect(blocked.rows).toEqual([["Ввести заново"], ["‹ Пришедшие"]]);
  });

  it("hides add buttons and refuses forged add on Cancelled meetup, while keeping remove", async () => {
    const app = await started(
      { identityId: leshaId, rights: ORGANIZER },
      {
        meetup: meetup({ lifecycle: "cancelled" }),
        boundIds: [mashaId],
        unboundUsernames: ["stranger"],
      },
    );

    await app.bot.handleUpdate(press(attendeesManageData(token)));
    const manage = lastScreen(app.calls);
    expect(manage.rows).toEqual([
      ["🗑 Убрать @Masha"],
      ["🗑 Убрать @stranger"],
      ["‹ Управление"],
    ]);

    // Поддельные нажатия добавления на отменённой сходке
    for (const data of [
      askAttendeeSearchData(token),
      askAttendeeUsernameData(token),
      addAttendeeBoundData(token, uuidToToken(ninaId)),
    ]) {
      await app.bot.handleUpdate(press(data));
      expect(lastScreen(app.calls).text).toContain("Сходка отменена");
    }
    expect(app.mutations).toHaveLength(0);

    // Удаление на отменённой сходке работает
    await app.bot.handleUpdate(
      press(removeAttendeeUnboundData(token, "stranger")),
    );
    expect(app.state.unboundUsernames).toEqual([]);
  });

  it("refuses forged editor clicks from non-organizer and organizer of another meetup before mutating", async () => {
    const app = await started(
      { identityId: outsiderOrgId, rights: ORGANIZER },
      { boundIds: [mashaId], unboundUsernames: ["stranger"] },
    );

    for (const data of [
      attendeesManageData(token),
      askAttendeeSearchData(token),
      askAttendeeUsernameData(token),
      addAttendeeBoundData(token, uuidToToken(ninaId)),
      removeAttendeeBoundData(token, uuidToToken(mashaId)),
      removeAttendeeUnboundData(token, "stranger"),
    ]) {
      await app.bot.handleUpdate(press(data));
      expect(lastScreen(app.calls).text).toContain(
        "Это может только организатор сходки или администратор.",
      );
    }
    expect(app.mutations).toHaveLength(0);
    expect(app.searchCalls).toHaveLength(0);
    expect(app.resolveCalls).toHaveLength(0);

    // Обычный участник без права organize-meetups тоже получает отказ на тех же кнопках
    app.switchTo({ identityId: ninaId, rights: MEMBER });
    await app.bot.handleUpdate(press(attendeesManageData(token)));
    expect(lastScreen(app.calls).text).toContain(
      "Это может только организатор сходки или администратор.",
    );
    expect(app.mutations).toHaveLength(0);
  });

  it("handles empty search and all-already-attending search with retry actions", async () => {
    const app = await started(
      { identityId: leshaId, rights: ORGANIZER },
      { boundIds: [mashaId] },
    );

    await app.bot.handleUpdate(press(askAttendeeSearchData(token)));
    await app.bot.handleUpdate(
      reply("zzz_none", { messageId: lastSentMessageId(app.calls) }),
    );
    const none = lastScreen(app.calls);
    expect(none.text).toContain("Никого не нашлось");
    expect(none.rows).toEqual([
      ["Искать снова"],
      ["Добавить по нику"],
      ["‹ Пришедшие"],
    ]);

    await app.bot.handleUpdate(press(askAttendeeSearchData(token)));
    await app.bot.handleUpdate(
      reply("masha", { messageId: lastSentMessageId(app.calls) }),
    );
    const already = lastScreen(app.calls);
    expect(already.text).toContain("Никого нового не нашлось");
    expect(already.rows).toEqual([
      ["Искать снова"],
      ["Добавить по нику"],
      ["‹ Пришедшие"],
    ]);
  });

  it("recovers attendee-search question from Cancel button after bot restart", async () => {
    const first = await started({ identityId: leshaId, rights: ORGANIZER });
    await first.bot.handleUpdate(press(askAttendeeSearchData(token)));
    const question = lastScreen(first.calls);
    const questionId = lastSentMessageId(first.calls);

    const restarted = createHarness(
      first.identity,
      createDispatcher(first.meetups),
      [],
      undefined,
      "plain",
    );
    await restarted.bot.init();
    await restarted.bot.handleUpdate(
      reply("nin", {
        messageId: questionId,
        replyMarkup: { inline_keyboard: question.keyboard },
      }),
    );

    const search = lastScreen(restarted.calls);
    expect(search.text).toContain("Выбор участника");
    expect(search.rows).toEqual([["@nina"], ["Искать снова"], ["‹ Пришедшие"]]);
  });

  it("recovers attendee-username question from Cancel button after bot restart", async () => {
    const first = await started({ identityId: leshaId, rights: ORGANIZER });
    await first.bot.handleUpdate(press(askAttendeeUsernameData(token)));
    const question = lastScreen(first.calls);
    const questionId = lastSentMessageId(first.calls);

    // Новый экземпляр процесса с пустой памятью вопросов получает ответ на старое сообщение.
    const restarted = createHarness(
      first.identity,
      createDispatcher(first.meetups),
      [],
      undefined,
      "plain",
    );
    await restarted.bot.init();
    await restarted.bot.handleUpdate(
      reply("@someone_new", {
        messageId: questionId,
        replyMarkup: { inline_keyboard: question.keyboard },
      }),
    );

    expect(lastScreen(restarted.calls).text).toContain(
      "Человек добавлен по нику",
    );
    expect(first.state.unboundUsernames).toEqual(["someone_new"]);
  });

  it("rejects stale search selection without username label or when Identity resolves a different profile", async () => {
    const app = await started({ identityId: leshaId, rights: ORGANIZER });
    const mashaPick = addAttendeeBoundData(token, uuidToToken(mashaId));

    // Нажатие без `@nick` на кнопке (например, устаревший «Повторить» или подделка)
    await app.bot.handleUpdate(press(mashaPick));
    expect(lastScreen(app.calls).text).toContain("Данные поиска устарели");
    expect(app.mutations).toHaveLength(0);

    // Ник на старой кнопке теперь принадлежит другому профилю (@nina вместо mashaId)
    await app.bot.handleUpdate(
      press(mashaPick, {
        replyMarkup: {
          inline_keyboard: [[{ text: "@nina", callback_data: mashaPick }]],
        },
      }),
    );
    expect(lastScreen(app.calls).text).toContain("Данные поиска устарели");
    expect(app.mutations).toHaveLength(0);

    // Профиль оказался заблокированным при перепроверке перед записью
    await app.bot.handleUpdate(
      press(mashaPick, {
        replyMarkup: {
          inline_keyboard: [
            [{ text: "@banned_user", callback_data: mashaPick }],
          ],
        },
      }),
    );
    expect(lastScreen(app.calls).text).toContain("Профиль заблокирован");
    expect(app.mutations).toHaveLength(0);
  });

  it("filters duplicate ambiguous usernames out of search results", async () => {
    const app = await started({ identityId: leshaId, rights: ORGANIZER });
    app.state.extraSearchMatches = [
      {
        identityId: "0192f0a0-0000-7000-8000-00000000f999",
        telegramUsername: "masha",
      },
    ];

    await app.bot.handleUpdate(press(askAttendeeSearchData(token)));
    await app.bot.handleUpdate(
      reply("masha", { messageId: lastSentMessageId(app.calls) }),
    );
    const screen = lastScreen(app.calls);
    expect(screen.text).toContain("Ник не определяет человека");
    expect(screen.rows).toEqual([
      ["Искать снова"],
      ["Добавить по нику"],
      ["‹ Пришедшие"],
    ]);
  });

  it("handles Identity unavailability during search and exact username lookup", async () => {
    const app = await started({ identityId: leshaId, rights: ORGANIZER });
    app.state.searchUnavailable = true;
    app.state.resolveUnavailable = true;

    await app.bot.handleUpdate(press(askAttendeeSearchData(token)));
    await app.bot.handleUpdate(
      reply("ma", { messageId: lastSentMessageId(app.calls) }),
    );
    expect(lastScreen(app.calls).text).toContain(
      "Не получилось поискать участников",
    );

    await app.bot.handleUpdate(press(askAttendeeUsernameData(token)));
    await app.bot.handleUpdate(
      reply("@nina", { messageId: lastSentMessageId(app.calls) }),
    );
    expect(lastScreen(app.calls).text).toContain("Не получилось проверить ник");
  });

  it("paginates management screen when more than eight attendees are present", async () => {
    const app = await started(
      { identityId: leshaId, rights: ORGANIZER },
      {
        unboundUsernames: [
          "u01",
          "u02",
          "u03",
          "u04",
          "u05",
          "u06",
          "u07",
          "u08",
          "u09",
        ],
      },
    );

    await app.bot.handleUpdate(press(attendeesManageData(token)));
    const page1 = lastScreen(app.calls);
    expect(page1.text).toContain("Пришедшие · 1 из 2");
    expect(page1.rows).toHaveLength(12);

    await app.bot.handleUpdate(press(attendeesManageData(token, 1)));
    const page2 = lastScreen(app.calls);
    expect(page2.text).toContain("Пришедшие · 2 из 2");
    expect(page2.text).toContain("• @u09 · не в боте");
  });
});
