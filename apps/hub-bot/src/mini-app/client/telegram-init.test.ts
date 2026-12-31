import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import { verifyInitData } from "../init-data.js";
import { createHaptics, type HapticEnvironment } from "./haptics.js";
import {
  extractInitDataFromHash,
  resolveTelegramInitData,
  rewindInitDataStorageKey,
  type StorageLike,
} from "./telegram-init.js";

function memoryStorage(initial: Record<string, string> = {}): StorageLike {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem(key) {
      return map.get(key) ?? null;
    },
    setItem(key, value) {
      map.set(key, value);
    },
  };
}

function signInitData(
  botToken: string,
  userId: number,
  authDate: number,
): { signed: string; key: Buffer } {
  const key = createHmac("sha256", "WebAppData").update(botToken).digest();
  const pairs = new Map<string, string>([
    ["auth_date", String(authDate)],
    ["query_id", "AAHdF6IQAAAAAN0XohDhrOrc"],
    ["user", JSON.stringify({ id: userId, first_name: "Test" })],
  ]);
  const dataCheckString = [...pairs.entries()]
    .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
  const hash = createHmac("sha256", key).update(dataCheckString).digest("hex");
  const params = new URLSearchParams([...pairs.entries()]);
  params.set("hash", hash);
  return { signed: params.toString(), key };
}

describe("telegram-init", () => {
  it("приоритет: webAppInitData > location.hash > sessionStorage", () => {
    const storage = memoryStorage({
      [rewindInitDataStorageKey]: "from-saved",
      __telegram__initParams: JSON.stringify({ tgWebAppData: "from-tg-store" }),
    });

    expect(
      resolveTelegramInitData({
        webAppInitData: "  from-sdk  ",
        locationHash: "#tgWebAppData=from-hash&tgWebAppVersion=8.0",
        storage,
      }),
    ).toBe("from-sdk");
    expect(storage.getItem(rewindInitDataStorageKey)).toBe("from-sdk");

    expect(
      resolveTelegramInitData({
        webAppInitData: "   ",
        locationHash: "#tgWebAppData=from-hash&tgWebAppVersion=8.0",
        storage,
      }),
    ).toBe("from-hash");
    expect(storage.getItem(rewindInitDataStorageKey)).toBe("from-hash");
  });

  it("достаёт initData из sessionStorage при пустых SDK и hash", () => {
    expect(
      resolveTelegramInitData({
        storage: memoryStorage({ [rewindInitDataStorageKey]: "saved-value" }),
      }),
    ).toBe("saved-value");

    expect(
      resolveTelegramInitData({
        storage: memoryStorage({
          __telegram__initParams: JSON.stringify({
            tgWebAppData: "tg-stored-value",
          }),
        }),
      }),
    ).toBe("tg-stored-value");
  });

  it("не падает на бросающем sessionStorage и пустом/битом hash", () => {
    const broken: StorageLike = {
      getItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("SecurityError");
      },
    };
    expect(extractInitDataFromHash("")).toBe("");
    expect(extractInitDataFromHash("#tgWebAppPlatform=ios")).toBe("");
    expect(extractInitDataFromHash("#/route?other=1")).toBe("");
    expect(extractInitDataFromHash("#/route?tgWebAppData=nested-ok")).toBe(
      "nested-ok",
    );
    expect(
      resolveTelegramInitData({
        locationHash: "#tgWebAppData=hash-ok",
        storage: broken,
      }),
    ).toBe("hash-ok");
    expect(
      resolveTelegramInitData({
        locationHash: "",
        storage: broken,
      }),
    ).toBe("");
  });

  it("подписанный tgWebAppData из hash проходит verifyInitData без изменений", () => {
    const nowSec = 1_767_200_000;
    const { signed, key } = signInitData("12345:test-token", 424242, nowSec);
    const locationHash = `#tgWebAppData=${encodeURIComponent(signed)}&tgWebAppVersion=8.0&tgWebAppPlatform=ios`;
    const extracted = resolveTelegramInitData({ locationHash });
    expect(extracted).toBe(signed);
    expect(verifyInitData(extracted, key, { nowMs: nowSec * 1000 })).toEqual({
      ok: true,
      telegramUserId: 424242n,
      authDate: nowSec,
    });
  });

  it("createHaptics подхватывает HapticFeedback после поздней загрузки SDK", () => {
    const impactOccurred = vi.fn();
    const env: HapticEnvironment = {};
    const haptics = createHaptics(env);

    haptics.impact("light");
    expect(impactOccurred).not.toHaveBeenCalled();

    env.webApp = { HapticFeedback: { impactOccurred } };
    haptics.impact("light");
    expect(impactOccurred).toHaveBeenCalledWith("light");
  });
});
