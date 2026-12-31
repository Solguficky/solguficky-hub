import { AppLifecycle } from "./app-lifecycle.js";
import {
  type ClientState,
  type DevSnapshot,
  devProfilesEnabled,
  devProfilesMetaName,
  devProfileViews,
  devSnapshotPath,
  firstDevEnvelope,
  initialAction,
  loadRewind,
  parseDevSnapshot,
  stateView,
} from "./client-state.js";
import { buildDeck, defaultAnimationMs, type SlideDeck } from "./deck.js";
import {
  createHaptics,
  type HapticEnvironment,
  prefersReducedMotion,
  type TelegramHapticsLike,
} from "./haptics.js";
import {
  localPointerPosition,
  type StoryEvent,
  StoryPlayer,
  startStoryLoop,
} from "./player.js";
import {
  createBaseDefaultRegistry,
  createDefaultRenderer,
} from "./renderers.js";
import type { PersonalSnapshot } from "./schema.js";
import { createShareCardRenderer } from "./share-card-ui.js";
import {
  applyTheme,
  baseDarkTheme,
  type RenderContainer,
  type SlideRenderContext,
} from "./theme.js";

type TelegramWebAppLike = {
  ready?: () => void;
  expand?: () => void;
  initData?: string;
  onEvent?: (event: string, handler: () => void) => void;
  HapticFeedback?: TelegramHapticsLike;
  downloadFile?: (params: { url: string; file_name: string }) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebAppLike };
  }
}

const completedStorageKey = "rewind-2026-completed-interactions";

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function readCompleted(): string[] {
  try {
    const raw = window.localStorage.getItem(completedStorageKey);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

function writeCompleted(ids: readonly string[]): void {
  try {
    window.localStorage.setItem(completedStorageKey, JSON.stringify(ids));
  } catch {
    // Хранилище недоступно в строгом WebView — память живёт в плеере.
  }
}

function main(): void {
  const app = byId<HTMLElement>("app");
  const stateEl = byId<HTMLElement>("state");
  const statusEl = byId<HTMLElement>("status");
  const stateHintEl = byId<HTMLElement>("state-hint");
  const retryButton = byId<HTMLButtonElement>("retry");
  const storyEl = byId<HTMLElement>("story");
  const progressEl = byId<HTMLElement>("progress");
  const slideEl = byId<HTMLElement>("slide");
  const devEl = byId<HTMLElement>("dev-profiles");
  if (
    app === null ||
    stateEl === null ||
    statusEl === null ||
    stateHintEl === null ||
    retryButton === null ||
    storyEl === null ||
    progressEl === null ||
    slideEl === null ||
    devEl === null
  ) {
    return;
  }

  const telegram = window.Telegram?.WebApp;
  if (typeof telegram?.ready === "function") telegram.ready();
  if (typeof telegram?.expand === "function") telegram.expand();
  const initData =
    typeof telegram?.initData === "string" ? telegram.initData : "";

  applyTheme(document.documentElement, baseDarkTheme);

  const hapticEnv: HapticEnvironment = {
    ...(telegram === undefined ? {} : { webApp: telegram }),
    ...(typeof window.matchMedia === "function"
      ? { matchMedia: (query: string) => window.matchMedia(query) }
      : {}),
  };
  const reducedMotion = prefersReducedMotion(hapticEnv);
  const haptics = createHaptics(hapticEnv);

  let stopLoop: (() => void) | null = null;
  let player: StoryPlayer | null = null;
  let deck: SlideDeck | null = null;
  let currentEnvelope: {
    community: Parameters<typeof buildDeck>[0]["community"];
    personal: PersonalSnapshot | null;
  } | null = null;
  let registry = createBaseDefaultRegistry();
  let pointerActive = false;
  let devSnapshotLoaded = false;
  const startLoopInternal = (): void => {
    if (
      player === null ||
      stopLoop !== null ||
      lifecycle === null ||
      !lifecycle.pageActive
    ) {
      return;
    }
    stopLoop = startStoryLoop(
      player,
      (callback) => window.requestAnimationFrame(callback),
      (handle) => window.cancelAnimationFrame(handle),
    );
  };
  let lifecycle: AppLifecycle | null = null;
  lifecycle = new AppLifecycle({
    setTelegramActive: (active) => {
      player?.setTelegramActive(active);
    },
    stopLoop: () => {
      stopLoop?.();
      stopLoop = null;
    },
    startLoop: () => {
      startLoopInternal();
    },
  });

  const showState = (state: ClientState): void => {
    const view = stateView(state);
    app.dataset["state"] = state;
    statusEl.textContent = view.message;
    statusEl.hidden = view.message === "";
    stateHintEl.textContent = view.hint ?? "";
    stateHintEl.hidden = view.hint === null;
    retryButton.hidden = !view.showRetry;
    retryButton.disabled = state === "loading";
    stateEl.hidden = view.showStory;
    storyEl.hidden = !view.showStory;
  };

  const renderProgress = (): void => {
    if (player === null || deck === null) return;
    const progress = player.progress();
    if (progressEl.children.length !== deck.slides.length) {
      progressEl.replaceChildren();
      for (const [index] of deck.slides.entries()) {
        const segment = document.createElement("div");
        segment.className = "progress__segment";
        const fill = document.createElement("div");
        fill.className = "progress__fill";
        fill.dataset["index"] = String(index);
        segment.append(fill);
        progressEl.append(segment);
      }
    }
    const fills = progressEl.querySelectorAll<HTMLElement>(".progress__fill");
    fills.forEach((fill, index) => {
      fill.style.transform = `scaleX(${progress[index] ?? 0})`;
    });
    progressEl.setAttribute("aria-valuenow", String(player.index + 1));
    progressEl.setAttribute("aria-valuemax", String(deck.slides.length));
  };

  const renderSlide = (): void => {
    if (player === null || deck === null) return;
    const slide = player.current;
    if (slide === undefined) return;
    const renderer =
      registry.resolve(slide.kind) ?? createDefaultRenderer(slide.kind);
    const context: SlideRenderContext = {
      container: slideEl as unknown as RenderContainer,
      theme: baseDarkTheme,
      reducedMotion,
      slides: deck.slides,
      index: player.index,
      interactionCompleted:
        slide.interactive === undefined ? true : !player.interactionRequired,
      completeInteraction: () => {
        player?.markInteractionComplete();
      },
      replay: () => {
        player?.replay();
      },
      onShareCardChange: () => {
        renderSlide();
      },
    };
    slideEl.replaceChildren();
    renderer.render(slide, context);
    slideEl.classList.toggle("slide--animate", !reducedMotion);
    renderProgress();
  };

  const handleEvent = (event: StoryEvent): void => {
    if (player === null) return;
    if (event.type === "slide" || event.type === "replayed") {
      renderSlide();
      return;
    }
    if (event.type === "progress") {
      renderProgress();
      return;
    }
    if (event.type === "animation-skipped") {
      slideEl.classList.remove("slide--animate");
      return;
    }
    if (event.type === "interaction-completed") {
      writeCompleted(player.completedInteractionIds);
      // Карточка сама обновляет предпросмотр и подсказку; полный ререндер
      // оторвал бы показанную подсказку экспорта.
      if (player.current?.kind !== "share_card") {
        renderSlide();
      }
    }
  };

  const startStory = (envelope: {
    community: Parameters<typeof buildDeck>[0]["community"];
    personal: PersonalSnapshot | null;
  }): void => {
    stopLoop?.();
    stopLoop = null;
    currentEnvelope = envelope;
    deck = buildDeck(
      { community: envelope.community, personal: envelope.personal },
      baseDarkTheme.deck,
    );
    registry = createBaseDefaultRegistry();
    registry.register(
      createShareCardRenderer({
        community: envelope.community,
        personal: envelope.personal,
        theme: baseDarkTheme,
        ...(telegram === undefined ? {} : { telegramWebApp: telegram }),
      }),
    );
    player = new StoryPlayer({
      slides: deck.slides,
      haptics,
      reducedMotion,
      completedInteractions: readCompleted(),
      viewportWidth:
        slideEl.getBoundingClientRect().width || slideEl.clientWidth || 375,
      onEvent: handleEvent,
    });
    player.setTelegramActive(lifecycle?.telegramActive !== false);
    player.setHidden(document.hidden);
    renderSlide();
    renderProgress();
    lifecycle?.startLoopIfPossible(player !== null, stopLoop !== null);
  };

  retryButton.addEventListener("click", () => {
    void load();
  });

  const isInteractiveTarget = (target: EventTarget | null): boolean =>
    target instanceof Element && target.closest("[data-interactive]") !== null;

  const pointerPoint = (
    event: PointerEvent,
  ): { x: number; y: number; width: number } => {
    const rect = slideEl.getBoundingClientRect();
    const point = localPointerPosition(event.clientX, event.clientY, {
      left: rect.left,
      top: rect.top,
      width: rect.width || slideEl.clientWidth || 375,
    });
    player?.setViewportWidth(point.width);
    return point;
  };

  slideEl.addEventListener("pointerdown", (event) => {
    if (player === null || isInteractiveTarget(event.target)) return;
    if (event.button !== 0 && event.pointerType === "mouse") return;
    pointerActive = true;
    const point = pointerPoint(event);
    player.pointerDown(point.x, point.y);
    try {
      slideEl.setPointerCapture(event.pointerId);
    } catch {
      // Синтетические события без capture — не ошибка.
    }
  });
  slideEl.addEventListener("pointermove", (event) => {
    if (!pointerActive || player === null) return;
    const point = pointerPoint(event);
    player.pointerMove(point.x, point.y);
  });
  const endPointer = (event: PointerEvent): void => {
    if (!pointerActive || player === null) return;
    pointerActive = false;
    const point = pointerPoint(event);
    player.pointerUp(point.x, point.y);
  };
  slideEl.addEventListener("pointerup", endPointer);
  slideEl.addEventListener("pointercancel", () => {
    if (!pointerActive || player === null) return;
    pointerActive = false;
    player.pointerCancel();
  });

  window.addEventListener("keydown", (event) => {
    if (player === null) return;
    const target = event.target;
    if (
      target instanceof Element &&
      target.closest(
        "input, select, textarea, button, a, [data-interactive]",
      ) !== null
    ) {
      return;
    }
    if (player.handleKey(event.key)) {
      event.preventDefault();
    }
  });

  document.addEventListener("visibilitychange", () => {
    player?.setHidden(document.hidden);
  });
  telegram?.onEvent?.("deactivated", () => {
    lifecycle?.telegramDeactivated();
  });
  telegram?.onEvent?.("activated", () => {
    lifecycle?.telegramActivated();
  });

  const devMetaContent = (): string | null =>
    document.querySelector<HTMLMetaElement>(
      `meta[name="${devProfilesMetaName}"]`,
    )?.content ?? null;

  const fetchDevSnapshot = async (): Promise<DevSnapshot | null> => {
    if (!devProfilesEnabled(devMetaContent(), false)) return null;
    try {
      const response = await fetch(devSnapshotPath, {
        method: "GET",
        credentials: "omit",
        cache: "no-store",
      });
      if (response.status !== 200) return null;
      return parseDevSnapshot(await response.json());
    } catch {
      return null;
    }
  };

  const renderDevProfiles = (
    snapshot: DevSnapshot,
    selectedIdentityId?: string,
  ): void => {
    const label = document.createElement("label");
    label.textContent = "Dev-профиль синтетической фикстуры";
    const select = document.createElement("select");
    const nullOption = document.createElement("option");
    nullOption.value = "";
    nullOption.textContent = "personal = null";
    select.append(nullOption);
    for (const profile of devProfileViews(snapshot)) {
      const option = document.createElement("option");
      option.value = profile.identityId;
      option.textContent = `${profile.displayName} · ${profile.edgeCase}`;
      select.append(option);
    }
    if (selectedIdentityId !== undefined) {
      select.value = selectedIdentityId;
    }
    select.addEventListener("change", () => {
      if (currentEnvelope === null) return;
      const chosen = snapshot.profiles.find(
        (profile) => profile.identityId === select.value,
      );
      const personal = chosen?.personal ?? null;
      startStory({
        community: currentEnvelope.community,
        personal,
      });
      showState(personal === null ? "empty_personal" : "ready");
    });
    devEl.replaceChildren(label, select);
    devEl.hidden = false;
  };

  const setupDevProfiles = async (): Promise<void> => {
    if (devSnapshotLoaded) return;
    const snapshot = await fetchDevSnapshot();
    if (snapshot === null) {
      devEl.hidden = true;
      return;
    }
    devSnapshotLoaded = true;
    renderDevProfiles(snapshot);
  };

  const loadDevEntry = async (): Promise<void> => {
    if (lifecycle === null) return;
    const sequence = lifecycle.beginLoad();
    stopLoop?.();
    stopLoop = null;
    player = null;
    showState("loading");
    const snapshot = await fetchDevSnapshot();
    if (!lifecycle.isCurrentLoad(sequence)) return;
    if (snapshot === null) {
      showState("invalid_context");
      return;
    }
    const envelope = firstDevEnvelope(snapshot);
    currentEnvelope = envelope;
    devSnapshotLoaded = true;
    try {
      startStory(envelope);
    } catch {
      showState("unavailable");
      return;
    }
    showState(envelope.personal === null ? "empty_personal" : "ready");
    renderDevProfiles(snapshot, snapshot.profiles[0]?.identityId ?? "");
  };

  const load = async (): Promise<void> => {
    if (lifecycle === null) return;
    const sequence = lifecycle.beginLoad();
    stopLoop?.();
    stopLoop = null;
    player = null;
    showState("loading");
    const outcome = await loadRewind({ initData });
    if (!lifecycle.isCurrentLoad(sequence)) return;
    if (!outcome.ok) {
      showState(outcome.state);
      return;
    }
    currentEnvelope = {
      community: outcome.envelope.community,
      personal: outcome.envelope.personal,
    };
    try {
      startStory(currentEnvelope);
    } catch {
      showState("unavailable");
      return;
    }
    showState(outcome.state);
    void setupDevProfiles();
  };

  window.addEventListener("pagehide", () => {
    lifecycle?.pageHide();
  });
  window.addEventListener("pageshow", () => {
    lifecycle?.pageShow(player !== null, stopLoop !== null);
  });

  const action = initialAction(
    initData,
    devProfilesEnabled(devMetaContent(), false),
  );
  if (action === "dev") {
    void loadDevEntry();
  } else if (action === "load") {
    void load();
  } else {
    showState("invalid_context");
  }
}

void defaultAnimationMs;

main();
