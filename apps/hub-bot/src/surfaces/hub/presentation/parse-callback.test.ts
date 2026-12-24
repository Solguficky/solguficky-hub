import { describe, expect, it } from "vitest";
import { maxLotRubles } from "../application/lot-form.js";
import { uuidToToken } from "./meetup-deep-link.js";
import {
  announceMeetupData,
  announcementEditTextData,
  announcementItemData,
  announcementLinkData,
  announcementResendConfirmData,
  announcementResendData,
  announcementsConfirmEditTextData,
  announcementsData,
  auctionFaqData,
  type CallbackAction,
  cancelAnnouncementData,
  cardCursorData,
  confirmAnnouncementData,
  consoleAnnouncementAudienceData,
  consoleAnnouncementButtonData,
  consoleAnnouncementRecipientsData,
  consoleAnnouncementSendData,
  consoleAskData,
  consoleCloseConfirmData,
  consoleCloseData,
  consoleConfirmData,
  consoleDaySummaryData,
  consoleDiscardConfirmData,
  consoleDiscardData,
  consoleFinalData,
  consoleFinalScreenData,
  consoleFinalTimeData,
  consoleFinalTimeRemoveData,
  consoleLayoutData,
  consoleLayoutListData,
  consoleLayoutLotData,
  consoleLayoutPlaceData,
  consoleLineupConfirmData,
  consoleLineupData,
  consoleLineupPickData,
  consoleMarkData,
  consoleMoreData,
  consoleNextLotData,
  consoleOpenData,
  consolePeriodAskData,
  consolePeriodData,
  consolePeriodRemoveConfirmData,
  consolePeriodRemoveData,
  consolePeriodsData,
  consoleRaffleData,
  consoleRaffleRemoveData,
  consoleRaffleScreenData,
  consoleSectionAskData,
  consoleSectionDeleteData,
  consoleSectionMoveData,
  consoleSetAskData,
  consoleSetData,
  consoleSetDeleteConfirmData,
  consoleSetDeleteData,
  consoleSetLotData,
  consoleSetsData,
  consoleStartFinalData,
  consoleViewData,
  consoleVisibilityData,
  consoleWeekData,
  consoleWindowAskData,
  consoleWindowData,
  consoleWindowLaunchData,
  consoleWindowLaunchGoData,
  consoleWindowLaunchLotData,
  consoleWindowLaunchPageData,
  consoleWindowLotData,
  consoleWindowRemoveData,
  consoleWindowsData,
  lotAskData,
  lotCopyData,
  lotFormData,
  lotHappyHourAskData,
  lotHappyHourClearData,
  lotHappyHourData,
  lotHappyHoursData,
  lotKeepStepData,
  lotNewData,
  lotPhotoRemoveConfirmData,
  lotPhotoRemoveData,
  lotPhotosData,
  lotPreviewData,
  lotRemoveConfirmData,
  lotRemoveData,
  lotScopeData,
  lotSetRetryData,
  lotSkipData,
  lotStepModeData,
  newAnnouncementData,
  parseCallback,
  type QuestionStep,
  questionData,
  traceCallback,
} from "./parse-callback.js";
import {
  attendeesManageData,
  attendeesRemoveData,
  attendeesViewData,
} from "./screens/kit.js";
import {
  addAttendeeBoundData,
  askAttendeeSearchData,
  askAttendeeUsernameData,
  attendanceClaimPageData,
  declineClaimedAttendanceData,
  declineOwnAttendanceData,
  removeAttendeeBoundData,
  removeAttendeeUnboundData,
  returnOwnAttendanceData,
} from "./screens/meetup-attendees.js";
import { releasePostData } from "./screens/release-notes.js";

describe("callback parser", () => {
  it("parses a hub FAQ action with its auction target", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const data = auctionFaqData(token);
    expect(data).toBe(`v1:faq:${token}`);
    expect(Buffer.byteLength(data, "utf8")).toBeLessThanOrEqual(64);
    expect(parseCallback(data)).toEqual({
      kind: "auction-faq",
      auction: token,
    });
    expect(parseCallback("v1:faq:short")).toEqual({ kind: "malformed" });
  });

  it("parses a meetup card action", () => {
    expect(parseCallback("v1:view:AZjypHwefTqbIU-OEqs0zg")).toEqual({
      kind: "view-meetup",
      token: "AZjypHwefTqbIU-OEqs0zg",
    });
  });
  it("reads a trace button as the same action marked as a trace", () => {
    expect(parseCallback("v1:t:view:AZLzpLXGfY6fChssPU5fYA")).toEqual({
      kind: "view-meetup",
      token: "AZLzpLXGfY6fChssPU5fYA",
      trace: true,
    });
    expect(parseCallback("v1:t:nav:hub")).toEqual({ kind: "hub", trace: true });
    expect(traceCallback("v1:notify:global")).toBe("v1:t:notify:global");
    expect(parseCallback("v1:t:view:short")).toEqual({ kind: "malformed" });
    expect(
      Buffer.byteLength(
        traceCallback("v1:notify:settings:AZLzpLXGfY6fChssPU5fYA"),
      ),
    ).toBeLessThanOrEqual(64);
  });

  it("parses the page of a list within the byte budget", () => {
    expect(parseCallback("v1:nav:hub:2")).toEqual({ kind: "hub", page: 2 });
    expect(parseCallback("v1:nav:archive:0")).toEqual({
      kind: "archive",
      page: 0,
    });
    expect(parseCallback("v1:manage:hidden:11")).toEqual({
      kind: "manage-hidden",
      page: 11,
    });
    expect(parseCallback("v1:nav:hub")).toEqual({ kind: "hub" });
    expect(parseCallback("v1:nav:hub:-1")).toEqual({ kind: "malformed" });
    expect(parseCallback("v1:nav:hub:вторая")).toEqual({ kind: "malformed" });
  });

  it("parses a declined confirmation of a material and of a broadcast", () => {
    expect(parseCallback("v1:mm:no:AZLzpLXGfY6fChssPU5fYA")).toEqual({
      kind: "decline-attach-material",
      token: "AZLzpLXGfY6fChssPU5fYA",
      origin: "card",
    });
    expect(parseCallback("v1:bc:no:AZLzpLXGfY6fChssPU5fYA")).toEqual({
      kind: "cancel-broadcast",
      token: "AZLzpLXGfY6fChssPU5fYA",
    });
    expect(parseCallback("v1:bc:no")).toEqual({ kind: "cancel-broadcast" });
  });

  it("distinguishes outdated and malformed callbacks", () => {
    expect(parseCallback("v2:manage:menu")).toEqual({ kind: "outdated" });
    expect(parseCallback("v1:manage:new:not-a-token")).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(42)).toEqual({ kind: "malformed" });
  });

  it("parses a create action within the Telegram byte budget", () => {
    const data = "v1:manage:new:AZLzpLXGfY6fChssPU5fYA";
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    expect(parseCallback(data)).toEqual({
      kind: "create-meetup",
      token: "AZLzpLXGfY6fChssPU5fYA",
    });
  });

  it("parses the hidden meetups section of management", () => {
    expect(parseCallback("v1:manage:hidden")).toEqual({
      kind: "manage-hidden",
    });
  });

  it("parses the home, hub and archive navigation actions", () => {
    expect(parseCallback("v1:nav:start")).toEqual({ kind: "home" });
    expect(parseCallback("v1:nav:hub")).toEqual({ kind: "hub" });
    expect(parseCallback("v1:nav:archive")).toEqual({ kind: "archive" });
  });

  it("parses a release-notes post and the part carried in the button", () => {
    const summaryId = "0198f2a4-7c1e-7d3a-9b21-4f8e12ab3401";
    const latest = releasePostData();
    const part = releasePostData({ summaryId, part: 2 });
    expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(64);
    expect(parseCallback(latest)).toEqual({ kind: "release-notes" });
    expect(parseCallback(part)).toEqual({
      kind: "release-notes",
      token: uuidToToken(summaryId),
      part: 2,
    });
    expect(
      parseCallback(traceCallback(releasePostData({ summaryId, part: 1 }))),
    ).toEqual({
      kind: "release-notes",
      token: uuidToToken(summaryId),
      trace: true,
    });
    expect(parseCallback("v1:wn:not-a-token")).toEqual({ kind: "malformed" });
  });

  it("parses the publication confirmation with the version it was shown with", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const callbacks = [
      `v1:manage:republish:${token}:d`,
      `v1:manage:publish:${token}:123456789`,
      `v1:manage:publish:${token}:123456789:s`,
      `v1:manage:confirm-publish:${token}:123456789`,
      `v1:manage:confirm-publish:${token}:123456789:s`,
    ];
    for (const callback of callbacks) {
      expect(Buffer.byteLength(callback, "utf8")).toBeLessThanOrEqual(64);
    }
    expect(parseCallback(callbacks[0])).toEqual({
      kind: "manage-publish",
      token,
      origin: "draft",
    });
    expect(parseCallback(callbacks[1])).toEqual({
      kind: "publish-meetup",
      token,
      version: 123456789,
    });
    expect(parseCallback(callbacks[2])).toEqual({
      kind: "publish-meetup",
      token,
      version: 123456789,
      silent: true,
    });
    expect(parseCallback(callbacks[3])).toEqual({
      kind: "manage-confirm-publish",
      token,
      version: 123456789,
    });
    expect(parseCallback(callbacks[4])).toEqual({
      kind: "manage-confirm-publish",
      token,
      version: 123456789,
      silent: true,
    });
    // Кнопка кадра конфликта и кнопки до выбора — без версии.
    expect(parseCallback(`v1:manage:publish:${token}`)).toEqual({
      kind: "publish-meetup",
      token,
    });
    expect(parseCallback(`v1:manage:publish:${token}:s`)).toEqual({
      kind: "publish-meetup",
      token,
      silent: true,
    });
    expect(parseCallback(`v1:manage:confirm-publish:${token}`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:manage:publish:${token}:0`)).toEqual({
      kind: "malformed",
    });
  });

  // Данные кнопки «Включить аукцион» прежние, и она из старых сообщений
  // по-прежнему включает аукцион (PER-654).
  it("parses enabling the auction of a meetup", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";

    expect(parseCallback(`v1:manage:auction:${token}`)).toEqual({
      kind: "enable-auction",
      token,
    });
    expect(parseCallback("v1:manage:auction:short")).toEqual({
      kind: "malformed",
    });
  });

  it("parses meetup editing and confirmed state actions within the byte budget", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const callbacks = [
      `v1:manage:open:${token}`,
      `v1:manage:field:${token}:description`,
      `v1:manage:publication:${token}`,
      `v1:manage:finish:${token}`,
      `v1:manage:republish:${token}`,
      `v1:manage:unpublish:${token}`,
      `v1:manage:confirm-unpublish:${token}`,
      `v1:manage:cancel:${token}`,
      `v1:manage:confirm-cancel:${token}`,
      `v1:manage:hold:${token}`,
      `v1:manage:confirm-hold:${token}`,
    ];

    for (const callback of callbacks) {
      expect(Buffer.byteLength(callback, "utf8")).toBeLessThanOrEqual(64);
    }

    expect(parseCallback(callbacks[0])).toEqual({ kind: "manage-open", token });
    // Кнопки прежних релизов открывают «Управление» (PER-910).
    expect(parseCallback(`v1:manage:edit:${token}`)).toEqual({
      kind: "manage-open",
      token,
    });
    expect(parseCallback(callbacks[1])).toEqual({
      kind: "manage-field",
      token,
      field: "description",
    });
    // «Редактировать» — свой подэкран (PER-937).
    expect(parseCallback(`v1:manage:fields:${token}`)).toEqual({
      kind: "manage-edit",
      token,
    });
    expect(parseCallback(callbacks[2])).toEqual({
      kind: "manage-publication",
      token,
    });
    expect(parseCallback(`v1:manage:status:${token}`)).toEqual({
      kind: "manage-open",
      token,
    });
    expect(parseCallback(callbacks[3])).toEqual({
      kind: "manage-finish",
      token,
    });
    expect(parseCallback(callbacks[4])).toEqual({
      kind: "manage-publish",
      token,
      origin: "publication",
    });
    expect(parseCallback(callbacks[5])).toEqual({
      kind: "manage-unpublish",
      token,
    });
    expect(parseCallback(callbacks[6])).toEqual({
      kind: "manage-confirm-unpublish",
      token,
    });
    expect(parseCallback(callbacks[7])).toEqual({
      kind: "manage-cancel",
      token,
    });
    expect(parseCallback(callbacks[8])).toEqual({
      kind: "manage-confirm-cancel",
      token,
    });
    expect(parseCallback(callbacks[9])).toEqual({
      kind: "manage-hold",
      token,
    });
    expect(parseCallback(callbacks[10])).toEqual({
      kind: "manage-confirm-hold",
      token,
    });
  });

  // «Да» несёт версию сходки, которую человек видел (PER-472): самая длинная
  // строка — `confirm-unschedule` с девятью цифрами, она в пределе 64 байт.
  it("parses the version of a state confirmation within the byte budget", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    for (const action of [
      "unpublish",
      "cancel",
      "hold",
      "unschedule",
    ] as const) {
      const callback = `v1:manage:confirm-${action}:${token}:999999999`;
      expect(Buffer.byteLength(callback, "utf8")).toBeLessThanOrEqual(64);
      expect(parseCallback(callback)).toEqual({
        kind: `manage-confirm-${action}`,
        token,
        version: 999999999,
      });
    }
    for (const version of ["0", "01", "x", "1234567890"]) {
      expect(
        parseCallback(`v1:manage:confirm-cancel:${token}:${version}`),
      ).toEqual({ kind: "malformed" });
    }
    expect(parseCallback(`v1:manage:confirm-cancel:${token}:1:2`)).toEqual({
      kind: "malformed",
    });
  });

  it("parses deferred publication actions within the byte budget", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    // Кнопка черновика несёт источник: «Отмена» под вопросом вернёт на него.
    for (const [callback, origin] of [
      [`v1:manage:publish-later:${token}`, "publication"],
      [`v1:manage:publish-later:${token}:d`, "draft"],
    ] as const) {
      expect(Buffer.byteLength(callback, "utf8")).toBeLessThanOrEqual(64);
      expect(parseCallback(callback)).toEqual({
        kind: "manage-publish-later",
        token,
        origin,
      });
    }
    expect(parseCallback(`v1:manage:publish-later:${token}:s`)).toEqual({
      kind: "malformed",
    });
    const expected = {
      [`v1:manage:unschedule:${token}`]: "manage-unschedule",
      [`v1:manage:confirm-unschedule:${token}`]: "manage-confirm-unschedule",
    };

    for (const [callback, kind] of Object.entries(expected)) {
      expect(Buffer.byteLength(callback, "utf8")).toBeLessThanOrEqual(64);
      expect(parseCallback(callback)).toEqual({ kind, token });
    }
    expect(parseCallback(`v1:manage:unschedule:${token}:1`)).toEqual({
      kind: "malformed",
    });
  });

  it("parses material actions within the callback byte budget", () => {
    const meetup = "AZLzpLXGfY6fChssPU5fYA";
    const material = "AZnA3gAAAAAAAABfP4Lqmw";
    const cases = [
      [`v1:mm:list:${meetup}`, "manage-materials"],
      [`v1:mm:ord:${meetup}`, "manage-material-order"],
      [`v1:mm:ord:${meetup}:3`, "manage-material-order"],
      [`v1:mm:add:${meetup}`, "begin-attach-material"],
      [`v1:mm:e:${meetup}`, "material-edge"],
      [`v1:mm:ca:${meetup}:${material}:999999999`, "confirm-attach-material"],
      [`v1:mm:ac:${meetup}:${material}:999999999`, "material-album-confirm"],
      [`v1:mm:rm:${meetup}:${material}`, "remove-material"],
      [`v1:mm:cr:${meetup}:${material}:999999999`, "confirm-remove-material"],
      [`v1:mm:file:${meetup}:${material}`, "open-material-file"],
      [`v1:mm:u:${meetup}:${material}:999999999`, "move-material"],
      [`v1:mm:d:${meetup}:${material}:999999999`, "move-material"],
      [`v1:mm:list:${meetup}:3`, "manage-materials"],
    ] as const;
    for (const [data, kind] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toMatchObject({ kind, origin: "card" });
      // Тот же набор с черновика (PER-913): домен `md` длину не меняет —
      // у подтверждения и перестановки ровно 64 байта в обоих доменах.
      const draft = data.replace("v1:mm:", "v1:md:");
      expect(Buffer.byteLength(draft)).toBeLessThanOrEqual(64);
      expect(parseCallback(draft)).toMatchObject({ kind, origin: "draft" });
    }
  });

  // Организаторы сходки (PER-749): токен сходки и токен человека — 54 байта у
  // самой длинной кнопки, с меткой следа из вести — 37.
  it("parses meetup organizer actions within the callback byte budget", () => {
    const meetup = "AZLzpLXGfY6fChssPU5fYA";
    const person = "AZnA3gAAAAAAAABfP4Lqmw";
    const cases = [
      [`v1:mo:l:${meetup}`, { kind: "meetup-organizers", token: meetup }],
      [`v1:mo:a:${meetup}`, { kind: "ask-appoint-organizer", token: meetup }],
      [
        `v1:mo:ay:${meetup}:${person}`,
        { kind: "confirm-appoint-organizer", token: meetup, person },
      ],
      [
        `v1:mo:dq:${meetup}:${person}`,
        { kind: "ask-dismiss-organizer", token: meetup, person },
      ],
      [
        `v1:mo:dy:${meetup}:${person}`,
        { kind: "dismiss-organizer", token: meetup, person },
      ],
      [`v1:mo:lq:${meetup}`, { kind: "ask-leave-organizers", token: meetup }],
      [`v1:mo:ly:${meetup}`, { kind: "leave-organizers", token: meetup }],
      [
        `v1:t:mo:lq:${meetup}`,
        { kind: "ask-leave-organizers", token: meetup, trace: true },
      ],
      [
        `v1:q:og:${meetup}:42`,
        {
          kind: "question",
          step: { kind: "organizer", token: meetup },
          askedBy: 42,
        },
      ],
    ] as const;
    for (const [data, action] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
    for (const data of [
      `v1:mo:l:${meetup}:${person}`,
      `v1:mo:ay:${meetup}`,
      `v1:mo:x:${meetup}`,
      "v1:mo:l:not-a-token",
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  it("carries the shown meetup version in material confirmations", () => {
    const meetup = "AZLzpLXGfY6fChssPU5fYA";
    const material = "AZnA3gAAAAAAAABfP4Lqmw";
    expect(parseCallback(`v1:mm:ca:${meetup}:${material}:12`)).toEqual({
      kind: "confirm-attach-material",
      token: meetup,
      materialToken: material,
      origin: "card",
      version: 12,
    });
    expect(parseCallback(`v1:md:ca:${meetup}:${material}:12`)).toEqual({
      kind: "confirm-attach-material",
      token: meetup,
      materialToken: material,
      origin: "draft",
      version: 12,
    });
    expect(parseCallback(`v1:mm:cr:${meetup}:${material}:3`)).toMatchObject({
      kind: "confirm-remove-material",
      version: 3,
    });
    // Кнопка прошлого релиза разбирается без версии, а не с нулевой: команду по
    // ней экран не отправляет.
    expect(parseCallback(`v1:mm:confirm-add:${meetup}:${material}`)).toEqual({
      kind: "confirm-attach-material",
      token: meetup,
      materialToken: material,
      origin: "card",
    });
    expect(parseCallback(`v1:mm:confirm-rm:${meetup}:${material}`)).toEqual({
      kind: "confirm-remove-material",
      token: meetup,
      materialToken: material,
      origin: "card",
    });
    for (const data of [
      `v1:mm:ca:${meetup}:${material}`,
      `v1:mm:ca:${meetup}:${material}:0`,
      `v1:mm:cr:${meetup}:${material}:07`,
      `v1:mm:cr:${meetup}:${material}:x`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  it("parses a material list page", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    expect(parseCallback(`v1:mm:list:${token}:3`)).toEqual({
      kind: "manage-materials",
      token,
      origin: "card",
      page: 3,
    });
    expect(parseCallback(`v1:md:list:${token}:3`)).toEqual({
      kind: "manage-materials",
      token,
      origin: "draft",
      page: 3,
    });
  });

  it("parses the material order screen and removal page", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const material = "AZnA3gAAAAAAAABfP4Lqmw";
    expect(parseCallback(`v1:mm:ord:${token}`)).toEqual({
      kind: "manage-material-order",
      token,
      origin: "card",
    });
    expect(parseCallback(`v1:md:ord:${token}:3`)).toEqual({
      kind: "manage-material-order",
      token,
      origin: "draft",
      page: 3,
    });
    expect(parseCallback(`v1:mm:ord:${token}:x`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:mm:rm:${token}:${material}:2`)).toEqual({
      kind: "remove-material",
      token,
      origin: "card",
      materialToken: material,
      page: 2,
    });
    expect(parseCallback(`v1:mm:rm:${token}:${material}:x`)).toEqual({
      kind: "malformed",
    });
  });

  it("parses community administration actions within the byte budget", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    expect(parseCallback("v1:community:list")).toEqual({ kind: "community" });
    expect(parseCallback("v1:community:allow")).toEqual({
      kind: "ask-allowed-username",
    });
    // Допуск из состава ушёл в «Заявки» (PER-547): прежняя кнопка устарела.
    expect(parseCallback(`v1:community:admit:${token}`)).toEqual({
      kind: "outdated",
    });
    // Кнопка прошлого релиза закрывала доступ сразу; теперь она спрашивает.
    expect(parseCallback(`v1:community:block:${token}`)).toEqual({
      kind: "ask-block-member",
      token,
      place: { filter: "members", page: 0 },
    });
    expect(parseCallback("v1:community:remove:alice_1")).toEqual({
      kind: "remove-allowed-username",
      username: "alice_1",
      page: 0,
    });
  });

  it("parses the community list, the member card and its actions", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const next = "AZKbflwdej-OSy1snwobPA";
    const members = { filter: "members", page: 0 };
    const cases: readonly (readonly [string, unknown])[] = [
      ["v1:cm:l:m0", { kind: "community", place: members }],
      [
        "v1:cm:l:g12",
        { kind: "community", place: { filter: "guests", page: 12 } },
      ],
      [
        "v1:cm:l:o9999",
        { kind: "community", place: { filter: "moderators", page: 9999 } },
      ],
      [
        `v1:cm:v:${token}:g3`,
        {
          kind: "community-member",
          token,
          place: { filter: "guests", page: 3 },
        },
      ],
      [
        `v1:cm:mg:${token}:m9999`,
        {
          kind: "grant-record",
          right: "admit-bidders",
          token,
          place: { filter: "members", page: 9999 },
        },
      ],
      [
        `v1:cm:mv:${token}:o1`,
        {
          kind: "revoke-record",
          right: "admit-bidders",
          token,
          place: { filter: "moderators", page: 1 },
        },
      ],
      [
        `v1:cm:ag:${token}:m2`,
        {
          kind: "grant-record",
          right: "run-auctions",
          token,
          place: { filter: "members", page: 2 },
        },
      ],
      [
        `v1:cm:av:${token}:o0`,
        {
          kind: "revoke-record",
          right: "run-auctions",
          token,
          place: { filter: "moderators", page: 0 },
        },
      ],
      [
        `v1:cm:bq:${token}:g0`,
        {
          kind: "ask-block-member",
          token,
          place: { filter: "guests", page: 0 },
        },
      ],
      [
        `v1:cm:dq:${token}:m0`,
        {
          kind: "ask-demote-member",
          token,
          place: { filter: "members", page: 0 },
        },
      ],
      [
        `v1:cm:dy:${token}:o2`,
        {
          kind: "demote-member",
          token,
          place: { filter: "moderators", page: 2 },
        },
      ],
      [
        `v1:cm:by:${token}:o9999`,
        {
          kind: "block-member",
          token,
          place: { filter: "moderators", page: 9999 },
        },
      ],
      ["v1:cm:u", { kind: "community-usernames", page: 0 }],
      ["v1:cm:u:3", { kind: "community-usernames", page: 3 }],
      // Кнопки прежних подэкранов (до PER-547) ведут на новые места: очередь —
      // в «Заявки», допущенные и кандидаты — в участников, модераторы — в свой
      // фильтр; допуск из очереди состава устарел.
      ["v1:cm:p", { kind: "application-card", queue: "community" }],
      [`v1:cm:p:${next}`, { kind: "application-card", queue: "community" }],
      ["v1:cm:a", { kind: "community", place: members }],
      [
        "v1:cm:a:12",
        { kind: "community", place: { filter: "members", page: 12 } },
      ],
      ["v1:cm:mc:3", { kind: "community", place: members }],
      [
        "v1:cm:m",
        { kind: "community", place: { filter: "moderators", page: 0 } },
      ],
      [`v1:cm:ad:${token}`, { kind: "outdated" }],
      [`v1:cm:ad:${token}:${next}`, { kind: "outdated" }],
      [
        `v1:cm:mg:${token}:3`,
        { kind: "grant-record", right: "admit-bidders", token, place: members },
      ],
      [
        `v1:cm:mv:${token}`,
        {
          kind: "revoke-record",
          right: "admit-bidders",
          token,
          place: { filter: "moderators", page: 0 },
        },
      ],
      [
        `v1:cm:bq:${token}:p`,
        { kind: "ask-block-member", token, place: members },
      ],
      [
        `v1:cm:bq:${token}:p${next}`,
        { kind: "ask-block-member", token, place: members },
      ],
      [
        `v1:cm:by:${token}:a9999`,
        {
          kind: "block-member",
          token,
          place: { filter: "members", page: 9999 },
        },
      ],
      [
        "v1:cm:r",
        { kind: "refused-applications", queue: "community", page: 0 },
      ],
      ["v1:sc:l", { kind: "source-channels", page: 0 }],
      ["v1:sc:l:4", { kind: "source-channels", page: 4 }],
      ["v1:sc:a", { kind: "ask-source-channel" }],
      [
        "v1:cm:r:2",
        { kind: "refused-applications", queue: "community", page: 2 },
      ],
      [
        `v1:cm:rq:${token}:2`,
        { kind: "ask-reconsider", queue: "community", token, page: 2 },
      ],
      [
        `v1:cm:ry:${token}:9999`,
        { kind: "reconsider", queue: "community", token, page: 9999 },
      ],
      ["v1:aq:r", { kind: "refused-applications", queue: "auction", page: 0 }],
      [
        `v1:aq:rq:${token}:2`,
        { kind: "ask-reconsider", queue: "auction", token, page: 2 },
      ],
      [
        `v1:aq:ry:${token}:9999`,
        { kind: "reconsider", queue: "auction", token, page: 9999 },
      ],
      [
        `v1:cm:rm:9999:${"a".repeat(32)}`,
        {
          kind: "remove-allowed-username",
          username: "a".repeat(32),
          page: 9999,
        },
      ],
    ];
    for (const [data, action] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
  });

  it("rejects community callbacks with a broken token, page or shape", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    for (const data of [
      "v1:cm",
      "v1:cm:x",
      "v1:cm:p:short",
      `v1:cm:p:${token}:extra`,
      "v1:cm:a:",
      "v1:cm:a:1e2",
      "v1:cm:a:-1",
      "v1:cm:u:12345",
      "v1:cm:l",
      "v1:cm:l:x0",
      "v1:cm:l:m",
      "v1:cm:l:m12345",
      "v1:cm:l:m0:extra",
      `v1:cm:v:${token}`,
      `v1:cm:v:short:m0`,
      `v1:cm:v:${token}:z0`,
      `v1:cm:mg:${token}`,
      `v1:cm:mv:${token}:x`,
      "v1:cm:m:0",
      "v1:cm:mc:x",
      "v1:cm:ad",
      `v1:cm:ad:${token}:short`,
      `v1:cm:bq:${token}`,
      `v1:cm:bq:${token}:x`,
      `v1:cm:bq:${token}:pshort`,
      `v1:cm:by:${token}:a`,
      `v1:cm:dq:${token}`,
      `v1:cm:dq:${token}:x`,
      `v1:cm:dy:${token}:z0`,
      "v1:cm:rm:0",
      "v1:cm:rm:x:alice",
      "v1:cm:rm:0:al-ice",
      `v1:cm:ad:${token}:${token}:extra`,
      `v1:cm:r:${token}`,
      `v1:cm:rq:${token}`,
      `v1:cm:rq:short:0`,
      `v1:cm:ry:${token}:x`,
      `v1:cm:ry:${token}:0:extra`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  it("parses the application card cursor of every card action", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const cursor = {
      token,
      createdAtMs: Date.parse("2026-10-02T11:05:00.123Z"),
    };
    const data = cardCursorData(cursor);
    // Очередь называет домен: `cm` — сообщество, `aq` — аукцион.
    const cases = (["community", "auction"] as const).flatMap((queue) => {
      const domain = queue === "community" ? "v1:cm" : "v1:aq";
      return [
        [`${domain}:q`, { kind: "application-card", queue }],
        [
          `${domain}:q:${data}`,
          { kind: "application-card", queue, cursor, from: "after" },
        ],
        [
          `${domain}:qc:${data}`,
          { kind: "application-card", queue, cursor, from: "at" },
        ],
        [`${domain}:qa:${data}`, { kind: "admit-application", queue, cursor }],
        [
          `${domain}:qd:${data}`,
          { kind: "ask-decline-application", queue, cursor },
        ],
        [
          `${domain}:qy:${data}`,
          { kind: "decline-application", queue, cursor },
        ],
      ] as const;
    });
    for (const [raw, action] of cases) {
      // С префиксом трассировки данные длиннее на два байта.
      expect(Buffer.byteLength(traceCallback(raw))).toBeLessThanOrEqual(64);
      expect(parseCallback(raw)).toEqual(action);
    }
  });

  it("rejects application card callbacks with a broken cursor", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    for (const data of [
      "v1:cm:qc",
      "v1:aq:qc",
      `v1:aq:ad:${token}`,
      "v1:aq:m",
      `v1:cm:q:${token}`,
      `v1:cm:qa:${token}`,
      `v1:cm:qa:short:mfz0`,
      `v1:cm:qd:${token}:MFZ0`,
      `v1:cm:qy:${token}:-1`,
      `v1:cm:qy:${token}:${"z".repeat(11)}`,
      `v1:cm:qa:${token}:mfz0:extra`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });
});

describe("past meetup date callbacks", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";

  it("carries the confirmed date back in the typed form, within the byte budget", () => {
    const data = `v1:manage:past:${token}:e:210920261930`;
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    expect(parseCallback(data)).toEqual({
      kind: "manage-confirm-past-schedule",
      token,
      editing: true,
      value: "21.09.2026 19:30",
    });
    expect(parseCallback(`v1:manage:past:${token}:c:210920261930`)).toEqual({
      kind: "manage-confirm-past-schedule",
      token,
      editing: false,
      value: "21.09.2026 19:30",
    });
  });

  it("parses the retry within the form mode it came from", () => {
    expect(parseCallback(`v1:manage:past-retry:${token}:c`)).toEqual({
      kind: "manage-retry-past-schedule",
      token,
      editing: false,
    });
  });

  it("refuses a mangled date or mode", () => {
    for (const data of [
      `v1:manage:past:${token}:e:2109202619`,
      `v1:manage:past:${token}:x:210920261930`,
      `v1:manage:past:${token}:e:21.09.2026`,
      `v1:manage:past-retry:${token}:x`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });
});

describe("notification callbacks", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";

  it("parses the global settings frame and its toggles", () => {
    expect(parseCallback("v1:notify:global")).toEqual({
      kind: "notify-global",
    });
    expect(parseCallback("v1:notify:gset:announcement:1")).toEqual({
      kind: "notify-set-global",
      category: "announcement",
      enabled: true,
    });
    expect(parseCallback("v1:notify:gset:published:0")).toEqual({
      kind: "notify-set-global",
      category: "published",
      enabled: false,
    });
    expect(parseCallback("v1:notify:gset:access-community:1")).toEqual({
      kind: "notify-set-global",
      category: "access-community",
      enabled: true,
    });
    expect(parseCallback("v1:notify:gset:access-auction:0")).toEqual({
      kind: "notify-set-global",
      category: "access-auction",
      enabled: false,
    });
  });

  it("parses disabling a category from a notification", () => {
    expect(parseCallback("v1:notify:off:published")).toEqual({
      kind: "notify-disable-global",
      category: "published",
    });
    expect(parseCallback("v1:notify:off:reminder")).toEqual({
      kind: "notify-disable-global",
      category: "reminder",
    });
    expect(parseCallback("v1:notify:off:announcement")).toEqual({
      kind: "notify-disable-global",
      category: "announcement",
    });
    expect(parseCallback("v1:notify:off:access-community")).toEqual({
      kind: "notify-disable-global",
      category: "access-community",
    });
    expect(parseCallback("v1:notify:off:access-auction")).toEqual({
      kind: "notify-disable-global",
      category: "access-auction",
    });
    // Прежняя общая категория контрактом больше не существует: кнопка из
    // старого сообщения не выключает ни одну очередь вслепую.
    expect(parseCallback("v1:notify:off:access")).toEqual({
      kind: "malformed",
    });
    expect(parseCallback("v1:notify:off:unknown")).toEqual({
      kind: "malformed",
    });
    expect(parseCallback("v1:notify:off:published:0")).toEqual({
      kind: "malformed",
    });
  });

  it("parses disabling a category of one meetup from a notification", () => {
    expect(parseCallback(`v1:notify:moff:${token}:changes`)).toEqual({
      kind: "notify-disable-meetup",
      token,
      category: "changes",
    });
    expect(parseCallback(`v1:notify:moff:${token}:material`)).toEqual({
      kind: "notify-disable-meetup",
      token,
      category: "material",
    });
    expect(parseCallback(`v1:notify:moff:${token}:organizer`)).toEqual({
      kind: "notify-disable-meetup",
      token,
      category: "organizer",
    });
    // Категорий, о которых уведомления по сходке не приходит, кнопка не несёт.
    for (const category of [
      "reminder",
      "announcement",
      "published",
      "access-community",
      "access-auction",
    ]) {
      expect(parseCallback(`v1:notify:moff:${token}:${category}`)).toEqual({
        kind: "malformed",
      });
    }
    expect(parseCallback(`v1:notify:moff:${token}:changes:0`)).toEqual({
      kind: "malformed",
    });
  });

  it("parses meetup notification actions matching the brief", () => {
    expect(parseCallback(`v1:notify:settings:${token}`)).toEqual({
      kind: "notify-settings",
      token,
    });
    expect(parseCallback(`v1:notify:set:${token}:changes:1`)).toEqual({
      kind: "notify-set-meetup",
      token,
      category: "changes",
      enabled: true,
    });
    expect(parseCallback(`v1:notify:sub:${token}:0`)).toEqual({
      kind: "notify-subscription",
      token,
      subscribed: false,
    });
  });

  // Категория, настраиваемая только глобально, у сходки не разбирается вовсе:
  // до `INVALID_ARGUMENT` от Notifications такая кнопка не доезжает.
  it("refuses a global-only category in the meetup scope", () => {
    expect(parseCallback(`v1:notify:set:${token}:published:1`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:notify:set:${token}:announcement:1`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:notify:set:${token}:access:1`)).toEqual({
      kind: "malformed",
    });
  });

  it("refuses malformed notification callbacks", () => {
    expect(parseCallback(`v1:notify:set:${token}:changes:2`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback("v1:notify:set:not-a-token:changes:1")).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:notify:sub:${token}:yes`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback("v1:notify:gset:unknown:1")).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:notify:unknown:${token}`)).toEqual({
      kind: "malformed",
    });
  });

  // Проверяется самая длинная комбинация, а не литерал из брифа: лимит ломает
  // та категория, которой в таблице примеров нет.
  it("keeps every notification callback within the Telegram byte budget", () => {
    const categories = [
      "published",
      "changes",
      "material",
      "reminder",
      "organizer",
      "announcement",
    ];
    const callbacks = [
      "v1:notify:global",
      `v1:notify:settings:${token}`,
      `v1:notify:sub:${token}:1`,
      ...categories.map((category) => `v1:notify:gset:${category}:1`),
      ...categories.map((category) => `v1:notify:off:${category}`),
      ...["changes", "material", "reminder", "organizer"].map(
        (category) => `v1:notify:set:${token}:${category}:1`,
      ),
      ...["changes", "material", "organizer"].map(
        (category) => `v1:notify:moff:${token}:${category}`,
      ),
    ];
    for (const data of callbacks) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data).kind).not.toBe("malformed");
    }
  });

  it("parses the broadcast entries, confirmations and cancel within the byte budget", () => {
    const meetup = "AZLzpLXGfY6fChssPU5fYA";
    const broadcast = "AZjypHwefTqbIU-OEqs0zg";
    const cases = [
      [`v1:bc:m:${meetup}`, { kind: "begin-meetup-broadcast", token: meetup }],
      ["v1:bc:c", { kind: "begin-community-broadcast" }],
      [
        `v1:bc:ms:${meetup}:${broadcast}`,
        {
          kind: "confirm-meetup-broadcast",
          token: meetup,
          broadcastToken: broadcast,
        },
      ],
      [
        `v1:bc:cs:${broadcast}`,
        { kind: "confirm-community-broadcast", broadcastToken: broadcast },
      ],
      ["v1:bc:no", { kind: "cancel-broadcast" }],
    ] as const;
    for (const [data, expected] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(expected);
    }
  });

  it("carries the step of a question in its cancel button and reads it back", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const steps: readonly (readonly [string, QuestionStep])[] = [
      [
        `v1:q:fe:${token}:description`,
        { kind: "field", mode: "edit", token, field: "description" },
      ],
      [
        `v1:q:fc:${token}:title`,
        { kind: "field", mode: "create", token, field: "title" },
      ],
      // Вопрос показал копируемый исходник описания (PER-935): признак едет в
      // кнопке вопроса и переживает рестарт процесса.
      [
        `v1:q:fc:${token}:description:s`,
        {
          kind: "field",
          mode: "create",
          token,
          field: "description",
          source: "shown",
        },
      ],
      // Вопрос «Ввести время» (PER-907): день занимает место имени поля — поле
      // у него одно, `schedule`.
      [
        `v1:q:fc:${token}:03102026`,
        {
          kind: "field",
          mode: "create",
          token,
          field: "schedule",
          day: "03102026",
        },
      ],
      [
        `v1:q:fe:${token}:03102026`,
        {
          kind: "field",
          mode: "edit",
          token,
          field: "schedule",
          day: "03102026",
        },
      ],
      [
        `v1:q:pm:${token}`,
        { kind: "publish-moment", token, origin: "publication" },
      ],
      [`v1:q:pd:${token}`, { kind: "publish-moment", token, origin: "draft" }],
      [
        `v1:q:ms:${token}:999999999`,
        { kind: "material-source", token, version: 999999999, origin: "card" },
      ],
      [
        `v1:q:ms:${token}:999999999:d`,
        { kind: "material-source", token, version: 999999999, origin: "draft" },
      ],
      [`v1:q:mt:${token}`, { kind: "material-title", token, origin: "card" }],
      [
        `v1:q:mt:${token}:d`,
        { kind: "material-title", token, origin: "draft" },
      ],
      [`v1:q:bm:${token}`, { kind: "broadcast", token }],
      ["v1:q:bc", { kind: "broadcast" }],
      ["v1:q:nick", { kind: "username" }],
      ["v1:q:cc", { kind: "channel-code" }],
      ["v1:q:cl", { kind: "channel-label" }],
    ];
    // Самый длинный Telegram id — 16 цифр: id укладывается в 52 бита.
    const askedBy = 9007199254740991;
    for (const [data, step] of steps) {
      const asked = `${data}:${askedBy}`;
      expect(questionData(step, askedBy)).toBe(asked);
      expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
      expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
      // Кнопка прошлого релиза id не несёт: шаг читается, а спрашиваемого нет.
      expect(parseCallback(data)).toEqual({ kind: "question", step });
    }
  });

  it("does not take a material version of the previous release for the asked id", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    expect(parseCallback(`v1:q:ms:${token}:3`)).toEqual({
      kind: "question",
      step: { kind: "material-source", token, version: 3, origin: "card" },
    });
    expect(parseCallback(`v1:q:ms:${token}:3:42`)).toEqual({
      kind: "question",
      step: { kind: "material-source", token, version: 3, origin: "card" },
      askedBy: 42,
    });
    // Вопрос с черновика помечен хвостом `d` (PER-913).
    expect(parseCallback(`v1:q:ms:${token}:3:d:42`)).toEqual({
      kind: "question",
      step: { kind: "material-source", token, version: 3, origin: "draft" },
      askedBy: 42,
    });
    expect(parseCallback(`v1:q:fe:${token}:venue:0`)).toEqual({
      kind: "question",
      step: { kind: "field", mode: "edit", token, field: "venue" },
      askedBy: 0,
    });
    expect(parseCallback(`v1:q:fe:${token}:venue:01`)).toEqual({
      kind: "malformed",
    });
  });

  it("carries the shown-source marker of a field question in its button", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    const step: QuestionStep = {
      kind: "field",
      mode: "create",
      token,
      field: "description",
      source: "shown",
    };
    const asked = questionData(step, 42);
    expect(asked).toBe(`v1:q:fc:${token}:description:s:42`);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({
      kind: "question",
      step,
      askedBy: 42,
    });
    // Другой маркер и маркер у вопроса «Ввести время» не разбираются.
    for (const bad of [
      `v1:q:fc:${token}:description:q`,
      `v1:q:fc:${token}:03102026:s`,
    ]) {
      expect(parseCallback(bad)).toEqual({ kind: "malformed" });
    }
  });

  it("parses the date presets: the day list, a chosen day and a chosen moment", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    expect(parseCallback(`v1:manage:when:${token}:c`)).toEqual({
      kind: "manage-pick-day",
      token,
      mode: "c",
    });
    expect(parseCallback(`v1:manage:when:${token}:e:03102026`)).toEqual({
      kind: "manage-pick-day",
      token,
      mode: "e",
      picked: { digits: "03102026", day: { year: 2026, month: 10, day: 3 } },
    });
    // Момент публикации выбирается теми же кнопками в режимах `p` и `d`.
    for (const mode of ["c", "e", "p", "d"] as const) {
      const moment = `v1:manage:when:${token}:${mode}:031020261930`;
      expect(Buffer.byteLength(moment)).toBeLessThanOrEqual(64);
      expect(parseCallback(moment)).toEqual({
        kind: "manage-pick-schedule",
        token,
        mode,
        value: "03.10.2026 19:30",
      });
    }
  });

  it("asks for another date by text and cancels back to the screen the date was opened from", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    expect(parseCallback(`v1:manage:when:${token}:d:t`)).toEqual({
      kind: "manage-type-schedule",
      token,
      mode: "d",
    });
    expect(parseCallback(`v1:manage:when:${token}:c:x`)).toEqual({
      kind: "manage-draft",
      token,
    });
    expect(parseCallback(`v1:manage:when:${token}:d:x`)).toEqual({
      kind: "manage-draft",
      token,
    });
    expect(parseCallback(`v1:manage:when:${token}:e:x`)).toEqual({
      kind: "manage-open",
      token,
    });
    expect(parseCallback(`v1:manage:when:${token}:p:x`)).toEqual({
      kind: "manage-publication",
      token,
    });
  });

  it("rejects a date preset with a broken mode, day or length", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    for (const data of [
      `v1:manage:when:${token}`,
      `v1:manage:when:${token}:x`,
      `v1:manage:when:${token}:q:t`,
      `v1:manage:when:${token}:c:y`,
      `v1:manage:when:${token}:c:31022026`,
      `v1:manage:when:${token}:c:0310202`,
      `v1:manage:when:${token}:c:0310202619`,
      `v1:manage:when:${token}:c:3102202619300`,
      `v1:manage:when:${token}:c:03102026:1930`,
      "v1:manage:when:short:c:03102026",
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  it("parses the draft screen and its field buttons", () => {
    const token = "AZLzpLXGfY6fChssPU5fYA";
    expect(parseCallback(`v1:manage:draft:${token}`)).toEqual({
      kind: "manage-draft",
      token,
    });
    expect(parseCallback(`v1:manage:draft:${token}:description`)).toEqual({
      kind: "manage-draft",
      token,
      field: "description",
    });
    expect(
      Buffer.byteLength(`v1:manage:draft:${token}:description`),
    ).toBeLessThanOrEqual(64);
    expect(parseCallback(`v1:manage:draft:${token}:unknown`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback("v1:manage:draft:short")).toEqual({
      kind: "malformed",
    });
  });

  it("rejects a question step with a broken token, field or shape", () => {
    for (const data of [
      "v1:q",
      "v1:q:fe",
      "v1:q:fe:short:venue",
      "v1:q:fe:AZLzpLXGfY6fChssPU5fYA:unknown",
      "v1:q:fx:AZLzpLXGfY6fChssPU5fYA:venue",
      "v1:q:ms:AZLzpLXGfY6fChssPU5fYA",
      "v1:q:ms:AZLzpLXGfY6fChssPU5fYA:x",
      "v1:q:ms:AZLzpLXGfY6fChssPU5fYA:3:x",
      "v1:q:mt:AZLzpLXGfY6fChssPU5fYA:x",
      "v1:q:pm:AZLzpLXGfY6fChssPU5fYA:extra",
      "v1:q:bc:AZLzpLXGfY6fChssPU5fYA",
      "v1:q:nick:extra",
      "v1:q:cc:extra",
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  it("rejects broadcast callbacks with a broken token or shape", () => {
    for (const data of [
      "v1:bc:m:short",
      "v1:bc:ms:AZLzpLXGfY6fChssPU5fYA",
      "v1:bc:ms:AZLzpLXGfY6fChssPU5fYA:short",
      "v1:bc:cs:AZLzpLXGfY6fChssPU5fYA:extra",
      "v1:bc:send",
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });
});

// Форма лота (PER-319): кнопки домена `lot` и шаги её вопросов.
describe("lot form callbacks", () => {
  // Худший случай длины: все символы токена занимают по байту, а цена — семь
  // цифр.
  const auction = "2u8Fx81oUEiwPctIYOjccw";
  const lot = "AZKbflwdej-OSy1snwobPA";
  // Ключ создания лота — первые двенадцать символов токена.
  const key = "AZKbflwdej-O";

  it("parses the entries into the form and the rows of its screen within the byte budget", () => {
    const cases = [
      [lotNewData(auction), { kind: "lot-new", auction }],
      [lotFormData(lot), { kind: "lot-form", lot }],
      [lotPreviewData(lot), { kind: "lot-view", lot }],
      [lotAskData(lot, "title"), { kind: "lot-ask", lot, field: "title" }],
      [
        lotAskData(lot, "description"),
        { kind: "lot-ask", lot, field: "description" },
      ],
      [lotAskData(lot, "price"), { kind: "lot-ask", lot, field: "price" }],
      // Цепочка нового лота (PER-618): «Ввести заново», способ шага и
      // «Пропустить» фото несут её признак.
      [
        lotAskData(lot, "price", true),
        { kind: "lot-ask", lot, field: "price", chain: true },
      ],
      [
        lotAskData(lot, "image", true),
        { kind: "lot-ask", lot, field: "image", chain: true },
      ],
      [
        lotStepModeData(lot, maxLotRubles, "tiered", true),
        {
          kind: "lot-step-mode",
          lot,
          price: maxLotRubles,
          mode: "tiered",
          chain: true,
        },
      ],
      [
        lotStepModeData(lot, 1, "single"),
        { kind: "lot-step-mode", lot, price: 1, mode: "single" },
      ],
      [lotSkipData(lot), { kind: "lot-skip", lot }],
      [lotPhotosData(lot), { kind: "lot-photos", lot }],
      // Прежняя «Убрать фото» под вопросом (PER-715) открывает экран фото.
      [`v1:lot:rm:${lot}`, { kind: "lot-photos", lot, fromQuestion: true }],
      [lotPhotoRemoveData(lot, 1), { kind: "lot-photo-remove", lot, index: 1 }],
      [
        lotPhotoRemoveData(lot, 10),
        { kind: "lot-photo-remove", lot, index: 10 },
      ],
      [
        lotPhotoRemoveConfirmData(lot, "0zz9a"),
        { kind: "lot-photo-remove-confirm", lot, print: "0zz9a" },
      ],
    ] as const;
    for (const [data, expected] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(expected);
    }
  });

  it("carries the step of every lot question in its cancel button and reads it back", () => {
    const steps: readonly (readonly [string, QuestionStep])[] = [
      [`v1:q:ln:${auction}:${key}`, { kind: "lot-new", auction, key }],
      [`v1:q:lt:${lot}`, { kind: "lot-text", lot, field: "title" }],
      [`v1:q:ld:${lot}`, { kind: "lot-text", lot, field: "description" }],
      [`v1:q:lp:${lot}`, { kind: "lot-price", lot }],
      // Наибольшая цена, которую принимает разбор ответа, помещается в кнопку.
      [
        `v1:q:ls:${lot}:${maxLotRubles}`,
        { kind: "lot-step", lot, price: maxLotRubles, mode: "single" },
      ],
      [`v1:q:ls:${lot}:1`, { kind: "lot-step", lot, price: 1, mode: "single" }],
      [`v1:q:ly:${lot}:1`, { kind: "lot-step", lot, price: 1, mode: "tiered" }],
      // Вопросы цепочки нового лота (PER-618).
      [`v1:q:cp:${lot}`, { kind: "lot-price", lot, chain: true }],
      [
        `v1:q:cs:${lot}:${maxLotRubles}`,
        {
          kind: "lot-step",
          lot,
          price: maxLotRubles,
          mode: "single",
          chain: true,
        },
      ],
      [
        `v1:q:cy:${lot}:1`,
        { kind: "lot-step", lot, price: 1, mode: "tiered", chain: true },
      ],
      [`v1:q:ci:${lot}`, { kind: "lot-image", lot, chain: true }],
    ];
    // Самый длинный Telegram id — 16 цифр; с ним шаг обязан уложиться в кнопку.
    const askedBy = 9007199254740991;
    for (const [data, step] of steps) {
      const asked = `${data}:${askedBy}`;
      expect(questionData(step, askedBy)).toBe(asked);
      expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
      expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
    }
  });

  it("reads the kept step button with the largest price back from its data", () => {
    const data = lotKeepStepData(lot, maxLotRubles);
    expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
    expect(parseCallback(data)).toEqual({
      kind: "lot-keep-step",
      lot,
      price: maxLotRubles,
    });
  });

  it("reads the copy, set and removal buttons of the lot form back within 64 bytes", () => {
    const cases: readonly (readonly [string, CallbackAction])[] = [
      [lotCopyData(lot), { kind: "lot-copy", lot }],
      [lotRemoveData(lot), { kind: "lot-remove", lot }],
      [lotRemoveConfirmData(lot), { kind: "lot-remove-confirm", lot }],
      [
        lotScopeData(lot, "description"),
        { kind: "lot-scope", lot, field: "description" },
      ],
      [
        lotSetRetryData(lot, "description"),
        { kind: "lot-set-retry", lot, field: "description" },
      ],
      [
        lotSetRetryData(lot, "image", "a1b2c"),
        { kind: "lot-set-retry", lot, field: "image", print: "a1b2c" },
      ],
      [
        lotAskData(lot, "description", "set"),
        { kind: "lot-ask", lot, field: "description", set: true },
      ],
      [
        lotAskData(lot, "title", "set"),
        { kind: "lot-ask", lot, field: "title", set: true },
      ],
      [
        lotStepModeData(lot, maxLotRubles, "tiered", "set"),
        {
          kind: "lot-step-mode",
          lot,
          price: maxLotRubles,
          mode: "tiered",
          set: true,
        },
      ],
      [
        lotKeepStepData(lot, maxLotRubles, true),
        { kind: "lot-keep-step", lot, price: maxLotRubles, set: true },
      ],
    ];
    for (const [data, expected] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(expected);
    }
    for (const broken of [
      `v1:lot:cp:${lot}:extra`,
      `v1:lot:sc:${lot}:step`,
      `v1:lot:sr:${lot}`,
      `v1:lot:sk:${lot}:700:c`,
      `v1:lot:ask:${lot}:title:s:s`,
    ]) {
      expect(parseCallback(broken)).toEqual({ kind: "malformed" });
    }
  });

  it("carries the step of the copy and whole-set questions in the cancel button within 64 bytes", () => {
    const steps: readonly (readonly [string, QuestionStep])[] = [
      [`v1:q:lc:${lot}`, { kind: "lot-copies", lot }],
      [`v1:q:st:${lot}`, { kind: "lot-text", lot, field: "title", set: true }],
      [
        `v1:q:sd:${lot}`,
        { kind: "lot-text", lot, field: "description", set: true },
      ],
      [`v1:q:sp:${lot}`, { kind: "lot-price", lot, set: true }],
      [`v1:q:si:${lot}`, { kind: "lot-image", lot, set: true }],
      [
        `v1:q:ss:${lot}:${maxLotRubles}`,
        {
          kind: "lot-step",
          lot,
          price: maxLotRubles,
          mode: "single",
          set: true,
        },
      ],
      [
        `v1:q:sy:${lot}:${maxLotRubles}`,
        {
          kind: "lot-step",
          lot,
          price: maxLotRubles,
          mode: "tiered",
          set: true,
        },
      ],
    ];
    const askedBy = 9007199254740991;
    for (const [data, step] of steps) {
      const asked = `${data}:${askedBy}`;
      expect(questionData(step, askedBy)).toBe(asked);
      expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
      expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
    }
  });

  it("rejects a lot callback with a broken token, field, price or shape", () => {
    for (const data of [
      "v1:lot",
      "v1:lot:new",
      "v1:lot:new:short",
      `v1:lot:new:${auction}:extra`,
      `v1:lot:form:${lot}:extra`,
      `v1:lot:view:${lot}:extra`,
      `v1:lot:ask:${lot}`,
      `v1:lot:ask:${lot}:step`,
      // Цепочки у названия и описания нет, а хвост — только `c`.
      `v1:lot:ask:${lot}:title:c`,
      `v1:lot:ask:${lot}:price:x`,
      `v1:lot:sm:${lot}:700:single:x`,
      `v1:lot:sm:${lot}:700:single:c:c`,
      `v1:lot:skip:${lot}:extra`,
      // «Оставить шаг» (PER-714): цена обязательна, цепочки нет.
      `v1:lot:sk:${lot}`,
      `v1:lot:sk:${lot}:0`,
      `v1:lot:sk:${lot}:${maxLotRubles + 1}`,
      `v1:lot:sk:${lot}:700:c`,
      `v1:lot:rm:${lot}:extra`,
      `v1:lot:ry:${lot}`,
      `v1:lot:ry:${lot}:ABCDE`,
      `v1:lot:ry:${lot}:abcde:extra`,
      `v1:lot:drop:${lot}`,
      `v1:q:ln:${auction}`,
      `v1:q:ln:${auction}:short`,
      `v1:q:ln:${auction}:${lot}`,
      `v1:q:lt:${lot}:extra`,
      `v1:q:lp:${lot}:extra`,
      `v1:q:ls:${lot}`,
      `v1:q:ls:${lot}:0`,
      `v1:q:ls:${lot}:015`,
      `v1:q:ls:${lot}:${maxLotRubles + 1}`,
      `v1:q:ls:${lot}:1e3`,
      `v1:q:ls:${lot}:-5`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });
});

describe("auction console callbacks", () => {
  // Худший случай длины: токены по байту на символ, страница — четыре цифры.
  const auction = "2u8Fx81oUEiwPctIYOjccw";
  const lot = "AZKbflwdej-OSy1snwobPA";
  const op = "AZnypHwefTqbIU-OEqs0qg";
  const defaultSort = { metric: "bids", direction: "descending" };

  it("parses every button of the lot sets within the byte budget", () => {
    // Худший случай: двузначный номер сета и четырёхзначная страница.
    const set = { index: 99, print: "z0a9q" };
    const cases = [
      [consoleSetsData(auction), { kind: "console-sets", auction }],
      [consoleSetAskData(auction), { kind: "console-set-ask", auction }],
      [
        consoleSetData(auction, set),
        { kind: "console-set", auction, set, page: 0 },
      ],
      [
        consoleSetData(auction, set, 9999),
        { kind: "console-set", auction, set, page: 9999 },
      ],
      [
        consoleSetLotData({ auction, set, lot, selected: true }),
        { kind: "console-set-lot", auction, set, lot, selected: true },
      ],
      [
        consoleSetLotData({ auction, set, lot, selected: false }),
        { kind: "console-set-lot", auction, set, lot, selected: false },
      ],
      [
        consoleSetDeleteData(auction, set),
        { kind: "console-set-delete", auction, set },
      ],
      [
        consoleSetDeleteConfirmData(auction, set),
        { kind: "console-set-delete-confirm", auction, set },
      ],
    ] as const;

    for (const [data, action] of cases) {
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
    expect(
      parseCallback(questionData({ kind: "console-set", auction }, 42)),
    ).toEqual({
      kind: "question",
      step: { kind: "console-set", auction },
      askedBy: 42,
    });
    // Лишняя часть и чужой номер — не кнопка сета.
    expect(parseCallback(`${consoleSetsData(auction)}:1`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:ac:tw:${auction}:01:z0a9q`)).toEqual({
      kind: "malformed",
    });
  });

  it("parses every button of the lot layout within the byte budget", () => {
    // Худший случай: трёхзначный номер раздела и четырёхзначная страница.
    const cases = [
      [consoleLayoutData(auction), { kind: "console-layout", auction }],
      [
        consoleLayoutListData(auction, 0),
        { kind: "console-layout-list", auction, place: 0, page: 0 },
      ],
      [
        consoleLayoutListData(auction, 999, 9999),
        { kind: "console-layout-list", auction, place: 999, page: 9999 },
      ],
      [
        consoleLayoutLotData(auction, lot),
        { kind: "console-layout-lot", auction, lot },
      ],
      [
        consoleLayoutLotData(auction, lot, "up"),
        { kind: "console-layout-lot-move", auction, lot, direction: "up" },
      ],
      [
        consoleLayoutLotData(auction, lot, "down"),
        { kind: "console-layout-lot-move", auction, lot, direction: "down" },
      ],
      [
        consoleLayoutPlaceData(auction, lot, 999),
        { kind: "console-layout-lot-place", auction, lot, place: 999 },
      ],
      [
        consoleSectionAskData(auction),
        { kind: "console-section-ask", auction },
      ],
      [
        consoleSectionAskData(auction, 999),
        { kind: "console-section-ask", auction, section: 999 },
      ],
      [
        consoleSectionMoveData(auction, 2, "up"),
        { kind: "console-section-move", auction, section: 2, direction: "up" },
      ],
      [
        consoleSectionMoveData(auction, 2, "down"),
        {
          kind: "console-section-move",
          auction,
          section: 2,
          direction: "down",
        },
      ],
      [
        consoleSectionDeleteData(auction, 2),
        { kind: "console-section-delete", auction, section: 2 },
      ],
      [
        consoleSectionDeleteData(auction, 2, true),
        { kind: "console-section-delete-confirm", auction, section: 2 },
      ],
    ] as const;

    for (const [data, action] of cases) {
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
    for (const step of [
      { kind: "console-section", auction },
      { kind: "console-section", auction, section: 999 },
    ] as const) {
      expect(parseCallback(questionData(step, 42))).toEqual({
        kind: "question",
        step,
        askedBy: 42,
      });
    }
    // Раздел без номера, ноль у раздела и номер с ведущим нулём — не кнопка.
    expect(parseCallback(`v1:ac:mr:${auction}:0`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:ac:ml:${auction}:01`)).toEqual({
      kind: "malformed",
    });
    expect(parseCallback(`v1:ac:mv:${auction}:${lot}`)).toEqual({
      kind: "malformed",
    });
  });

  it("parses every button of the happy hours within the byte budget", () => {
    // Худший случай: двузначный номер окна и четырёхзначная страница.
    const window = { index: 99, print: "z0a9q" };
    const cases = [
      [consoleWindowsData(auction), { kind: "console-windows", auction }],
      [
        consoleDaySummaryData(auction),
        { kind: "console-day-summary", auction },
      ],
      [consoleWindowAskData(auction), { kind: "console-window-ask", auction }],
      [
        consoleWindowData(auction, window),
        { kind: "console-window", auction, window, page: 0 },
      ],
      [
        consoleWindowData(auction, window, 9999),
        { kind: "console-window", auction, window, page: 9999 },
      ],
      [
        consoleWindowLotData({ auction, window, lot, selected: true }),
        { kind: "console-window-lot", auction, window, lot, selected: true },
      ],
      [
        consoleWindowLotData({ auction, window, lot, selected: false }),
        { kind: "console-window-lot", auction, window, lot, selected: false },
      ],
      [
        consoleWindowRemoveData(auction, window),
        { kind: "console-window-remove", auction, window },
      ],
    ] as const;

    for (const [data, action] of cases) {
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
    expect(
      parseCallback(questionData({ kind: "console-window", auction }, 42)),
    ).toEqual({
      kind: "question",
      step: { kind: "console-window", auction },
      askedBy: 42,
    });
  });

  it.each([
    `v1:ac:hw:${"2u8Fx81oUEiwPctIYOjccw"}:100:z0a9q`,
    `v1:ac:hw:${"2u8Fx81oUEiwPctIYOjccw"}:01:z0a9q`,
    `v1:ac:hw:${"2u8Fx81oUEiwPctIYOjccw"}:1:Z0A9Q`,
    `v1:ac:hx:${"2u8Fx81oUEiwPctIYOjccw"}:1`,
    `v1:ac:hs:${"2u8Fx81oUEiwPctIYOjccw"}:1:z0a9q`,
    `v1:ac:h:${"2u8Fx81oUEiwPctIYOjccw"}:1`,
  ])("refuses a malformed happy hours button %s", (data) => {
    expect(parseCallback(data)).toEqual({ kind: "malformed" });
  });

  it("parses every button of the window launch within the byte budget", () => {
    // Худший случай: шестьдесят четыре лота в реестре и страница из четырёх
    // цифр — черновик несёт в кнопке набор лотов маской.
    const draft = {
      from: "2026-10-20T15:00:00Z",
      until: "2026-10-20T18:00:00Z",
      step: { minorUnits: 5_000, currency: "RUB" },
      lots: [0, 1, 63],
    };
    const cases = [
      [
        consoleWindowLaunchData(auction),
        { kind: "console-window-launch", auction },
      ],
      [
        consoleWindowLaunchGoData(auction, draft),
        { kind: "console-window-launch-go", auction, draft },
      ],
      [
        consoleWindowLaunchLotData(auction, draft, 63),
        { kind: "console-window-launch-lot", auction, draft, lot: 63 },
      ],
      [
        consoleWindowLaunchPageData(auction, draft, 9999),
        { kind: "console-window-launch-page", auction, draft, page: 9999 },
      ],
      // Первая страница без номера — как у других экранов пульта.
      [
        consoleWindowLaunchPageData(auction, draft, 0),
        { kind: "console-window-launch-page", auction, draft, page: 0 },
      ],
    ] as const;

    for (const [data, action] of cases) {
      expect(new TextEncoder().encode(data).length).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
    expect(
      parseCallback(questionData({ kind: "console-launch", auction }, 42)),
    ).toEqual({
      kind: "question",
      step: { kind: "console-launch", auction },
      askedBy: 42,
    });
  });

  it.each([
    `v1:ac:ht:${"2u8Fx81oUEiwPctIYOjccw"}:broken:1`,
    `v1:ac:hm:${"2u8Fx81oUEiwPctIYOjccw"}:broken`,
    `v1:ac:hp:${"2u8Fx81oUEiwPctIYOjccw"}:broken:1`,
  ])("refuses a malformed window launch button %s", (data) => {
    expect(parseCallback(data)).toEqual({ kind: "malformed" });
  });

  it("parses every button of the console within the byte budget", () => {
    const cases = [
      [
        consoleViewData(auction),
        { kind: "console-view", auction, page: 0, sort: defaultSort },
      ],
      [
        consoleViewData(auction, 3),
        { kind: "console-view", auction, page: 3, sort: defaultSort },
      ],
      [
        consoleViewData(auction, 3, {
          metric: "growth",
          direction: "ascending",
        }),
        {
          kind: "console-view",
          auction,
          page: 3,
          sort: { metric: "growth", direction: "ascending" },
        },
      ],
      // Экраны под пультом (PER-802).
      [
        consoleRaffleScreenData(auction),
        {
          kind: "console-view",
          auction,
          page: 0,
          sort: defaultSort,
          section: "raffle",
        },
      ],
      [
        consoleFinalScreenData(auction, 2, {
          metric: "participants",
          direction: "descending",
        }),
        {
          kind: "console-view",
          auction,
          page: 2,
          sort: { metric: "participants", direction: "descending" },
          section: "final",
        },
      ],
      [
        consoleFinalScreenData(auction),
        {
          kind: "console-view",
          auction,
          page: 0,
          sort: defaultSort,
          section: "final",
        },
      ],
      [
        consoleMoreData(auction),
        {
          kind: "console-view",
          auction,
          page: 0,
          sort: defaultSort,
          section: "more",
        },
      ],
      [consoleWeekData(auction), { kind: "console-week", auction }],
      [consoleRaffleData(auction), { kind: "console-raffle", auction }],
      [
        consoleRaffleRemoveData(auction),
        { kind: "console-raffle-remove", auction },
      ],
      [
        consoleFinalData(auction, false),
        { kind: "console-final", auction, final: false },
      ],
      [consoleFinalTimeData(auction), { kind: "console-final-time", auction }],
      [
        consoleFinalTimeRemoveData(auction),
        { kind: "console-final-time-remove", auction },
      ],
      [
        consoleFinalData(auction, true),
        { kind: "console-final", auction, final: true },
      ],
      [
        consoleVisibilityData(auction, true),
        { kind: "console-visibility", auction, published: true },
      ],
      [
        consoleVisibilityData(auction, false),
        { kind: "console-visibility", auction, published: false },
      ],
      [consoleOpenData(auction), { kind: "console-open", auction }],
      [
        consoleConfirmData(auction, op),
        { kind: "console-confirm", auction, op },
      ],
      [consoleDiscardData(auction), { kind: "console-discard", auction }],
      [
        consoleDiscardConfirmData(auction, op),
        { kind: "console-discard-confirm", auction, op },
      ],
      [
        consoleMarkData({ auction, lot, selected: true, page: 9999 }),
        {
          kind: "console-mark",
          auction,
          lot,
          selected: true,
          page: 9999,
          sort: defaultSort,
        },
      ],
      [
        consoleMarkData({ auction, lot, selected: false, page: 0 }),
        {
          kind: "console-mark",
          auction,
          lot,
          selected: false,
          page: 0,
          sort: defaultSort,
        },
      ],
      [
        consoleLineupData(auction),
        { kind: "console-lineup", auction, page: 0 },
      ],
      [
        consoleLineupPickData(auction, { print: "z0a9q", order: [] }),
        {
          kind: "console-lineup",
          auction,
          pick: { print: "z0a9q", order: [] },
          page: 0,
        },
      ],
      // Самая длинная кнопка пульта: двадцать четыре лота и страница.
      [
        consoleLineupPickData(
          auction,
          { print: "z0a9q", order: [...Array(24).keys()].reverse() },
          2,
        ),
        {
          kind: "console-lineup",
          auction,
          pick: { print: "z0a9q", order: [...Array(24).keys()].reverse() },
          page: 2,
        },
      ],
      [
        consoleLineupConfirmData(auction, {
          print: "z0a9q",
          order: [2, 0, 11, 1],
        }),
        {
          kind: "console-lineup-confirm",
          auction,
          pick: { print: "z0a9q", order: [2, 0, 11, 1] },
        },
      ],
      [
        consoleStartFinalData(auction),
        { kind: "console-start-final", auction },
      ],
      [consoleNextLotData(auction), { kind: "console-next-lot", auction }],
      [
        consoleAskData(auction, 0),
        { kind: "console-ask", auction, position: 0 },
      ],
      [
        consoleCloseData(auction, 99),
        { kind: "console-close", auction, position: 99 },
      ],
      [
        consoleCloseConfirmData(auction, 999, op, {
          kind: "sale",
          minorUnits: 999_999_900,
        }),
        {
          kind: "console-close-confirm",
          auction,
          position: 999,
          op,
          quote: { kind: "sale", minorUnits: 999_999_900 },
        },
      ],
      [
        consoleCloseConfirmData(auction, 0, op, { kind: "no-sale" }),
        {
          kind: "console-close-confirm",
          auction,
          position: 0,
          op,
          quote: { kind: "no-sale" },
        },
      ],
      [
        consoleMarkData({
          auction,
          lot,
          selected: true,
          page: 9999,
          sort: { metric: "growth", direction: "ascending" },
        }),
        {
          kind: "console-mark",
          auction,
          lot,
          selected: true,
          page: 9999,
          sort: { metric: "growth", direction: "ascending" },
        },
      ],
    ] as const;
    for (const [data, expected] of cases) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(expected);
    }
  });

  it("carries the auction of the week question in its cancel button", () => {
    const askedBy = 9007199254740991;
    const step: QuestionStep = { kind: "console-week", auction };
    const asked = `v1:q:aw:${auction}:${askedBy}`;
    expect(questionData(step, askedBy)).toBe(asked);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
  });

  it("carries the auction of the raffle question in its cancel button", () => {
    const askedBy = 9007199254740991;
    const step: QuestionStep = { kind: "console-raffle", auction };
    const asked = `v1:q:ar:${auction}:${askedBy}`;
    expect(questionData(step, askedBy)).toBe(asked);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
  });

  it("carries the auction of the final time question in its cancel button", () => {
    const askedBy = 9007199254740991;
    const step: QuestionStep = { kind: "console-final-time", auction };
    const asked = `v1:q:ft:${auction}:${askedBy}`;
    expect(questionData(step, askedBy)).toBe(asked);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
  });

  it("carries the auction and the lineup position of the final ask question in its cancel button", () => {
    const askedBy = 9007199254740991;
    const step: QuestionStep = { kind: "final-ask", auction, position: 99 };
    const asked = `v1:q:fa:${auction}:99:${askedBy}`;
    expect(questionData(step, askedBy)).toBe(asked);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
    expect(parseCallback(`v1:q:fa:${auction}:01:${askedBy}`)).toEqual({
      kind: "malformed",
    });
  });

  it("rejects a console callback with a broken token, state or shape", () => {
    for (const data of [
      "v1:ac:v",
      "v1:ac:v:short",
      `v1:ac:v:${auction}:x`,
      `v1:ac:w:${auction}:1`,
      `v1:ac:r:${auction}:1`,
      `v1:ac:rx:${auction}:1`,
      `v1:ac:f:${auction}`,
      `v1:ac:f:${auction}:2`,
      `v1:ac:p:${auction}`,
      `v1:ac:p:${auction}:2`,
      `v1:ac:o:${auction}:1`,
      `v1:ac:y:${auction}`,
      `v1:ac:y:${auction}:short`,
      `v1:ac:s:${auction}:${lot}`,
      `v1:ac:d:${auction}:${lot}:-1`,
      `v1:ac:x:${auction}:1`,
      `v1:ac:l:${auction}:1`,
      `v1:ac:lo:${auction}:z0a9q`,
      `v1:ac:lo:${auction}:z0a9:01`,
      `v1:ac:lo:${auction}:z0a9q:0A`,
      `v1:ac:lo:${auction}:z0a9q:${"0".repeat(25)}`,
      `v1:ac:lo:${auction}:z0a9q:01:x`,
      `v1:ac:ly:${auction}:z0a9q:-`,
      `v1:ac:ly:${auction}:z0a9q:01:1`,
      `v1:ac:z:${auction}`,
      `v1:ac:z:${auction}:short`,
      `v1:ac:q:${auction}`,
      `v1:ac:g:${auction}:1`,
      `v1:ac:n:${auction}:1`,
      `v1:ac:a:${auction}`,
      `v1:ac:a:${auction}:1000`,
      `v1:ac:a:${auction}:01`,
      `v1:ac:c:${auction}:-1`,
      `v1:ac:k:${auction}:0`,
      `v1:ac:k:${auction}:0:short`,
      `v1:ac:k:${auction}:0:${op}`,
      `v1:ac:k:${auction}:0:${op}:X`,
      `v1:ac:k:${auction}:0:${op}:0abc`,
      `v1:ac:k:${auction}:x:${op}`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });
});

describe("auction announcement audience callbacks", () => {
  const auction = uuidToToken("0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd");

  it("carries the audience through every step and reads a button without it as everyone", () => {
    const choice = {
      button: "raffle" as const,
      print: "a1b2c",
      audience: "not-in-raffle-or-without-predictions" as const,
      lot: 3,
      post: 1_234_567,
    };
    const step = {
      auction,
      button: "raffle",
      print: "a1b2c",
      audience: "not-in-raffle-or-without-predictions",
      lot: 3,
      post: 1_234_567,
    };
    expect(parseCallback(consoleAnnouncementSendData(auction, choice))).toEqual(
      { kind: "console-announcement-send", ...step },
    );
    expect(
      parseCallback(consoleAnnouncementRecipientsData(auction, choice)),
    ).toEqual({ kind: "console-announcement-recipients", ...step });
    expect(
      parseCallback(consoleAnnouncementAudienceData(auction, choice)),
    ).toEqual({ kind: "console-announcement-audience", ...step });
    expect(
      parseCallback(
        consoleAnnouncementButtonData(
          auction,
          "lots",
          "a1b2c",
          "not-in-raffle",
        ),
      ),
    ).toEqual({
      kind: "console-announcement-button",
      auction,
      button: "lots",
      print: "a1b2c",
      audience: "not-in-raffle",
    });
    // Худший случай «Отправить» укладывается в 64 байта.
    const longest = consoleAnnouncementSendData(auction, {
      ...choice,
      lot: 999,
      post: 36 ** 10 - 1,
    });
    expect(Buffer.byteLength(longest)).toBeLessThanOrEqual(64);
    // Кнопки до шага «Кому» в чатах остаются и значат «всем».
    expect(parseCallback(`v1:ac:ns:${auction}:a:a1b2c:-:-`)).toMatchObject({
      kind: "console-announcement-send",
      audience: "all",
    });
    expect(parseCallback(`v1:ac:nb:${auction}:a:a1b2c:-`)).toMatchObject({
      kind: "console-announcement-button",
      audience: "all",
    });
  });

  // «Отправить» несёт отпечаток `photoId` фото предпросмотра (PER-792), и
  // только он: без отпечатка номер снова решал бы, какое фото уйдёт.
  it("carries the photo print on «Отправить» alone", () => {
    const choice = {
      button: "lot" as const,
      print: "a1b2c",
      audience: "all" as const,
      lot: 999,
      photo: 9,
      photoPrint: "z9y8x",
    };
    const send = consoleAnnouncementSendData(auction, choice);
    expect(parseCallback(send)).toEqual({
      kind: "console-announcement-send",
      auction,
      button: "lot",
      print: "a1b2c",
      audience: "all",
      lot: 999,
      photo: 9,
      photoPrint: "z9y8x",
    });
    expect(Buffer.byteLength(send)).toBeLessThanOrEqual(64);
    for (const data of [
      `v1:ac:ns:${auction}:l:a1b2c:0:1:-`,
      `v1:ac:ns:${auction}:l:a1b2c:0:1.short:-`,
      `v1:ac:ns:${auction}:l:a1b2c:0:-.z9y8x:-`,
      `v1:ac:ns:${auction}:l:a1b2c:0:1.z9y8x.z9y8x:-`,
      `v1:ac:nk:${auction}:l:a1b2c:0:1.z9y8x:-`,
      `v1:ac:np:${auction}:l:a1b2c:0:1.z9y8x:-`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  it("refuses an unknown audience and a step of «Кому» without one", () => {
    for (const data of [
      `v1:ac:ns:${auction}:a:a1b2c:-:-:x`,
      `v1:ac:nk:${auction}:a:a1b2c:-:-`,
      `v1:ac:nc:${auction}:a:a1b2c:-:-`,
      `v1:ac:nb:${auction}:a:a1b2c:-:r:r`,
    ]) {
      expect(parseCallback(data)).toEqual({ kind: "malformed" });
    }
  });

  // «Счастливые часы» периодами (PER-787): кнопки и шаги вопросов в 64 байта,
  // самые длинные — с наибольшим номером периода и id спрашиваемого.
  it("round-trips the happy hour period buttons and questions within 64 bytes", () => {
    const auction = uuidToToken("01929b7e-5c1d-7a3f-8e4b-2d6c9f0a1b3c");
    const lot = uuidToToken("01929b7e-5c1d-7a3f-8e4b-2d6c9f0a1b3d");
    const period = { index: 9, print: "z0a9q" };
    const actions: readonly (readonly [string, CallbackAction])[] = [
      [consolePeriodsData(auction), { kind: "console-periods", auction }],
      [consolePeriodAskData(auction), { kind: "console-period-ask", auction }],
      [
        consolePeriodData(auction, period),
        { kind: "console-period", auction, period },
      ],
      [
        consolePeriodRemoveData(auction, period),
        { kind: "console-period-remove", auction, period },
      ],
      [
        consolePeriodRemoveConfirmData(auction, period),
        { kind: "console-period-remove-confirm", auction, period },
      ],
      [lotHappyHoursData(lot), { kind: "lot-happy-hours", lot }],
      [lotHappyHourData(lot, period), { kind: "lot-happy-hour", lot, period }],
      [
        lotHappyHourAskData(lot, period, "start"),
        { kind: "lot-happy-hour-ask", lot, period, field: "start" },
      ],
      [
        lotHappyHourAskData(lot, period, "step"),
        { kind: "lot-happy-hour-ask", lot, period, field: "step" },
      ],
      [
        lotHappyHourClearData(lot, period),
        { kind: "lot-happy-hour-clear", lot, period },
      ],
    ];
    for (const [data, action] of actions) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
    const askedBy = 9007199254740991;
    const steps: readonly QuestionStep[] = [
      { kind: "console-period", auction },
      { kind: "happy-hour-lot", lot, period, field: "start" },
      { kind: "happy-hour-lot", lot, period, field: "step" },
    ];
    for (const step of steps) {
      const asked = questionData(step, askedBy);
      expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
      expect(parseCallback(asked)).toEqual({ kind: "question", step, askedBy });
    }
    for (const broken of [
      `v1:lot:hk:${lot}:9:z0a9q:x`,
      `v1:lot:hv:${lot}:99a:z0a9q`,
      `v1:ac:hv:${auction}:1`,
      `v1:ac:hh:${auction}:1`,
    ]) {
      expect(parseCallback(broken)).toEqual({ kind: "malformed" });
    }
  });
});

describe("meetup announcement callbacks", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";
  const key = "AbCdEf012345";
  const print = "a1b2c";
  const materialToken = "BZLzpLXGfY6fChssPU5fYA";
  const actions: readonly [string, CallbackAction][] = [
    [announceMeetupData(token), { kind: "announcements", token }],
    [announcementsData(token, 2), { kind: "announcements", token, page: 2 }],
    [newAnnouncementData(token), { kind: "new-announcement", token }],
    [
      announcementItemData(token, materialToken),
      { kind: "announcement-item", token, materialToken },
    ],
    [
      cancelAnnouncementData(token),
      { kind: "cancel-meetup-announcement", token },
    ],
    [
      cancelAnnouncementData(token, key),
      { kind: "cancel-meetup-announcement", token, key },
    ],
    [
      confirmAnnouncementData(token, 0, key, print),
      { kind: "confirm-meetup-announcement", token, version: 0, key, print },
    ],
    [
      confirmAnnouncementData(token, 123456789, key, print),
      {
        kind: "confirm-meetup-announcement",
        token,
        version: 123456789,
        key,
        print,
      },
    ],
    [
      announcementLinkData(token, key),
      { kind: "ask-meetup-announcement-link", token, key },
    ],
    [
      announcementResendData(token, key),
      { kind: "resend-meetup-announcement", token, key },
    ],
    [
      announcementResendConfirmData(token, key, key),
      { kind: "resend-confirmed-meetup-announcement", token, key, nonce: key },
    ],
  ];

  it("parses its own buttons within the 64-byte budget", () => {
    for (const [data, action] of actions) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
  });

  it("parses the question step with the asking user", () => {
    const step: QuestionStep = { kind: "meetup-announcement", token };
    const asked = questionData(step, 42);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({
      kind: "question",
      step,
      askedBy: 42,
    });
  });

  it("parses the link question step within the budget", () => {
    const step: QuestionStep = {
      kind: "meetup-announcement-link",
      token,
      key,
    };
    const asked = questionData(step, 9007199254740991);
    expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
    expect(parseCallback(asked)).toEqual({
      kind: "question",
      step,
      askedBy: 9007199254740991,
    });
  });

  it("rejects a broken key, version, print and arity", () => {
    for (const broken of [
      "v1:ma:an:short",
      "v1:ma:no:short",
      `v1:ma:no:${token}:short`,
      `v1:ma:cf:${token}:x:${key}:${print}`,
      `v1:ma:cf:${token}:1234567890:${key}:${print}`,
      `v1:ma:cf:${token}:1:short:${print}`,
      `v1:ma:cf:${token}:1:${key}:SHORT`,
      `v1:ma:cf:${token}:1:${key}`,
      `v1:ma:lk:${token}:short`,
      `v1:ma:rs:${token}:short`,
      `v1:ma:rr:${token}:short`,
      `v1:ma:lk:${token}:${key}:extra`,
    ]) {
      expect(parseCallback(broken)).toEqual({ kind: "malformed" });
    }
  });
});

describe("announcement text edit callbacks", () => {
  const token = "AZLzpLXGfY6fChssPU5fYA";
  const materialToken = "BZLzpLXGfY6fChssPU5fYA";
  const print = "a1b2c";

  it("parses its own buttons within the 64-byte budget", () => {
    const actions: readonly [string, CallbackAction][] = [
      [
        announcementEditTextData(token, materialToken),
        {
          kind: "edit-announcement-text",
          token,
          materialToken,
        },
      ],
      [
        announcementsConfirmEditTextData(token, materialToken, print, 7),
        {
          kind: "confirm-edit-material-text",
          token,
          origin: "card",
          materialToken,
          print,
          version: 7,
        },
      ],
      ["v1:ma:rt", { kind: "retry-edit-material-text" }],
    ];
    for (const [data, action] of actions) {
      expect(Buffer.byteLength(data)).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(action);
    }
  });

  it("parses the question step for the whole Telegram id range", () => {
    const step: QuestionStep = {
      kind: "material-text",
      token,
      materialToken,
    };
    for (const askedBy of [0, 1234567890, 10000000000, 4503599627370495]) {
      const asked = questionData(step, askedBy);
      expect(Buffer.byteLength(asked)).toBeLessThanOrEqual(64);
      expect(parseCallback(asked)).toEqual({
        kind: "question",
        step,
        askedBy,
      });
    }
    // Кнопки прежней версии продолжают разбираться: источник правки теперь
    // один, поэтому `mf` и `mg` дают тот же шаг.
    for (const legacyCode of ["mf", "mg"]) {
      const legacy = `v1:q:${legacyCode}:${token}:${materialToken}:1234567890`;
      expect(parseCallback(legacy)).toEqual({
        kind: "question",
        step,
        askedBy: 1234567890,
      });
    }
  });

  it("rejects a broken packed confirmation and arity", () => {
    const good = announcementsConfirmEditTextData(
      token,
      materialToken,
      print,
      7,
    );
    const packed = good.split(":").at(-1) ?? "";
    for (const broken of [
      good.slice(0, -1),
      `${good}:extra`,
      `v1:ma:ee:${Buffer.alloc(40).toString("base64url")}`,
      announcementEditTextData(token, "short"),
    ]) {
      expect(parseCallback(broken)).toEqual({ kind: "malformed" });
    }
    expect(packed.length).toBeGreaterThan(0);
  });

  // Кнопка из «Материалов» до PER-940 продолжает разбираться: обработчик
  // отвечает подсказкой о переезде, а не правит пост.
  it("keeps parsing the old materials edit button", () => {
    expect(parseCallback(`v1:mm:et:${token}:${materialToken}`)).toEqual({
      kind: "edit-material-text",
      token,
      origin: "card",
      materialToken,
    });
  });

  it("parses pre-confirmation material rename callbacks within 64 bytes", () => {
    for (const [domain, origin] of [
      ["mm", "card"],
      ["md", "draft"],
    ] as const) {
      const data = `v1:${domain}:rn:${token}:${materialToken}:999999999`;
      expect(Buffer.byteLength(data, "utf8")).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual({
        kind: "rename-pending-material",
        token,
        origin,
        materialToken,
        version: 999999999,
      });
    }
    expect(parseCallback(`v1:mm:rn:${token}:${materialToken}`)).toEqual({
      kind: "malformed",
    });
  });
});

describe("meetup attendees callbacks", () => {
  const token = uuidToToken("0198f2a4-7c1e-7d3a-9b21-4f8e12ab34ce");

  it("parses meetup attendees domain and question callbacks within 64 bytes", () => {
    const personToken = uuidToToken("0192f0a0-0000-7000-8000-00000000a001");
    const maxUsername = "a".repeat(32);

    const cases: readonly [string, CallbackAction][] = [
      [attendeesViewData(token), { kind: "meetup-attendees", token, page: 0 }],
      [
        attendeesViewData(token, 2),
        { kind: "meetup-attendees", token, page: 2 },
      ],
      [
        declineOwnAttendanceData(token),
        { kind: "decline-own-attendance", token },
      ],
      [
        declineClaimedAttendanceData(token),
        { kind: "decline-claimed-attendance", token },
      ],
      [attendanceClaimPageData(2), { kind: "attendance-claim-page", page: 2 }],
      [
        returnOwnAttendanceData(token),
        { kind: "return-own-attendance", token },
      ],
      [
        attendeesManageData(token),
        { kind: "meetup-attendees-manage", token, page: 0 },
      ],
      [
        attendeesManageData(token, 3),
        { kind: "meetup-attendees-manage", token, page: 3 },
      ],
      [
        attendeesRemoveData(token),
        { kind: "meetup-attendees-remove", token, page: 0 },
      ],
      [
        attendeesRemoveData(token, 2),
        { kind: "meetup-attendees-remove", token, page: 2 },
      ],
      [askAttendeeSearchData(token), { kind: "ask-attendee-search", token }],
      [
        askAttendeeUsernameData(token),
        { kind: "ask-attendee-username", token },
      ],
      [
        addAttendeeBoundData(token, personToken),
        { kind: "add-attendee-bound", token, person: personToken },
      ],
      [
        removeAttendeeBoundData(token, personToken),
        { kind: "remove-attendee-bound", token, person: personToken },
      ],
      [
        removeAttendeeBoundData(token, personToken, 2),
        {
          kind: "remove-attendee-bound",
          token,
          person: personToken,
          page: 2,
        },
      ],
      [
        removeAttendeeUnboundData(token, maxUsername),
        { kind: "remove-attendee-unbound", token, username: maxUsername },
      ],
      [
        removeAttendeeUnboundData(token, maxUsername, 2),
        {
          kind: "remove-attendee-unbound",
          token,
          username: maxUsername,
          page: 2,
        },
      ],
      [
        removeAttendeeUnboundData(token, "alice_1", 27),
        {
          kind: "remove-attendee-unbound",
          token,
          username: "alice_1",
          page: 27,
        },
      ],
      [
        removeAttendeeUnboundData(token, "alice_1", 9999),
        {
          kind: "remove-attendee-unbound",
          token,
          username: "alice_1",
          page: 9999,
        },
      ],
    ];

    for (const [data, expected] of cases) {
      expect(Buffer.byteLength(data, "utf8")).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual(expected);
    }

    for (const step of [
      { kind: "attendee-search", token },
      { kind: "attendee-username", token },
    ] satisfies readonly QuestionStep[]) {
      const data = questionData(step, 1234567890);
      expect(Buffer.byteLength(data, "utf8")).toBeLessThanOrEqual(64);
      expect(parseCallback(data)).toEqual({
        kind: "question",
        step,
        askedBy: 1234567890,
      });
    }

    for (const broken of [
      `v1:at:v:${token}:-1`,
      `v1:at:v:${token}:abc`,
      `v1:at:d:${token}:extra`,
      `v1:at:cl:${token}:extra`,
      `v1:at:cp:abc`,
      `v1:at:cp:2:extra`,
      `v1:at:r:short`,
      `v1:at:ab:${token}:short`,
      `v1:at:rb:${token}`,
      `v1:at:rb:${token}:${personToken}:abc`,
      `v1:at:u:${token}:UpperCase`,
      `v1:at:u:${token}:${"a".repeat(33)}`,
      `v1:at:u:${token}:aliceA1`,
      `v1:at:u:${token}:aliceNTP`,
      `v1:at:u:${token}:aliceZZZ`,
      `v1:at:rm:short`,
      `v1:at:rm:${token}:abc`,
      `v1:at:x:${token}`,
    ]) {
      expect(parseCallback(broken)).toEqual({ kind: "malformed" });
    }
  });
});
