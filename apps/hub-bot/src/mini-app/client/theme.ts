import type { DeckOptions, Slide, SlideKind } from "./deck.js";

// Чистая подключаемая граница темы и рендереров слайдов (PER-981, PER-978
// `3C-2`): движок плеера и авторизация не знают о финальном визуале, а
// PER-978 накладывает маскота, палитру, порядок и интерактивы через тему,
// CSS custom properties и реестр рендереров.
export type ShareCardTheme = {
  background: string;
  foreground: string;
  accent: string;
  muted: string;
  fontFamily: string;
};

export type RewindTheme = {
  id: string;
  name: string;
  tokens: Readonly<Record<string, string>>;
  card: ShareCardTheme;
  deck?: DeckOptions;
};

export const baseDarkTheme: RewindTheme = {
  id: "base-dark",
  name: "Базовая тёмная тема",
  tokens: {
    "--rw-bg": "#0c1018",
    "--rw-bg-deep": "#070a10",
    "--rw-surface": "#151c2a",
    "--rw-surface-strong": "#1e293b",
    "--rw-text": "#f4f7fb",
    "--rw-text-muted": "#9fb0c8",
    "--rw-accent": "#7dd3fc",
    "--rw-accent-soft": "rgba(125, 211, 252, 0.16)",
    "--rw-warning": "#fbbf24",
    "--rw-radius": "20px",
    "--rw-font": 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    "--rw-card-bg": "#0f172a",
    "--rw-card-text": "#f8fafc",
    "--rw-card-accent": "#7dd3fc",
    "--rw-card-muted": "#94a3b8",
  },
  card: {
    background: "#0f172a",
    foreground: "#f8fafc",
    accent: "#7dd3fc",
    muted: "#94a3b8",
    fontFamily: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  },
};

export type ThemeRoot = {
  style: { setProperty(name: string, value: string): void };
  dataset?: { rewindTheme?: string };
};

export function applyTheme(root: ThemeRoot, theme: RewindTheme): void {
  for (const [name, value] of Object.entries(theme.tokens)) {
    root.style.setProperty(name, value);
  }
  if (root.dataset !== undefined) {
    root.dataset.rewindTheme = theme.id;
  }
}

export type RenderContainer = {
  replaceChildren(...nodes: unknown[]): void;
};

export type SlideRenderContext = {
  container: RenderContainer;
  theme: RewindTheme;
  reducedMotion: boolean;
  slides: readonly Slide[];
  index: number;
  interactionCompleted: boolean;
  completeInteraction: () => void;
  replay: () => void;
  onShareCardChange: () => void;
};

export type SlideRenderer = {
  readonly kind: SlideKind;
  render(slide: Slide, context: SlideRenderContext): void;
};

export type SlideRendererRegistry = {
  register(renderer: SlideRenderer): void;
  resolve(kind: SlideKind): SlideRenderer | undefined;
  kinds(): SlideKind[];
};

export function createRendererRegistry(
  initial: readonly SlideRenderer[] = [],
): SlideRendererRegistry {
  const renderers = new Map<SlideKind, SlideRenderer>();
  const registry: SlideRendererRegistry = {
    register(renderer) {
      renderers.set(renderer.kind, renderer);
    },
    resolve(kind) {
      return renderers.get(kind);
    },
    kinds() {
      return [...renderers.keys()];
    },
  };
  for (const renderer of initial) {
    registry.register(renderer);
  }
  return registry;
}
