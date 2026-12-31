import { afterEach, describe, expect, it, vi } from "vitest";
import type { LoadOutcome, RewindEnvelope } from "./client-state.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import { WaitingController, type WaitingSnapshot } from "./waiting.js";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function envelope(personal: PersonalSnapshot | null): RewindEnvelope {
  return {
    schema_version: 1,
    year: 2026,
    generated_at: "",
    community: {} as CommunitySnapshot,
    personal,
  };
}

const zeroPersonal = { edge_case: "zero_activity" } as PersonalSnapshot;

function ok(personal: PersonalSnapshot | null): LoadOutcome & { ok: true } {
  return {
    ok: true,
    state: personal === null ? "empty_personal" : "ready",
    envelope: envelope(personal),
  };
}

function setup(
  check: () => Promise<LoadOutcome>,
  active = true,
): {
  controller: WaitingController;
  updates: WaitingSnapshot[];
  ready: RewindEnvelope[];
} {
  const updates: WaitingSnapshot[] = [];
  const ready: RewindEnvelope[] = [];
  const controller = new WaitingController({
    check,
    active,
    onUpdate: (snapshot) => updates.push(snapshot),
    onReady: (value) => ready.push(value),
  });
  return { controller, updates, ready };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("WaitingController", () => {
  it("держит ожидание при personal === null и сразу запускает историю для zero_activity", async () => {
    vi.useFakeTimers();
    let outcome: LoadOutcome = ok(null);
    const { controller, updates, ready } = setup(async () => outcome);
    controller.start();
    expect(updates.at(-1)).toMatchObject({
      phase: "waiting",
      remainingSeconds: 30,
      failed: false,
    });
    expect(controller.hasTimer).toBe(true);

    await controller.checkNow();
    expect(updates.at(-1)).toMatchObject({
      phase: "waiting",
      remainingSeconds: 30,
    });
    expect(ready).toHaveLength(0);
    expect(controller.isActive).toBe(true);
    expect(controller.hasTimer).toBe(true);

    outcome = ok(zeroPersonal);
    await controller.checkNow();
    expect(ready).toHaveLength(1);
    expect(ready[0]?.personal?.edge_case).toBe("zero_activity");
    expect(updates.at(-1)?.phase).toBe("ready");
    expect(controller.hasTimer).toBe(false);
    expect(controller.isActive).toBe(false);
  });

  it("держит один активный запрос, объединяет ручное нажатие и отбрасывает устаревшее поколение", async () => {
    vi.useFakeTimers();
    const first = deferred<LoadOutcome>();
    const second = deferred<LoadOutcome>();
    let calls = 0;
    const { controller, updates, ready } = setup(() => {
      calls += 1;
      return calls === 1 ? first.promise : second.promise;
    });
    controller.start();
    const generation = controller.currentGeneration;

    const manualOne = controller.checkNow();
    const manualTwo = controller.checkNow();
    expect(manualOne).toBe(manualTwo);
    expect(calls).toBe(1);
    expect(controller.hasTimer).toBe(false);
    expect(updates.at(-1)?.phase).toBe("checking");

    controller.start();
    expect(controller.currentGeneration).toBe(generation + 1);
    const current = controller.checkNow();
    expect(calls).toBe(2);

    first.resolve(ok(zeroPersonal));
    await vi.advanceTimersByTimeAsync(0);
    await manualOne;
    expect(ready).toHaveLength(0);
    expect(updates.at(-1)?.phase).toBe("checking");

    second.resolve(ok(zeroPersonal));
    await vi.advanceTimersByTimeAsync(0);
    await current;
    expect(ready).toHaveLength(1);
    expect(updates.at(-1)?.phase).toBe("ready");
    expect(controller.hasTimer).toBe(false);

    await controller.checkNow();
    expect(calls).toBe(2);
  });

  it("останавливает отсчёт на скрытой странице и возобновляет его при возврате", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const pending = deferred<LoadOutcome>();
    const { controller, updates } = setup(() => {
      calls += 1;
      return pending.promise;
    });
    controller.start();
    await vi.advanceTimersByTimeAsync(5000);
    expect(updates.at(-1)?.remainingSeconds).toBe(25);

    controller.setActive(false);
    expect(controller.hasTimer).toBe(false);
    await vi.advanceTimersByTimeAsync(30000);
    expect(calls).toBe(0);
    expect(updates.at(-1)?.remainingSeconds).toBe(25);

    controller.setActive(true);
    expect(controller.hasTimer).toBe(true);
    await vi.advanceTimersByTimeAsync(24999);
    expect(calls).toBe(0);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(1);
    expect(updates.at(-1)?.phase).toBe("checking");
    pending.resolve(ok(null));
    await vi.advanceTimersByTimeAsync(0);
  });

  it("останавливает опрос на 401 и 403 без таймера", async () => {
    vi.useFakeTimers();
    for (const [state, expected] of [
      ["invalid_context", "invalid_context"],
      ["access_denied", "access_denied"],
    ] as const) {
      let calls = 0;
      const { controller, updates } = setup(async () => {
        calls += 1;
        return {
          ok: false,
          state,
          status: state === "invalid_context" ? 401 : 403,
        };
      });
      controller.start();
      await controller.checkNow();
      expect(updates.at(-1)?.phase).toBe(expected);
      expect(controller.hasTimer).toBe(false);
      expect(controller.isActive).toBe(false);
      await vi.advanceTimersByTimeAsync(60000);
      expect(calls).toBe(1);
      await controller.checkNow();
      expect(calls).toBe(1);
      controller.stop();
    }
  });

  it("повторяет 503 с backoff 30 с → 60 с и разрешает ручной повтор", async () => {
    vi.useFakeTimers();
    let calls = 0;
    const { controller, updates } = setup(async () => {
      calls += 1;
      return { ok: false, state: "unavailable", status: 503 };
    });
    controller.start();
    await controller.checkNow();
    expect(calls).toBe(1);
    expect(updates.at(-1)).toMatchObject({
      phase: "waiting",
      failed: true,
      remainingSeconds: 30,
      attempt: 1,
    });
    expect(controller.hasTimer).toBe(true);

    await vi.advanceTimersByTimeAsync(30000);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(2);
    expect(updates.at(-1)).toMatchObject({
      phase: "waiting",
      failed: true,
      remainingSeconds: 60,
      attempt: 2,
    });

    await vi.advanceTimersByTimeAsync(10000);
    expect(calls).toBe(2);
    const manual = controller.checkNow();
    expect(calls).toBe(3);
    await manual;
    expect(updates.at(-1)).toMatchObject({
      failed: true,
      remainingSeconds: 60,
      attempt: 3,
    });

    await vi.advanceTimersByTimeAsync(60000);
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toBe(4);
  });

  it("200 с personal сбрасывает отсчёт, а 200 с personal !== null запускает историю один раз", async () => {
    vi.useFakeTimers();
    let outcome: LoadOutcome = { ok: false, state: "unavailable", status: 503 };
    const { controller, updates, ready } = setup(async () => outcome);
    controller.start();
    await controller.checkNow();
    expect(updates.at(-1)?.failed).toBe(true);

    outcome = ok(null);
    await controller.checkNow();
    expect(updates.at(-1)).toMatchObject({
      phase: "waiting",
      failed: false,
      remainingSeconds: 30,
      attempt: 0,
    });

    outcome = ok(zeroPersonal);
    await vi.advanceTimersByTimeAsync(30000);
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toHaveLength(1);
    expect(controller.hasTimer).toBe(false);
    await vi.advanceTimersByTimeAsync(120000);
    await vi.advanceTimersByTimeAsync(0);
    expect(ready).toHaveLength(1);
  });
});
