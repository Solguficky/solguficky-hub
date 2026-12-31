// Разбор initData без ожидания внешнего telegram-web-app.js:
// если telegram.org недоступен или медленный, Telegram всё равно передаёт
// подписанный tgWebAppData прямо в location.hash (и копирует в sessionStorage).
export type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

export type TelegramInitEnvironment = {
  webAppInitData?: string | undefined;
  locationHash?: string | undefined;
  storage?: StorageLike | null | undefined;
};

export const rewindInitDataStorageKey = "rewind:tgInitData";
const telegramInitParamsStorageKey = "__telegram__initParams";

function trimNonEmpty(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value.trim();
}

function readStorage(
  storage: StorageLike | null | undefined,
  key: string,
): string {
  if (storage === null || storage === undefined) return "";
  try {
    return trimNonEmpty(storage.getItem(key));
  } catch {
    return "";
  }
}

function writeStorage(
  storage: StorageLike | null | undefined,
  key: string,
  value: string,
): void {
  if (storage === null || storage === undefined) return;
  try {
    storage.setItem(key, value);
  } catch {
    // Заблокированный sessionStorage не должен мешать запуску Mini App.
  }
}

export function extractInitDataFromHash(
  locationHash: string | undefined,
): string {
  if (typeof locationHash !== "string" || locationHash.length === 0) return "";
  const stripped = locationHash.startsWith("#")
    ? locationHash.slice(1)
    : locationHash;
  const withoutLeadingQuestion = stripped.startsWith("?")
    ? stripped.slice(1)
    : stripped;
  const direct = trimNonEmpty(
    new URLSearchParams(withoutLeadingQuestion).get("tgWebAppData"),
  );
  if (direct !== "") return direct;
  const questionIndex = withoutLeadingQuestion.indexOf("?");
  if (questionIndex === -1) return "";
  return trimNonEmpty(
    new URLSearchParams(withoutLeadingQuestion.slice(questionIndex + 1)).get(
      "tgWebAppData",
    ),
  );
}

function readTelegramInitParams(
  storage: StorageLike | null | undefined,
): string {
  const raw = readStorage(storage, telegramInitParamsStorageKey);
  if (raw === "") return "";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return "";
    const candidate = (parsed as { tgWebAppData?: unknown }).tgWebAppData;
    return trimNonEmpty(typeof candidate === "string" ? candidate : "");
  } catch {
    return "";
  }
}

export function resolveTelegramInitData(env: TelegramInitEnvironment): string {
  const fromSdk = trimNonEmpty(env.webAppInitData);
  if (fromSdk !== "") {
    writeStorage(env.storage, rewindInitDataStorageKey, fromSdk);
    return fromSdk;
  }
  const fromHash = extractInitDataFromHash(env.locationHash);
  if (fromHash !== "") {
    writeStorage(env.storage, rewindInitDataStorageKey, fromHash);
    return fromHash;
  }
  const saved = readStorage(env.storage, rewindInitDataStorageKey);
  if (saved !== "") return saved;
  return readTelegramInitParams(env.storage);
}
