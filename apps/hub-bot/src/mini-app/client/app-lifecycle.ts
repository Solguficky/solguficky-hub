// Состояние жизни экрана Mini App вне плеера (PER-981, ревью Astra #7):
// Telegram deactivated/activated и pagehide/pageshow запоминаются, даже если
// ответ загрузки ещё не пришёл, а запоздавший ответ после ухода страницы
// отбрасывается по номеру загрузки.
export type LifecycleHooks = {
  setTelegramActive(active: boolean): void;
  stopLoop(): void;
  startLoop(): void;
};

export class AppLifecycle {
  telegramActive = true;
  pageActive = true;
  loadSequence = 0;
  private readonly hooks: LifecycleHooks;

  constructor(hooks: LifecycleHooks) {
    this.hooks = hooks;
  }

  beginLoad(): number {
    this.loadSequence += 1;
    return this.loadSequence;
  }

  isCurrentLoad(sequence: number): boolean {
    return sequence === this.loadSequence && this.pageActive;
  }

  startLoopIfPossible(hasPlayer: boolean, loopRunning: boolean): void {
    if (hasPlayer && !loopRunning && this.pageActive) {
      this.hooks.startLoop();
    }
  }

  telegramDeactivated(): void {
    this.telegramActive = false;
    this.hooks.setTelegramActive(false);
  }

  telegramActivated(): void {
    this.telegramActive = true;
    this.hooks.setTelegramActive(true);
  }

  pageHide(): void {
    this.pageActive = false;
    this.loadSequence += 1;
    this.hooks.stopLoop();
  }

  pageShow(hasPlayer: boolean, loopRunning: boolean): void {
    this.pageActive = true;
    if (hasPlayer && !loopRunning) {
      this.hooks.startLoop();
    }
  }
}
