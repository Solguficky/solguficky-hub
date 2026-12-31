import type { Slide } from "./deck.js";
import { type HapticPort, noopHaptics } from "./haptics.js";

// Движок плеера сторис (PER-981, PER-951 §1.2): чистый TS без DOM —
// привязка к DOM/Telegram живёт в `main.ts`, а таймер, навигация, паузы,
// интерактивные слайды и жесты проверяются детерминированно в unit-тестах.
export type PauseReason = "hold" | "hidden" | "telegram_inactive" | "manual";

export type StoryEvent =
  | {
      type: "slide";
      index: number;
      previousIndex: number | null;
      slide: Slide;
    }
  | { type: "progress"; index: number; progress: number[]; paused: boolean }
  | { type: "completed" }
  | { type: "animation-skipped"; slideId: string }
  | { type: "interaction-completed"; slideId: string; interactionId: string }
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

export class StoryPlayer {
  readonly slides: readonly Slide[];
  private readonly haptics: HapticPort;
  private readonly reducedMotion: boolean;
  private readonly completedInteractions: Set<string>;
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

  constructor(options: StoryPlayerOptions) {
    this.slides = options.slides;
    this.haptics = options.haptics ?? noopHaptics;
    this.reducedMotion = options.reducedMotion === true;
    this.completedInteractions = new Set(options.completedInteractions ?? []);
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

  get paused(): boolean {
    return this.pauseReasons.size > 0;
  }

  get pauseReasonsList(): PauseReason[] {
    return [...this.pauseReasons];
  }

  get isFinished(): boolean {
    return this.finished;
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
      if (duration === 0) return this.elapsed >= 0 ? 1 : 0;
      return clamp01(this.elapsed / duration);
    });
  }

  advance(deltaMs: number): void {
    if (this.finished || this.slides.length === 0) return;
    if (this.pauseReasons.size > 0) return;
    const slide = this.current;
    if (slide === undefined) return;
    // Интерактивный слайд не тикает, пока взаимодействие не завершено
    // (PER-951 §1.2, правило 3).
    if (this.interactionRequired) return;
    const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    if (delta === 0) return;
    this.elapsed += delta;
    const duration = Math.max(0, slide.durationMs);
    if (this.elapsed >= duration) {
      this.moveTo(this.currentIndex + 1);
      return;
    }
    this.emitProgress();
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
    this.finished = false;
    this.haptics.impact("light");
    this.emitSlide(previous);
  }

  nextSlide(): void {
    if (this.slides.length === 0) return;
    if (this.finished) return;
    // Обязательный интерактив нельзя перелистнуть ни таймером, ни жестом,
    // пока взаимодействие не завершено; на повторе он уже завершён (правило 5).
    if (this.interactionRequired) return;
    this.moveTo(this.currentIndex + 1);
  }

  prevSlide(): void {
    if (this.slides.length === 0 || this.finished) return;
    if (this.currentIndex === 0) {
      this.elapsed = 0;
      this.animationSkipped = false;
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

  // Тап вправо/в центр: сначала мгновенно пропускает анимацию слайда
  // (правило 4), и только следующий тап листает дальше.
  tapNext(): void {
    if (this.finished || this.slides.length === 0) return;
    if (!this.animationDone) {
      this.skipAnimation();
      return;
    }
    this.nextSlide();
  }

  tapPrev(): void {
    this.prevSlide();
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
    if (this.interactionRequired) return false;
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

  markInteractionComplete(): void {
    const slide = this.current;
    const interaction = slide?.interactive;
    if (slide === undefined || interaction === undefined) return;
    if (this.completedInteractions.has(interaction.id)) return;
    this.completedInteractions.add(interaction.id);
    this.onEvent?.({
      type: "interaction-completed",
      slideId: slide.id,
      interactionId: interaction.id,
    });
    this.haptics.notification("success");
    this.emitProgress();
  }

  // Правило 5: повторный просмотр не воспроизводит обязательные
  // интерактивные препятствия — завершённые интерактивы помнятся.
  replay(): void {
    this.pauseReasons.clear();
    this.pointer = null;
    this.currentIndex = 0;
    this.elapsed = 0;
    this.animationSkipped = false;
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
    // Долгое удержание пальца — это пауза, а не тап: отпускание не
    // перелистывает слайд (правило 1).
    if (elapsed >= this.holdThresholdMs) {
      this.emitProgress();
      return;
    }
    if (x < this.viewportWidth * 0.35) {
      this.tapPrev();
    } else {
      this.tapNext();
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

// Цикл requestAnimationFrame для браузера; тесты двигают плеер `advance`
// напрямую, а этот помощник изолирует ограничение шага кадра.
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
