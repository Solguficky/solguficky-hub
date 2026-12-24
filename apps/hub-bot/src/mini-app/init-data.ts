import { createHmac, timingSafeEqual } from "node:crypto";

// Проверка Telegram WebApp initData по производному HMAC-ключу (ADR-090):
// ключ — это HMAC-SHA256("WebAppData", BOT_TOKEN), вычисленный вне пода;
// сырой BOT_TOKEN процессу не передаётся. Наружу ошибка отвечает только
// причиной без значения initData и без полей пользователя.
export type InitDataFailure =
  | "malformed"
  | "signature"
  | "auth_date"
  | "expired"
  | "future"
  | "user";

export type InitDataResult =
  | { ok: true; telegramUserId: bigint; authDate: number }
  | { ok: false; reason: InitDataFailure };

export type InitDataOptions = {
  nowMs?: number;
  ttlSeconds?: number;
};

export const initDataTtlSeconds = 3600;
const maxInitDataLength = 8192;
const hashPattern = /^[0-9a-f]{64}$/;
const digitsPattern = /^\d{1,12}$/;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function verifyInitData(
  raw: string,
  key: Buffer,
  options: InitDataOptions = {},
): InitDataResult {
  if (raw.length === 0 || raw.length >= maxInitDataLength) {
    return { ok: false, reason: "malformed" };
  }

  const pairs = new Map<string, string>();
  for (const [name, value] of new URLSearchParams(raw)) {
    if (name === "" || pairs.has(name)) {
      return { ok: false, reason: "malformed" };
    }
    pairs.set(name, value);
  }

  const hash = pairs.get("hash");
  if (hash === undefined || !hashPattern.test(hash)) {
    return { ok: false, reason: "signature" };
  }

  const dataCheckString = [...pairs.entries()]
    .filter(([name]) => name !== "hash")
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");

  const expected = createHmac("sha256", key).update(dataCheckString).digest();
  const provided = Buffer.from(hash, "hex");
  if (
    provided.length !== expected.length ||
    !timingSafeEqual(provided, expected)
  ) {
    return { ok: false, reason: "signature" };
  }

  const authDateRaw = pairs.get("auth_date");
  if (authDateRaw === undefined || !digitsPattern.test(authDateRaw)) {
    return { ok: false, reason: "auth_date" };
  }
  const authDate = Number(authDateRaw);
  if (!Number.isSafeInteger(authDate) || authDate <= 0) {
    return { ok: false, reason: "auth_date" };
  }
  const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
  const ttlSeconds = options.ttlSeconds ?? initDataTtlSeconds;
  if (authDate > nowSeconds) {
    return { ok: false, reason: "future" };
  }
  if (nowSeconds - authDate > ttlSeconds) {
    return { ok: false, reason: "expired" };
  }

  const userRaw = pairs.get("user");
  if (userRaw === undefined) {
    return { ok: false, reason: "user" };
  }
  let user: unknown;
  try {
    user = JSON.parse(userRaw);
  } catch {
    return { ok: false, reason: "user" };
  }
  if (!isPlainObject(user)) {
    return { ok: false, reason: "user" };
  }
  const id = user["id"];
  if (typeof id !== "number" || !Number.isSafeInteger(id) || id <= 0) {
    return { ok: false, reason: "user" };
  }

  return { ok: true, telegramUserId: BigInt(id), authDate };
}
