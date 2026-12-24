import { describe, expect, it } from "vitest";
import { defaultFaq } from "../../auction-faq.js";
import { readHubConfig } from "./config.js";

describe("readHubConfig", () => {
  it("leaves the meetup auction off without an Auction address", () => {
    for (const env of [{}, { AUCTION_GRPC_URL: "" }]) {
      const result = readHubConfig(env);
      expect(result.ok && "auctionUrl" in result.config).toBe(false);
    }
  });

  it("reads the neighbours' addresses with local defaults", () => {
    expect(readHubConfig({ AUCTION_GRPC_URL: "http://auction:8081" })).toEqual({
      ok: true,
      config: {
        meetupsUrl: "http://127.0.0.1:50052",
        notificationsUrl: "http://127.0.0.1:50053",
        auctionUrl: "http://auction:8081",
        faq: defaultFaq,
        hall: {},
      },
    });
  });

  it("reads the hall screen and stream addresses, and refuses a wrong one", () => {
    const result = readHubConfig({
      BOT_HALL_SCREEN_URL: "https://hall.example.org/screen",
    });
    expect(result.ok && result.config.hall).toEqual({
      screenUrl: "https://hall.example.org/screen",
    });
    expect(
      readHubConfig({ BOT_STREAM_URL: "http://stream.example.org" }),
    ).toEqual({
      ok: false,
      error: "BOT_STREAM_URL must be an HTTPS URL without credentials",
    });
  });

  it("reads the shared auction FAQ links", () => {
    const result = readHubConfig({
      AUCTION_FAQ_DETAILS_URL: "https://example.org/rules",
    });
    expect(result.ok && result.config.faq.detailsUrl).toBe(
      "https://example.org/rules",
    );
  });

  it("refuses an auction bot name that is not a bot username", () => {
    expect(
      readHubConfig({ BOT_AUCTION_BOT_USERNAME: "@solguficky_auction_bot" }),
    ).toEqual({
      ok: false,
      error: "BOT_AUCTION_BOT_USERNAME must be a Telegram bot username",
    });
    expect(
      readHubConfig({ BOT_AUCTION_BOT_USERNAME: "solguficky_auction_bot" }),
    ).toEqual({
      ok: true,
      config: expect.objectContaining({
        auctionBotUsername: "solguficky_auction_bot",
      }),
    });
  });

  // Имя бота поддержки проверяется так же: ссылка «Помощи» и кадра ожидания
  // ведёт в него (PER-625, ADR-068).
  it("refuses a support bot name that is not a bot username", () => {
    expect(
      readHubConfig({ BOT_SUPPORT_BOT_USERNAME: "@solguficky_support_bot" }),
    ).toEqual({
      ok: false,
      error: "BOT_SUPPORT_BOT_USERNAME must be a Telegram bot username",
    });
    expect(
      readHubConfig({ BOT_SUPPORT_BOT_USERNAME: "solguficky_support_bot" }),
    ).toEqual({
      ok: true,
      config: expect.objectContaining({
        supportBotUsername: "solguficky_support_bot",
      }),
    });
  });

  it("leaves the support bot off without its name", () => {
    const result = readHubConfig({});
    expect(result.ok && "supportBotUsername" in result.config).toBe(false);
  });

  // Чат сообщества (ADR-078, п. 2): обычная группа и супергруппа после
  // миграции. Без переменной группы, как прежде, не обрабатываются.
  it("reads the community chat id of a group or a supergroup", () => {
    for (const raw of ["-4012345678", "-1001234567890"]) {
      const result = readHubConfig({ BOT_COMMUNITY_CHAT_ID: raw });
      expect(result.ok && result.config.communityChatId).toBe(Number(raw));
    }
    for (const env of [{}, { BOT_COMMUNITY_CHAT_ID: "" }]) {
      const result = readHubConfig(env);
      expect(result.ok && "communityChatId" in result.config).toBe(false);
    }
  });

  it("refuses a community chat id that is not a group id", () => {
    for (const raw of [
      "4012345678",
      "-12a",
      "@community",
      "-99999999999999999",
      "-0",
      "-000",
      "-0123",
    ]) {
      expect(readHubConfig({ BOT_COMMUNITY_CHAT_ID: raw })).toEqual({
        ok: false,
        error: "BOT_COMMUNITY_CHAT_ID must be a group id like -…",
      });
    }
  });

  // PER-952: полный адрес Mini App Rewind задаётся конфигурацией процесса;
  // пустое значение равно отсутствующему и выключает вход целиком.
  it("reads the optional Rewind URL and treats empty as off", () => {
    for (const env of [{}, { BOT_REWIND_URL: "" }, { BOT_REWIND_URL: "   " }]) {
      const result = readHubConfig(env);
      expect(result.ok && "rewindUrl" in result.config).toBe(false);
    }
    expect(
      readHubConfig({
        BOT_REWIND_URL: " https://app.example.org/app/rewind/ ",
      }),
    ).toEqual({
      ok: true,
      config: expect.objectContaining({
        rewindUrl: "https://app.example.org/app/rewind/",
      }),
    });
  });

  it("refuses a Rewind URL outside HTTPS or /app/rewind/", () => {
    for (const raw of [
      "http://app.example.org/app/rewind/",
      "https://user:pass@app.example.org/app/rewind/",
      "https://app.example.org/app/",
      "https://app.example.org/app/rewind",
      "https://app.example.org/app/rewind/?utm=1",
      "https://app.example.org/app/rewind/#start",
      "https://127.0.0.1/app/rewind/",
      "https://localhost/app/rewind/",
      "not a url",
    ]) {
      const result = readHubConfig({ BOT_REWIND_URL: raw });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("BOT_REWIND_URL");
    }
  });

  it("refuses a Rewind URL with malformed DNS labels or a local name", () => {
    for (const raw of [
      "https://app..example.org/app/rewind/",
      "https://./app/rewind/",
      "https://.example.org/app/rewind/",
      "https://app.localhost/app/rewind/",
      "https://app.local/app/rewind/",
    ]) {
      const result = readHubConfig({ BOT_REWIND_URL: raw });
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error).toContain("BOT_REWIND_URL");
    }
  });
});
