import { describe, expect, it } from "vitest";
import type { Slide } from "./deck.js";
import type { HapticPort } from "./haptics.js";
import {
  localPointerPosition,
  type StoryEvent,
  StoryPlayer,
  startStoryLoop,
} from "./player.js";

function makeSlide(overrides: Partial<Slide> = {}): Slide {
  return {
    id: overrides.id ?? "slide-1",
    kind: overrides.kind ?? "cover",
    chapter: overrides.chapter ?? "year",
    durationMs: overrides.durationMs ?? 1000,
    animationMs: overrides.animationMs ?? 0,
    title: overrides.title ?? "Слайд",
    lines: overrides.lines ?? [],
    stats: overrides.stats ?? [],
    ...overrides,
  };
}

function makePlayer(
  slides: Slide[],
  options: Partial<ConstructorParameters<typeof StoryPlayer>[0]> = {},
) {
  const events: StoryEvent[] = [];
  const hapticsCalls: string[] = [];
  const haptics: HapticPort = {
    impact(style = "light") {
      hapticsCalls.push(`impact:${style}`);
    },
    selectionChanged() {
      hapticsCalls.push("selection");
    },
    notification(type) {
      hapticsCalls.push(`notification:${type}`);
    },
  };
  let now = 1000;
  const player = new StoryPlayer({
    slides,
    haptics,
    now: () => now,
    viewportWidth: 375,
    onEvent: (event) => events.push(event),
    ...options,
  });
  return {
    player,
    events,
    hapticsCalls,
    setNow(value: number) {
      now = value;
    },
  };
}

describe("StoryPlayer", () => {
  it("advances strictly through visible slides and reports progress per slide", () => {
    const { player, events } = makePlayer([
      makeSlide({ id: "a", durationMs: 1000 }),
      makeSlide({ id: "b", durationMs: 500 }),
    ]);

    expect(player.progress()).toEqual([0, 0]);
    player.advance(400);
    expect(player.index).toBe(0);
    expect(player.progress()).toEqual([0.4, 0]);
    player.advance(700);
    expect(player.index).toBe(1);
    expect(player.progress()).toEqual([1, 0]);
    expect(events.filter((event) => event.type === "slide")).toHaveLength(1);
    player.advance(500);
    expect(player.isFinished).toBe(true);
    expect(player.progress()).toEqual([1, 1]);
    expect(events.some((event) => event.type === "completed")).toBe(true);
  });

  it("starts from initial index and handles empty slides gracefully", () => {
    const { player } = makePlayer(
      [makeSlide({ id: "a" }), makeSlide({ id: "b" }), makeSlide({ id: "c" })],
      { initialIndex: 1 },
    );
    expect(player.index).toBe(1);
    expect(player.progress()).toEqual([1, 0, 0]);

    const empty = makePlayer([]);
    expect(empty.player.current).toBeUndefined();
    expect(empty.player.isFinished).toBe(true);
    empty.player.advance(1000);
    expect(empty.player.progress()).toEqual([]);
  });
});

describe("StoryPlayer", () => {
  it("rule 1: pointer hold pauses playback and releasing after hold does not flip slide", () => {
    const { player, setNow } = makePlayer([
      makeSlide({ id: "a", durationMs: 1000 }),
      makeSlide({ id: "b" }),
    ]);

    setNow(1000);
    player.pointerDown(300, 200);
    expect(player.paused).toBe(true);
    expect(player.pauseReasonsList).toContain("hold");
    player.advance(5000);
    expect(player.index).toBe(0);
    expect(player.elapsedMs).toBe(0);

    setNow(1400);
    player.pointerUp(300, 200);
    expect(player.paused).toBe(false);
    expect(player.index).toBe(0);
    expect(player.elapsedMs).toBe(0);

    player.advance(400);
    expect(player.elapsedMs).toBe(400);
  });

  it("rule 1: short tap right advances and short tap left goes back", () => {
    const { player, setNow } = makePlayer([
      makeSlide({ id: "a" }),
      makeSlide({ id: "b" }),
    ]);

    setNow(1000);
    player.pointerDown(300, 100);
    setNow(1040);
    player.pointerUp(300, 100);
    expect(player.index).toBe(1);

    setNow(2000);
    player.pointerDown(40, 100);
    setNow(2040);
    player.pointerUp(40, 100);
    expect(player.index).toBe(0);
  });

  it("rule 2: visibility hide and Telegram deactivated/activated pause and resume", () => {
    const { player } = makePlayer([
      makeSlide({ id: "a", durationMs: 1000 }),
      makeSlide({ id: "b" }),
    ]);

    player.setHidden(true);
    expect(player.paused).toBe(true);
    player.advance(1000);
    expect(player.elapsedMs).toBe(0);
    player.setHidden(false);
    player.advance(300);
    expect(player.elapsedMs).toBe(300);

    player.setTelegramActive(false);
    expect(player.paused).toBe(true);
    player.advance(1000);
    expect(player.elapsedMs).toBe(300);
    expect(player.index).toBe(0);
    player.setTelegramActive(true);
    player.advance(800);
    expect(player.index).toBe(1);

    player.setManualPaused(true);
    player.advance(1000);
    expect(player.index).toBe(1);
    player.setManualPaused(false);
    player.setHidden(true);
    player.setHidden(false);
    player.setTelegramActive(false);
    player.setTelegramActive(true);
    player.setManualPaused(true);
    player.setManualPaused(false);
    player.advance(1000);
    expect(player.isFinished).toBe(true);
  });

  it("rule 3: interactive slide does not auto-advance before interaction completes", () => {
    const { player, events } = makePlayer([
      makeSlide({
        id: "quiz",
        chapter: "year",
        durationMs: 500,
        interactive: { id: "guess", label: "Угадать", kind: "custom" },
      }),
      makeSlide({ id: "next", chapter: "personal" }),
    ]);

    expect(player.interactionRequired).toBe(true);
    player.advance(1000);
    player.advance(5000);
    expect(player.index).toBe(0);
    expect(player.elapsedMs).toBe(0);
    expect(player.progress()[0]).toBe(0);

    player.markInteractionComplete();
    expect(player.interactionRequired).toBe(false);
    expect(
      events.some(
        (event) =>
          event.type === "interaction-completed" &&
          event.interactionId === "guess",
      ),
    ).toBe(true);
    player.markInteractionComplete();
    expect(
      events.filter((event) => event.type === "interaction-completed"),
    ).toHaveLength(1);
    player.advance(500);
    expect(player.index).toBe(1);
  });

  it("rule 3: manual taps, swipes, keys and chapter jumps do not bypass a required interaction", () => {
    const { player } = makePlayer([
      makeSlide({
        id: "quiz",
        chapter: "year",
        durationMs: 500,
        interactive: { id: "guess", label: "Угадать", kind: "custom" },
      }),
      makeSlide({ id: "next", chapter: "personal", durationMs: 500 }),
    ]);

    player.tapNext();
    player.nextSlide();
    player.handleKey("ArrowRight");
    player.goToNextChapter();
    player.pointerDown(300, 100);
    player.pointerUp(300, 100);
    expect(player.index).toBe(0);

    player.markInteractionComplete();
    player.tapNext();
    expect(player.index).toBe(1);

    player.replay();
    expect(player.interactionRequired).toBe(false);
    player.nextSlide();
    expect(player.index).toBe(1);
  });

  it("rule 4: tap during animation skips animation instantly without advancing, next tap advances", () => {
    const { player, events, hapticsCalls } = makePlayer([
      makeSlide({ id: "a", animationMs: 600, durationMs: 3000 }),
      makeSlide({ id: "b", animationMs: 0 }),
    ]);

    expect(player.animationDone).toBe(false);
    player.tapNext();
    expect(player.index).toBe(0);
    expect(player.animationDone).toBe(true);
    expect(events.some((event) => event.type === "animation-skipped")).toBe(
      true,
    );
    expect(hapticsCalls).toContain("selection");

    player.tapNext();
    expect(player.index).toBe(1);
  });

  it("rule 4: reduced motion treats animation as instantly done", () => {
    const { player } = makePlayer(
      [makeSlide({ id: "a", animationMs: 500 }), makeSlide({ id: "b" })],
      { reducedMotion: true },
    );
    expect(player.animationDone).toBe(true);
    player.tapNext();
    expect(player.index).toBe(1);
  });

  it("rule 5: replay remembers completed interactions without mandatory obstacles", () => {
    const interactiveSlide = makeSlide({
      id: "reveal",
      durationMs: 1000,
      interactive: { id: "archetype-reveal", label: "Открыть", kind: "reveal" },
    });
    const { player } = makePlayer([
      interactiveSlide,
      makeSlide({ id: "end", durationMs: 1000 }),
    ]);

    player.advance(1000);
    expect(player.index).toBe(0);
    player.markInteractionComplete();
    player.advance(1000);
    expect(player.index).toBe(1);
    player.advance(1000);
    expect(player.isFinished).toBe(true);

    player.replay();
    expect(player.index).toBe(0);
    expect(player.isFinished).toBe(false);
    expect(player.interactionRequired).toBe(false);
    player.advance(1000);
    expect(player.index).toBe(1);

    const secondPass = makePlayer(
      [interactiveSlide, makeSlide({ id: "end" })],
      { completedInteractions: ["archetype-reveal"] },
    );
    expect(secondPass.player.interactionRequired).toBe(false);
    secondPass.player.advance(1000);
    expect(secondPass.player.index).toBe(1);
  });
});

describe("StoryPlayer", () => {
  const chapterSlides = [
    makeSlide({ id: "year-1", chapter: "year" }),
    makeSlide({ id: "year-2", chapter: "year" }),
    makeSlide({ id: "personal-1", chapter: "personal" }),
    makeSlide({ id: "auction-1", chapter: "auction" }),
    makeSlide({ id: "share-1", chapter: "share" }),
  ];

  it("skips absent chapters when moving to the next chapter and goes back", () => {
    const { player } = makePlayer(chapterSlides);
    expect(player.current?.chapter).toBe("year");
    expect(player.goToNextChapter()).toBe(true);
    expect(player.index).toBe(2);
    expect(player.current?.chapter).toBe("personal");
    expect(player.goToNextChapter()).toBe(true);
    expect(player.current?.chapter).toBe("auction");
    expect(player.goToNextChapter()).toBe(true);
    expect(player.current?.chapter).toBe("share");
    expect(player.goToNextChapter()).toBe(false);

    expect(player.goToPreviousChapter()).toBe(true);
    expect(player.current?.chapter).toBe("auction");
    expect(player.goToPreviousChapter()).toBe(true);
    expect(player.current?.chapter).toBe("personal");
    expect(player.goToPreviousChapter()).toBe(true);
    expect(player.current?.chapter).toBe("year");
    expect(player.goToPreviousChapter()).toBe(false);
  });

  it("supports keyboard arrows and Enter/Space", () => {
    const { player } = makePlayer(chapterSlides);
    expect(player.handleKey("ArrowRight")).toBe(true);
    expect(player.index).toBe(1);
    expect(player.handleKey("Enter")).toBe(true);
    expect(player.index).toBe(2);
    expect(player.handleKey(" ")).toBe(true);
    expect(player.index).toBe(3);
    expect(player.handleKey("ArrowLeft")).toBe(true);
    expect(player.index).toBe(2);
    expect(player.handleKey("Escape")).toBe(false);
  });

  it("swipes horizontally but ignores vertical gestures and small moves", () => {
    const { player, setNow } = makePlayer(chapterSlides);
    setNow(1000);
    player.pointerDown(300, 100);
    player.pointerMove(190, 102);
    player.pointerUp(190, 102);
    expect(player.index).toBe(1);

    setNow(2000);
    player.pointerDown(100, 100);
    player.pointerMove(240, 100);
    player.pointerUp(240, 100);
    expect(player.index).toBe(0);

    setNow(3000);
    player.pointerDown(200, 100);
    player.pointerMove(200, 240);
    player.pointerUp(200, 240);
    expect(player.index).toBe(0);

    setNow(4000);
    player.pointerDown(200, 100);
    player.pointerMove(215, 100);
    player.pointerUp(215, 100);
    expect(player.index).toBe(0);
  });

  it("uses updated viewport width and local pointer coordinates", () => {
    expect(
      localPointerPosition(460, 50, { left: 430, top: 20, width: 420 }),
    ).toEqual({ x: 30, y: 30, width: 420 });
    expect(
      localPointerPosition(460, 50, { left: 0, top: 0, width: 0 }).width,
    ).toBe(375);

    const { player } = makePlayer([
      makeSlide({ id: "a" }),
      makeSlide({ id: "b" }),
    ]);
    player.setViewportWidth(1000);
    player.pointerDown(300, 100);
    player.pointerUp(300, 100);
    expect(player.index).toBe(0);

    player.setViewportWidth(375);
    player.pointerDown(300, 100);
    player.pointerUp(300, 100);
    expect(player.index).toBe(1);
  });

  it("pointer cancel removes hold pause without navigating", () => {
    const { player } = makePlayer(chapterSlides);
    player.pointerDown(300, 100);
    expect(player.paused).toBe(true);
    player.pointerCancel();
    expect(player.paused).toBe(false);
    expect(player.index).toBe(0);
  });

  it("startStoryLoop advances with capped frame delta and stops on cleanup", () => {
    const { player } = makePlayer([
      makeSlide({ id: "a", durationMs: 1000 }),
      makeSlide({ id: "b", durationMs: 1000 }),
    ]);
    const loop: {
      scheduled: ((time: number) => void) | null;
      cancelled: number | null;
    } = { scheduled: null, cancelled: null };
    const stop = startStoryLoop(
      player,
      (callback) => {
        loop.scheduled = callback;
        return 7;
      },
      (handle) => {
        loop.cancelled = handle;
      },
      250,
    );
    loop.scheduled?.(0);
    const firstFrame = loop.scheduled;
    firstFrame?.(1000);
    expect(player.elapsedMs).toBe(250);
    firstFrame?.(2000);
    expect(player.elapsedMs).toBe(500);
    expect(player.index).toBe(0);
    stop();
    expect(loop.cancelled).toBe(7);
  });
});
