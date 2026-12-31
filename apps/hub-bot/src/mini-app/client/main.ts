import { AppLifecycle } from "./app-lifecycle.js";
import {
  type ClientState,
  type DevSnapshot,
  devProfilePreset,
  devProfilePresets,
  devProfilesEnabled,
  devProfilesMetaName,
  devSnapshotPath,
  initialAction,
  type LoadOutcome,
  loadRewind,
  parseDevSnapshot,
  stateView,
} from "./client-state.js";
import { buildDeck, type SlideDeck } from "./deck.js";
import { fitLabels } from "./fit-labels.js";
import {
  createHaptics,
  type HapticEnvironment,
  prefersReducedMotion,
  type TelegramHapticsLike,
} from "./haptics.js";
import {
  cancelUserGesture,
  localPointerPosition,
  type StoryEvent,
  StoryPlayer,
  startStoryLoop,
} from "./player.js";
import { createFinalRegistry } from "./renderers.js";
import type { CommunitySnapshot, PersonalSnapshot } from "./schema.js";
import { createFinalCardsRenderer } from "./share-card-ui.js";
import { resolveTelegramInitData, type StorageLike } from "./telegram-init.js";
import {
  applyTheme,
  baseDarkTheme,
  type RenderContainer,
  type SlideRenderContext,
} from "./theme.js";
import { WaitingController, type WaitingSnapshot } from "./waiting.js";

type TelegramSafeArea = {
  top?: number;
  bottom?: number;
  left?: number;
  right?: number;
};

type TelegramWebAppLike = {
  ready?: () => void;
  expand?: () => void;
  initData?: string;
  version?: string;
  onEvent?: (event: string, handler: () => void) => void;
  isVersionAtLeast?: (version: string) => boolean;
  requestFullscreen?: () => void | Promise<void>;
  exitFullscreen?: () => void | Promise<void>;
  disableVerticalSwipes?: () => void;
  enableVerticalSwipes?: () => void;
  isFullscreen?: boolean;
  safeAreaInset?: TelegramSafeArea;
  contentSafeAreaInset?: TelegramSafeArea;
  viewportHeight?: number;
  viewportStableHeight?: number;
  HapticFeedback?: TelegramHapticsLike;
  downloadFile?: (params: { url: string; file_name: string }) => void;
};

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebAppLike };
  }
}

type Envelope = {
  community: CommunitySnapshot;
  personal: PersonalSnapshot | null;
};

type TapShield = {
  left: number;
  top: number;
  right: number;
  bottom: number;
  until: number;
};

const tapShieldMs = 350;
const telegramSdkSrc = "https://telegram.org/js/telegram-web-app.js";

function safeSessionStorage(): StorageLike | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function byId<T extends HTMLElement>(id: string): T | null {
  return document.getElementById(id) as T | null;
}

function main(): void {
  const app = byId<HTMLElement>("app");
  const stateEl = byId<HTMLElement>("state");
  const statusEl = byId<HTMLElement>("status");
  const stateHintEl = byId<HTMLElement>("state-hint");
  const stateTimerEl = byId<HTMLElement>("state-timer");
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
    stateTimerEl === null ||
    retryButton === null ||
    storyEl === null ||
    progressEl === null ||
    slideEl === null ||
    devEl === null
  ) {
    return;
  }

  let telegram: TelegramWebAppLike | undefined;
  let telegramAttached = false;
  let initData = resolveTelegramInitData({
    webAppInitData: window.Telegram?.WebApp?.initData,
    locationHash: window.location.hash,
    storage: safeSessionStorage(),
  });

  const versionAtLeast = (version: string): boolean => {
    try {
      if (typeof telegram?.isVersionAtLeast === "function") {
        return telegram.isVersionAtLeast(version);
      }
    } catch {
      return false;
    }
    const parse = (value: string): number[] =>
      value.split(".").map((part) => Number.parseInt(part, 10) || 0);
    const current = parse(telegram?.version ?? "0");
    const required = parse(version);
    for (let index = 0; index < required.length; index++) {
      const left = current[index] ?? 0;
      const right = required[index] ?? 0;
      if (left > right) return true;
      if (left < right) return false;
    }
    return true;
  };

  const isMobileViewport = (): boolean => {
    try {
      return (
        typeof window.matchMedia === "function" &&
        window.matchMedia("(max-width: 520px)").matches
      );
    } catch {
      return false;
    }
  };

  let fullscreenRequested = false;
  let fullscreenBlocked = false;
  let fullscreenObserved = false;
  let verticalSwipesDisabled = false;

  const safeExpand = (): void => {
    try {
      telegram?.expand?.();
    } catch {
      // Старый или урезанный SDK просто не раскрывает окно.
    }
  };

  const requestFullscreenOnce = (): void => {
    if (
      fullscreenRequested ||
      fullscreenBlocked ||
      !versionAtLeast("8.0") ||
      typeof telegram?.requestFullscreen !== "function"
    ) {
      if (!versionAtLeast("8.0")) safeExpand();
      return;
    }
    fullscreenRequested = true;
    try {
      const result = telegram.requestFullscreen();
      if (
        result !== undefined &&
        result !== null &&
        typeof (result as Promise<void>).catch === "function"
      ) {
        void (result as Promise<void>).catch(() => {
          fullscreenBlocked = true;
          safeExpand();
        });
      }
    } catch {
      fullscreenBlocked = true;
      safeExpand();
    }
  };

  const restoreVerticalSwipes = (): void => {
    if (!verticalSwipesDisabled) return;
    verticalSwipesDisabled = false;
    try {
      telegram?.enableVerticalSwipes?.();
    } catch {
      // Восстановление не критично для просмотра.
    }
  };

  const applyStoryChrome = (active: boolean): void => {
    document.body.classList.toggle("rw-story", active);
    if (active && isMobileViewport()) {
      if (versionAtLeast("8.0")) {
        requestFullscreenOnce();
      } else {
        safeExpand();
      }
      if (
        !verticalSwipesDisabled &&
        versionAtLeast("7.7") &&
        typeof telegram?.disableVerticalSwipes === "function"
      ) {
        try {
          telegram.disableVerticalSwipes();
          verticalSwipesDisabled = true;
        } catch {
          // Отказ не ломает ручное листание.
        }
      }
    } else {
      restoreVerticalSwipes();
    }
  };

  const refreshViewport = (): void => {
    if (player !== null) {
      player.setViewportWidth(
        slideEl.getBoundingClientRect().width ||
          slideEl.clientWidth ||
          window.innerWidth ||
          375,
      );
    }
    fitLabels(slideEl);
  };

  const subscribeTelegram = (): void => {
    const activeTelegram = telegram;
    if (typeof activeTelegram?.onEvent !== "function") return;
    activeTelegram.onEvent("fullscreenFailed", () => {
      fullscreenBlocked = true;
      safeExpand();
    });
    activeTelegram.onEvent("fullscreenChanged", () => {
      const isFullscreen = activeTelegram.isFullscreen === true;
      if (isFullscreen) {
        fullscreenObserved = true;
        return;
      }
      if (fullscreenObserved) {
        // Ручной выход из полноэкранного режима: не запрашиваем повторно.
        fullscreenBlocked = true;
        fullscreenObserved = false;
      }
    });
    activeTelegram.onEvent("safeAreaChanged", refreshViewport);
    activeTelegram.onEvent("contentSafeAreaChanged", refreshViewport);
    activeTelegram.onEvent("viewportChanged", refreshViewport);
    activeTelegram.onEvent("deactivated", () => {
      lifecycle?.telegramDeactivated();
    });
    activeTelegram.onEvent("activated", () => {
      lifecycle?.telegramActivated();
    });
  };

  applyTheme(document.documentElement, baseDarkTheme);

  const hapticEnv: HapticEnvironment = {
    ...(typeof window.matchMedia === "function"
      ? { matchMedia: (query: string) => window.matchMedia(query) }
      : {}),
  };
  const reducedMotion = prefersReducedMotion(hapticEnv);
  const haptics = createHaptics(hapticEnv);

  let stopLoop: (() => void) | null = null;
  let player: StoryPlayer | null = null;
  let deck: SlideDeck | null = null;
  let currentEnvelope: Envelope | null = null;
  let currentState: ClientState = "loading";
  let registry = createFinalRegistry();
  let activePointerId: number | null = null;
  let pointerStartTarget: EventTarget | null = null;
  let tapShields: TapShield[] = [];
  let devSnapshotLoaded = false;
  let devSnapshotCache: DevSnapshot | null = null;
  let devMode = false;
  let selectedDevPresetId = "";
  let waiting: WaitingController | null = null;
  let refitHandle = 0;

  const scheduleRefit = (): void => {
    if (typeof window.requestAnimationFrame !== "function") {
      refreshViewport();
      return;
    }
    if (refitHandle !== 0) window.cancelAnimationFrame(refitHandle);
    refitHandle = window.requestAnimationFrame(() => {
      refitHandle = 0;
      refreshViewport();
    });
  };

  const startLoopInternal = (): void => {
    if (
      player === null ||
      stopLoop !== null ||
      lifecycle === null ||
      !lifecycle.isActive ||
      document.hidden ||
      !player.needsFrame
    ) {
      return;
    }
    stopLoop = startStoryLoop(
      player,
      (callback) => window.requestAnimationFrame(callback),
      (handle) => window.cancelAnimationFrame(handle),
      250,
      () => {
        stopLoop = null;
      },
    );
  };
  const stopLoopInternal = (): void => {
    stopLoop?.();
    stopLoop = null;
  };
  let lifecycle: AppLifecycle | null = null;
  lifecycle = new AppLifecycle({
    setTelegramActive: (active) => {
      player?.setTelegramActive(active);
      if (active) startLoopInternal();
    },
    stopLoop: () => {
      stopLoopInternal();
    },
    startLoop: () => {
      startLoopInternal();
    },
    setWaitingActive: (active) => {
      waiting?.setActive(active);
    },
  });

  const updateStoryMode = (): void => {
    const showStory = currentState === "ready";
    const isFinal = app.dataset["final"] === "1";
    applyStoryChrome(showStory && !isFinal && isMobileViewport());
  };

  const showState = (state: ClientState): void => {
    currentState = state;
    const view = stateView(state);
    app.dataset["state"] = state;
    statusEl.textContent = view.message;
    statusEl.hidden = view.message === "";
    stateHintEl.textContent = view.hint ?? "";
    stateHintEl.hidden = view.hint === null;
    if (state !== "empty_personal") {
      stateTimerEl.hidden = true;
      stateTimerEl.textContent = "";
    }
    retryButton.hidden = !view.showRetry;
    retryButton.disabled = state === "loading";
    retryButton.textContent =
      state === "empty_personal" ? "Проверить сейчас" : "Повторить";
    stateEl.hidden = view.showStory;
    storyEl.hidden = !view.showStory;
    updateStoryMode();
    if (view.showStory) {
      scheduleRefit();
    }
  };

  const renderProgress = (): void => {
    if (player === null || deck === null) return;
    const activePlayer = player;
    const activeDeck = deck;
    const progress = activePlayer.progress();
    if (progressEl.children.length !== activeDeck.slides.length) {
      progressEl.replaceChildren();
      for (const [index] of activeDeck.slides.entries()) {
        const segment = document.createElement("div");
        segment.className = "progress__segment";
        const fill = document.createElement("div");
        fill.className = "progress__fill";
        fill.dataset["index"] = String(index);
        segment.append(fill);
        progressEl.append(segment);
      }
    }
    const segments =
      progressEl.querySelectorAll<HTMLElement>(".progress__segment");
    const fills = progressEl.querySelectorAll<HTMLElement>(".progress__fill");
    fills.forEach((fill, index) => {
      fill.style.transform = `scaleX(${progress[index] ?? 0})`;
      const segment = segments[index];
      if (segment !== undefined) {
        segment.classList.toggle(
          "progress__segment--passed",
          !activePlayer.isFinished && index < activePlayer.index,
        );
        segment.classList.toggle(
          "progress__segment--current",
          !activePlayer.isFinished && index === activePlayer.index,
        );
      }
    });
    progressEl.setAttribute("aria-valuenow", String(activePlayer.index + 1));
    progressEl.setAttribute("aria-valuemax", String(activeDeck.slides.length));
    // Удержание, скрытие вкладки и сворачивание Telegram останавливают
    // и таймер, и CSS-анимации кадра (правило 1/2).
    slideEl.classList.toggle("freeze", activePlayer.paused);
  };

  const captureHotRects = (): DOMRect[] =>
    Array.from(slideEl.querySelectorAll<HTMLElement>(".hot button")).map(
      (button) => button.getBoundingClientRect(),
    );

  const renderSlide = (protectPreviousHot = false): void => {
    if (player === null || deck === null || currentEnvelope === null) return;
    const slide = player.current;
    if (slide === undefined) return;
    const isFinal = slide.kind === "final_cards";
    app.dataset["final"] = isFinal ? "1" : "0";
    const oldRects = protectPreviousHot ? captureHotRects() : [];
    const activeElement = document.activeElement;
    const activeButton =
      activeElement instanceof HTMLElement &&
      activeElement.closest(".hot") !== null
        ? activeElement
        : null;
    const activeAction = activeButton?.dataset["action"] ?? null;
    const renderer =
      registry.resolve(slide.kind) ?? createFinalRegistry().resolve(slide.kind);
    if (renderer === undefined) return;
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
      community: currentEnvelope.community,
      personal: currentEnvelope.personal,
      beat: player.currentBeat,
      barsAnswer: player.currentBarsAnswer,
      moviePick: player.currentMoviePick,
      portraitFlipped: player.currentPortraitFlipped,
      rouletteTitles:
        currentEnvelope.community.highlights.cinema.roulette_titles,
      chooseBars: (value) => {
        player?.answerBars(value);
      },
      spinCinema: () => {
        player?.spinCinema();
      },
      flipPortrait: () => {
        player?.flipPortrait();
      },
      toggleBeat: () => {
        player?.toggleBeat();
      },
    };
    slideEl.replaceChildren();
    slideEl.classList.remove("slide--skipped");
    renderer.render(slide, context);
    slideEl.classList.toggle("slide--animate", !reducedMotion);
    if (protectPreviousHot && oldRects.length > 0) {
      const until = Date.now() + tapShieldMs;
      for (const rect of oldRects) {
        if (rect.width <= 0 || rect.height <= 0) continue;
        tapShields.push({
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          until,
        });
      }
    }
    if (activeButton !== null) {
      const buttons = Array.from(
        slideEl.querySelectorAll<HTMLElement>(".hot button"),
      );
      const activeText = activeButton.textContent;
      const next =
        buttons.find(
          (button) =>
            activeAction !== null && button.dataset["action"] === activeAction,
        ) ??
        buttons.find((button) => button.textContent === activeText) ??
        buttons[0];
      next?.focus({ preventScroll: true });
    }
    updateStoryMode();
    renderProgress();
    scheduleRefit();
    startLoopInternal();
  };

  const isPageActiveForLoop = (): boolean =>
    !document.hidden &&
    lifecycle !== null &&
    lifecycle.pageActive &&
    lifecycle.telegramActive;

  const resetPointerGesture = (): void => {
    if (activePointerId === null && pointerStartTarget === null) return;
    activePointerId = null;
    pointerStartTarget = null;
    player?.pointerCancel();
  };

  const cancelUserPointerGesture = (): void => {
    if (activePointerId === null && pointerStartTarget === null) return;
    activePointerId = null;
    pointerStartTarget = null;
    cancelUserGesture(player, {
      resumeLoop: startLoopInternal,
      canResume: isPageActiveForLoop,
    });
  };

  const handleEvent = (event: StoryEvent): void => {
    if (player === null) return;
    if (event.type === "slide") {
      resetPointerGesture();
      tapShields = [];
      renderSlide();
      return;
    }
    if (event.type === "replayed") {
      resetPointerGesture();
      tapShields = [];
      try {
        window.scrollTo(0, 0);
      } catch {
        // В средах без scrollTo сброс не критичен.
      }
      renderSlide();
      return;
    }
    if (event.type === "beat") {
      renderSlide(true);
      return;
    }
    if (event.type === "progress") {
      renderProgress();
      return;
    }
    if (event.type === "animation-skipped") {
      slideEl.classList.remove("slide--animate");
      slideEl.classList.add("slide--skipped");
      return;
    }
    if (event.type === "interaction-updated") {
      renderSlide(true);
      return;
    }
    if (event.type === "interaction-completed") {
      // Карточки финала сами обновляют предпросмотр и подсказку; полный
      // ререндер оторвал бы показанную подсказку экспорта.
      if (player.current?.kind !== "final_cards") {
        renderSlide(true);
      }
    }
  };

  const registerShareCardRenderer = (envelope: Envelope): void => {
    registry.register(
      createFinalCardsRenderer({
        community: envelope.community,
        personal: envelope.personal,
        theme: baseDarkTheme,
      }),
    );
  };

  const startStory = (envelope: Envelope): void => {
    stopLoopInternal();
    resetPointerGesture();
    tapShields = [];
    currentEnvelope = envelope;
    deck = buildDeck(
      { community: envelope.community, personal: envelope.personal },
      baseDarkTheme.deck,
    );
    registry = createFinalRegistry();
    registerShareCardRenderer(envelope);
    player = new StoryPlayer({
      slides: deck.slides,
      haptics,
      reducedMotion,
      rouletteTitles: envelope.community.highlights.cinema.roulette_titles,
      viewportWidth:
        slideEl.getBoundingClientRect().width || slideEl.clientWidth || 375,
      onEvent: handleEvent,
    });
    player.setTelegramActive(lifecycle?.telegramActive !== false);
    player.setHidden(document.hidden);
    renderSlide();
    renderProgress();
    startLoopInternal();
  };

  const clearStoryDom = (): void => {
    stopLoopInternal();
    resetPointerGesture();
    tapShields = [];
    player = null;
    deck = null;
    registry = createFinalRegistry();
    slideEl.replaceChildren();
    progressEl.replaceChildren();
    app.dataset["final"] = "0";
  };

  const stopWaiting = (): void => {
    waiting?.stop();
    waiting = null;
  };

  const startEnvelope = (envelope: Envelope): void => {
    currentEnvelope = envelope;
    try {
      startStory(envelope);
    } catch {
      showState("unavailable");
      return;
    }
    showState("ready");
  };

  const renderWaiting = (snapshot: WaitingSnapshot): void => {
    if (
      snapshot.phase === "invalid_context" ||
      snapshot.phase === "access_denied"
    ) {
      stopWaiting();
      showState(snapshot.phase);
      return;
    }
    if (snapshot.phase === "ready") return;
    if (currentState !== "empty_personal") {
      showState("empty_personal");
    }
    if (snapshot.phase === "checking") {
      stateHintEl.textContent = "Проверяем, готовы ли уже твои итоги…";
      stateHintEl.hidden = false;
      stateTimerEl.hidden = true;
      stateTimerEl.textContent = "";
      return;
    }
    const view = stateView("empty_personal");
    stateHintEl.textContent = snapshot.failed
      ? "Не получилось проверить итоги. Попробуем ещё раз автоматически."
      : (view.hint ?? "");
    stateHintEl.hidden = stateHintEl.textContent === "";
    stateTimerEl.textContent = `Проверим ещё раз через ${snapshot.remainingSeconds} с`;
    stateTimerEl.hidden = false;
  };

  const enterWaiting = (
    community: CommunitySnapshot,
    check: () => Promise<LoadOutcome>,
  ): void => {
    stopWaiting();
    clearStoryDom();
    currentEnvelope = { community, personal: null };
    showState("empty_personal");
    const controller = new WaitingController({
      check,
      active: lifecycle?.isActive ?? true,
      onUpdate: (snapshot) => {
        if (waiting === controller) renderWaiting(snapshot);
      },
      onReady: (envelope) => {
        if (waiting !== controller) return;
        waiting = null;
        startEnvelope({
          community: envelope.community,
          personal: envelope.personal,
        });
      },
    });
    waiting = controller;
    controller.start();
  };

  retryButton.addEventListener("click", () => {
    if (waiting !== null && waiting.isActive) {
      void waiting.checkNow();
      return;
    }
    if (devMode) {
      void loadDevEntry(
        selectedDevPresetId === "" ? undefined : selectedDevPresetId,
      );
      return;
    }
    void load();
  });

  const isControlTarget = (target: EventTarget | null): boolean =>
    target instanceof Element &&
    target.closest(
      ".hot, [data-interactive], button, a, input, select, textarea, .final",
    ) !== null;

  const isShieldedTap = (clientX: number, clientY: number): boolean => {
    const now = Date.now();
    tapShields = tapShields.filter((shield) => shield.until > now);
    return tapShields.some(
      (shield) =>
        clientX >= shield.left &&
        clientX <= shield.right &&
        clientY >= shield.top &&
        clientY <= shield.bottom,
    );
  };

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
    if (player === null || activePointerId !== null) return;
    if (app.dataset["final"] === "1") return;
    if (isControlTarget(event.target)) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (isShieldedTap(event.clientX, event.clientY)) return;
    activePointerId = event.pointerId;
    pointerStartTarget = event.target;
    const point = pointerPoint(event);
    player.pointerDown(point.x, point.y);
    try {
      slideEl.setPointerCapture(event.pointerId);
    } catch {
      // Синтетические события без capture — не ошибка.
    }
  });
  slideEl.addEventListener("pointermove", (event) => {
    if (
      activePointerId === null ||
      event.pointerId !== activePointerId ||
      player === null
    ) {
      return;
    }
    const point = pointerPoint(event);
    player.pointerMove(point.x, point.y);
  });
  const endPointer = (event: PointerEvent): void => {
    if (
      activePointerId === null ||
      event.pointerId !== activePointerId ||
      player === null
    ) {
      return;
    }
    const releaseTarget =
      typeof document.elementFromPoint === "function"
        ? document.elementFromPoint(event.clientX, event.clientY)
        : null;
    if (isControlTarget(releaseTarget)) {
      cancelUserPointerGesture();
      return;
    }
    activePointerId = null;
    pointerStartTarget = null;
    const point = pointerPoint(event);
    player.pointerUp(point.x, point.y);
    startLoopInternal();
  };
  slideEl.addEventListener("pointerup", endPointer);
  slideEl.addEventListener("pointercancel", (event) => {
    if (activePointerId === null || event.pointerId !== activePointerId) {
      return;
    }
    cancelUserPointerGesture();
  });
  slideEl.addEventListener("lostpointercapture", (event) => {
    if (activePointerId === null || event.pointerId !== activePointerId) {
      return;
    }
    cancelUserPointerGesture();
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
    lifecycle?.setDocumentHidden(document.hidden);
    if (document.hidden) {
      resetPointerGesture();
    } else {
      startLoopInternal();
    }
  });
  window.addEventListener("resize", () => {
    updateStoryMode();
    refreshViewport();
  });
  if (typeof window.ResizeObserver === "function") {
    const observer = new window.ResizeObserver(() => {
      refreshViewport();
    });
    observer.observe(slideEl);
  }
  if (typeof document.fonts?.ready?.then === "function") {
    void document.fonts.ready.then(() => {
      refreshViewport();
    });
  }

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

  const devCheckOutcome = (): LoadOutcome => {
    const snapshot = devSnapshotCache;
    if (snapshot === null) return { ok: false, state: "unavailable" };
    const preset = devProfilePreset(
      snapshot,
      selectedDevPresetId === "" ? undefined : selectedDevPresetId,
    );
    const community = currentEnvelope?.community ?? snapshot.community;
    const personal = preset?.personal ?? null;
    const envelope = {
      schema_version: 1 as const,
      year: 2026,
      generated_at: "",
      community,
      personal,
    };
    return personal === null
      ? { ok: true, state: "empty_personal", envelope }
      : { ok: true, state: "ready", envelope };
  };

  const applyDevPreset = (
    snapshot: DevSnapshot,
    personal: PersonalSnapshot | null,
  ): void => {
    const community = currentEnvelope?.community ?? snapshot.community;
    if (personal === null) {
      enterWaiting(community, async () => devCheckOutcome());
      return;
    }
    stopWaiting();
    startEnvelope({ community, personal });
  };

  const renderDevProfiles = (
    snapshot: DevSnapshot,
    selectedPresetId?: string,
  ): void => {
    const presets = devProfilePresets(snapshot);
    const label = document.createElement("label");
    label.textContent = "Dev-профиль синтетической фикстуры";
    const select = document.createElement("select");
    for (const preset of presets) {
      const option = document.createElement("option");
      option.value = preset.id;
      option.textContent = preset.label;
      select.append(option);
    }
    if (selectedPresetId !== undefined) {
      select.value = selectedPresetId;
    } else if (selectedDevPresetId !== "") {
      select.value = selectedDevPresetId;
    }
    if (select.value === "" && presets[0] !== undefined) {
      select.value = presets[0].id;
    }
    selectedDevPresetId = select.value;
    select.addEventListener("change", () => {
      selectedDevPresetId = select.value;
      const cached = devSnapshotCache;
      if (cached === null) return;
      const chosen = devProfilePreset(cached, selectedDevPresetId);
      applyDevPreset(cached, chosen?.personal ?? null);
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
    devSnapshotCache = snapshot;
    renderDevProfiles(
      snapshot,
      selectedDevPresetId === "" ? undefined : selectedDevPresetId,
    );
  };

  const loadDevEntry = async (presetId?: string): Promise<void> => {
    if (lifecycle === null) return;
    const sequence = lifecycle.beginLoad();
    stopWaiting();
    clearStoryDom();
    showState("loading");
    const snapshot =
      devSnapshotLoaded && devSnapshotCache !== null
        ? devSnapshotCache
        : await fetchDevSnapshot();
    if (!lifecycle.isCurrentLoad(sequence)) return;
    if (snapshot === null) {
      showState("invalid_context");
      return;
    }
    devSnapshotLoaded = true;
    devSnapshotCache = snapshot;
    const chosen = devProfilePreset(
      snapshot,
      presetId ??
        (selectedDevPresetId === "" ? undefined : selectedDevPresetId),
    );
    const chosenId = chosen?.id ?? "";
    selectedDevPresetId = chosenId;
    renderDevProfiles(snapshot, chosenId);
    applyDevPreset(snapshot, chosen?.personal ?? null);
  };

  const load = async (): Promise<void> => {
    if (lifecycle === null) return;
    const sequence = lifecycle.beginLoad();
    stopWaiting();
    clearStoryDom();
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
    if (outcome.envelope.personal === null) {
      enterWaiting(outcome.envelope.community, async () =>
        loadRewind({ initData }),
      );
    } else {
      startEnvelope(currentEnvelope);
    }
    void setupDevProfiles();
  };

  const attachTelegramWebApp = (sdk: TelegramWebAppLike | undefined): void => {
    if (sdk === undefined || telegramAttached) return;
    telegramAttached = true;
    telegram = sdk;
    hapticEnv.webApp = sdk;
    if (typeof sdk.ready === "function") sdk.ready();
    if (typeof sdk.expand === "function") sdk.expand();
    subscribeTelegram();
    applyStoryChrome(document.body.classList.contains("rw-story"));
    refreshViewport();
    if (
      initData === "" &&
      typeof sdk.initData === "string" &&
      sdk.initData.trim() !== ""
    ) {
      initData = resolveTelegramInitData({
        webAppInitData: sdk.initData,
        locationHash: window.location.hash,
        storage: safeSessionStorage(),
      });
      if (!devMode && currentEnvelope === null && player === null) {
        void load();
      }
    }
  };

  window.addEventListener("pagehide", () => {
    resetPointerGesture();
    lifecycle?.pageHide();
  });
  window.addEventListener("pageshow", () => {
    lifecycle?.pageShow(player !== null, stopLoop !== null);
    startLoopInternal();
  });

  attachTelegramWebApp(window.Telegram?.WebApp);
  if (!telegramAttached) {
    const sdkScript = document.querySelector<HTMLScriptElement>(
      `script[src="${telegramSdkSrc}"]`,
    );
    sdkScript?.addEventListener(
      "load",
      () => {
        attachTelegramWebApp(window.Telegram?.WebApp);
      },
      { once: true },
    );
    attachTelegramWebApp(window.Telegram?.WebApp);
  }

  const action = initialAction(
    initData,
    devProfilesEnabled(devMetaContent(), false),
  );
  devMode = action === "dev";
  if (action === "dev") {
    void loadDevEntry();
  } else if (action === "load") {
    void load();
  } else {
    showState("invalid_context");
  }
}

main();
