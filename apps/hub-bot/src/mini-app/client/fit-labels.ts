export type FitLabelElement = {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  getComputedTextLength?: () => number;
};

export type FitLabelScene = {
  querySelectorAll(selector: string): ArrayLike<FitLabelElement>;
};

// Короткие подписи сохраняют естественную ширину, длинные сжимаются до cap.
export function fitLabels(scene: FitLabelScene): void {
  const texts = Array.from(scene.querySelectorAll("text[textLength]"));
  for (const el of texts) {
    const rawLength = el.getAttribute("textLength");
    const rawAdjust = el.getAttribute("lengthAdjust");
    const cap = Number(rawLength) || Number.POSITIVE_INFINITY;
    el.removeAttribute("textLength");
    el.removeAttribute("lengthAdjust");
    if (typeof el.getComputedTextLength !== "function") {
      if (rawLength !== null) el.setAttribute("textLength", rawLength);
      if (rawAdjust !== null) el.setAttribute("lengthAdjust", rawAdjust);
      continue;
    }
    let width = 0;
    try {
      width = el.getComputedTextLength();
    } catch {
      width = 0;
    }
    if (width <= 0) {
      if (rawLength !== null) el.setAttribute("textLength", rawLength);
      if (rawAdjust !== null) el.setAttribute("lengthAdjust", rawAdjust);
      continue;
    }
    if (width > cap) {
      el.setAttribute("textLength", String(cap));
      el.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
  }
}
