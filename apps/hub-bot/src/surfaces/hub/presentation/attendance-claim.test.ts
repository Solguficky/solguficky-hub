import type { Update } from "grammy/types";
import { describe, expect, it } from "vitest";
import {
  createHarness,
  type RecordedCall,
  type Respond,
} from "../../../../testkit/harness.js";
import type {
  AccessRequestOutcome,
  AccessRight,
} from "../../../auction-ui/index.js";
import { createDispatcher } from "../application/dispatcher.js";
import type { AccessRequester, IdentityResolver } from "../identity/port.js";
import type {
  MeetupAttendanceAckResult,
  MeetupAttendanceClaimsResult,
  MeetupAttendeesResult,
  MeetupAttendeesSnapshot,
  MeetupSnapshot,
  Meetups,
  PendingAttendanceClaim,
} from "../meetups/port.js";
import { uuidToToken } from "./meetup-deep-link.js";
import {
  attendanceClaimScreen,
  declineClaimedAttendanceData,
} from "./screens/meetup-attendees.js";

// Автопривязка отметок по нику при входе в бот (ADR-088, п. 6; PER-963):
// `/start` и сразу после допуска через `RequestAccess` показывают экран
// «Тебя отметили на N сходках», подтверждают показ и дают сказать «Я не был»
// прямо с этого экрана. Каждый сценарий идёт через `createHarness`, поэтому
// линтер экранов проверяет отправленные и исправленные сообщения.

const aliceId = "0192f0a0-0000-7000-8000-00000000a001";
const organizerId = "0192f0a0-0000-7000-8000-00000000a003";

const meetupAId = "0192f0a0-0000-7000-8000-00000000f001";
const meetupBId = "0192f0a0-0000-7000-8000-00000000f002";
const meetupCId = "0192f0a0-0000-7000-8000-00000000f003";
const meetupDId = "0192f0a0-0000-7000-8000-00000000f004";

const MEMBER: readonly AccessRight[] = ["access-hub", "place-bids"];
const ORGANIZER: readonly AccessRight[] = [
  ...MEMBER,
  "organize-meetups",
  "manage-meetups",
];

const notUsed = async (): Promise<never> => {
  throw new Error("not used");
};

function meetup(
  id: string,
  title: string,
  overrides: Partial<MeetupSnapshot> = {},
): MeetupSnapshot {
  return {
    id,
    author: organizerId,
    title,
    description: "",
    venue: "",
    lifecycle: "planned",
    visibility: "visible",
    version: 1,
    materials: [],
    organizers: [organizerId],
    ...overrides,
  };
}

type PendingClaim = { claimToken: string; acknowledged: boolean };

type FakeState = {
  meetups: Map<string, MeetupSnapshot>;
  bound: Map<string, Set<string>>;
  declined: Map<string, Set<string>>;
  unbound: Map<string, Set<string>>;
  // Неподтверждённые привязки по человеку и сходке: живут отдельно от строки
  // состава, пока показ не подтверждён.
  pending: Map<string, Map<string, PendingClaim>>;
  claimUnavailable?: boolean;
  ackUnavailable?: boolean;
  getUnavailable?: boolean;
  declineUnavailable?: boolean;
  unavailableMeetupIds?: Set<string>;
  getFailuresRemaining?: Map<string, number>;
  claimCalls: { identityId: string; normalizedUsername: string }[];
  ackCalls: PendingAttendanceClaim[][];
  declineCalls: { identityId: string; meetupId: string }[];
  addCalls: { identityId: string; target: string }[];
};

function emptyState(): FakeState {
  return {
    meetups: new Map(),
    bound: new Map(),
    declined: new Map(),
    unbound: new Map(),
    pending: new Map(),
    claimCalls: [],
    ackCalls: [],
    declineCalls: [],
    addCalls: [],
  };
}

function rowSet(map: Map<string, Set<string>>, meetupId: string): Set<string> {
  const existing = map.get(meetupId);
  if (existing !== undefined) return existing;
  const created = new Set<string>();
  map.set(meetupId, created);
  return created;
}

function attendeesOf(
  state: FakeState,
  meetupId: string,
  viewerId: string,
): MeetupAttendeesSnapshot {
  const viewerState = state.bound.get(meetupId)?.has(viewerId)
    ? "attending"
    : state.declined.get(meetupId)?.has(viewerId)
      ? "declined"
      : "none";
  return {
    identityIds: [...(state.bound.get(meetupId) ?? [])],
    normalizedUsernames: [...(state.unbound.get(meetupId) ?? [])],
    viewerState,
  };
}

function fakeMeetups(state: FakeState) {
  let nextClaim = 0;
  const visible = (value: MeetupSnapshot) => value.visibility === "visible";
  const meetups: Meetups = {
    listVisible: async () => ({
      kind: "ok",
      meetups: [...state.meetups.values()]
        .filter((value) => value.visibility === "visible")
        .map((value) => ({
          id: value.id,
          title: value.title,
          visibility: value.visibility,
        })),
    }),
    listArchived: notUsed,
    createDraft: notUsed,
    async get(_person, id) {
      const remainingFailures = state.getFailuresRemaining?.get(id) ?? 0;
      if (remainingFailures > 0) {
        state.getFailuresRemaining?.set(id, remainingFailures - 1);
      }
      if (
        state.getUnavailable === true ||
        state.unavailableMeetupIds?.has(id) === true ||
        remainingFailures > 0
      ) {
        return { kind: "unavailable", cause: new Error("meetups down") };
      }
      const value = state.meetups.get(id);
      if (value === undefined || !visible(value)) return { kind: "not-found" };
      return { kind: "ok", meetup: value };
    },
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
    async getAttendees(person, meetupId) {
      if (
        state.getUnavailable === true ||
        state.unavailableMeetupIds?.has(meetupId) === true
      ) {
        return { kind: "unavailable", cause: new Error("meetups down") };
      }
      const value = state.meetups.get(meetupId);
      if (value === undefined || !visible(value)) return { kind: "not-found" };
      return {
        kind: "ok",
        attendees: attendeesOf(state, meetupId, person.identityId),
      };
    },
    async addAttendee(person, meetupId, target) {
      state.addCalls.push({
        identityId: person.identityId,
        target:
          target.kind === "bound"
            ? `bound:${target.identityId}`
            : `unbound:${target.normalizedUsername}`,
      });
      const value = state.meetups.get(meetupId);
      if (value === undefined) return { kind: "not-found" };
      if (target.kind === "bound") {
        if (state.declined.get(meetupId)?.has(target.identityId)) {
          return {
            kind: "invalid",
            cause: new Error("declined"),
            precondition: true,
          };
        }
        rowSet(state.bound, meetupId).add(target.identityId);
      } else {
        rowSet(state.unbound, meetupId).add(target.normalizedUsername);
      }
      return {
        kind: "ok",
        attendees: attendeesOf(state, meetupId, person.identityId),
      };
    },
    removeAttendee: notUsed,
    async declineOwnAttendance(
      person,
      meetupId,
    ): Promise<MeetupAttendeesResult> {
      state.declineCalls.push({ identityId: person.identityId, meetupId });
      if (state.declineUnavailable === true) {
        return { kind: "unavailable", cause: new Error("meetups down") };
      }
      const value = state.meetups.get(meetupId);
      if (value === undefined || !visible(value)) return { kind: "not-found" };
      const declined = rowSet(state.declined, meetupId);
      if (declined.has(person.identityId)) {
        return {
          kind: "ok",
          attendees: attendeesOf(state, meetupId, person.identityId),
        };
      }
      if (!state.bound.get(meetupId)?.has(person.identityId)) {
        return {
          kind: "invalid",
          cause: new Error("not attending"),
          precondition: true,
        };
      }
      state.bound.get(meetupId)?.delete(person.identityId);
      declined.add(person.identityId);
      state.pending.get(person.identityId)?.delete(meetupId);
      return {
        kind: "ok",
        attendees: attendeesOf(state, meetupId, person.identityId),
      };
    },
    returnOwnAttendance: notUsed,
    async claimPendingAttendance(
      person,
      normalizedUsername,
    ): Promise<MeetupAttendanceClaimsResult> {
      state.claimCalls.push({
        identityId: person.identityId,
        normalizedUsername,
      });
      if (state.claimUnavailable === true) {
        return { kind: "unavailable", cause: new Error("meetups down") };
      }
      if (!person.rights.includes("access-hub")) return { kind: "forbidden" };
      if (
        normalizedUsername !== "" &&
        !/^[a-z0-9_]{1,32}$/.test(normalizedUsername)
      ) {
        return { kind: "invalid", cause: new Error("bad username") };
      }
      for (const value of state.meetups.values()) {
        if (!visible(value) || value.lifecycle === "cancelled") continue;
        if (normalizedUsername === "") continue;
        const unbound = state.unbound.get(value.id);
        if (unbound === undefined || !unbound.has(normalizedUsername)) continue;
        unbound.delete(normalizedUsername);
        if (
          state.bound.get(value.id)?.has(person.identityId) ||
          state.declined.get(value.id)?.has(person.identityId)
        ) {
          continue;
        }
        rowSet(state.bound, value.id).add(person.identityId);
        let claims = state.pending.get(person.identityId);
        if (claims === undefined) {
          claims = new Map();
          state.pending.set(person.identityId, claims);
        }
        claims.set(value.id, {
          claimToken: `claim-token-${++nextClaim}`,
          acknowledged: false,
        });
      }
      const claims = state.pending.get(person.identityId);
      const result: PendingAttendanceClaim[] = [];
      for (const [meetupId, claim] of claims ?? []) {
        const value = state.meetups.get(meetupId);
        if (
          value === undefined ||
          !visible(value) ||
          value.lifecycle === "cancelled" ||
          claim.acknowledged
        ) {
          continue;
        }
        result.push({ meetupId, claimToken: claim.claimToken });
      }
      return { kind: "ok", claims: result };
    },
    async acknowledgeClaimedAttendance(
      person,
      claims,
    ): Promise<MeetupAttendanceAckResult> {
      state.ackCalls.push(claims.map((claim) => ({ ...claim })));
      if (state.ackUnavailable === true) {
        return { kind: "unavailable", cause: new Error("meetups down") };
      }
      const pending = state.pending.get(person.identityId);
      for (const claim of claims) {
        const current = pending?.get(claim.meetupId);
        if (current !== undefined && current.claimToken === claim.claimToken) {
          current.acknowledged = true;
        }
      }
      return { kind: "ok" };
    },
  };
  return { meetups };
}

type IdentityOptions = {
  identityId: string;
  rights: readonly AccessRight[];
  blocked?: boolean;
  outcome?: AccessRequestOutcome;
  requestRights?: readonly AccessRight[];
};

function fakeIdentity(options: IdentityOptions) {
  const resolveCalls: Parameters<IdentityResolver["resolve"]>[0][] = [];
  const requestCalls: Parameters<AccessRequester["requestAccess"]>[0][] = [];
  const identity: IdentityResolver & AccessRequester = {
    async resolve(input) {
      resolveCalls.push(input);
      return {
        kind: "resolved",
        identityId: options.identityId,
        rights: options.rights,
        blocked: options.blocked ?? false,
      };
    },
    async requestAccess(input) {
      requestCalls.push(input);
      return {
        kind: "answered",
        identityId: options.identityId,
        rights: options.requestRights ?? options.rights,
        outcome: options.outcome ?? "already-held",
      };
    },
  };
  return { identity, resolveCalls, requestCalls };
}

let nextUpdateId = 5000;

function startUpdate(username?: string, payload?: string): Update {
  const text = payload === undefined ? "/start" : `/start ${payload}`;
  return {
    update_id: ++nextUpdateId,
    message: {
      message_id: 7,
      date: 0,
      chat: { id: 42, type: "private", first_name: "tester" },
      from: {
        id: 42,
        is_bot: false,
        first_name: "tester",
        ...(username === undefined ? {} : { username }),
      },
      text,
    },
  };
}

function pressUpdate(
  data: string,
  options: {
    username?: string;
    messageId?: number;
    replyMarkup?: {
      inline_keyboard: { text: string; callback_data?: string }[][];
    };
    fromId?: number;
  } = {},
): Update {
  const fromId = options.fromId ?? 42;
  return {
    update_id: ++nextUpdateId,
    callback_query: {
      id: `cb-${nextUpdateId}`,
      chat_instance: "chat-1",
      from: {
        id: fromId,
        is_bot: false,
        first_name: "tester",
        ...(options.username === undefined
          ? {}
          : { username: options.username }),
      },
      data,
      message: {
        message_id: options.messageId ?? 9,
        date: 0,
        chat: { id: fromId, type: "private", first_name: "tester" },
        text: "screen",
        ...(options.replyMarkup === undefined
          ? {}
          : { reply_markup: options.replyMarkup as never }),
      },
    },
  };
}

function lastScreen(calls: readonly RecordedCall[]): {
  messageId?: number;
  text: string;
  rows: string[][];
  buttons: { text: string; callback_data?: string }[];
  keyboard: { text: string; callback_data?: string }[][];
} {
  const index = calls.findLastIndex(
    (call) =>
      call.method === "editMessageText" || call.method === "sendMessage",
  );
  const screen = index === -1 ? undefined : calls[index];
  const payload = (screen?.payload ?? {}) as {
    message_id?: unknown;
    text?: string;
    reply_markup?: {
      inline_keyboard?: { text: string; callback_data?: string }[][];
    };
  };
  const keyboard = payload.reply_markup?.inline_keyboard ?? [];
  const messageId =
    screen?.method === "sendMessage"
      ? 100 + index + 1
      : typeof payload.message_id === "number"
        ? payload.message_id
        : undefined;
  return {
    ...(messageId === undefined ? {} : { messageId }),
    text: payload.text ?? "",
    rows: keyboard.map((row) => row.map((button) => button.text)),
    buttons: keyboard.flat(),
    keyboard,
  };
}

async function app(
  state: FakeState,
  identityOptions: IdentityOptions,
  respond?: Respond,
) {
  const { meetups } = fakeMeetups(state);
  const identity = fakeIdentity(identityOptions);
  const harness = createHarness(
    identity.identity,
    createDispatcher(meetups),
    [],
    undefined,
    "plain",
    undefined,
    respond === undefined ? {} : { respond },
  );
  await harness.bot.init();
  return {
    ...harness,
    state,
    identity,
    async restart() {
      const next = await app(state, identityOptions, respond);
      return next;
    },
  };
}

function worldWithUnbound(entries: readonly [string, string][]): FakeState {
  const state = emptyState();
  state.meetups.set(meetupAId, meetup(meetupAId, "Настолки"));
  state.meetups.set(meetupBId, meetup(meetupBId, "Квартирник"));
  state.meetups.set(
    meetupCId,
    meetup(meetupCId, "Скрытая", { visibility: "hidden" }),
  );
  state.meetups.set(
    meetupDId,
    meetup(meetupDId, "Отменённая", { lifecycle: "cancelled" }),
  );
  for (const [meetupId, username] of entries) {
    rowSet(state.unbound, meetupId).add(username);
  }
  return state;
}

const alice = {
  identityId: aliceId,
  rights: MEMBER,
};

describe("attendance claim on bot entry", () => {
  it("claims matching unbound rows on /start, shows only visible active meetups, and acknowledges after the screen", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
      [meetupCId, "alice_tg"],
      [meetupDId, "alice_tg"],
    ]);
    const { bot, calls, records } = await app(state, alice);

    await bot.handleUpdate(startUpdate("Alice_TG"));

    expect(state.claimCalls).toEqual([
      { identityId: aliceId, normalizedUsername: "alice_tg" },
    ]);
    expect([...(state.bound.get(meetupAId) ?? [])]).toEqual([aliceId]);
    expect([...(state.bound.get(meetupBId) ?? [])]).toEqual([aliceId]);
    expect([...(state.bound.get(meetupCId) ?? [])]).toEqual([]);
    expect([...(state.bound.get(meetupDId) ?? [])]).toEqual([]);
    expect([...(state.unbound.get(meetupAId) ?? [])]).toEqual([]);
    expect([...(state.unbound.get(meetupBId) ?? [])]).toEqual([]);
    expect([...(state.unbound.get(meetupCId) ?? [])]).toEqual(["alice_tg"]);
    expect([...(state.unbound.get(meetupDId) ?? [])]).toEqual(["alice_tg"]);

    const screen = lastScreen(calls);
    expect(screen.text).toContain("<b>Тебя отметили на 2 сходках</b>");
    expect(screen.text).toContain("• Настолки");
    expect(screen.text).toContain("• Квартирник");
    expect(screen.text).not.toContain("Скрытая");
    expect(screen.text).not.toContain("Отменённая");
    expect(screen.rows).toEqual([
      ["Я не был · Настолки"],
      ["Я не был · Квартирник"],
      ["‹ Меню"],
    ]);
    expect(state.ackCalls).toHaveLength(1);
    expect(state.ackCalls[0]).toHaveLength(2);
    expect(
      (state.ackCalls[0] ?? []).map((claim) => claim.meetupId).sort(),
    ).toEqual([meetupAId, meetupBId].sort());

    expect(records[0]).toMatchObject({
      level: "info",
      message: "attendance claims shown",
      fields: { result: "ok", use_case: "find_meetup" },
    });

    // Подтверждённые привязки на следующем входе уже не показываются.
    await bot.handleUpdate(startUpdate("Alice_TG"));
    const menu = lastScreen(calls);
    expect(menu.text).toContain("<b>Меню</b>");
    expect(menu.text).not.toContain("Тебя отметили");
    expect(state.ackCalls).toHaveLength(1);
  });

  it("shows the claim screen after admission through RequestAccess and then opens the menu from its transition", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const { bot, calls, identity } = await app(state, {
      identityId: aliceId,
      rights: MEMBER,
      outcome: "granted-by-allowlist",
      requestRights: MEMBER,
    });

    await bot.handleUpdate(pressUpdate("v1:apply", { username: "alice_tg" }));

    expect(identity.requestCalls[0]).toMatchObject({
      telegramUserId: 42n,
      telegramUsername: "alice_tg",
      queue: "community",
      firstName: "tester",
    });
    const screen = lastScreen(calls);
    expect(screen.text).toContain("<b>Тебя отметили на 1 сходке</b>");
    expect(screen.rows).toEqual([["Я не был · Настолки"], ["‹ Меню"]]);
    expect(state.bound.get(meetupAId)?.has(aliceId)).toBe(true);
    expect(state.ackCalls).toHaveLength(1);

    await bot.handleUpdate(
      pressUpdate("v1:nav:start", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const menu = lastScreen(calls);
    expect(menu.text).toContain("<b>Меню</b>");
  });

  it("continues to the original deep link target from the claim screen", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const { bot, calls } = await app(state, alice);
    const meetupToken = uuidToToken(meetupAId);

    await bot.handleUpdate(startUpdate("alice_tg", `m_${meetupToken}`));
    const screen = lastScreen(calls);
    expect(screen.text).toContain("<b>Тебя отметили на 1 сходке</b>");
    expect(screen.rows.at(-1)).toEqual(["‹ Сходка"]);
    const transition = screen.keyboard.at(-1)?.[0];
    expect(transition?.callback_data).toBe(`v1:view:${meetupToken}`);

    await bot.handleUpdate(
      pressUpdate(transition?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    expect(lastScreen(calls).text).toContain("Настолки");
    expect(lastScreen(calls).text).toContain("Статус: запланирована");
  });

  it("does not claim or show the screen for a person without access, blocked, or without a username", async () => {
    const noAccess = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const none = await app(noAccess, { identityId: aliceId, rights: [] });
    await none.bot.handleUpdate(startUpdate("alice_tg"));
    expect(none.state.claimCalls).toEqual([]);
    expect(noAccess.bound.get(meetupAId) ?? new Set()).toEqual(new Set());
    expect(lastScreen(none.calls).rows).toEqual([["Подать заявку"]]);

    const blocked = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const blockedApp = await app(blocked, {
      identityId: aliceId,
      rights: [],
      blocked: true,
    });
    await blockedApp.bot.handleUpdate(startUpdate("alice_tg"));
    expect(blockedApp.state.claimCalls).toEqual([]);
    expect(blocked.bound.get(meetupAId) ?? new Set()).toEqual(new Set());

    const noUsername = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const noUsernameApp = await app(noUsername, alice);
    await noUsernameApp.bot.handleUpdate(startUpdate());
    expect(noUsernameApp.state.claimCalls).toEqual([
      { identityId: aliceId, normalizedUsername: "" },
    ]);
    expect(noUsername.bound.get(meetupAId) ?? new Set()).toEqual(new Set());
    expect(lastScreen(noUsernameApp.calls).text).toContain("<b>Меню</b>");
  });

  it("returns pending attendance claims on /start after the person removes their username", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    state.ackUnavailable = true;
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain(
      "<b>Тебя отметили на 1 сходке</b>",
    );
    expect(state.claimCalls).toHaveLength(1);
    expect(state.pending.get(aliceId)?.get(meetupAId)?.acknowledged).toBe(
      false,
    );

    state.ackUnavailable = false;
    await bot.handleUpdate(startUpdate());
    expect(state.claimCalls).toEqual([
      { identityId: aliceId, normalizedUsername: "alice_tg" },
      { identityId: aliceId, normalizedUsername: "" },
    ]);
    expect(lastScreen(calls).text).toContain(
      "<b>Тебя отметили на 1 сходке</b>",
    );
    expect(state.pending.get(aliceId)?.get(meetupAId)?.acknowledged).toBe(true);
  });

  it("opens the menu without crashing when Meetups is unavailable on the claim step", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    state.claimUnavailable = true;
    const { bot, calls, records } = await app(state, alice);

    await bot.handleUpdate(startUpdate("alice_tg"));

    expect(lastScreen(calls).text).toContain("<b>Меню</b>");
    expect(
      records.some(
        (record) =>
          record.level === "warn" &&
          record.message === "attendance claim skipped",
      ),
    ).toBe(true);
    expect(records.at(-1)).toMatchObject({
      message: "menu sent",
      fields: { result: "ok", use_case: "find_meetup" },
    });
  });

  it("does not lose the screen when Telegram fails to send it, then shows it on the next entry", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    let failFirstSend = true;
    const { meetups } = fakeMeetups(state);
    const identity = fakeIdentity(alice);
    const harness = createHarness(
      identity.identity,
      createDispatcher(meetups),
      [],
      undefined,
      "plain",
      undefined,
      {
        respond: (method) => {
          if (
            failFirstSend &&
            (method === "sendMessage" || method === "editMessageText")
          ) {
            failFirstSend = false;
            return new Error("telegram timeout");
          }
          return undefined;
        },
      },
    );
    await harness.bot.init();

    await harness.bot.handleUpdate(startUpdate("alice_tg"));
    expect(state.ackCalls).toHaveLength(0);
    expect(state.pending.get(aliceId)?.get(meetupAId)?.acknowledged).toBe(
      false,
    );

    await harness.bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(harness.calls).text).toContain(
      "<b>Тебя отметили на 1 сходке</b>",
    );
    expect(state.ackCalls).toHaveLength(1);
    expect(state.pending.get(aliceId)?.get(meetupAId)?.acknowledged).toBe(true);
  });

  it("keeps the claim unacknowledged when acknowledgement fails", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    state.ackUnavailable = true;
    const { bot, calls, records } = await app(state, alice);

    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain("Тебя отметили на 1 сходке");
    expect(
      records.some(
        (record) =>
          record.level === "warn" &&
          record.message === "attendance claim acknowledgement skipped",
      ),
    ).toBe(true);

    state.ackUnavailable = false;
    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain("Тебя отметили на 1 сходке");
    expect(state.ackCalls).toHaveLength(2);
    expect(state.pending.get(aliceId)?.get(meetupAId)?.acknowledged).toBe(true);
  });

  it("handles «Я не был» from the claim screen, updates it, blocks re-add, and shows a stale frame on repeat or stale presses", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const { bot, calls, records } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const claimScreen = lastScreen(calls);
    const firstButton = claimScreen.keyboard[0]?.[0];
    const secondButton = claimScreen.keyboard[1]?.[0];
    expect(firstButton?.callback_data).toBe(
      declineClaimedAttendanceData(uuidToToken(meetupAId)),
    );

    await bot.handleUpdate(
      pressUpdate(firstButton?.callback_data ?? "", {
        username: "alice_tg",
        ...(claimScreen.messageId === undefined
          ? {}
          : { messageId: claimScreen.messageId }),
        replyMarkup: { inline_keyboard: claimScreen.keyboard },
      }),
    );
    expect(state.declineCalls).toEqual([
      { identityId: aliceId, meetupId: meetupAId },
    ]);
    expect(state.bound.get(meetupAId)?.has(aliceId)).toBe(false);
    expect(state.declined.get(meetupAId)?.has(aliceId)).toBe(true);
    const afterDecline = lastScreen(calls);
    expect(afterDecline.text).toContain("<b>Тебя отметили на 1 сходке</b>");
    expect(afterDecline.text).toContain(
      "Ты отметил «Я не был» на сходке «Настолки».",
    );
    expect(afterDecline.rows).toEqual([["Я не был · Квартирник"], ["‹ Меню"]]);

    // Повтор по старой кнопке: у Meetups уже стоит отметка отказа, но человек
    // видит честный кадр, что его уже нет в составе, а не второй успех;
    // остальные сходки экрана при этом не теряются.
    await bot.handleUpdate(
      pressUpdate(firstButton?.callback_data ?? "", {
        username: "alice_tg",
        ...(claimScreen.messageId === undefined
          ? {}
          : { messageId: claimScreen.messageId }),
        replyMarkup: { inline_keyboard: claimScreen.keyboard },
      }),
    );
    const repeated = lastScreen(calls);
    expect(repeated.text).toContain("Тебя уже нет в составе");
    expect(repeated.rows).toEqual([["Я не был · Квартирник"], ["‹ Меню"]]);

    // Организатор не может вписать обратно: Fake проверяет ту же precondition.
    const addResult = await fakeMeetups(state).meetups.addAttendee?.(
      { identityId: organizerId, rights: ORGANIZER },
      meetupAId,
      { kind: "bound", identityId: aliceId },
    );
    expect(addResult).toMatchObject({ kind: "invalid", precondition: true });

    // Устаревшая кнопка второй сходки: строки нет и отметки нет — Meetups
    // отвечает FAILED_PRECONDITION, бот показывает тот же честный кадр.
    state.bound.get(meetupBId)?.delete(aliceId);
    await bot.handleUpdate(
      pressUpdate(secondButton?.callback_data ?? "", {
        username: "alice_tg",
        ...(repeated.messageId === undefined
          ? {}
          : { messageId: repeated.messageId }),
        replyMarkup: { inline_keyboard: repeated.keyboard },
      }),
    );
    const stale = lastScreen(calls);
    expect(stale.text).toContain("Тебя уже нет в составе");
    expect(stale.rows).toEqual([["‹ Меню"]]);
    expect(state.declined.get(meetupBId)?.has(aliceId) ?? false).toBe(false);
    expect(records).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "claimed attendance already gone",
        fields: expect.objectContaining({
          result: "error",
          error_category: "invariant",
          identity_id: aliceId,
        }),
      }),
    );
  });

  it("shows the outcome on the last declined meetup", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    const button = screen.keyboard[0]?.[0];

    await bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const outcome = lastScreen(calls);
    expect(outcome.text).toContain("Ты отметил «Я не был» на этой сходке");
    expect(outcome.text).toContain("Настолки");
    expect(outcome.rows).toEqual([["‹ Меню"]]);
  });

  it("pages more than eight claimed meetups, acknowledges each shown page, and keeps the page within twelve rows", async () => {
    const state = emptyState();
    const ids: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      const id = `0192f0a0-0000-7000-8000-${String(index + 1).padStart(12, "0")}`;
      ids.push(id);
      state.meetups.set(id, meetup(id, `Сходка ${index + 1}`));
      rowSet(state.unbound, id).add("alice_tg");
    }
    const { bot, calls, records } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const first = lastScreen(calls);
    expect(first.text).toContain("<b>Тебя отметили на 10 сходках · 1 из 2</b>");
    expect(records).toContainEqual(
      expect.objectContaining({
        message: "attendance claims shown",
        fields: expect.objectContaining({ identity_id: aliceId }),
      }),
    );
    expect(first.rows).toHaveLength(10);
    expect(first.rows.slice(0, 8)).toEqual(
      Array.from({ length: 8 }, (_, index) => [
        `Я не был · Сходка ${index + 1}`,
      ]),
    );
    expect(first.rows.slice(8)).toEqual([["→"], ["‹ Меню"]]);
    expect(state.ackCalls).toHaveLength(1);
    expect(state.ackCalls[0]).toHaveLength(8);

    const next = first.buttons.find((button) => button.text === "→");
    await bot.handleUpdate(
      pressUpdate(next?.callback_data ?? "", {
        username: "alice_tg",
        ...(first.messageId === undefined
          ? {}
          : { messageId: first.messageId }),
        replyMarkup: { inline_keyboard: first.keyboard },
      }),
    );
    const second = lastScreen(calls);
    expect(second.text).toContain(
      "<b>Тебя отметили на 10 сходках · 2 из 2</b>",
    );
    expect(second.rows).toEqual([
      ["Я не был · Сходка 9"],
      ["Я не был · Сходка 10"],
      ["←"],
      ["‹ Меню"],
    ]);
    expect(state.ackCalls).toHaveLength(2);
    expect(state.ackCalls[1]).toHaveLength(2);
    expect(records).toContainEqual(
      expect.objectContaining({
        message: "attendance claims page shown",
        fields: expect.objectContaining({ identity_id: aliceId }),
      }),
    );

    const back = second.buttons.find((button) => button.text === "←");
    await bot.handleUpdate(
      pressUpdate(back?.callback_data ?? "", {
        username: "alice_tg",
        ...(second.messageId === undefined
          ? {}
          : { messageId: second.messageId }),
        replyMarkup: { inline_keyboard: second.keyboard },
      }),
    );
    const backToFirst = lastScreen(calls);
    expect(backToFirst.text).toContain("на 10 сходках · 1 из 2");
    expect(state.ackCalls).toHaveLength(2);

    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain("<b>Меню</b>");
  });

  it("shows the unreadable claims on the next entry when reading one meetup fails", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    state.unavailableMeetupIds = new Set([meetupBId]);
    const { bot, calls, records } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const partial = lastScreen(calls);
    expect(partial.text).toContain("<b>Тебя отметили на 1 сходке</b>");
    expect(partial.rows).toEqual([["Я не был · Настолки"], ["‹ Меню"]]);
    expect(state.ackCalls).toHaveLength(1);
    expect(state.ackCalls[0]?.map((claim) => claim.meetupId)).toEqual([
      meetupAId,
    ]);
    expect(
      records.some(
        (record) =>
          record.message === "attendance claim meetups unreadable" &&
          record.fields.outcome === "partial" &&
          record.fields.error_category === "dependency_unavailable",
      ),
    ).toBe(true);

    state.unavailableMeetupIds = new Set();
    await bot.handleUpdate(startUpdate("alice_tg"));
    const remaining = lastScreen(calls);
    expect(remaining.text).toContain("<b>Тебя отметили на 1 сходке</b>");
    expect(remaining.rows).toEqual([["Я не был · Квартирник"], ["‹ Меню"]]);
    expect(state.ackCalls).toHaveLength(2);

    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain("<b>Меню</b>");
  });

  it("opens the menu and logs a warning when no claimed meetup can be read", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    state.getUnavailable = true;
    const { bot, calls, records } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain("<b>Меню</b>");
    expect(state.ackCalls).toHaveLength(0);
    expect(
      records.some(
        (record) =>
          record.message === "attendance claim meetups unreadable" &&
          record.fields.outcome === "unreadable" &&
          record.fields.error_category === "dependency_unavailable",
      ),
    ).toBe(true);

    state.getUnavailable = false;
    await bot.handleUpdate(startUpdate("alice_tg"));
    expect(lastScreen(calls).text).toContain(
      "<b>Тебя отметили на 1 сходке</b>",
    );
  });

  it("keeps the remaining claim buttons when an organizer already removed the person, and reports an inaccessible meetup honestly", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const removed = await app(state, alice);
    await removed.bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(removed.calls);
    const first = screen.keyboard[0]?.[0];
    state.bound.get(meetupBId)?.delete(aliceId);
    await removed.bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const afterRemoved = lastScreen(removed.calls);
    expect(afterRemoved.rows).toEqual([["‹ Меню"]]);
    expect(afterRemoved.text).toContain("Ты отметил «Я не был» на этой сходке");

    const hiddenState = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const hidden = await app(hiddenState, alice);
    await hidden.bot.handleUpdate(startUpdate("alice_tg"));
    const hiddenScreen = lastScreen(hidden.calls);
    const hiddenFirst = hiddenScreen.keyboard[0]?.[0];
    hiddenState.meetups.set(
      meetupAId,
      meetup(meetupAId, "Настолки", { visibility: "hidden" }),
    );
    await hidden.bot.handleUpdate(
      pressUpdate(hiddenFirst?.callback_data ?? "", {
        username: "alice_tg",
        ...(hiddenScreen.messageId === undefined
          ? {}
          : { messageId: hiddenScreen.messageId }),
        replyMarkup: { inline_keyboard: hiddenScreen.keyboard },
      }),
    );
    const afterHidden = lastScreen(hidden.calls);
    expect(afterHidden.text).toContain("Сходка больше не видна");
    expect(afterHidden.text).not.toContain("Ты отметил «Я не был»");
    expect(afterHidden.rows).toEqual([["Я не был · Квартирник"], ["‹ Меню"]]);
    expect(hidden.records).toContainEqual(
      expect.objectContaining({
        level: "warn",
        message: "claimed attendance meetup gone",
        fields: expect.objectContaining({
          result: "error",
          error_category: "visibility",
          identity_id: aliceId,
        }),
      }),
    );
  });

  it("answers an outdated claim screen after restart with a stale frame", async () => {
    const state = emptyState();
    for (let index = 0; index < 9; index += 1) {
      const id = `0192f0a0-0000-7000-8000-${String(index + 1).padStart(12, "0")}`;
      state.meetups.set(id, meetup(id, `Сходка ${index + 1}`));
      rowSet(state.unbound, id).add("alice_tg");
    }
    const first = await app(state, alice);
    await first.bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(first.calls);
    const next = screen.buttons.find((button) => button.text === "→");

    const restarted = await first.restart();
    await restarted.bot.handleUpdate(
      pressUpdate(next?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const stale = lastScreen(restarted.calls);
    expect(stale.text).toContain("Экран устарел");
    expect(stale.rows).toEqual([["‹ Сходки"]]);
  });

  it("keeps a page of long meetup titles within the Telegram message limit", () => {
    const longTitle = "Очень длинное название сходки ".repeat(20);
    const items = Array.from({ length: 8 }, (_, index) => ({
      meetupId: `0192f0a0-0000-7000-8000-${String(index + 1).padStart(12, "0")}`,
      title: longTitle,
    }));
    const screen = attendanceClaimScreen({
      items,
      continueTo: { name: "Меню", data: "v1:nav:start" },
    });
    expect(screen.text.length).toBeLessThan(4096);
    expect(screen.text).toContain("…");
  });

  it("validates every item of a page even when several become unavailable in a row", async () => {
    const state = emptyState();
    const ids: string[] = [];
    for (let index = 0; index < 12; index += 1) {
      const id = `0192f0a0-0000-7000-8000-${String(index + 1).padStart(12, "0")}`;
      ids.push(id);
      state.meetups.set(id, meetup(id, `Сходка ${index + 1}`));
      rowSet(state.unbound, id).add("alice_tg");
    }
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    for (const id of ids.slice(8)) {
      state.meetups.set(
        id,
        meetup(id, state.meetups.get(id)?.title ?? "", {
          visibility: "hidden",
        }),
      );
    }
    const first = screen.keyboard[0]?.[0];
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const updated = lastScreen(calls);
    expect(updated.text).toContain("<b>Тебя отметили на 7 сходках</b>");
    expect(updated.text).not.toContain("Сходка 9");
    expect(updated.text).not.toContain("Сходка 12");
    expect(state.ackCalls).toHaveLength(1);
    expect(state.ackCalls[0]).toHaveLength(8);
  });

  it("does not show or acknowledge a meetup whose revalidation timed out", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    const first = screen.keyboard[0]?.[0];
    state.unavailableMeetupIds = new Set([meetupBId]);
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const updated = lastScreen(calls);
    expect(updated.text).toContain("Ты отметил «Я не был» на этой сходке");
    expect(updated.rows).toEqual([["‹ Меню"]]);
  });

  it("keeps the list and lets the person retry after a decline timeout", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const { bot, calls, records } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    const first = screen.keyboard[0]?.[0];
    state.declineUnavailable = true;
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const failed = lastScreen(calls);
    expect(failed.text).toContain("Не получилось отметить «Я не был»");
    expect(failed.rows).toEqual([
      ["Я не был · Настолки"],
      ["Я не был · Квартирник"],
      ["‹ Меню"],
    ]);
    expect(
      records.some(
        (record) =>
          record.level === "warn" &&
          record.fields.error_category === "dependency_unavailable",
      ),
    ).toBe(true);

    state.declineUnavailable = false;
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(failed.messageId === undefined
          ? {}
          : { messageId: failed.messageId }),
        replyMarkup: { inline_keyboard: failed.keyboard },
      }),
    );
    expect(state.bound.get(meetupAId)?.has(aliceId)).toBe(false);
    expect(state.declined.get(meetupAId)?.has(aliceId)).toBe(true);
    expect(lastScreen(calls).rows).toEqual([
      ["Я не был · Квартирник"],
      ["‹ Меню"],
    ]);
  });

  it("restores the remaining claim buttons from the pressed message after restart", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const first = await app(state, alice);
    await first.bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(first.calls);
    const button = screen.keyboard[0]?.[0];

    const restarted = await first.restart();
    await restarted.bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const updated = lastScreen(restarted.calls);
    expect(updated.text).toContain("<b>Тебя отметили на 1 сходке</b>");
    expect(updated.rows).toEqual([["Я не был · Квартирник"], ["‹ Меню"]]);
    expect(state.ackCalls).toHaveLength(1);
  });

  it("keeps separate claim screens for separate /start messages", async () => {
    const state = emptyState();
    const ids: string[] = [];
    for (let index = 0; index < 9; index += 1) {
      const id = `0192f0a0-0000-7000-8000-${String(index + 1).padStart(12, "0")}`;
      ids.push(id);
      state.meetups.set(id, meetup(id, `Сходка ${index + 1}`));
      rowSet(state.unbound, id).add("alice_tg");
    }
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg", "meetups"));
    const meetupsScreen = lastScreen(calls);
    await bot.handleUpdate(startUpdate("alice_tg", "events"));
    const eventsScreen = lastScreen(calls);
    expect(meetupsScreen.rows.at(-1)).toEqual(["‹ Сходки"]);
    expect(eventsScreen.rows.at(-1)).toEqual(["‹ События"]);
    expect(meetupsScreen.messageId).not.toBe(eventsScreen.messageId);

    const first = meetupsScreen.keyboard[0]?.[0];
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(meetupsScreen.messageId === undefined
          ? {}
          : { messageId: meetupsScreen.messageId }),
        replyMarkup: { inline_keyboard: meetupsScreen.keyboard },
      }),
    );
    const updated = lastScreen(calls);
    expect(updated.rows.at(-1)).toEqual(["‹ Сходки"]);
    expect(updated.rows).toHaveLength(9);
    expect(state.bound.get(ids[0] ?? "")?.has(aliceId)).toBe(false);
  });

  it("shows a stale frame on repeat even when the preliminary read failed", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    const button = screen.keyboard[0]?.[0];
    await bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const updated = lastScreen(calls);
    state.getUnavailable = true;
    await bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(updated.messageId === undefined
          ? {}
          : { messageId: updated.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    expect(lastScreen(calls).text).toContain("Тебя уже нет в составе");
  });

  it("moves page state to the replacement message when Telegram rejects a paging edit", async () => {
    const state = emptyState();
    for (let index = 0; index < 10; index += 1) {
      const id = `0192f0a0-0000-7000-8000-${String(index + 1).padStart(12, "0")}`;
      state.meetups.set(id, meetup(id, `Сходка ${index + 1}`));
      rowSet(state.unbound, id).add("alice_tg");
    }
    let failEdit = true;
    const { bot, calls } = await app(state, alice, (method) => {
      if (failEdit && method === "editMessageText") {
        failEdit = false;
        return new Error("message can't be edited");
      }
      return undefined;
    });
    await bot.handleUpdate(startUpdate("alice_tg"));
    const first = lastScreen(calls);
    const next = first.buttons.find((button) => button.text === "→");
    await bot.handleUpdate(
      pressUpdate(next?.callback_data ?? "", {
        username: "alice_tg",
        ...(first.messageId === undefined
          ? {}
          : { messageId: first.messageId }),
        replyMarkup: { inline_keyboard: first.keyboard },
      }),
    );
    const second = lastScreen(calls);
    expect(second.text).toContain("на 10 сходках · 2 из 2");
    expect(second.messageId).not.toBe(first.messageId);
    expect(second.rows).toEqual([
      ["Я не был · Сходка 9"],
      ["Я не был · Сходка 10"],
      ["←"],
      ["‹ Меню"],
    ]);
    expect(state.ackCalls).toHaveLength(2);

    const back = second.buttons.find((button) => button.text === "←");
    await bot.handleUpdate(
      pressUpdate(back?.callback_data ?? "", {
        username: "alice_tg",
        ...(second.messageId === undefined
          ? {}
          : { messageId: second.messageId }),
        replyMarkup: { inline_keyboard: second.keyboard },
      }),
    );
    const backFirst = lastScreen(calls);
    expect(backFirst.text).toContain("на 10 сходках · 1 из 2");
    expect(backFirst.text).not.toContain("Экран устарел");
    expect(backFirst.rows.slice(0, 8)).toEqual(
      Array.from({ length: 8 }, (_, index) => [
        `Я не был · Сходка ${index + 1}`,
      ]),
    );
  });

  it("revalidates the page on decline failure and drops a hidden meetup", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    const first = screen.keyboard[0]?.[0];
    state.meetups.set(
      meetupBId,
      meetup(meetupBId, "Квартирник", { visibility: "hidden" }),
    );
    state.declineUnavailable = true;
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const failed = lastScreen(calls);
    expect(failed.text).toContain("Не получилось отметить «Я не был»");
    expect(failed.text).not.toContain("Квартирник");
    expect(failed.rows).toEqual([["Я не был · Настолки"], ["‹ Меню"]]);

    state.declineUnavailable = false;
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(failed.messageId === undefined
          ? {}
          : { messageId: failed.messageId }),
        replyMarkup: { inline_keyboard: failed.keyboard },
      }),
    );
    expect(state.declined.get(meetupAId)?.has(aliceId)).toBe(true);
    expect(lastScreen(calls).rows).toEqual([["‹ Меню"]]);
    expect(lastScreen(calls).text).toContain(
      "Ты отметил «Я не был» на этой сходке",
    );
  });

  it("treats a failed restore read as unknown and completes a successful decline without a stale frame", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const first = await app(state, alice);
    await first.bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(first.calls);
    const button = screen.keyboard[0]?.[0];

    state.getFailuresRemaining = new Map([[meetupAId, 1]]);
    const restarted = await first.restart();
    await restarted.bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const updated = lastScreen(restarted.calls);
    expect(updated.text).toContain(
      "Ты отметил «Я не был» на сходке «Настолки».",
    );
    expect(updated.text).not.toContain("Тебя уже нет в составе");
    expect(updated.rows).toEqual([["Я не был · Квартирник"], ["‹ Меню"]]);
    expect(state.declined.get(meetupAId)?.has(aliceId)).toBe(true);
  });

  it("keeps the fallback button for the pressed meetup when restore and decline both fail", async () => {
    const state = worldWithUnbound([
      [meetupAId, "alice_tg"],
      [meetupBId, "alice_tg"],
    ]);
    const first = await app(state, alice);
    await first.bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(first.calls);
    const button = screen.keyboard[0]?.[0];

    state.getFailuresRemaining = new Map([[meetupAId, 1]]);
    state.declineUnavailable = true;
    const restarted = await first.restart();
    await restarted.bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const failed = lastScreen(restarted.calls);
    expect(failed.text).toContain("Не получилось отметить «Я не был»");
    expect(failed.rows).toEqual([
      ["Я не был · Настолки"],
      ["Я не был · Квартирник"],
      ["‹ Меню"],
    ]);

    state.declineUnavailable = false;
    await restarted.bot.handleUpdate(
      pressUpdate(button?.callback_data ?? "", {
        username: "alice_tg",
        ...(failed.messageId === undefined
          ? {}
          : { messageId: failed.messageId }),
        replyMarkup: { inline_keyboard: failed.keyboard },
      }),
    );
    expect(state.declined.get(meetupAId)?.has(aliceId)).toBe(true);
    expect(lastScreen(restarted.calls).rows).toEqual([
      ["Я не был · Квартирник"],
      ["‹ Меню"],
    ]);
    expect(lastScreen(restarted.calls).text).toContain(
      "Ты отметил «Я не был» на сходке «Настолки».",
    );
  });

  it("shows retry and the meetups exit on a refusal frame when the claim page cannot be validated", async () => {
    const state = worldWithUnbound([[meetupAId, "alice_tg"]]);
    const { bot, calls } = await app(state, alice);
    await bot.handleUpdate(startUpdate("alice_tg"));
    const screen = lastScreen(calls);
    const first = screen.keyboard[0]?.[0];
    state.unavailableMeetupIds = new Set([meetupAId]);
    state.declineUnavailable = true;
    await bot.handleUpdate(
      pressUpdate(first?.callback_data ?? "", {
        username: "alice_tg",
        ...(screen.messageId === undefined
          ? {}
          : { messageId: screen.messageId }),
        replyMarkup: { inline_keyboard: screen.keyboard },
      }),
    );
    const failed = lastScreen(calls);
    expect(failed.text).toContain("Не получилось");
    expect(failed.rows).toEqual([["Повторить"], ["‹ Сходки"]]);
    expect(
      failed.buttons.find((button) => button.text === "Повторить")
        ?.callback_data,
    ).toBe(declineClaimedAttendanceData(uuidToToken(meetupAId)));
  });
});
