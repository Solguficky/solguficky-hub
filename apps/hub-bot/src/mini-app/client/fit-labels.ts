export type FitLabelElement = {
  getAttribute(name: string): string | null;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  getComputedTextLength?: () => number;
};

export type FitLabelScene = {
  querySelectorAll(selector: string): ArrayLike<FitLabelElement>;
};

// Кап хранится в data-cap (PER-983 #17): измеряем видимую сцену и сжимаем
// textLength только при реальном превышении; в скрытом кадре ширина 0 —
// оставляем естественную ширину до повторного замера после показа.
export function fitLabels(scene: FitLabelScene): void {
  const texts = Array.from(
    scene.querySelectorAll("text[data-cap], text[textLength]"),
  );
  for (const el of texts) {
    const rawCap = el.getAttribute("data-cap") ?? el.getAttribute("textLength");
    const cap = Number(rawCap);
    el.removeAttribute("textLength");
    el.removeAttribute("lengthAdjust");
    if (!Number.isFinite(cap) || cap <= 0) continue;
    if (typeof el.getComputedTextLength !== "function") continue;
    let width = 0;
    try {
      width = el.getComputedTextLength();
    } catch {
      width = 0;
    }
    if (width <= 0) continue;
    if (width > cap + 0.5) {
      el.setAttribute("textLength", String(cap));
      el.setAttribute("lengthAdjust", "spacingAndGlyphs");
    }
  }
}
