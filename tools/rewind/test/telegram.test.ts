import { describe, expect, it } from "vitest";
import { fallbackInitials } from "../src/compute.js";
import { generateSnapshot } from "../src/generator.js";
import { serializeSnapshot } from "../src/snapshot.js";
import {
  avatarDataUrl,
  createTelegramBotApiFetcher,
  detectImageMime,
  deterministicInitials,
  enforceSnapshotBudget,
  fetchCompanionAvatars,
  initialsOf,
  orderedPhotoSizes,
  resolveDisplayNames,
  SnapshotTooLargeError,
  sanitizeDisplayName,
  type TelegramFetcher,
} from "../src/telegram.js";
import {
  syntheticConfig,
  syntheticRaw,
  syntheticTelegramFetcher,
  tinyPngBase64,
  tinyPngDataUrl,
} from "./support/synthetic.js";

describe("обогащение display_name и аватаров (К-1)", () => {
  it("чистит @username и строит детерминированные инициалы", () => {
    expect(sanitizeDisplayName("  @alice  Иван   Петров ")).toBe("Иван Петров");
    expect(sanitizeDisplayName("@only_handle")).toBeNull();
    expect(sanitizeDisplayName("Имя @nick")).toBe("Имя");
    expect(sanitizeDisplayName("   ")).toBeNull();
    expect(initialsOf("Борис")).toBe("Б");
    expect(initialsOf("Алиса Иванова")).toBe("АИ");
    expect(initialsOf("🦊 Анна")).toBe("🦊А");
    expect(deterministicInitials("Борис", "id")).toBe("Б");
    const deterministic = fallbackInitials(
      "0190c0de-0000-7000-8000-000000000001",
    );
    expect(deterministic).toMatch(/^[А-Я]{2}$/);
    expect(
      deterministicInitials(null, "0190c0de-0000-7000-8000-000000000001"),
    ).toBe(deterministic);
  });

  it("resolveDisplayNames: override, getChat без username, fallback на initials", async () => {
    const fetcher = syntheticTelegramFetcher();
    const identities = [
      {
        identity_id: "0190c0de-0000-7000-8000-000000000001",
        telegram_user_id: "1001",
      },
      {
        identity_id: "0190c0de-0000-7000-8000-000000000002",
        telegram_user_id: "1002",
      },
      {
        identity_id: "0190c0de-0000-7000-8000-000000000009",
        telegram_user_id: "1009",
      },
      {
        identity_id: "0190c0de-0000-7000-8000-000000000007",
        telegram_user_id: "1007",
      },
    ];
    const resolved = await resolveDisplayNames(identities, {
      fetcher,
      overrides: {
        "0190c0de-0000-7000-8000-000000000001": "Алиса",
      },
    });
    expect(resolved.get("0190c0de-0000-7000-8000-000000000001")).toEqual({
      display_name: "Алиса",
      initials: "А",
    });
    // У 1002 getChat вернул first_name Борис и username @ignored_nick: ник не используется.
    expect(resolved.get("0190c0de-0000-7000-8000-000000000002")).toEqual({
      display_name: "Борис",
      initials: "Б",
    });
    // Единственное имя — @handle_only, оно отвергается: детерминированный fallback.
    const fallbackNine = fallbackInitials(
      "0190c0de-0000-7000-8000-000000000009",
    );
    const fallbackSeven = fallbackInitials(
      "0190c0de-0000-7000-8000-000000000007",
    );
    expect(resolved.get("0190c0de-0000-7000-8000-000000000009")).toEqual({
      display_name: fallbackNine,
      initials: fallbackNine,
    });
    expect(resolved.get("0190c0de-0000-7000-8000-000000000007")).toEqual({
      display_name: fallbackSeven,
      initials: fallbackSeven,
    });
    expect(fallbackNine).not.toBe(fallbackSeven);
    for (const value of resolved.values()) {
      expect(value.display_name).not.toContain("@");
      expect(value.display_name).not.toContain("ignored_nick");
    }
    expect(fetcher.chatCalls).not.toContain("1001");
    expect(fetcher.chatCalls).toContain("1002");
  });

  it("без fetcher и override даёт детерминированный fallback на initials", async () => {
    const identityId = "0190c0de-0000-7000-8000-000000000007";
    const first = await resolveDisplayNames([
      { identity_id: identityId, telegram_user_id: "1007" },
    ]);
    const second = await resolveDisplayNames([
      { identity_id: identityId, telegram_user_id: "1007" },
    ]);
    const expected = fallbackInitials(identityId);
    expect(expected).toMatch(/^[А-Я]{2}$/);
    expect(first.get(identityId)).toEqual({
      display_name: expected,
      initials: expected,
    });
    expect(second.get(identityId)).toEqual(first.get(identityId));
  });

  it("fetcher Telegram Bot API ходит в getChat/getUserProfilePhotos/getFile/download и не падает на ошибке", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (
      url: string | URL | Request,
      init?: RequestInit,
    ) => {
      const text = String(url);
      calls.push(text);
      if (text.endsWith("/getChat")) {
        expect(JSON.parse(String(init?.body))).toEqual({ chat_id: 42 });
        return new Response(
          JSON.stringify({ ok: true, result: { first_name: "Имя" } }),
          { status: 200 },
        );
      }
      if (text.endsWith("/getUserProfilePhotos")) {
        return new Response(
          JSON.stringify({ ok: true, result: { photos: [] } }),
          { status: 200 },
        );
      }
      if (text.endsWith("/getFile")) {
        return new Response(JSON.stringify({ ok: false, description: "Bad" }), {
          status: 400,
        });
      }
      if (text.includes("/file/bot")) {
        return new Response(Buffer.from(tinyPngBase64, "base64"), {
          status: 200,
        });
      }
      return new Response("no", { status: 500 });
    }) as typeof fetch;
    const fetcher = createTelegramBotApiFetcher("secret-token", fetchImpl);
    expect(await fetcher.getChat("42")).toEqual({ first_name: "Имя" });
    expect(await fetcher.getUserProfilePhotos("42")).toEqual({ photos: [] });
    expect(await fetcher.getFile("id")).toBeNull();
    expect(
      Buffer.from(
        (await fetcher.downloadFile("photos/a.png")) ?? new Uint8Array(),
      ).equals(Buffer.from(tinyPngBase64, "base64")),
    ).toBe(true);
    expect(await fetcher.getChat("42")).toEqual({ first_name: "Имя" });
    // Секрет токена не попадает в возвращаемые ошибки/значения.
    expect(JSON.stringify(await fetcher.getFile("id"))).not.toContain(
      "secret-token",
    );
  });

  it("определяет MIME по сигнатуре, строит data URL и соблюдает лимит 16 KiB", () => {
    const png = Buffer.from(tinyPngBase64, "base64");
    expect(detectImageMime(png)).toBe("image/png");
    expect(detectImageMime(new Uint8Array([0xff, 0xd8, 0xff, 0x00]))).toBe(
      "image/jpeg",
    );
    expect(
      detectImageMime(
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
        ]),
      ),
    ).toBe("image/webp");
    expect(detectImageMime(new Uint8Array([1, 2, 3]))).toBeNull();
    expect(avatarDataUrl(png, "image/png", 16 * 1024)).toBe(tinyPngDataUrl);
    expect(avatarDataUrl(png, "image/gif", 16 * 1024)).toBeNull();
    expect(avatarDataUrl(png, "image/png", 10)).toBeNull();
    const huge = new Uint8Array(20 * 1024);
    huge.set(png);
    expect(avatarDataUrl(huge, "image/png", 16 * 1024)).toBeNull();
  });

  it("orderedPhotoSizes сортирует размеры по площади и file_size", () => {
    const ordered = orderedPhotoSizes([
      [
        { file_id: "medium", width: 320, height: 320, file_size: 200 },
        { file_id: "big", width: 800, height: 800, file_size: 100 },
        { file_id: "small", width: 160, height: 160, file_size: 300 },
      ],
    ]);
    expect(ordered.map((size) => size.file_id)).toEqual([
      "big",
      "medium",
      "small",
    ]);
    expect(orderedPhotoSizes([])).toEqual([]);
  });

  it("fetchCompanionAvatars пропускает заведомо большие размеры и берёт следующий подходящий", async () => {
    const calls: string[] = [];
    const bigBytes = new Uint8Array(20 * 1024);
    bigBytes.set(Buffer.from(tinyPngBase64, "base64"));
    const withKnownBig: TelegramFetcher = {
      async getChat() {
        return null;
      },
      async getUserProfilePhotos() {
        return {
          photos: [
            [
              {
                file_id: "big",
                width: 800,
                height: 800,
                file_size: 50_000,
              },
              {
                file_id: "small",
                width: 160,
                height: 160,
                file_size: 100,
              },
            ],
          ],
        };
      },
      async getFile(fileId) {
        calls.push(`file:${fileId}`);
        return { file_path: fileId };
      },
      async downloadFile(filePath) {
        calls.push(`dl:${filePath}`);
        return filePath === "small"
          ? Buffer.from(tinyPngBase64, "base64")
          : bigBytes;
      },
    };
    const first = await fetchCompanionAvatars(
      [{ identity_id: "id", telegram_user_id: "1" }],
      { fetcher: withKnownBig },
    );
    expect(first.get("id")).toBe(tinyPngDataUrl);
    expect(calls).not.toContain("dl:big");
    expect(calls).toContain("dl:small");

    const unknownCalls: string[] = [];
    const withUnknownBig: TelegramFetcher = {
      ...withKnownBig,
      async getUserProfilePhotos() {
        return {
          photos: [
            [
              { file_id: "big", width: 800, height: 800 },
              { file_id: "small", width: 160, height: 160 },
            ],
          ],
        };
      },
      async getFile(fileId) {
        unknownCalls.push(`file:${fileId}`);
        return { file_path: fileId };
      },
      async downloadFile(filePath) {
        unknownCalls.push(`dl:${filePath}`);
        return filePath === "small"
          ? Buffer.from(tinyPngBase64, "base64")
          : bigBytes;
      },
    };
    const second = await fetchCompanionAvatars(
      [{ identity_id: "id", telegram_user_id: "1" }],
      { fetcher: withUnknownBig },
    );
    expect(second.get("id")).toBe(tinyPngDataUrl);
    expect(unknownCalls).toEqual([
      "file:big",
      "dl:big",
      "file:small",
      "dl:small",
    ]);
  });

  it("fetchCompanionAvatars берёт самый большой размер фото и graceful null", async () => {
    const fetcher = syntheticTelegramFetcher();
    const avatars = await fetchCompanionAvatars(
      [
        {
          identity_id: "0190c0de-0000-7000-8000-000000000002",
          telegram_user_id: "1002",
        },
        {
          identity_id: "0190c0de-0000-7000-8000-000000000001",
          telegram_user_id: "1001",
        },
      ],
      { fetcher },
    );
    expect(avatars.get("0190c0de-0000-7000-8000-000000000002")).toBe(
      tinyPngDataUrl,
    );
    expect(avatars.get("0190c0de-0000-7000-8000-000000000001")).toBeNull();
  });

  it("fetchCompanionAvatars применяет инъектируемый компрессор для больших байтов", async () => {
    const bigPng = new Uint8Array(20 * 1024);
    bigPng.set(Buffer.from(tinyPngBase64, "base64"));
    const fetcher: TelegramFetcher = {
      async getChat() {
        return null;
      },
      async getUserProfilePhotos() {
        return { photos: [[{ file_id: "photo" }]] };
      },
      async getFile() {
        return { file_path: "p" };
      },
      async downloadFile() {
        return bigPng;
      },
    };
    const withoutCompress = await fetchCompanionAvatars(
      [{ identity_id: "id", telegram_user_id: "1" }],
      { fetcher },
    );
    expect(withoutCompress.get("id")).toBeNull();
    const compressed = await fetchCompanionAvatars(
      [{ identity_id: "id", telegram_user_id: "1" }],
      {
        fetcher,
        compress: async () => ({
          bytes: Buffer.from(tinyPngBase64, "base64"),
          mime: "image/png",
        }),
      },
    );
    expect(compressed.get("id")).toBe(tinyPngDataUrl);
  });

  it("enforceSnapshotBudget вытесняет самые тяжёлые аватары и падает только выше 1 MiB", async () => {
    const config = await syntheticConfig();
    const result = await generateSnapshot({
      raw: syntheticRaw(),
      config,
      generated_at: "2026-12-30T21:00:00Z",
      fetcher: syntheticTelegramFetcher(),
    });
    const snapshot = result.snapshot;
    const allCompanions = Object.values(
      snapshot.personal_by_identity_id,
    ).flatMap((personal) => personal.companions);
    const slots = allCompanions.filter(
      (companion) => companion.avatar_data_url !== null,
    );
    expect(slots.length).toBeGreaterThanOrEqual(2);
    const small = `data:image/png;base64,${"A".repeat(100)}`;
    const large = `data:image/png;base64,${"A".repeat(300)}`;
    slots[0]!.avatar_data_url = small;
    slots[1]!.avatar_data_url = large;
    const before = Buffer.byteLength(serializeSnapshot(snapshot), "utf8");
    const evicted = enforceSnapshotBudget(snapshot, before);
    expect(evicted.evicted).toBe(1);
    expect(slots[1]!.avatar_data_url).toBeNull();
    expect(slots[0]!.avatar_data_url).toBe(small);
    expect(evicted.bytes).toBeLessThan(before);

    const remaining = allCompanions.filter(
      (companion) => companion.avatar_data_url !== null,
    ).length;
    const all = enforceSnapshotBudget(snapshot, 10);
    expect(all.evicted).toBe(remaining);
    for (const companion of allCompanions) {
      expect(companion.avatar_data_url).toBeNull();
    }

    snapshot.community.cover.working_title = "X".repeat(1_100_000);
    expect(() => enforceSnapshotBudget(snapshot, 1_000_000)).toThrow(
      SnapshotTooLargeError,
    );
  });

  it("снимок с аватаром проходит валидатор и содержит ровно допустимые data URL", async () => {
    const config = await syntheticConfig();
    const result = await generateSnapshot({
      raw: syntheticRaw(),
      config,
      generated_at: "2026-12-30T21:00:00Z",
      fetcher: syntheticTelegramFetcher(),
    });
    expect(result.bytes).toBeLessThan(1_048_576);
    expect(result.json).toContain(tinyPngDataUrl);
  });
});
