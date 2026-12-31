import { describe, expect, it } from "vitest";
import { fitLabels } from "./fit-labels.js";

type FakeLabel = {
  attributes: Map<string, string>;
  getAttribute: (name: string) => string | null;
  setAttribute: (name: string, value: string) => void;
  removeAttribute: (name: string) => void;
  getComputedTextLength?: () => number;
};

function fakeLabel(cap: number, naturalWidth: number | null): FakeLabel {
  const attributes = new Map<string, string>([["data-cap", String(cap)]]);
  const label: FakeLabel = {
    attributes,
    getAttribute: (name) => attributes.get(name) ?? null,
    setAttribute: (name, value) => {
      attributes.set(name, value);
    },
    removeAttribute: (name) => {
      attributes.delete(name);
    },
  };
  if (naturalWidth !== null) {
    label.getComputedTextLength = () => naturalWidth;
  }
  return label;
}

function sceneOf(labels: readonly FakeLabel[]) {
  return {
    querySelectorAll: () => labels,
  };
}

describe("renderers: fitLabels", () => {
  it("снимает textLength и lengthAdjust у коротких слов и сохраняет сжатие длинных", () => {
    const short = fakeLabel(306, 120);
    const exact = fakeLabel(306, 306);
    const long = fakeLabel(306, 420);
    const unmeasured = fakeLabel(120, null);

    fitLabels(sceneOf([short, exact, long, unmeasured]));

    for (const label of [short, exact]) {
      expect(label.getAttribute("textLength")).toBeNull();
      expect(label.getAttribute("lengthAdjust")).toBeNull();
    }
    expect(long.getAttribute("textLength")).toBe("306");
    expect(long.getAttribute("lengthAdjust")).toBe("spacingAndGlyphs");
    // Скрытый/неизмеримый кадр не сжимается вслепую: кап остаётся в data-cap.
    expect(unmeasured.getAttribute("textLength")).toBeNull();
    expect(unmeasured.getAttribute("lengthAdjust")).toBeNull();
    expect(unmeasured.getAttribute("data-cap")).toBe("120");
  });
});
