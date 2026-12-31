import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type AnchorLike,
  defaultShareCardFileName,
  detectExportPlatform,
  type ExportDocumentLike,
  exportShareCardPng,
  fallbackHintFor,
  shareCardTitle,
} from "./export.js";

function pngBlob(): Blob {
  return new Blob([new Uint8Array([137, 80, 78, 71])], {
    type: "image/png",
  });
}

function fakeDocument() {
  const clicks: AnchorLike[] = [];
  let created: AnchorLike | null = null;
  const document: ExportDocumentLike = {
    createElement(tagName) {
      if (tagName !== "a") return null;
      const anchor: AnchorLike = {
        href: "",
        download: "",
        click() {
          clicks.push({ ...anchor });
        },
      };
      created = anchor;
      return anchor;
    },
    body: {
      appendChild() {},
      removeChild() {},
    },
  };
  return { document, clicks, last: () => created };
}

describe("exportShareCardPng", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("calls navigator.canShare and navigator.share with their receiver", async () => {
    const calls: string[] = [];
    const nav = {
      canShare(this: unknown, data: { files: File[] }): boolean {
        if (this !== nav) throw new TypeError("Illegal invocation");
        calls.push("canShare");
        expect(data.files[0]).toBeInstanceOf(File);
        return true;
      },
      async share(this: unknown, data: { title?: string }): Promise<void> {
        if (this !== nav) throw new TypeError("Illegal invocation");
        calls.push("share");
        expect(data.title).toBe(shareCardTitle);
      },
    };
    const outcome = await exportShareCardPng(pngBlob(), { navigator: nav });
    expect(outcome).toEqual({ method: "share", shared: true });
    expect(calls).toEqual(["canShare", "share"]);
  });

  it("calls Telegram WebApp downloadFile with its receiver", async () => {
    const calls: string[] = [];
    const webApp = {
      downloadFile(
        this: unknown,
        params: { url: string; file_name: string },
      ): void {
        if (this !== webApp) throw new TypeError("Illegal invocation");
        calls.push(`${params.url}:${params.file_name}`);
      },
    };
    const outcome = await exportShareCardPng(pngBlob(), {
      document: { createElement: () => null },
      telegramWebApp: webApp,
      httpsUrl: "https://example.test/card.png",
    });
    expect(outcome.method).toBe("telegram_download");
    expect(calls).toEqual([
      `https://example.test/card.png:${defaultShareCardFileName}`,
    ]);
  });

  it("uses Web Share API with a PNG file when available", async () => {
    const shared: Array<{ files: File[]; title?: string }> = [];
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async () => {
        throw new Error("network is forbidden");
      });
    const outcome = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare: ({ files }) =>
          files.length === 1 && files[0]?.type === "image/png",
        share: async (data) => {
          shared.push(data);
        },
      },
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      document: fakeDocument().document,
    });

    expect(outcome).toEqual({ method: "share", shared: true });
    expect(shared).toHaveLength(1);
    expect(shared[0]?.files[0]).toBeInstanceOf(File);
    expect(shared[0]?.files[0]?.name).toBe(defaultShareCardFileName);
    expect(shared[0]?.files[0]?.type).toBe("image/png");
    expect(shared[0]?.title).toBe("Солегуфики: итоги 2026");
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("does not auto-download when the user cancels the share sheet", async () => {
    const { document, clicks } = fakeDocument();
    const error = new Error("cancelled");
    error.name = "AbortError";
    const outcome = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare: () => true,
        share: async () => {
          throw error;
        },
      },
      document,
    });
    expect(outcome).toMatchObject({
      method: "share",
      shared: false,
      cancelled: true,
    });
    expect(clicks).toHaveLength(0);
  });

  it("falls back to <a download> blob download when share is unavailable or fails", async () => {
    const { document, clicks } = fakeDocument();
    const revoked: string[] = [];
    const outcome = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare: () => true,
        share: async () => {
          throw new Error("share failed");
        },
      },
      document,
      createObjectUrl: () => "blob:rewind-card",
      revokeObjectUrl: (url) => revoked.push(url),
    });
    expect(outcome).toEqual({
      method: "download",
      fileName: defaultShareCardFileName,
    });
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.href).toBe("blob:rewind-card");
    expect(clicks[0]?.download).toBe(defaultShareCardFileName);
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(999);
    expect(revoked).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(revoked).toEqual(["blob:rewind-card"]);
  });

  it("adds a WebView save hint after anchor download on iOS and Android", async () => {
    const { document } = fakeDocument();
    const ios = await exportShareCardPng(pngBlob(), {
      document,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    });
    expect(ios.method).toBe("download");
    expect(ios.hint).toContain("удерживай");

    const android = await exportShareCardPng(pngBlob(), {
      document,
      userAgent: "Android",
    });
    expect(android.method).toBe("download");
    expect(android.hint).toBe("Удерживай картинку выше, чтобы сохранить её.");
  });

  it("falls back safely when navigator.canShare throws", async () => {
    const { document } = fakeDocument();
    const outcome = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare() {
          throw new Error("canShare is broken");
        },
        share: async () => {},
      },
      document,
    });
    expect(outcome.method).toBe("download");
  });

  it("uses Telegram downloadFile only for an explicit HTTPS URL", async () => {
    const calls: Array<{ url: string; file_name: string }> = [];
    const document: ExportDocumentLike = {
      createElement: () => null,
    };
    const https = await exportShareCardPng(pngBlob(), {
      document,
      userAgent: "Android",
      telegramWebApp: {
        downloadFile: (params) => calls.push(params),
      },
      httpsUrl: "https://example.test/card.png",
    });
    expect(https).toEqual({
      method: "telegram_download",
      fileName: defaultShareCardFileName,
    });
    expect(calls).toEqual([
      {
        url: "https://example.test/card.png",
        file_name: defaultShareCardFileName,
      },
    ]);

    for (const url of ["http://example.test/card.png", "blob:card", null]) {
      const result = await exportShareCardPng(pngBlob(), {
        document,
        userAgent: "Android",
        telegramWebApp: {
          downloadFile: (params) => calls.push(params),
        },
        httpsUrl: url,
      });
      expect(result.method).toBe("fallback");
    }
    expect(calls).toHaveLength(1);
  });

  it("returns platform-specific fallback hints for iOS/Android Telegram WebView", async () => {
    expect(
      detectExportPlatform(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
      ),
    ).toBe("ios");
    expect(
      detectExportPlatform("Mozilla/5.0 (Linux; Android 14) Telegram-Android"),
    ).toBe("android");
    expect(detectExportPlatform("Mozilla/5.0 (Windows NT 10.0)")).toBe(
      "desktop",
    );
    expect(fallbackHintFor("ios")).toContain("удерживай");
    expect(fallbackHintFor("android")).toBe(
      "Удерживай картинку выше, чтобы сохранить её.",
    );
    expect(fallbackHintFor("desktop")).toContain("Сохранить");

    const ios = await exportShareCardPng(pngBlob(), {
      document: { createElement: () => null },
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    });
    expect(ios.method).toBe("fallback");
    expect(ios.hint).toContain("удерживай");

    const androidFallback = await exportShareCardPng(pngBlob(), {
      document: null,
      userAgent: "Android",
      telegramWebApp: { downloadFile: () => {} },
      httpsUrl: "http://insecure.example/card.png",
    });
    expect(androidFallback.method).toBe("fallback");
    expect(androidFallback.hint).toBe(
      "Удерживай картинку выше, чтобы сохранить её.",
    );
  });

  it("survives a throwing anchor click and contains no server-side bot upload path", async () => {
    const outcome = await exportShareCardPng(pngBlob(), {
      userAgent: "Android",
      document: {
        createElement: () => ({
          href: "",
          download: "",
          click() {
            throw new Error("download blocked");
          },
        }),
      },
    });
    expect(outcome.method).toBe("fallback");
    expect(outcome.hint).toBeTruthy();

    const source = readFileSync(
      fileURLToPath(new URL("./export.ts", import.meta.url)),
      "utf8",
    );
    for (const forbidden of [
      "sendPhoto",
      "HUB_BOT_TOKEN",
      "api.telegram.org",
      "shareToStory",
      "fetch(",
    ]) {
      expect(source, forbidden).not.toContain(forbidden);
    }
  });
});
