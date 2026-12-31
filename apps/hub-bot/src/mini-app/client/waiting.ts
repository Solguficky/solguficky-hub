import type { LoadOutcome, RewindEnvelope } from "./client-state.js";

// Экран ожидания `personal === null` (PER-983, добавка владельца № 4):
// один активный запрос, один таймер обратного отсчёта, объединение ручного
// нажатия с текущим запросом, отбрасывание устаревших ответов по поколению
// и пауза отсчёта, пока страница скрыта или Telegram неактивен.
export type WaitingPhase =
  | "waiting"
  | "checking"
  | "invalid_context"
  | "access_denied"
  | "ready";

export type WaitingSnapshot = {
  phase: WaitingPhase;
  remainingSeconds: number;
  failed: boolean;
  attempt: number;
};

export type WaitingControllerOptions = {
  check: () => Promise<LoadOutcome>;
  onUpdate: (snapshot: WaitingSnapshot) => void;
  onReady: (envelope: RewindEnvelope) => void;
  baseDelayMs?: number;
  maxDelayMs?: number;
  tickMs?: number;
  active?: boolean;
};

export const waitingBaseDelayMs = 30000;
export const waitingMaxDelayMs = 60000;
export const waitingTickMs = 1000;

export class WaitingController {
  private readonly check: () => Promise<LoadOutcome>;
  private readonly onUpdate: (snapshot: WaitingSnapshot) => void;
  private readonly onReady: (envelope: RewindEnvelope) => void;
  private readonly baseDelayMs: number;
  private readonly maxDelayMs: number;
  private readonly tickMs: number;
  private active: boolean;
  private phase: WaitingPhase = "ready";
  private generation = 0;
  private requestId = 0;
  private inFlight: Promise<void> | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private remainingMs = 0;
  private attempt = 0;
  private failed = false;
  private started = false;
  private readyDelivered = false;

  constructor(options: WaitingControllerOptions) {
    this.check = options.check;
    this.onUpdate = options.onUpdate;
    this.onReady = options.onReady;
    this.baseDelayMs = options.baseDelayMs ?? waitingBaseDelayMs;
    this.maxDelayMs = options.maxDelayMs ?? waitingMaxDelayMs;
    this.tickMs = options.tickMs ?? waitingTickMs;
    this.active = options.active ?? true;
  }

  get currentGeneration(): number {
    return this.generation;
  }

  get isActive(): boolean {
    return this.started && !this.readyDelivered && !this.isTerminalPhase();
  }

  get hasTimer(): boolean {
    return this.timer !== null;
  }

  start(): void {
    this.generation += 1;
    this.requestId += 1;
    this.inFlight = null;
    this.started = true;
    this.readyDelivered = false;
    this.attempt = 0;
    this.failed = false;
    this.remainingMs = this.baseDelayMs;
    this.phase = "waiting";
    this.clearTimer();
    this.emit();
    this.scheduleTickIfPossible();
  }

  stop(): void {
    this.generation += 1;
    this.requestId += 1;
    this.started = false;
    this.inFlight = null;
    this.phase = "ready";
    this.clearTimer();
  }

  setActive(active: boolean): void {
    if (this.active === active) return;
    this.active = active;
    if (!active) {
      this.clearTimer();
      return;
    }
    if (!this.isActive || this.inFlight !== null) return;
    if (this.phase !== "waiting") return;
    if (this.remainingMs <= 0) {
      void this.checkNow();
      return;
    }
    this.scheduleTickIfPossible();
  }

  checkNow(): Promise<void> {
    if (!this.isActive) return Promise.resolve();
    if (this.inFlight !== null) return this.inFlight;
    const generation = this.generation;
    const requestId = ++this.requestId;
    this.clearTimer();
    this.phase = "checking";
    this.emit();
    let settled = false;
    const run = async (): Promise<void> => {
      let outcome: LoadOutcome;
      try {
        outcome = await this.check();
      } catch {
        outcome = { ok: false, state: "unavailable" };
      }
      settled = true;
      if (generation !== this.generation) return;
      if (this.requestId === requestId) this.inFlight = null;
      this.handleOutcome(outcome);
    };
    const promise = run();
    if (!settled && this.requestId === requestId) this.inFlight = promise;
    return promise;
  }

  private isTerminalPhase(): boolean {
    return (
      this.phase === "invalid_context" ||
      this.phase === "access_denied" ||
      this.phase === "ready"
    );
  }

  private emit(): void {
    this.onUpdate({
      phase: this.phase,
      remainingSeconds: Math.max(
        0,
        Math.ceil(this.remainingMs / Math.max(1, this.tickMs)),
      ),
      failed: this.failed,
      attempt: this.attempt,
    });
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    globalThis.clearTimeout(this.timer);
    this.timer = null;
  }

  private scheduleTickIfPossible(): void {
    if (!this.isActive || !this.active || this.inFlight !== null) return;
    if (this.phase !== "waiting") return;
    if (this.remainingMs <= 0) {
      void this.checkNow();
      return;
    }
    this.clearTimer();
    const step = Math.min(this.tickMs, Math.max(1, this.remainingMs));
    this.timer = globalThis.setTimeout(() => {
      this.timer = null;
      if (!this.isActive || !this.active || this.inFlight !== null) return;
      if (this.phase !== "waiting") return;
      this.remainingMs = Math.max(0, this.remainingMs - step);
      if (this.remainingMs <= 0) {
        this.emit();
        void this.checkNow();
        return;
      }
      this.emit();
      this.scheduleTickIfPossible();
    }, step);
  }

  private handleOutcome(outcome: LoadOutcome): void {
    if (!outcome.ok) {
      if (outcome.state === "invalid_context") {
        this.clearTimer();
        this.phase = "invalid_context";
        this.remainingMs = 0;
        this.emit();
        return;
      }
      if (outcome.state === "access_denied") {
        this.clearTimer();
        this.phase = "access_denied";
        this.remainingMs = 0;
        this.emit();
        return;
      }
      this.attempt += 1;
      this.failed = true;
      const delay = Math.min(
        this.baseDelayMs * 2 ** Math.max(0, this.attempt - 1),
        this.maxDelayMs,
      );
      this.remainingMs = delay;
      this.phase = "waiting";
      this.emit();
      this.scheduleTickIfPossible();
      return;
    }
    if (outcome.envelope.personal === null) {
      this.attempt = 0;
      this.failed = false;
      this.remainingMs = this.baseDelayMs;
      this.phase = "waiting";
      this.emit();
      this.scheduleTickIfPossible();
      return;
    }
    this.clearTimer();
    this.phase = "ready";
    this.remainingMs = 0;
    this.emit();
    if (this.readyDelivered) return;
    this.readyDelivered = true;
    this.started = false;
    this.onReady(outcome.envelope);
  }
}
