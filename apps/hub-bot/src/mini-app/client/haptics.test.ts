import { describe, expect, it } from "vitest";
import {
  createHaptics,
  prefersReducedMotion,
  reducedMotionQuery,
} from "./haptics.js";

describe("createHaptics", () => {
  it("calls Telegram.WebApp.HapticFeedback methods when reduced motion is off", () => {
    const calls: string[] = [];
    const haptics = createHaptics({
      webApp: {
        HapticFeedback: {
          impactOccurred: (style) => calls.push(`impact:${style}`),
          selectionChanged: () => calls.push("selection"),
          notificationOccurred: (type) => calls.push(`notification:${type}`),
        },
      },
      matchMedia: (query) => ({
        matches: query !== reducedMotionQuery ? false : false,
      }),
    });

    haptics.impact();
    haptics.impact("heavy");
    haptics.selectionChanged();
    haptics.notification("success");

    expect(calls).toEqual([
      "impact:light",
      "impact:heavy",
      "selection",
      "notification:success",
    ]);
  });

  it("fully disables haptics and reports reduced motion under prefers-reduced-motion: reduce", () => {
    const calls: string[] = [];
    const env = {
      webApp: {
        HapticFeedback: {
          impactOccurred: (style: string) => calls.push(`impact:${style}`),
          selectionChanged: () => calls.push("selection"),
          notificationOccurred: (type: string) =>
            calls.push(`notification:${type}`),
        },
      },
      matchMedia: (query: string) => ({
        matches: query === reducedMotionQuery,
      }),
    };
    expect(prefersReducedMotion(env)).toBe(true);

    const haptics = createHaptics(env);
    haptics.impact("heavy");
    haptics.selectionChanged();
    haptics.notification("warning");
    expect(calls).toEqual([]);
  });

  it("is a safe no-op without Telegram, without matchMedia and when Telegram throws", () => {
    const noTelegram = createHaptics({});
    expect(() => noTelegram.impact()).not.toThrow();
    expect(() => noTelegram.selectionChanged()).not.toThrow();
    expect(() => noTelegram.notification("error")).not.toThrow();

    const throwing = createHaptics({
      webApp: {
        HapticFeedback: {
          impactOccurred() {
            throw new Error("not supported");
          },
        },
      },
      matchMedia() {
        throw new Error("no matchMedia");
      },
    });
    expect(
      prefersReducedMotion({
        matchMedia: () => {
          throw new Error("boom");
        },
      }),
    ).toBe(false);
    expect(() => throwing.impact()).not.toThrow();
  });
});
