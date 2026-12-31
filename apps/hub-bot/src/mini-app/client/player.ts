import {
  barsInteractionId,
  cinemaInteractionId,
  portraitInteractionId,
  type Slide,
} from "./deck.js";
import { type HapticPort, noopHaptics } from "./haptics.js";

// Движок плеера сторис (PER-981, PER-977, PER-978): неблокирующие
// интерактивы, 2 такта внутри слайда, финал без таймера, 5 UX-правил.
export type PauseReason = "hold" | "hidden" | "telegram_inactive" | "manual";

export type StoryEvent =
  | {
      type: "slide";
      index: number;
      previousIndex: number | null;
      slide: Slide;
    }
  | { type: "progress"; index: number; progress: number[]; paused: boolean }
  | { type: "beat"; index: number; beat: 0 | 1 }
  | { type: "completed" }
  | { type: "animation-skipped"; slideId: string }
  | {
      type: "interaction-completed";
      slideId: string;
      interactionId: string;
      auto?: boolean;
    }
  | {
      type: "interaction-updated";
      slideId: string;
      interactionId: string;
    }
  | { type: "replayed" };

export type StoryPlayerOptions = {
  slides: readonly Slide[];
  initialIndex?: number;
  haptics?: HapticPort;
  reducedMotion?: boolean;
  completedInteractions?: Iterable<string>;
  viewportWidth?: number;
  holdThresholdMs?: number;
  swipeThresholdPx?: number;
  rouletteTitles?: readonly string[];
  random?: () => number;
  now?: () => number;
  onEvent?: (event: StoryEvent) => void;
};

type PointerState = {
  startX: number;
  startY: number;
  startTime: number;
  moved: boolean;
};

const defaultHoldThresholdMs = 250;
const defaultSwipeThresholdPx = 48;
const defaultViewportWidth = 375;
const moveTolerancePx = 10;

// Пауза перед мягким раскрытием результата на автопоказе и минимальный
// остаток кадра после ручного выбора (PER-977 §6).
export const autoRevealMs: Readonly<Record<string, number>> = {
  [barsInteractionId]: 2600,
  [cinemaInteractionId]: 3400,
  [portraitInteractionId]: 2600,
};

export type PointerRect = {
  left: number;
  top: number;
  width: number;
};

export function localPointerPosition(
  clientX: number,
  clientY: number,
  rect: PointerRect,
): { x: number; y: number; width: number } {
  return {
    x: clientX - rect.left,
    y: clientY - rect.top,
    width: rect.width > 0 ? rect.width : defaultViewportWidth,
  };
}

function clamp01(value: number): number {
  if (Number.isNaN(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

function formatMovieTitle(title: string): string {
  return title.startsWith("«") || title.startsWith('"') ? title : `«${title}»`;
}

export class StoryPlayer {
  readonly slides: readonly Slide[];
  private readonly haptics: HapticPort;
  private readonly reducedMotion: boolean;
  private readonly completedInteractions: Set<string>;
  private readonly rouletteTitles: readonly string[];
  private readonly random: () => number;
  private viewportWidth: number;
  private readonly holdThresholdMs: number;
  private readonly swipeThresholdPx: number;
  private readonly now: () => number;
  private readonly onEvent: ((event: StoryEvent) => void) | undefined;
  private readonly pauseReasons = new Set<PauseReason>();
  private pointer: PointerState | null = null;
  private currentIndex = 0;
  private elapsed = 0;
  private animationSkipped = false;
  private finished = false;
  private beat: 0 | 1 = 0;
  private barsAnswer: number | null = null;
  private moviePick: string | null = null;
  private portraitFlipped = false;

  constructor(options: StoryPlayerOptions) {
    this.slides = options.slides;
    this.haptics = options.haptics ?? noopHaptics;
    this.reducedMotion = options.reducedMotion === true;
    this.completedInteractions = new Set(options.completedInteractions ?? []);
    this.rouletteTitles = options.rouletteTitles ?? [];
    this.random = options.random ?? (() => Math.random());
    this.viewportWidth = options.viewportWidth ?? defaultViewportWidth;
    this.holdThresholdMs = options.holdThresholdMs ?? defaultHoldThresholdMs;
    this.swipeThresholdPx = options.swipeThresholdPx ?? defaultSwipeThresholdPx;
    this.now = options.now ?? (() => Date.now());
    this.onEvent = options.onEvent;
    const initial = options.initialIndex ?? 0;
    if (this.slides.length === 0) {
      this.finished = true;
    } else {
      this.currentIndex = Math.min(
        Math.max(0, Math.floor(initial)),
        this.slides.length - 1,
      );
    }
  }

  get index(): number {
    return this.currentIndex;
  }

  get current(): Slide | undefined {
    return this.slides[this.currentIndex];
  }

  get elapsedMs(): number {
    return this.elapsed;
  }

  get currentBeat(): 0 | 1 {
    return this.beat;
  }

  get paused(): boolean {
    return this.pauseReasons.size > 0;
  }

  get pauseReasonsList(): PauseReason[] {
    return [...this.pauseReasons];
  }

  get isFinished(): boolean {
    return this.finished;
  }

  get isTerminal(): boolean {
    const slide = this.current;
    return slide !== undefined && Math.max(0, slide.durationMs) === 0;
  }

  get animationDone(): boolean {
    const slide = this.current;
    if (slide === undefined) return true;
    if (this.reducedMotion || this.animationSkipped) return true;
    const animationMs = Math.max(0, slide.animationMs);
    return animationMs === 0 || this.elapsed >= animationMs;
  }

  get interactionRequired(): boolean {
    const slide = this.current;
    if (slide?.interactive === undefined) return false;
    return !this.completedInteractions.has(slide.interactive.id);
  }

  get completedInteractionIds(): string[] {
    return [...this.completedInteractions];
  }

  get currentBarsAnswer(): number | null {
    if (this.barsAnswer !== null) return this.barsAnswer;
    return this.completedInteractions.has(barsInteractionId) ? 15 : null;
  }

  get currentMoviePick(): string | null {
    if (this.moviePick !== null) return this.moviePick;
    if (!this.completedInteractions.has(cinemaInteractionId)) return null;
    return this.rouletteTitles[0] ?? "Случайный фильм";
  }

  get currentPortraitFlipped(): boolean {
    return (
      this.portraitFlipped ||
      this.completedInteractions.has(portraitInteractionId)
    );
  }

  setViewportWidth(width: number): void {
    if (Number.isFinite(width) && width > 0) {
      this.viewportWidth = width;
    }
  }

  progress(): number[] {
    if (this.slides.length === 0) return [];
    return this.slides.map((slide, index) => {
      if (this.finished) return 1;
      if (index < this.currentIndex) return 1;
      if (index > this.currentIndex) return 0;
      const duration = Math.max(0, slide.durationMs);
      if (duration === 0) return 1;
      return clamp01(this.elapsed / duration);
    });
  }

  advance(deltaMs: number): void {
    if (this.finished || this.slides.length === 0) return;
    if (this.pauseReasons.size > 0) return;
    const slide = this.current;
    if (slide === undefined) return;
    const duration = Math.max(0, slide.durationMs);
    // Финал без таймера: durationMs = 0 — кадр не перелистывается сам.
    if (duration === 0) return;
    const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    if (delta === 0) return;
    this.elapsed += delta;
    if (
      slide.twoBeats === true &&
      this.beat === 0 &&
      this.elapsed >= duration / 2
    ) {
      this.beat = 1;
      this.onEvent?.({
        type: "beat",
        index: this.currentIndex,
        beat: this.beat,
      });
    }
    this.autoRevealIfDue(slide, duration);
    if (this.elapsed >= duration) {
      this.moveTo(this.currentIndex + 1);
      return;
    }
    this.emitProgress();
  }

  private autoRevealIfDue(slide: Slide, duration: number): void {
    const interaction = slide.interactive;
    if (interaction === undefined) return;
    if (this.completedInteractions.has(interaction.id)) return;
    const revealAfter =
      autoRevealMs[interaction.id] ?? Math.min(3000, duration * 0.5);
    if (this.elapsed < revealAfter) return;
    this.completeInteraction(interaction.id, true);
  }

  private emitProgress(): void {
    this.onEvent?.({
      type: "progress",
      index: this.currentIndex,
      progress: this.progress(),
      paused: this.paused,
    });
  }

  private emitSlide(previousIndex: number | null): void {
    const slide = this.current;
    if (slide === undefined) return;
    this.onEvent?.({
      type: "slide",
      index: this.currentIndex,
      previousIndex,
      slide,
    });
    this.emitProgress();
  }

  private moveTo(target: number): void {
    const previous = this.currentIndex;
    if (target >= this.slides.length) {
      this.finished = true;
      this.elapsed = 0;
      this.animationSkipped = false;
      this.beat = 0;
      this.onEvent?.({
        type: "progress",
        index: this.currentIndex,
        progress: this.progress(),
        paused: this.paused,
      });
      this.onEvent?.({ type: "completed" });
      return;
    }
    const next = Math.max(0, target);
    this.currentIndex = next;
    this.elapsed = 0;
    this.animationSkipped = false;
    this.beat = 0;
    this.finished = false;
    this.haptics.impact("light");
    this.emitSlide(previous);
  }

  nextSlide(): void {
    if (this.slides.length === 0) return;
    if (this.finished) return;
    if (this.isTerminal) return;
    this.moveTo(this.currentIndex + 1);
  }

  prevSlide(): void {
    if (this.slides.length === 0 || this.finished) return;
    if (this.currentIndex === 0) {
      this.elapsed = 0;
      this.animationSkipped = false;
      this.beat = 0;
      this.emitProgress();
      return;
    }
    this.moveTo(this.currentIndex - 1);
  }

  skipAnimation(): boolean {
    if (this.animationDone) return false;
    this.animationSkipped = true;
    const slide = this.current;
    if (slide !== undefined) {
      this.onEvent?.({ type: "animation-skipped", slideId: slide.id });
    }
    this.haptics.selectionChanged();
    this.emitProgress();
    return true;
  }

  // Тап вправо: пропускает анимацию, следующий тап листает (правило 4).
  tapNext(): void {
    if (this.finished || this.slides.length === 0) return;
    if (this.isTerminal) return;
    if (!this.animationDone) {
      this.skipAnimation();
      return;
    }
    this.nextSlide();
  }

  tapPrev(): void {
    this.prevSlide();
  }

  // Тап в центр: переключает 2-й такт либо пропускает анимацию/листает.
  tapCenter(): void {
    if (this.finished || this.slides.length === 0) return;
    const slide = this.current;
    if (slide === undefined) return;
    if (slide.twoBeats === true) {
      this.toggleBeat();
      return;
    }
    this.tapNext();
  }

  toggleBeat(): void {
    const slide = this.current;
    if (slide === undefined || slide.twoBeats !== true) return;
    if (this.isTerminal) return;
    const duration = Math.max(0, slide.durationMs);
    if (this.beat === 0) {
      this.beat = 1;
      this.elapsed = Math.max(this.elapsed, duration / 2);
    } else {
      this.beat = 0;
      this.elapsed = 0;
    }
    this.animationSkipped = true;
    this.onEvent?.({
      type: "beat",
      index: this.currentIndex,
      beat: this.beat,
    });
    this.haptics.selectionChanged();
    this.emitProgress();
  }

  answerBars(value: number): void {
    if (!Number.isFinite(value)) return;
    this.barsAnswer = value;
    this.completeInteraction(barsInteractionId, false);
  }

  spinCinema(): void {
    const titles = this.rouletteTitles.filter((title) => title.trim() !== "");
    if (titles.length > 0) {
      const previousPick = this.currentMoviePick;
      const candidates =
        titles.length > 1 && previousPick !== null
          ? titles.filter(
              (title) =>
                title !== previousPick &&
                formatMovieTitle(title) !== previousPick,
            )
          : titles;
      const pool = candidates.length > 0 ? candidates : titles;
      const pick = Math.min(
        pool.length - 1,
        Math.max(0, Math.floor(this.random() * pool.length)),
      );
      const chosen = pool[pick] ?? pool[0] ?? "";
      this.moviePick = formatMovieTitle(chosen);
    } else {
      this.moviePick = "«Случайный фильм»";
    }
    this.completeInteraction(cinemaInteractionId, false);
  }

  flipPortrait(): void {
    this.portraitFlipped = true;
    this.completeInteraction(portraitInteractionId, false);
  }

  completeInteraction(interactionId: string, auto: boolean): void {
    const slide = this.current;
    if (slide?.interactive?.id !== interactionId) return;
    const alreadyCompleted = this.completedInteractions.has(interactionId);
    if (alreadyCompleted && auto) return;
    if (alreadyCompleted) {
      if (interactionId === barsInteractionId) this.barsAnswer ??= 15;
      if (interactionId === cinemaInteractionId)
        this.moviePick ??= "«Случайный фильм»";
      if (interactionId === portraitInteractionId) this.portraitFlipped = true;
      this.resetReadPause(slide, interactionId);
      this.onEvent?.({
        type: "interaction-updated",
        slideId: slide.id,
        interactionId,
      });
      this.haptics.impact("light");
      this.emitProgress();
      return;
    }
    if (auto) {
      if (interactionId === barsInteractionId) this.barsAnswer ??= 15;
      if (interactionId === cinemaInteractionId) {
        if (this.moviePick === null) {
          const titles = this.rouletteTitles.filter(
            (title) => title.trim() !== "",
          );
          const chosen =
            titles.length > 0
              ? (titles[
                  Math.min(
                    titles.length - 1,
                    Math.max(0, Math.floor(this.random() * titles.length)),
                  )
                ] ??
                titles[0] ??
                "")
              : "Случайный фильм";
          this.moviePick = formatMovieTitle(chosen);
        }
      }
      if (interactionId === portraitInteractionId) this.portraitFlipped = true;
    } else {
      if (interactionId === barsInteractionId) this.barsAnswer ??= 15;
      if (interactionId === cinemaInteractionId)
        this.moviePick ??= "«Случайный фильм»";
      if (interactionId === portraitInteractionId) this.portraitFlipped = true;
      this.resetReadPause(slide, interactionId);
    }
    this.completedInteractions.add(interactionId);
    this.onEvent?.({
      type: "interaction-completed",
      slideId: slide.id,
      interactionId,
      auto,
    });
    this.haptics.notification("success");
    this.emitProgress();
  }

  private resetReadPause(slide: Slide, interactionId: string): void {
    const slideDuration = Math.max(0, slide.durationMs);
    const readPause = autoRevealMs[interactionId] ?? 2600;
    if (slideDuration > 0) {
      this.elapsed = Math.min(
        this.elapsed,
        Math.max(0, slideDuration - readPause),
      );
    }
  }

  markInteractionComplete(): void {
    const interaction = this.current?.interactive;
    if (interaction === undefined) return;
    this.completeInteraction(interaction.id, false);
  }

  handleKey(key: string): boolean {
    if (key === "ArrowRight" || key === "Enter" || key === " ") {
      this.nextSlide();
      return true;
    }
    if (key === "ArrowLeft") {
      this.prevSlide();
      return true;
    }
    return false;
  }

  goToNextChapter(): boolean {
    if (this.finished || this.slides.length === 0) return false;
    const slide = this.current;
    if (slide === undefined) return false;
    for (
      let index = this.currentIndex + 1;
      index < this.slides.length;
      index++
    ) {
      const candidate = this.slides[index];
      if (candidate !== undefined && candidate.chapter !== slide.chapter) {
        this.moveTo(index);
        return true;
      }
    }
    return false;
  }

  goToPreviousChapter(): boolean {
    if (this.slides.length === 0) return false;
    const slide = this.current;
    if (slide === undefined) return false;
    if (this.finished) {
      this.replay();
      return true;
    }
    for (let index = this.currentIndex - 1; index >= 0; index--) {
      const candidate = this.slides[index];
      if (candidate !== undefined && candidate.chapter !== slide.chapter) {
        let first = index;
        while (
          first > 0 &&
          this.slides[first - 1]?.chapter === candidate.chapter
        ) {
          first -= 1;
        }
        this.moveTo(first);
        return true;
      }
    }
    return false;
  }

  replay(): void {
    this.pauseReasons.clear();
    this.pointer = null;
    this.currentIndex = 0;
    this.elapsed = 0;
    this.animationSkipped = false;
    this.beat = 0;
    this.finished = this.slides.length === 0;
    this.onEvent?.({ type: "replayed" });
    this.emitSlide(null);
  }

  pointerDown(x: number, y: number): void {
    if (this.finished || this.slides.length === 0) return;
    this.pauseReasons.add("hold");
    this.pointer = {
      startX: x,
      startY: y,
      startTime: this.now(),
      moved: false,
    };
    this.emitProgress();
  }

  pointerMove(x: number, y: number): void {
    if (this.pointer === null) return;
    const dx = Math.abs(x - this.pointer.startX);
    const dy = Math.abs(y - this.pointer.startY);
    if (dx > moveTolerancePx || dy > moveTolerancePx) {
      this.pointer.moved = true;
    }
  }

  pointerUp(x: number, y: number): void {
    const pointer = this.pointer;
    this.pointer = null;
    this.pauseReasons.delete("hold");
    if (pointer === null) {
      this.emitProgress();
      return;
    }
    const dx = x - pointer.startX;
    const dy = y - pointer.startY;
    const elapsed = this.now() - pointer.startTime;
    if (this.finished) {
      this.emitProgress();
      return;
    }
    if (Math.abs(dx) >= this.swipeThresholdPx && Math.abs(dx) > Math.abs(dy)) {
      if (dx < 0) {
        this.nextSlide();
      } else {
        this.prevSlide();
      }
      this.haptics.selectionChanged();
      return;
    }
    if (pointer.moved) {
      this.emitProgress();
      return;
    }
    if (elapsed >= this.holdThresholdMs) {
      this.emitProgress();
      return;
    }
    if (x < this.viewportWidth * 0.25) {
      this.tapPrev();
    } else if (x > this.viewportWidth * 0.75) {
      this.tapNext();
    } else {
      this.tapCenter();
    }
    this.emitProgress();
  }

  pointerCancel(): void {
    this.pointer = null;
    this.pauseReasons.delete("hold");
    this.emitProgress();
  }

  setHidden(hidden: boolean): void {
    this.setReason("hidden", hidden);
  }

  setTelegramActive(active: boolean): void {
    this.setReason("telegram_inactive", !active);
  }

  setManualPaused(paused: boolean): void {
    this.setReason("manual", paused);
  }

  private setReason(reason: PauseReason, active: boolean): void {
    if (active) {
      this.pauseReasons.add(reason);
    } else {
      this.pauseReasons.delete(reason);
    }
    this.emitProgress();
  }
}

export function startStoryLoop(
  player: StoryPlayer,
  requestFrame: (callback: (time: number) => void) => number,
  cancelFrame: (handle: number) => void,
  maxFrameMs = 250,
): () => void {
  let stopped = false;
  let last: number | null = null;
  let handle = 0;
  const tick = (time: number): void => {
    if (stopped) return;
    if (last !== null) {
      const delta = Math.min(Math.max(0, time - last), maxFrameMs);
      player.advance(delta);
    }
    last = time;
    handle = requestFrame(tick);
  };
  handle = requestFrame(tick);
  return () => {
    stopped = true;
    cancelFrame(handle);
  };
}
