import { describe, expect, it } from "vitest";
import { stateView } from "./client/client-state.js";
import { devProfilesMetaName, shellCss, shellHtml } from "./shell.js";

describe("shell", () => {
  it("hides hidden sections despite author display rules", () => {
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

  it("shows only the story frame when state is ready", () => {
    const ready = stateView("ready");
    expect(ready.showStory).toBe(true);
    expect(ready.message).toBe("");
    expect(ready.showRetry).toBe(false);
    expect(shellHtml).toContain('id="state"');
    expect(shellHtml).toContain('id="story" class="story" hidden');
    expect(shellHtml).not.toContain(devProfilesMetaName);
  });
});
