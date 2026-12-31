import {
  portraitCandidatesForStory,
  type Slide,
  type SlideKind,
  slideKinds,
} from "./deck.js";
import { fitLabels } from "./fit-labels.js";
import { renderSlideSvg, type SlideRenderView } from "./svg-art.js";
import {
  createRendererRegistry,
  type SlideRenderContext,
  type SlideRenderer,
  type SlideRendererRegistry,
} from "./theme.js";

export { fitLabels } from "./fit-labels.js";

// Финальные DOM-рендереры слайдов Rewind 2026 (PER-977/PER-978): SVG-канон
// без inline style="..." и неблокирующие оверлеи интерактивов.
function make<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function viewFor(slide: Slide, context: SlideRenderContext): SlideRenderView {
  return {
    community: context.community,
    personal: context.personal,
    beat: context.beat,
    barsAnswer: context.barsAnswer,
    moviePick: context.moviePick,
    portraitFlipped: context.portraitFlipped,
    portraits: portraitCandidatesForStory(context.personal),
  };
}

export function renderFinalSlide(
  slide: Slide,
  context: SlideRenderContext,
): void {
  const rendered = renderSlideSvg(slide, viewFor(slide, context));
  const scene = make("div", `scene scene--${rendered.tone.toLowerCase()}`);
  scene.dataset["slideId"] = slide.id;
  context.container.replaceChildren(scene);
  scene.innerHTML = rendered.svg;
  fitLabels(scene);

  if (rendered.overlay !== null) {
    const overlay = rendered.overlay;
    if (overlay.kind === "bars") {
      const hot = make("div", "hot hot--bars");
      hot.dataset["interactive"] = "true";
      for (const value of [11, 15, 19]) {
        const button = make("button", "hot__choice", String(value));
        button.type = "button";
        button.dataset["interactive"] = "true";
        button.dataset["bars"] = String(value);
        if (overlay.answered) {
          if (value === 15) button.classList.add("right");
          if (overlay.answer === value && value !== 15) {
            button.classList.add("wrong");
          }
        }
        button.addEventListener("click", () => context.chooseBars(value));
        hot.append(button);
      }
      scene.append(hot);
    } else if (overlay.kind === "cinema") {
      const hot = make("div", "hot hot--wide hot--cinema");
      hot.dataset["interactive"] = "true";
      const button = make(
        "button",
        "hot__action",
        overlay.spun ? "Ещё раз ↻" : "Крутить рулетку",
      );
      button.type = "button";
      button.dataset["interactive"] = "true";
      button.addEventListener("click", () => context.spinCinema());
      hot.append(button);
      scene.append(hot);
    } else {
      const hot = make("div", "hot hot--wide hot--portrait");
      hot.dataset["interactive"] = "true";
      const button = make("button", "hot__action", "Открыть портрет");
      button.type = "button";
      button.dataset["interactive"] = "true";
      button.addEventListener("click", () => context.flipPortrait());
      hot.append(button);
      scene.append(hot);
    }
  }
}

export function createFinalRenderer(kind: SlideKind): SlideRenderer {
  return {
    kind,
    render(slide, context) {
      renderFinalSlide(slide, context);
    },
  };
}

export function createFinalRegistry(): SlideRendererRegistry {
  return createRendererRegistry(slideKinds.map(createFinalRenderer));
}

// Совместимые имена границы реестра (использовались движком PER-981).
export const createBaseDefaultRegistry = createFinalRegistry;
export const createDefaultRenderer = createFinalRenderer;
