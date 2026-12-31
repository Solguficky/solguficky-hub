// Состояние жизни экрана Mini App вне плеера (PER-981, ревью Astra #7,
// PER-983 добавка владельца № 4): Telegram deactivated/activated, видимость
// документа и pagehide/pageshow запоминаются, даже если ответ загрузки ещё не
// пришёл или активного плеера нет, а запоздавший ответ после ухода страницы
// отбрасывается по номеру загрузки.
export type LifecycleHooks = {
  setTelegramActive(active: boolean): void;
  stopLoop(): void;
  startLoop(): void;
  setWaitingActive?(active: boolean): void;
};

export class AppLifecycle {
  telegramActive = true;
  pageActive = true;
  documentHidden = false;
  loadSequence = 0;
  private waitingActive = true;
  private readonly hooks: LifecycleHooks;

  constructor(hooks: LifecycleHooks) {
    this.hooks = hooks;
  }

  get isActive(): boolean {
    return this.pageActive && this.telegramActive && !this.documentHidden;
  }

  beginLoad(): number {
    this.loadSequence += 1;
    return this.loadSequence;
  }

  isCurrentLoad(sequence: number): boolean {
    return sequence === this.loadSequence && this.pageActive;
  }

  startLoopIfPossible(hasPlayer: boolean, loopRunning: boolean): void {
    if (hasPlayer && !loopRunning && this.isActive) {
      this.hooks.startLoop();
    }
  }

  setDocumentHidden(hidden: boolean): void {
    if (this.documentHidden === hidden) return;
    this.documentHidden = hidden;
    if (hidden) {
      this.hooks.stopLoop();
    }
    this.syncWaiting();
  }

  telegramDeactivated(): void {
    this.telegramActive = false;
    this.hooks.setTelegramActive(false);
    this.syncWaiting();
  }

  telegramActivated(): void {
    this.telegramActive = true;
    this.hooks.setTelegramActive(true);
    this.syncWaiting();
  }

  pageHide(): void {
    this.pageActive = false;
    this.loadSequence += 1;
    this.hooks.stopLoop();
    this.syncWaiting();
  }

  pageShow(hasPlayer: boolean, loopRunning: boolean): void {
    this.pageActive = true;
    this.syncWaiting();
    if (hasPlayer && !loopRunning && this.isActive) {
      this.hooks.startLoop();
    }
  }

  private syncWaiting(): void {
    const active = this.isActive;
    if (active === this.waitingActive) return;
    this.waitingActive = active;
    this.hooks.setWaitingActive?.(active);
  }
}
