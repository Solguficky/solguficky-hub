import { describe, expect, it } from "vitest";
import { AppLifecycle } from "./app-lifecycle.js";

describe("AppLifecycle", () => {
  it("remembers deactivated before load finishes and applies it to the new player", () => {
    const calls: string[] = [];
    const lifecycle = new AppLifecycle({
      setTelegramActive: (active) => calls.push(`telegram:${String(active)}`),
      stopLoop: () => calls.push("stop"),
      startLoop: () => calls.push("start"),
    });
    const sequence = lifecycle.beginLoad();
    lifecycle.telegramDeactivated();
    expect(lifecycle.telegramActive).toBe(false);
    expect(calls).toEqual(["telegram:false"]);
    expect(lifecycle.isCurrentLoad(sequence)).toBe(true);
    lifecycle.telegramActivated();
    expect(lifecycle.telegramActive).toBe(true);
    expect(calls).toEqual(["telegram:false", "telegram:true"]);
  });

  it("drops a delayed response after pagehide and resumes one RAF loop on pageshow", async () => {
    const calls: string[] = [];
    const lifecycle = new AppLifecycle({
      setTelegramActive: (active) => calls.push(`telegram:${String(active)}`),
      stopLoop: () => calls.push("stop"),
      startLoop: () => calls.push("start"),
    });
    const deferred: { resolve: ((value: string) => void) | null } = {
      resolve: null,
    };
    const delayedResponse = new Promise<string>((resolve) => {
      deferred.resolve = resolve;
    });
    const sequence = lifecycle.beginLoad();
    lifecycle.pageHide();
    expect(lifecycle.pageActive).toBe(false);
    expect(lifecycle.loadSequence).toBe(sequence + 1);
    expect(calls).toEqual(["stop"]);

    deferred.resolve?.("late-response");
    await delayedResponse;
    expect(lifecycle.isCurrentLoad(sequence)).toBe(false);

    lifecycle.pageShow(true, false);
    expect(lifecycle.pageActive).toBe(true);
    expect(calls).toEqual(["stop", "start"]);
    lifecycle.pageShow(true, true);
    expect(calls).toEqual(["stop", "start"]);
    lifecycle.startLoopIfPossible(true, false);
    expect(calls).toEqual(["stop", "start", "start"]);
    lifecycle.pageHide();
    lifecycle.startLoopIfPossible(true, false);
    expect(calls).toEqual(["stop", "start", "start", "stop"]);
  });
});
