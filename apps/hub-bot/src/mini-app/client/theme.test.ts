import { describe, expect, it } from "vitest";
import {
  applyTheme,
  baseDarkTheme,
  createRendererRegistry,
  type RewindTheme,
  type SlideRenderer,
} from "./theme.js";

function fakeRoot() {
  const properties = new Map<string, string>();
  return {
    properties,
    root: {
      style: {
        setProperty(name: string, value: string) {
          properties.set(name, value);
        },
      },
      dataset: {} as { rewindTheme?: string },
    },
  };
}

describe("theme boundary", () => {
  it("applies all base dark theme tokens as CSS custom properties", () => {
    const { root, properties } = fakeRoot();
    applyTheme(root, baseDarkTheme);

    expect(properties.get("--rw-bg")).toBe("#0c1018");
    expect(properties.get("--rw-accent")).toBe(
      baseDarkTheme.tokens["--rw-accent"],
    );
    expect(properties.get("--rw-card-bg")).toBe(baseDarkTheme.card.background);
    expect(root.dataset.rewindTheme).toBe("base-dark");
    expect(Object.keys(baseDarkTheme.tokens).length).toBeGreaterThan(8);
  });

  it("applies a custom PER-978 theme without touching the engine", () => {
    const { root, properties } = fakeRoot();
    const custom: RewindTheme = {
      ...baseDarkTheme,
      id: "on-bis",
      name: "На бис",
      tokens: { ...baseDarkTheme.tokens, "--rw-accent": "#ff6b9d" },
      card: { ...baseDarkTheme.card, accent: "#ff6b9d" },
      deck: { order: ["final_cards", "cover"] },
    };
    applyTheme(root, custom);

    expect(properties.get("--rw-accent")).toBe("#ff6b9d");
    expect(root.dataset.rewindTheme).toBe("on-bis");
    expect(custom.deck?.order).toEqual(["final_cards", "cover"]);
  });

  it("registry resolves, overrides and extends renderers without engine edits", () => {
    const calls: string[] = [];
    const renderer = (
      kind: SlideRenderer["kind"],
      tag: string,
    ): SlideRenderer => ({
      kind,
      render() {
        calls.push(tag);
      },
    });

    const registry = createRendererRegistry([
      renderer("cover", "base-cover"),
      renderer("personal_archetype", "base-archetype"),
    ]);
    expect(registry.kinds().sort()).toEqual(["cover", "personal_archetype"]);
    registry.resolve("cover")?.render({} as never, {} as never);
    expect(calls).toEqual(["base-cover"]);

    registry.register(renderer("cover", "custom-cover"));
    registry.resolve("cover")?.render({} as never, {} as never);
    expect(calls).toEqual(["base-cover", "custom-cover"]);

    const customKind = "custom_slide" as never;
    registry.register(renderer(customKind, "custom-new"));
    expect(registry.resolve(customKind)).toBeDefined();
    expect(registry.resolve("missing" as never)).toBeUndefined();
  });
});
