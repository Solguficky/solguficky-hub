import { describe, expect, it, vi } from "vitest";
import type { AccessRight } from "../../../auction-ui/index.js";
import type { MeetupAuctions } from "../auction/port.js";
import type { Meetups } from "../meetups/port.js";
import type { Notifications } from "../notifications/port.js";
import { createDispatcher } from "./dispatcher.js";

// Аукцион у сходки в прикладном слое (PER-307, PER-605). Политика хаба уже не
// пускает человека без права хаба к меню «Расширения», а этот слой второй раз
// не зовёт Auction за него: прикладной юзкейс не полагается на то, что край
// проверил.

const meetupId = "0192f3a4-b5c6-7d8e-9f0a-1b2c3d4e5f60";
const auctionId = "daef05c7-cd68-5048-b03d-cb4860e8dc73";
// Аукцион сходки, как его отдаёт порт: стадия и сроки нужны строке аукциона
// на карточке (PER-594).
const auction = {
  auctionId,
  stage: "prebidding" as const,
  closesAt: "2026-10-29T18:00:00Z",
  final: false,
};
const meetup = {
  id: meetupId,
  title: "Ярмарка",
  description: "",
  venue: "",
  lifecycle: "planned" as const,
  visibility: "visible" as const,
  author: "0192f0a0-0000-7000-8000-00000000a001",
  organizers: [],
  version: 1,
  materials: [],
};

function meetups(): Meetups {
  const notUsed = async (): Promise<never> => {
    throw new Error("not used");
  };
  return {
    listVisible: notUsed,
    listArchived: notUsed,
    createDraft: notUsed,
    get: async () => ({ kind: "ok", meetup }),
    changeAttributes: notUsed,
    setSchedule: notUsed,
    publish: async () => ({ kind: "ok", meetup }),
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
}

function auctions() {
  const getMeetupAuction = vi.fn<MeetupAuctions["getMeetupAuction"]>(
    async () => ({ kind: "ok", auction }),
  );
  const enableAuction = vi.fn<MeetupAuctions["enableAuction"]>(async () => ({
    kind: "enabled",
    auctionId,
    alreadyExisted: false,
  }));
  const soldLots = vi.fn<MeetupAuctions["soldLots"]>(async () => ({
    kind: "ok",
    sold: 2,
  }));
  return { getMeetupAuction, enableAuction, soldLots };
}

// Роли ничего не решают: край зовёт Auction по праву хаба.
const person = (rights: readonly AccessRight[]) => ({
  identityId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34cd",
  rights,
});
const MEMBER: readonly AccessRight[] = ["access-hub", "place-bids"];
const ADMIN: readonly AccessRight[] = [
  "access-hub",
  "place-bids",
  "manage-members",
  "admit-bidders",
  "manage-meetups",
];

describe("meetup auction", () => {
  it("names the auction of the meetup in its extensions menu", async () => {
    const port = auctions();
    const dispatcher = createDispatcher(meetups(), undefined, undefined, port);

    await expect(
      dispatcher.execute({
        identity: person(MEMBER),
        intent: "view-meetup-extensions",
        meetupId,
      }),
    ).resolves.toMatchObject({
      kind: "meetup-card",
      auction: { kind: "open", auctionId, auction },
    });
  });

  // Кнопка «Расширения» остаётся без состояния (PER-605), а состояние
  // аукциона карточка несёт строкой текста (PER-594): она читает аукцион.
  it("reads the auction of the meetup for its card", async () => {
    const port = auctions();
    const dispatcher = createDispatcher(meetups(), undefined, undefined, port);

    const card = await dispatcher.execute({
      identity: person(MEMBER),
      intent: "view-meetup",
      meetupId,
    });

    expect(card).toMatchObject({
      kind: "meetup-card",
      meetup,
      auction: { kind: "open", auctionId, auction },
    });
    expect(port.getMeetupAuction).toHaveBeenCalledTimes(1);
  });

  // Сбой Auction карточку не роняет: она остаётся без строки аукциона.
  it("reads the card when Auction does not answer", async () => {
    const port = auctions();
    port.getMeetupAuction.mockResolvedValue({
      kind: "unavailable",
      cause: new Error("down"),
    });
    const dispatcher = createDispatcher(meetups(), undefined, undefined, port);

    await expect(
      dispatcher.execute({
        identity: person(MEMBER),
        intent: "view-meetup",
        meetupId,
      }),
    ).resolves.toMatchObject({
      kind: "meetup-card",
      meetup,
      auction: { kind: "unavailable" },
    });
  });

  it("marks the auction unavailable in the menu when Auction does not answer", async () => {
    const port = auctions();
    port.getMeetupAuction.mockResolvedValue({
      kind: "unavailable",
      cause: new Error("down"),
    });
    const dispatcher = createDispatcher(meetups(), undefined, undefined, port);

    await expect(
      dispatcher.execute({
        identity: person(ADMIN),
        intent: "view-meetup-extensions",
        meetupId,
      }),
    ).resolves.toMatchObject({
      kind: "meetup-card",
      meetup,
      auction: { kind: "unavailable" },
    });
  });

  it("does not ask Auction for a person without the hub right", async () => {
    const port = auctions();
    const dispatcher = createDispatcher(meetups(), undefined, undefined, port);

    const menu = await dispatcher.execute({
      identity: person(["place-bids"]),
      intent: "view-meetup-extensions",
      meetupId,
    });
    const enabled = await dispatcher.execute({
      identity: person(["place-bids"]),
      intent: "enable-auction",
      meetupId,
      opId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34aa",
    });

    expect(menu).not.toHaveProperty("auction");
    expect(enabled).toEqual({
      kind: "dependency-rejected",
      reason: "forbidden",
    });
    expect(port.getMeetupAuction).not.toHaveBeenCalled();
    expect(port.enableAuction).not.toHaveBeenCalled();
  });

  it("takes the enabled auction from the command, not from a second read", async () => {
    const port = auctions();
    // Read model Auction ещё не увидела рождения: чтение отвечает «нет».
    port.getMeetupAuction.mockResolvedValue({ kind: "ok" });
    const dispatcher = createDispatcher(meetups(), undefined, undefined, port);

    await expect(
      dispatcher.execute({
        identity: person(ADMIN),
        intent: "enable-auction",
        meetupId,
        opId: "0198f2a4-7c1e-7d3a-9b21-4f8e12ab34aa",
      }),
    ).resolves.toEqual({
      kind: "auction-enabled",
      alreadyExisted: false,
      meetupId,
      auctionId,
    });
    expect(port.getMeetupAuction).not.toHaveBeenCalled();
  });

  // Карточка после публикации несёт строку аукциона (PER-594), и карточка
  // после подписки — тоже (PER-938): она правится на месте, а не заменяется
  // экраном исхода.
  it("reads the auction for the published card and for the subscription card", async () => {
    const port = auctions();
    const notifications = {
      setSubscription: async () => ({
        kind: "ok" as const,
        preferences: { meetupId, subscribed: true, categories: [] },
      }),
    } as unknown as Notifications;
    const dispatcher = createDispatcher(
      meetups(),
      notifications,
      undefined,
      port,
    );

    await expect(
      dispatcher.execute({
        identity: person(ADMIN),
        intent: "publish-meetup",
        meetupId,
      }),
    ).resolves.toEqual({
      kind: "published",
      meetup,
      repeated: true,
      auction: { kind: "open", auctionId, auction },
    });
    expect(port.getMeetupAuction).toHaveBeenCalledTimes(1);
    await expect(
      dispatcher.execute({
        identity: person(MEMBER),
        intent: "set-meetup-subscription",
        meetupId,
        subscribed: true,
        withCard: true,
      }),
    ).resolves.toMatchObject({ kind: "meetup-card", subscribed: true });
    expect(port.getMeetupAuction).toHaveBeenCalledTimes(2);
    // Шёпот карточку не показывает и флага не ставит: Auction не читается.
    await dispatcher.execute({
      identity: person(MEMBER),
      intent: "set-meetup-subscription",
      meetupId,
      subscribed: false,
    });
    expect(port.getMeetupAuction).toHaveBeenCalledTimes(2);
  });
});

// Последствие отмены сходки для её аукциона (PER-606; ADR-064, дополнение
// 2026-10-12): его читает только подтверждение отмены, и сбой Auction даёт
// условное последствие, а не закрывает отмену.
describe("auction consequence of a meetup cancel", () => {
  const view = (port: ReturnType<typeof auctions>, flag = true) =>
    createDispatcher(meetups(), undefined, undefined, port).execute({
      identity: person(ADMIN),
      intent: "view-meetup",
      meetupId,
      ...(flag ? { withCancelConsequence: true as const } : {}),
    });

  it("counts the sold lots of an auction with trading under way", async () => {
    const port = auctions();

    await expect(view(port)).resolves.toMatchObject({
      cancelConsequence: { kind: "trading", sold: 2 },
    });
    expect(port.soldLots).toHaveBeenCalledWith(
      expect.anything(),
      auctionId,
      undefined,
    );
  });

  it("reads no lots for a card without the confirmation", async () => {
    const port = auctions();

    const card = await view(port, false);

    expect(card).not.toHaveProperty("cancelConsequence");
    expect(port.soldLots).not.toHaveBeenCalled();
  });

  it("names no consequence before trading and without an auction", async () => {
    for (const answer of [
      {
        kind: "ok" as const,
        auction: { ...auction, stage: "scheduled" as const },
      },
      { kind: "ok" as const },
    ]) {
      const port = auctions();
      port.getMeetupAuction.mockResolvedValue(answer);

      const card = await view(port);

      expect(card).not.toHaveProperty("cancelConsequence");
      expect(port.soldLots).not.toHaveBeenCalled();
    }
  });

  it("names the consequence without a number when Auction does not answer", async () => {
    const down = auctions();
    down.getMeetupAuction.mockResolvedValue({
      kind: "unavailable",
      cause: new Error("down"),
    });
    const lots = auctions();
    lots.soldLots.mockResolvedValue({
      kind: "timeout",
      cause: new Error("slow"),
    });

    await expect(view(down)).resolves.toMatchObject({
      cancelConsequence: { kind: "unknown" },
    });
    await expect(view(lots)).resolves.toMatchObject({
      cancelConsequence: { kind: "unknown" },
    });
  });
});
