import {
  barsInteractionId,
  cinemaInteractionId,
  portraitInteractionId,
  type Slide,
} from "./deck.js";
import { type HapticPort, noopHaptics } from "./haptics.js";

// Движок плеера сторис (PER-981, PER-977, PER-978, PER-983): ручное
// листание тапом/свайпом, неблокирующие интерактивы, однократный 2-й такт
// внутри слайда, финал без таймера. Автоперехода и автораскрытия нет.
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

// Однократный переход ко второму такту по кадрам (PER-983, решение
// владельца): календарь/джаз/молоток — 3450 мс, чат — 4300 мс. Слайд
// остаётся на месте, автоперехода на следующий нет.
export const beatAtMs: Readonly<Record<string, number>> = {
  calendar: 3450,
  memory_jazz: 3450,
  community_auction_totals: 3450,
  community_chat: 4300,
};

const defaultBeatAtMs = 3450;

export function beatDelayForSlide(slide: Slide): number {
  if (slide.beatAtMs !== undefined && Number.isFinite(slide.beatAtMs)) {
    return Math.max(0, slide.beatAtMs);
  }
  return beatAtMs[slide.kind] ?? defaultBeatAtMs;
}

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

function formatMovieTitle(title: string): string {
  return title.startsWith("«") || title.startsWith('"') ? title : `«${title}»`;
}

export class StoryPlayer {
  readonly slides: readonly Slide[];
  private readonly haptics: HapticPort;
  private readonly reducedMotion: boolean;
  private readonly completedInteractions = new Set<string>();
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
  private beatAutoDone = false;
  private finished = false;
  private beat: 0 | 1 = 0;
  private barsAnswer: number | null = null;
  private moviePick: string | null = null;
  private portraitFlipped = false;

  constructor(options: StoryPlayerOptions) {
    this.slides = options.slides;
    this.haptics = options.haptics ?? noopHaptics;
    this.reducedMotion = options.reducedMotion === true;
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
    return this.completedInteractions.has(cinemaInteractionId)
      ? "«Случайный фильм»"
      : null;
  }

  get currentPortraitFlipped(): boolean {
    return this.portraitFlipped;
  }

  // Нужны ли ещё кадры rAF: только пока идёт входная анимация или ждёт
  // однократный второй такт. Финал, пауза и завершённый кадр кадров не просят.
  get needsFrame(): boolean {
    if (this.finished || this.paused) return false;
    const slide = this.current;
    if (slide === undefined) return false;
    if (this.isTerminal) return false;
    return this.elapsed < this.targetElapsed(slide);
  }

  private targetElapsed(slide: Slide): number {
    const animationMs =
      this.reducedMotion || this.animationSkipped
        ? 0
        : Math.max(0, slide.animationMs);
    const beatPending =
      slide.twoBeats === true && this.beat === 0 && !this.beatAutoDone
        ? beatDelayForSlide(slide)
        : 0;
    return Math.max(animationMs, beatPending);
  }

  setViewportWidth(width: number): void {
    if (Number.isFinite(width) && width > 0) {
      this.viewportWidth = width;
    }
  }

  progress(): number[] {
    if (this.slides.length === 0) return [];
    return this.slides.map((_slide, index) => {
      if (this.finished) return 1;
      if (index <= this.currentIndex) return 1;
      return 0;
    });
  }

  advance(deltaMs: number): void {
    if (this.finished || this.slides.length === 0) return;
    if (this.paused) return;
    const slide = this.current;
    if (slide === undefined || this.isTerminal) return;
    const delta = Number.isFinite(deltaMs) && deltaMs > 0 ? deltaMs : 0;
    if (delta === 0) return;
    const target = this.targetElapsed(slide);
    if (target <= 0 || this.elapsed >= target) return;
    const next = Math.min(target, this.elapsed + delta);
    if (next === this.elapsed) return;
    this.elapsed = next;
    if (
      slide.twoBeats === true &&
      this.beat === 0 &&
      !this.beatAutoDone &&
      this.elapsed >= beatDelayForSlide(slide)
    ) {
      this.beat = 1;
      this.beatAutoDone = true;
      this.emitBeat();
    }
    this.emitProgress();
  }

  private emitBeat(): void {
    this.onEvent?.({
      type: "beat",
      index: this.currentIndex,
      beat: this.beat,
    });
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
      this.beatAutoDone = false;
      this.emitProgress();
      this.onEvent?.({ type: "completed" });
      return;
    }
    const next = Math.max(0, target);
    this.currentIndex = next;
    this.elapsed = 0;
    this.animationSkipped = false;
    this.beat = 0;
    this.beatAutoDone = false;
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
      this.beatAutoDone = false;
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
    if (this.isTerminal) return;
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
    this.beatAutoDone = true;
    if (this.beat === 0) {
      this.beat = 1;
      this.elapsed = Math.max(this.elapsed, beatDelayForSlide(slide));
    } else {
      this.beat = 0;
      this.elapsed = 0;
    }
    this.animationSkipped = true;
    this.emitBeat();
    this.haptics.selectionChanged();
    this.emitProgress();
  }

  answerBars(value: number): void {
    if (!Number.isFinite(value)) return;
    this.barsAnswer = value;
    this.completeInteraction(barsInteractionId);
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
    this.completeInteraction(cinemaInteractionId);
  }

  flipPortrait(): void {
    this.portraitFlipped = true;
    this.completeInteraction(portraitInteractionId);
  }

  completeInteraction(interactionId: string): void {
    const slide = this.current;
    if (slide?.interactive?.id !== interactionId) return;
    const alreadyCompleted = this.completedInteractions.has(interactionId);
    if (alreadyCompleted) {
      if (interactionId === barsInteractionId) this.barsAnswer ??= 15;
      if (interactionId === cinemaInteractionId)
        this.moviePick ??= "«Случайный фильм»";
      if (interactionId === portraitInteractionId) this.portraitFlipped = true;
      this.onEvent?.({
        type: "interaction-updated",
        slideId: slide.id,
        interactionId,
      });
      this.haptics.impact("light");
      this.emitProgress();
      return;
    }
    if (interactionId === barsInteractionId) this.barsAnswer ??= 15;
    if (interactionId === cinemaInteractionId)
      this.moviePick ??= "«Случайный фильм»";
    if (interactionId === portraitInteractionId) this.portraitFlipped = true;
    this.completedInteractions.add(interactionId);
    this.onEvent?.({
      type: "interaction-completed",
      slideId: slide.id,
      interactionId,
    });
    this.haptics.notification("success");
    this.emitProgress();
  }

  markInteractionComplete(): void {
    const interaction = this.current?.interactive;
    if (interaction === undefined) return;
    this.completeInteraction(interaction.id);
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
    this.beatAutoDone = false;
    this.beat = 0;
    this.barsAnswer = null;
    this.moviePick = null;
    this.portraitFlipped = false;
    this.completedInteractions.clear();
    this.finished = this.slides.length === 0;
    this.onEvent?.({ type: "replayed" });
  }

  pointerDown(x: number, y: number): void {
    if (this.finished || this.slides.length === 0 || this.isTerminal) return;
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

export type GestureCancelOptions = {
  resumeLoop: () => void;
  canResume: () => boolean;
};

// Отмена пользовательского жеста (PER-983, ревью Astra #4): снимает паузу
// удержания и возобновляет rAF-цикл только на видимой активной странице.
export function cancelUserGesture(
  player: StoryPlayer | null,
  options: GestureCancelOptions,
): void {
  if (player === null) return;
  player.pointerCancel();
  if (options.canResume()) options.resumeLoop();
}

export function startStoryLoop(
  player: StoryPlayer,
  requestFrame: (callback: (time: number) => void) => number,
  cancelFrame: (handle: number) => void,
  maxFrameMs = 250,
  onIdle?: () => void,
): () => void {
  let stopped = false;
  let last: number | null = null;
  let handle = 0;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    cancelFrame(handle);
  };
  const tick = (time: number): void => {
    if (stopped) return;
    if (!player.needsFrame) {
      stop();
      onIdle?.();
      return;
    }
    if (last !== null) {
      const delta = Math.min(Math.max(0, time - last), maxFrameMs);
      player.advance(delta);
    }
    last = time;
    if (!player.needsFrame) {
      stop();
      onIdle?.();
      return;
    }
    handle = requestFrame(tick);
  };
  if (!player.needsFrame) {
    stopped = true;
    return () => {};
  }
  handle = requestFrame(tick);
  return stop;
}
