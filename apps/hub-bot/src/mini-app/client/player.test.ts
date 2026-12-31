import { describe, expect, it } from "vitest";
import {
  barsInteractionId,
  cinemaInteractionId,
  portraitInteractionId,
  type Slide,
} from "./deck.js";
import type { HapticPort } from "./haptics.js";
import {
  cancelUserGesture,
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
    tone: overrides.tone ?? "Q",
    index: overrides.index ?? 0,
    durationMs: overrides.durationMs ?? 1000,
    animationMs: overrides.animationMs ?? 0,
    title: overrides.title ?? "Слайд",
    lines: overrides.lines ?? [],
    stats: overrides.stats ?? [],
    ...overrides,
  };
}

function interactiveSlide(
  id: string,
  interactionId: string,
  durationMs = 6800,
): Slide {
  return makeSlide({
    id,
    kind: "community_cinema",
    durationMs,
    interactive: { id: interactionId, label: "Действие", kind: "custom" },
  });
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
    rouletteTitles: ["Первый фильм", "Второй фильм", "Третий фильм"],
    random: () => 0,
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

describe("StoryPlayer: база и ручное листание", () => {
  it("показывает положение в колоде и листает только вручную", () => {
    const { player, events } = makePlayer([
      makeSlide({ id: "a", durationMs: 1000 }),
      makeSlide({ id: "b", durationMs: 500 }),
    ]);
    expect(player.progress()).toEqual([1, 0]);
    player.advance(60000);
    expect(player.index).toBe(0);
    expect(player.elapsedMs).toBe(0);
    expect(player.needsFrame).toBe(false);
    player.nextSlide();
    expect(player.index).toBe(1);
    expect(player.progress()).toEqual([1, 1]);
    expect(events.filter((event) => event.type === "slide")).toHaveLength(1);
    player.nextSlide();
    expect(player.isFinished).toBe(true);
    expect(events.some((event) => event.type === "completed")).toBe(true);
  });

  it("стартует с initialIndex и переживает пустые слайды", () => {
    const { player } = makePlayer(
      [makeSlide({ id: "a" }), makeSlide({ id: "b" }), makeSlide({ id: "c" })],
      { initialIndex: 1 },
    );
    expect(player.index).toBe(1);
    expect(player.progress()).toEqual([1, 1, 0]);
    const empty = makePlayer([]);
    expect(empty.player.current).toBeUndefined();
    expect(empty.player.isFinished).toBe(true);
    expect(empty.player.progress()).toEqual([]);
  });

  it("ожидание 60 секунд не раскрывает интерактив и не листает", () => {
    const { player } = makePlayer([
      interactiveSlide("bars", barsInteractionId, 6800),
      makeSlide({ id: "next" }),
    ]);
    player.advance(60000);
    expect(player.index).toBe(0);
    expect(player.interactionRequired).toBe(true);
    expect(player.currentBarsAnswer).toBeNull();
    expect(player.currentMoviePick).toBeNull();
    expect(player.currentPortraitFlipped).toBe(false);
  });
});

describe("StoryPlayer: 5 UX-правил", () => {
  it("правило 1: удержание ставит на паузу, отпускание не листает", () => {
    const { player, setNow } = makePlayer([
      makeSlide({
        id: "a",
        kind: "calendar",
        twoBeats: true,
        animationMs: 1000,
        durationMs: 6900,
      }),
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
    player.advance(400);
    expect(player.elapsedMs).toBe(400);
  });

  it("правило 1: короткий тап по правому краю вперёд, по левому — назад", () => {
    const { player, setNow } = makePlayer([
      makeSlide({ id: "a" }),
      makeSlide({ id: "b" }),
    ]);
    setNow(1000);
    player.pointerDown(330, 100);
    setNow(1040);
    player.pointerUp(330, 100);
    expect(player.index).toBe(1);
    setNow(2000);
    player.pointerDown(20, 100);
    setNow(2040);
    player.pointerUp(20, 100);
    expect(player.index).toBe(0);
  });

  it("правило 2: скрытие вкладки и Telegram deactivated/activated ставят паузу", () => {
    const { player } = makePlayer([
      makeSlide({
        id: "a",
        kind: "calendar",
        twoBeats: true,
        durationMs: 6900,
      }),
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
    player.setTelegramActive(true);
    player.advance(800);
    expect(player.elapsedMs).toBe(1100);
    player.setManualPaused(true);
    player.advance(1000);
    expect(player.elapsedMs).toBe(1100);
    player.setManualPaused(false);
    player.advance(1000);
    expect(player.elapsedMs).toBe(2100);
    expect(player.index).toBe(0);
  });

  it("правило 4: тап во время анимации пропускает её, следующий тап листает", () => {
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

  it("правило 4: prefers-reduced-motion считает анимацию завершённой", () => {
    const { player } = makePlayer(
      [makeSlide({ id: "a", animationMs: 500 }), makeSlide({ id: "b" })],
      { reducedMotion: true },
    );
    expect(player.animationDone).toBe(true);
    player.tapNext();
    expect(player.index).toBe(1);
  });

  it("правило 5: повтор очищает ответы, фильм, переворот и выполненные действия", () => {
    const bars = makePlayer([
      interactiveSlide("bars", barsInteractionId),
      makeSlide({ id: "end", durationMs: 1000 }),
    ]);
    bars.player.answerBars(15);
    expect(bars.player.interactionRequired).toBe(false);
    expect(bars.player.currentBarsAnswer).toBe(15);
    bars.player.nextSlide();
    expect(bars.player.index).toBe(1);
    bars.player.replay();
    expect(bars.player.index).toBe(0);
    expect(bars.player.interactionRequired).toBe(true);
    expect(bars.player.currentBarsAnswer).toBeNull();
    expect(
      bars.events.filter((event) => event.type === "replayed"),
    ).toHaveLength(1);
  });
});

describe("StoryPlayer: неблокирующие интерактивы", () => {
  it("ручной тап/свайп вперёд листает интерактив, не дожидаясь ответа", () => {
    const { player, setNow } = makePlayer([
      interactiveSlide("bars", barsInteractionId),
      makeSlide({ id: "next" }),
      makeSlide({ id: "next2" }),
    ]);
    setNow(1000);
    player.pointerDown(330, 100);
    setNow(1040);
    player.pointerUp(330, 100);
    expect(player.index).toBe(1);
    const second = makePlayer([
      interactiveSlide("cinema", cinemaInteractionId, 7200),
      makeSlide({ id: "next" }),
    ]);
    second.player.nextSlide();
    expect(second.player.index).toBe(1);
    const third = makePlayer([
      interactiveSlide("portrait", portraitInteractionId),
      makeSlide({ id: "next" }),
    ]);
    third.player.pointerDown(300, 200);
    third.player.pointerMove(150, 200);
    third.player.pointerUp(150, 200);
    expect(third.player.index).toBe(1);
  });

  it("кинорулетка и портрет не раскрываются сами за 60 секунд", () => {
    const cinema = makePlayer([
      interactiveSlide("cinema", cinemaInteractionId, 7200),
      makeSlide({ id: "next" }),
    ]);
    cinema.player.advance(60000);
    expect(cinema.player.currentMoviePick).toBeNull();
    expect(cinema.player.interactionRequired).toBe(true);
    expect(cinema.player.index).toBe(0);

    const portrait = makePlayer([
      interactiveSlide("portrait", portraitInteractionId, 6800),
      makeSlide({ id: "next" }),
    ]);
    portrait.player.advance(60000);
    expect(portrait.player.currentPortraitFlipped).toBe(false);
  });

  it("ручной выбор кино и переворот портрета работают из оверлея", () => {
    const cinema = makePlayer([
      interactiveSlide("cinema", cinemaInteractionId, 7200),
      makeSlide({ id: "next" }),
    ]);
    cinema.player.spinCinema();
    expect(cinema.player.currentMoviePick).toBe("«Первый фильм»");
    expect(cinema.player.interactionRequired).toBe(false);
    cinema.player.spinCinema();
    expect(cinema.player.currentMoviePick).toBe("«Второй фильм»");
    expect(
      cinema.events.filter((event) => event.type === "interaction-completed"),
    ).toHaveLength(1);
    expect(
      cinema.events.some(
        (event) =>
          event.type === "interaction-updated" &&
          event.interactionId === cinemaInteractionId,
      ),
    ).toBe(true);

    const portrait = makePlayer([
      interactiveSlide("portrait", portraitInteractionId, 6800),
      makeSlide({ id: "next" }),
    ]);
    portrait.player.flipPortrait();
    expect(portrait.player.currentPortraitFlipped).toBe(true);
  });

  it("повторный спин Кинорулетки меняет фильм, даёт light-хаптику и не сдвигает часы", () => {
    const { player, events, hapticsCalls } = makePlayer([
      interactiveSlide("cinema", cinemaInteractionId, 7200),
      makeSlide({ id: "next" }),
    ]);
    player.spinCinema();
    expect(player.currentMoviePick).toBe("«Первый фильм»");
    expect(hapticsCalls).toContain("notification:success");
    player.spinCinema();
    expect(player.currentMoviePick).toBe("«Второй фильм»");
    expect(player.elapsedMs).toBe(0);
    expect(hapticsCalls).toContain("impact:light");
    expect(
      events.some(
        (event) =>
          event.type === "interaction-updated" &&
          event.slideId === "cinema" &&
          event.interactionId === cinemaInteractionId,
      ),
    ).toBe(true);
  });

  it("повторный выбор на барах обновляет ответ и эмитит перерисовку", () => {
    const { player, events, hapticsCalls } = makePlayer([
      interactiveSlide("bars", barsInteractionId, 6800),
      makeSlide({ id: "next" }),
    ]);
    player.answerBars(11);
    expect(player.currentBarsAnswer).toBe(11);
    events.length = 0;
    hapticsCalls.length = 0;

    player.answerBars(19);

    expect(player.currentBarsAnswer).toBe(19);
    expect(hapticsCalls).toContain("impact:light");
    expect(
      events.some(
        (event) =>
          event.type === "interaction-updated" &&
          event.interactionId === barsInteractionId,
      ),
    ).toBe(true);
  });
});

describe("StoryPlayer: 2 такта и финал без таймера", () => {
  it("календарь переключает такт на 3450 мс один раз и не листает", () => {
    const { player, events } = makePlayer([
      makeSlide({
        id: "calendar",
        kind: "calendar",
        durationMs: 6900,
        twoBeats: true,
        beatAtMs: 3450,
        beatLabels: ["Все 20 встреч", "Твои встречи"],
      }),
      makeSlide({ id: "next" }),
    ]);
    expect(player.currentBeat).toBe(0);
    player.advance(3449);
    expect(player.currentBeat).toBe(0);
    player.advance(1);
    expect(player.currentBeat).toBe(1);
    expect(
      events.filter((event) => event.type === "beat" && event.beat === 1),
    ).toHaveLength(1);
    player.advance(60000);
    expect(player.index).toBe(0);
    expect(player.currentBeat).toBe(1);
    expect(player.needsFrame).toBe(false);
  });

  it("чат переключает такт на 4300 мс", () => {
    const { player } = makePlayer([
      makeSlide({
        id: "chat",
        kind: "community_chat",
        durationMs: 8600,
        twoBeats: true,
      }),
      makeSlide({ id: "next" }),
    ]);
    player.advance(4299);
    expect(player.currentBeat).toBe(0);
    player.advance(1);
    expect(player.currentBeat).toBe(1);
    expect(player.index).toBe(0);
  });

  it("тап по центру переключает такт вручную и отменяет ожидающий автотакт", () => {
    const { player, setNow } = makePlayer([
      makeSlide({
        id: "chat",
        kind: "community_chat",
        durationMs: 8600,
        twoBeats: true,
      }),
      makeSlide({ id: "next" }),
    ]);
    player.toggleBeat();
    expect(player.currentBeat).toBe(1);
    expect(player.index).toBe(0);
    player.advance(60000);
    expect(player.currentBeat).toBe(1);
    expect(player.index).toBe(0);
    setNow(1000);
    player.pointerDown(187, 100);
    setNow(1050);
    player.pointerUp(187, 100);
    expect(player.index).toBe(0);
    expect(player.currentBeat).toBe(0);
    player.advance(60000);
    expect(player.currentBeat).toBe(0);
  });

  it("финал durationMs = 0: таймер остановлен, кадр не перелистывается сам", () => {
    const { player } = makePlayer([
      makeSlide({ id: "closing", durationMs: 1000 }),
      makeSlide({ id: "final_cards", kind: "final_cards", durationMs: 0 }),
    ]);
    player.nextSlide();
    expect(player.index).toBe(1);
    expect(player.isTerminal).toBe(true);
    expect(player.progress()).toEqual([1, 1]);
    player.advance(60000);
    expect(player.index).toBe(1);
    expect(player.needsFrame).toBe(false);
    player.nextSlide();
    expect(player.index).toBe(1);
    player.tapNext();
    expect(player.index).toBe(1);
    player.replay();
    expect(player.index).toBe(0);
    expect(player.isTerminal).toBe(false);
  });
});

describe("StoryPlayer: навигация и окружение", () => {
  const chapterSlides = [
    makeSlide({ id: "year-1", chapter: "year" }),
    makeSlide({ id: "year-2", chapter: "year" }),
    makeSlide({ id: "music-1", chapter: "music" }),
    makeSlide({ id: "auction-1", chapter: "auction" }),
    makeSlide({ id: "memory-1", chapter: "memory" }),
  ];

  it("пропускает отсутствующие главы вперёд и назад", () => {
    const { player } = makePlayer(chapterSlides);
    expect(player.goToNextChapter()).toBe(true);
    expect(player.current?.chapter).toBe("music");
    expect(player.goToNextChapter()).toBe(true);
    expect(player.current?.chapter).toBe("auction");
    expect(player.goToNextChapter()).toBe(true);
    expect(player.current?.chapter).toBe("memory");
    expect(player.goToNextChapter()).toBe(false);
    expect(player.goToPreviousChapter()).toBe(true);
    expect(player.current?.chapter).toBe("auction");
  });

  it("клавиатура, свайпы, viewport и pointerCancel", () => {
    const { player, setNow } = makePlayer(chapterSlides);
    expect(player.handleKey("ArrowRight")).toBe(true);
    expect(player.index).toBe(1);
    expect(player.handleKey("Enter")).toBe(true);
    expect(player.index).toBe(2);
    expect(player.handleKey(" ")).toBe(true);
    expect(player.index).toBe(3);
    expect(player.handleKey("ArrowLeft")).toBe(true);
    expect(player.index).toBe(2);
    expect(player.handleKey("Escape")).toBe(false);

    setNow(1000);
    player.pointerDown(300, 100);
    player.pointerMove(190, 102);
    player.pointerUp(190, 102);
    expect(player.index).toBe(3);
    setNow(2000);
    player.pointerDown(100, 100);
    player.pointerMove(240, 100);
    player.pointerUp(240, 100);
    expect(player.index).toBe(2);
    setNow(3000);
    player.pointerDown(200, 100);
    player.pointerMove(200, 240);
    player.pointerUp(200, 240);
    expect(player.index).toBe(2);

    expect(
      localPointerPosition(460, 50, { left: 430, top: 20, width: 420 }),
    ).toEqual({ x: 30, y: 30, width: 420 });
    expect(
      localPointerPosition(460, 50, { left: 0, top: 0, width: 0 }).width,
    ).toBe(375);
    player.setViewportWidth(1000);
    player.pointerDown(100, 100);
    player.pointerUp(100, 100);
    expect(player.index).toBe(1);
    player.setViewportWidth(375);
    player.pointerDown(330, 100);
    player.pointerUp(330, 100);
    expect(player.index).toBe(2);
    player.pointerDown(300, 100);
    expect(player.paused).toBe(true);
    player.pointerCancel();
    expect(player.paused).toBe(false);
  });

  it("отмена жеста после хотя бы одного rAF возобновляет цикл и доводит второй такт", () => {
    const { player } = makePlayer([
      makeSlide({
        id: "calendar",
        kind: "calendar",
        durationMs: 6900,
        twoBeats: true,
        beatAtMs: 3450,
      }),
      makeSlide({ id: "next" }),
    ]);
    let pending: ((time: number) => void) | null = null;
    let handleId = 0;
    let starts = 0;
    let stop: (() => void) | null = null;
    const start = (): void => {
      if (stop !== null) return;
      starts += 1;
      stop = startStoryLoop(
        player,
        (callback) => {
          pending = callback;
          handleId += 1;
          return handleId;
        },
        () => {},
        250,
        () => {
          stop = null;
        },
      );
    };
    const frame = (time: number): void => {
      const callback = pending;
      pending = null;
      callback?.(time);
    };

    start();
    frame(0);
    frame(250);
    expect(player.elapsedMs).toBe(250);
    player.pointerDown(180, 300);
    expect(player.paused).toBe(true);
    frame(500);
    expect(stop).toBeNull();
    expect(pending).toBeNull();
    expect(starts).toBe(1);

    cancelUserGesture(player, {
      resumeLoop: start,
      canResume: () => true,
    });
    expect(player.paused).toBe(false);
    expect(starts).toBe(2);
    expect(pending).not.toBeNull();
    let time = 750;
    for (let index = 0; index < 40 && player.currentBeat === 0; index++) {
      if (pending === null) break;
      frame(time);
      time += 250;
    }
    expect(player.currentBeat).toBe(1);
    expect(player.elapsedMs).toBeGreaterThanOrEqual(3450);
  });

  it("на скрытой странице отмена жеста не возобновляет rAF-цикл", () => {
    const { player } = makePlayer([
      makeSlide({
        id: "calendar",
        kind: "calendar",
        durationMs: 6900,
        twoBeats: true,
      }),
      makeSlide({ id: "next" }),
    ]);
    let pending: ((time: number) => void) | null = null;
    let handleId = 0;
    let stops = 0;
    let stop: (() => void) | null = null;
    const start = (): void => {
      if (stop !== null) return;
      stop = startStoryLoop(
        player,
        (callback) => {
          pending = callback;
          handleId += 1;
          return handleId;
        },
        () => {},
        250,
        () => {
          stop = null;
          stops += 1;
        },
      );
    };
    const frame = (time: number): void => {
      const callback = pending;
      pending = null;
      callback?.(time);
    };

    start();
    frame(0);
    player.pointerDown(180, 300);
    frame(250);
    expect(stops).toBe(1);
    expect(pending).toBeNull();
    cancelUserGesture(player, {
      resumeLoop: start,
      canResume: () => false,
    });
    expect(player.paused).toBe(false);
    expect(pending).toBeNull();
    expect(player.elapsedMs).toBe(0);
    expect(player.currentBeat).toBe(0);
    expect(stops).toBe(1);
  });

  it("startStoryLoop ограничивает шаг кадра и сам останавливается после входа", () => {
    const { player } = makePlayer([
      makeSlide({ id: "a", animationMs: 1000, durationMs: 1000 }),
      makeSlide({ id: "b", durationMs: 1000 }),
    ]);
    const loop: {
      scheduled: ((time: number) => void) | null;
      cancelled: number[];
    } = { scheduled: null, cancelled: [] };
    let idle = 0;
    let handleId = 0;
    const stop = startStoryLoop(
      player,
      (callback) => {
        loop.scheduled = callback;
        handleId += 1;
        return handleId;
      },
      (handle) => {
        loop.cancelled.push(handle);
      },
      250,
      () => {
        idle += 1;
      },
    );
    loop.scheduled?.(0);
    loop.scheduled?.(1000);
    expect(player.elapsedMs).toBe(250);
    loop.scheduled?.(2000);
    expect(player.elapsedMs).toBe(500);
    expect(player.needsFrame).toBe(true);
    loop.scheduled?.(3000);
    loop.scheduled?.(4000);
    expect(player.elapsedMs).toBe(1000);
    expect(idle).toBe(1);
    expect(loop.cancelled.length).toBeGreaterThan(0);
    stop();
  });
});
