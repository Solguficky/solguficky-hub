import { describe, expect, it } from "vitest";
import type { MeetupSnapshot } from "../../meetups/port.js";
import { extensionsScreen } from "./extensions.js";

const meetup = {
  id: "0195f3a0-0000-7000-8000-000000000001",
  title: "Ярмарка",
  lifecycle: "published",
} as unknown as MeetupSnapshot;
const auctionId = "daef05c7-cd68-5048-b03d-cb4860e8dc73";
const hall = {
  screenUrl: "https://hall.example.org/screen",
  streamUrl: "https://stream.example.org/live",
};

type Auction = Parameters<typeof extensionsScreen>[0]["auction"];

const urls = (auction: Auction, links?: typeof hall) =>
  extensionsScreen({
    meetup,
    auction,
    manageable: false,
    canRunAuctions: false,
    ...(links === undefined ? {} : { hall: links }),
  }).keyboard.inline_keyboard.flatMap((row) =>
    row.flatMap((button) => ("url" in button ? [button.url] : [])),
  );

const atStage = (stage: string) =>
  ({
    kind: "open",
    auctionId,
    auction: { auctionId, stage },
  }) as unknown as Auction;

// Экран зала и стрим в «Расширениях» сходки (PER-825).
describe("extensions menu hall links", () => {
  const open: Auction = { kind: "open", auctionId };

  it("has no links without the settings", () => {
    expect(urls(open)).toEqual([]);
  });

  it("shows the screen and the stream of an open auction", () => {
    expect(urls(open, hall)).toEqual([
      "https://stream.example.org/live",
      `https://hall.example.org/screen/${auctionId}`,
    ]);
  });

  it("keeps the links while the auction runs and drops them after it ends", () => {
    for (const stage of ["prebidding", "settling", "on-break", "in-final"]) {
      expect(urls(atStage(stage), hall)).toHaveLength(2);
    }
    for (const stage of ["draft", "scheduled", "finished", "cancelled"]) {
      expect(urls(atStage(stage), hall)).toEqual([]);
    }
  });

  it("has no links without an auction", () => {
    expect(urls({ kind: "none" }, hall)).toEqual([]);
    expect(urls({ kind: "unavailable" }, hall)).toEqual([]);
  });
});

// Модель прав M2 (PER-937): включать аукцион может только тот, кто ведёт эту
// сходку и держит право вести аукцион; остальным — объяснение или прежний
// нейтральный текст.
describe("extensions menu enable right", () => {
  const view = (
    role: {
      manageable: boolean;
      canRunAuctions: boolean;
    },
    auction: Auction = { kind: "none" },
  ) => {
    const screen = extensionsScreen({
      meetup,
      auction,
      manageable: role.manageable,
      canRunAuctions: role.canRunAuctions,
    });
    return {
      text: screen.text,
      enable: screen.keyboard.inline_keyboard
        .flat()
        .some((button) => button.text === "🛠 Включить аукцион"),
    };
  };

  it("offers the enable button to an organizer with run_auctions", () => {
    const shown = view({ manageable: true, canRunAuctions: true });
    expect(shown.enable).toBe(true);
    expect(shown.text).toContain("Включи его");
  });

  it("explains the right to an organizer without run_auctions", () => {
    const shown = view({ manageable: true, canRunAuctions: false });
    expect(shown.enable).toBe(false);
    expect(shown.text).toContain("только держатель права вести аукцион");
    expect(shown.text).not.toContain("У этой сходки пока нет расширений");
  });

  it("explains the meetup to a run_auctions holder outside the organizers", () => {
    const shown = view({ manageable: false, canRunAuctions: true });
    expect(shown.enable).toBe(false);
    expect(shown.text).toContain(
      "только организатор этой сходки или администратор",
    );
  });

  it("keeps the neutral text for an ordinary participant", () => {
    const shown = view({ manageable: false, canRunAuctions: false });
    expect(shown.enable).toBe(false);
    expect(shown.text).toContain("У этой сходки пока нет расширений.");
  });
});
