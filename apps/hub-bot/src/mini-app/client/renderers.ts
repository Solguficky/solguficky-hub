import {
  chapterLabels,
  type Slide,
  type SlideKind,
  slideKinds,
} from "./deck.js";
import { isValidImageAsset } from "./schema.js";
import {
  createRendererRegistry,
  type SlideRenderContext,
  type SlideRenderer,
  type SlideRendererRegistry,
} from "./theme.js";

// Базовые DOM-рендереры слайдов (PER-981): нейтральная тёмная тема,
// которую PER-978 переопределяет реестром и CSS-переменными без правки
// плеера и правил видимости.
function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className !== undefined) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function renderAvatar(
  displayName: string,
  initials: string,
  avatarDataUrl: string | null,
): HTMLElement {
  const avatar = element("span", "slide__avatar");
  if (avatarDataUrl !== null) {
    const image = element("img", "slide__avatar-image");
    image.alt = displayName;
    image.src = avatarDataUrl;
    avatar.append(image);
  } else {
    avatar.textContent = initials;
    avatar.setAttribute("aria-hidden", "true");
  }
  return avatar;
}

function renderContent(slide: Slide, context: SlideRenderContext): HTMLElement {
  const wrap = element("div", "slide__content");
  wrap.dataset["slideId"] = slide.id;

  const chapter = element(
    "div",
    "slide__chapter",
    chapterLabels[slide.chapter] ?? slide.chapter,
  );
  wrap.append(chapter);

  const revealPending =
    slide.kind === "personal_archetype" &&
    slide.interactive !== undefined &&
    !context.interactionCompleted;
  if (revealPending && slide.interactive !== undefined) {
    wrap.append(element("h1", "slide__title", "Твой типаж года"));
    wrap.append(
      element(
        "p",
        "slide__subtitle",
        "Нажми, чтобы открыть свой портрет 2026 года",
      ),
    );
    const button = element(
      "button",
      "button slide__cta",
      slide.interactive.label,
    );
    button.type = "button";
    button.dataset["interactive"] = "true";
    button.addEventListener("click", () => context.completeInteraction());
    wrap.append(button);
    return wrap;
  }

  wrap.append(element("h1", "slide__title", slide.title));
  if (slide.subtitle !== undefined && slide.subtitle !== "") {
    wrap.append(element("p", "slide__subtitle", slide.subtitle));
  }
  if (
    slide.imageAsset !== undefined &&
    slide.imageAsset !== null &&
    isValidImageAsset(slide.imageAsset)
  ) {
    const image = element("img", "slide__image");
    image.alt = "";
    image.src = slide.imageAsset;
    image.addEventListener("error", () => image.remove());
    wrap.append(image);
  }
  if (slide.body !== undefined && slide.body !== "") {
    wrap.append(element("p", "slide__body", slide.body));
  }
  if (slide.stats.length > 0) {
    const stats = element("div", "slide__stats");
    for (const stat of slide.stats) {
      const item = element("div", "stat");
      item.append(element("span", "stat__value", stat.value));
      item.append(element("span", "stat__label", stat.label));
      stats.append(item);
    }
    wrap.append(stats);
  }
  if (slide.companions !== undefined && slide.companions.length > 0) {
    const list = element("div", "slide__companions");
    for (const companion of slide.companions) {
      const row = element("div", "companion");
      row.append(
        renderAvatar(
          companion.displayName,
          companion.initials,
          companion.avatarDataUrl,
        ),
      );
      const text = element("div");
      text.append(element("div", "companion__name", companion.displayName));
      text.append(
        element(
          "div",
          "companion__meta",
          `${companion.sharedMeetups} общих сходок`,
        ),
      );
      row.append(text);
      list.append(row);
    }
    wrap.append(list);
  }
  if (slide.lines.length > 0) {
    const list = element("ul", "slide__lines");
    for (const line of slide.lines) {
      list.append(element("li", undefined, line));
    }
    wrap.append(list);
  }
  if (
    slide.interactive !== undefined &&
    !context.interactionCompleted &&
    slide.kind !== "personal_archetype"
  ) {
    const button = element(
      "button",
      "button slide__cta",
      slide.interactive.label,
    );
    button.type = "button";
    button.dataset["interactive"] = "true";
    button.addEventListener("click", () => context.completeInteraction());
    wrap.append(button);
  }
  return wrap;
}

export function renderDefaultSlide(
  slide: Slide,
  context: SlideRenderContext,
): void {
  context.container.replaceChildren(renderContent(slide, context));
}

export function createDefaultRenderer(kind: SlideKind): SlideRenderer {
  return {
    kind,
    render(slide, context) {
      renderDefaultSlide(slide, context);
    },
  };
}

export function createBaseDefaultRegistry(): SlideRendererRegistry {
  return createRendererRegistry(slideKinds.map(createDefaultRenderer));
}
