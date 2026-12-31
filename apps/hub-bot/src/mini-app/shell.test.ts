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
    expect(shellHtml).toContain('id="story" class="story" hidden');
    expect(shellHtml).not.toContain(devProfilesMetaName);
    expect(shellHtmlFor({ devProfiles: true })).toContain(devProfilesMetaName);
  });

  it("название выпуска — «Солегуфики: Распаковка 2026» в <title>", () => {
    expect(shellHtml).toContain("<title>Солегуфики: Распаковка 2026</title>");
    expect(shellHtml).not.toContain("<title>Распаковка 2026</title>");
    expect(shellHtml).not.toContain("итоги 2026");
  });

  it("строгий CSP не ослаблен и внешний telegram-web-app.js не подключён", () => {
    expect(shellCsp).toContain("style-src 'self'");
    expect(shellCsp).not.toContain("unsafe-inline");
    expect(shellCsp).toContain("img-src 'self' data:");
    expect(shellCsp).not.toContain("blob:");
    expect(shellHtml).not.toContain("telegram-web-app.js");
    expect(shellHtml).not.toContain("https://telegram.org/js");
    expect(shellHtml).toContain(
      '<script type="module" src="/app/rewind/app.js">',
    );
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
