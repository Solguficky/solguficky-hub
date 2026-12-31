// Обёртка Telegram.WebApp.HapticFeedback (PER-981, PER-951 §1.2):
// при системном `prefers-reduced-motion: reduce` тактильная отдача
// отключается полностью, как и при отсутствии Telegram WebApp.
export type HapticImpactStyle = "light" | "medium" | "heavy" | "rigid" | "soft";
export type HapticNotificationType = "error" | "success" | "warning";

export type HapticPort = {
  impact(style?: HapticImpactStyle): void;
  selectionChanged(): void;
  notification(type: HapticNotificationType): void;
};

export type TelegramHapticsLike = {
  impactOccurred?: (style: HapticImpactStyle) => void;
  selectionChanged?: () => void;
  notificationOccurred?: (type: HapticNotificationType) => void;
};

export type HapticEnvironment = {
  webApp?: { HapticFeedback?: TelegramHapticsLike };
  matchMedia?: (query: string) => { matches: boolean };
};

export const reducedMotionQuery = "(prefers-reduced-motion: reduce)";

export function prefersReducedMotion(env: HapticEnvironment): boolean {
  try {
    return env.matchMedia?.(reducedMotionQuery).matches === true;
  } catch {
    return false;
  }
}

export const noopHaptics: HapticPort = {
  impact() {},
  selectionChanged() {},
  notification() {},
};

export function createHaptics(env: HapticEnvironment): HapticPort {
  const call = (fn: (() => void) | undefined): void => {
    if (fn === undefined) return;
    if (prefersReducedMotion(env)) return;
    try {
      fn();
    } catch {
      // Сбой HapticFeedback не должен ронять плеер.
    }
  };
  return {
    impact(style = "light") {
      const feedback = env.webApp?.HapticFeedback;
      if (feedback?.impactOccurred === undefined) return;
      call(() => feedback.impactOccurred?.(style));
    },
    selectionChanged() {
      const feedback = env.webApp?.HapticFeedback;
      if (feedback?.selectionChanged === undefined) return;
      call(() => feedback.selectionChanged?.());
    },
    notification(type) {
      const feedback = env.webApp?.HapticFeedback;
      if (feedback?.notificationOccurred === undefined) return;
      call(() => feedback.notificationOccurred?.(type));
    },
  };
}
