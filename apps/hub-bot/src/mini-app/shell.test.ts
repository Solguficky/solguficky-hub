import { describe, expect, it } from "vitest";
import { stateView } from "./client/client-state.js";
import {
  devProfilesMetaName,
  shellCsp,
  shellCss,
  shellHtml,
  shellHtmlFor,
} from "./shell.js";

describe("shell", () => {
  it("прячет скрытые секции вопреки авторским display-правилам", () => {
    const hiddenRule = "[hidden] { display: none !important; }";
    expect(shellCss).toContain(hiddenRule);
    expect(shellCss.indexOf(hiddenRule)).toBeGreaterThan(
      shellCss.indexOf(".state {"),
    );
    expect(shellCss.indexOf(hiddenRule)).toBeGreaterThan(
      shellCss.indexOf(".story {"),
    );
    expect(shellCss.indexOf(hiddenRule)).toBeGreaterThan(
      shellCss.indexOf(".dev {"),
    );
  });

  it("показывает story-кадр в состоянии ready и не светит dev-маркер", () => {
    const ready = stateView("ready");
    expect(ready.showStory).toBe(true);
    expect(ready.message).toBe("");
    expect(ready.showRetry).toBe(false);
    expect(shellHtml).toContain('id="state"');
    expect(shellHtml).toContain('id="state-timer"');
    expect(shellHtml).toContain('id="story" class="story" hidden');
    const storyStart = shellHtml.indexOf('<section id="story"');
    const storyEnd = shellHtml.indexOf("</section>", storyStart);
    expect(shellHtml.indexOf('id="dev-profiles"')).toBeGreaterThan(storyEnd);
    expect(shellHtml).not.toContain(devProfilesMetaName);
    expect(shellHtmlFor({ devProfiles: true })).toContain(devProfilesMetaName);
  });

  it("название выпуска — «Солегуфики: Распаковка 2026» в <title>", () => {
    expect(shellHtml).toContain("<title>Солегуфики: Распаковка 2026</title>");
    expect(shellHtml).not.toContain("<title>Распаковка 2026</title>");
    expect(shellHtml).not.toContain("итоги 2026");
  });

  it("строгий CSP не ослаблен, официальный telegram-web-app.js подключён без других внешних скриптов", () => {
    expect(shellCsp).toContain("style-src 'self'");
    expect(shellCsp).not.toContain("unsafe-inline");
    expect(shellCsp).toContain("img-src 'self' data:");
    expect(shellCsp).not.toContain("blob:");
    expect(shellCsp).toContain("script-src 'self' https://telegram.org");
    expect(shellHtml).toContain(
      '<script async src="https://telegram.org/js/telegram-web-app.js"></script>',
    );
    expect(shellHtml.indexOf("telegram-web-app.js")).toBeLessThan(
      shellHtml.indexOf('<script type="module" src="/app/rewind/app.js">'),
    );
    expect(shellHtml).toContain(
      '<script type="module" src="/app/rewind/app.js">',
    );
    const scriptSources = Array.from(
      shellHtml.matchAll(/<script[^>]*\ssrc="([^"]+)"/g),
    ).map((match) => match[1]);
    expect(scriptSources).toEqual([
      "https://telegram.org/js/telegram-web-app.js",
      "/app/rewind/app.js",
    ]);
    const externalUrls = Array.from(
      shellHtml.matchAll(/https?:\/\/[^"'\s<>]+/g),
    ).map((match) => match[0]);
    expect(externalUrls).toEqual([
      "https://telegram.org/js/telegram-web-app.js",
    ]);
  });

  it("сцена — inline-size query-контейнер, а финальный экран расширяет #app до 820px", () => {
    const sceneStart = shellCss.indexOf(".scene {");
    const sceneBlock = shellCss.slice(
      sceneStart,
      shellCss.indexOf("}", sceneStart) + 1,
    );
    expect(sceneBlock).toContain("container-type: inline-size;");
    const appBlock = shellCss.slice(
      shellCss.indexOf("#app {"),
      shellCss.indexOf("}", shellCss.indexOf("#app {")) + 1,
    );
    expect(appBlock).toContain("max-width: 420px;");
    expect(shellCss).toContain(
      '#app[data-final="1"] {\n  max-width: 820px;\n}',
    );
  });

  it("визуальный пропуск анимации отключает анимации и переходы в кадре", () => {
    expect(shellCss).toContain(".slide--skipped *,");
    expect(shellCss).toContain(".slide--skipped *::before,");
    expect(shellCss).toContain(".slide--skipped *::after {");
    expect(shellCss).toContain("animation: none !important;");
    expect(shellCss).toContain("transition: none !important;");
    expect(shellCss).toContain(".slide--skipped .knock {");
    expect(shellCss).toContain("transform: rotate(55deg);");
  });

  it("P0/P1 CSS: кинорулетка, контраст, вспышка, full-bleed и тайминги", () => {
    const block = (selector: string): string => {
      const start = shellCss.indexOf(selector);
      if (start < 0) return "";
      return shellCss.slice(start, shellCss.indexOf("}", start) + 1);
    };
    const wide = block(".hot--wide {");
    expect(wide).not.toContain("top:");
    expect(block(".hot--cinema {")).toContain("top: 80%;");
    expect(block(".hot--cinema--spun {")).toContain("top: 89%;");
    expect(block(".hot--portrait {")).toContain("top: 79%;");
    expect(block(".hot--hammer {")).toContain("top: 73.5%;");
    expect(shellCss).toContain("@media (hover: hover) and (pointer: fine)");
    expect(shellCss).toContain(":where(button:not(:disabled)");
    expect(shellCss).toContain(".field-block > b {");
    expect(shellCss).toContain(
      ".portrait-picks b,\n.portrait-picks small {\n  color: inherit;",
    );
    expect(shellCss).not.toMatch(/\nbutton:hover:not\(:disabled\) \{/u);
    expect(shellCss).toContain("-webkit-tap-highlight-color: transparent;");
    expect(shellCss).toContain("touch-action: pan-y pinch-zoom;");
    expect(shellCss).toContain("touch-action: manipulation;");
    expect(shellCss).toContain("body.rw-story {");
    expect(shellCss).toContain("height: 100dvh;");
    expect(shellCss).toContain("body.rw-story .scene__bg {");
    const progressStart = shellCss.indexOf("body.rw-story .progress {");
    const progressBlock = shellCss.slice(
      progressStart,
      shellCss.indexOf("}", progressStart) + 1,
    );
    expect(progressBlock).toContain("position: relative;");
    expect(progressBlock).toContain("z-index: 2;");
    expect(progressBlock).toContain("var(--rw-safe-top)");
    expect(shellCss).toContain("aspect-ratio: 9 / 16;");
    expect(shellCss).toContain("--tg-content-safe-area-inset-top");
    expect(shellCss).toContain("env(safe-area-inset-top");
    expect(shellCss).toContain(
      "grid-template-columns: repeat(2, minmax(0, 1fr));",
    );
    expect(shellCss).toContain("gap: 3px;");
    expect(shellCss).toContain(
      ".answerPause { animation: rise 0.52s cubic-bezier(0.15, 0.7, 0.21, 1) 0.9s both; }",
    );
    expect(shellCss).toContain(
      ".filmResult { animation: rise 0.37s both 1.1s; }",
    );
    expect(shellCss).toContain(".card-fallback {");
    expect(shellCss).toContain(".final-jumps {");
  });

  it("типографика Georgia/Arial, анимации и prefers-reduced-motion", () => {
    expect(shellCss).toContain("Georgia, serif");
    expect(shellCss).toContain("Arial, sans-serif");
    expect(shellCss).toContain("prefers-reduced-motion: reduce");
    expect(shellCss).toContain("prefers-reduced-motion: no-preference");
    expect(shellCss).toContain("animation: none !important");
    expect(shellCss).toContain(".swayAll");
    expect(shellCss).toContain(".paper-grain");
    expect(shellCss).toContain("mix-blend-mode: multiply");
    expect(shellCss).toContain(".ad1 { animation-delay: 0.15s; }");
    expect(shellCss).toContain("@keyframes rise");
    expect(shellCss).toContain("@keyframes print");
    expect(shellCss).toContain(".hot--bars");
    expect(shellCss).toContain(".final-grid");
    expect(shellCss).not.toContain("blob:");
  });
});
