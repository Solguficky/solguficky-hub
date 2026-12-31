import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  type AnchorLike,
  defaultShareCardFileName,
  detectExportPlatform,
  type ExportDocumentLike,
  exportShareCardPng,
  fallbackHintFor,
  myYearCardFileName,
  shareCardTitle,
  sharePreparedFile,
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
  it("вызывает navigator.canShare и navigator.share с правильным receiver", async () => {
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

  it("вызывает Telegram WebApp downloadFile с receiver только по HTTPS", async () => {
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

  it("использует Web Share API с PNG-файлом и не делает сетевых вызовов", async () => {
    const shared: Array<{ files: File[]; title?: string }> = [];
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
    expect(shared[0]?.title).toBe("Солегуфики: Распаковка 2026");

    const my = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare: () => true,
        share: async (data) => {
          shared.push(data);
        },
      },
      fileName: myYearCardFileName,
    });
    expect(my).toEqual({ method: "share", shared: true });
    expect(shared[1]?.files[0]?.name).toBe("solegufiki-2026-my-year.png");
  });

  it("не скачивает файл автоматически при отмене share-листа", async () => {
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

  it("скачивает через data: URL и не использует временные URL-объекты", async () => {
    const { document, clicks } = fakeDocument();
    const outcome = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare: () => true,
        share: async () => {
          throw new Error("share failed");
        },
      },
      document,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    });
    expect(outcome).toMatchObject({
      method: "download",
      fileName: defaultShareCardFileName,
      dataUrl: "data:image/png;base64,iVBORw0KGgo=",
    });
    expect(clicks).toHaveLength(1);
    expect(clicks[0]?.href).toBe("data:image/png;base64,iVBORw0KGgo=");
    expect(clicks[0]?.href.startsWith("data:image/png;base64,")).toBe(true);
    expect(clicks[0]?.download).toBe(defaultShareCardFileName);

    const generated = fakeDocument();
    const computed = await exportShareCardPng(pngBlob(), {
      document: generated.document,
    });
    expect(computed.method).toBe("download");
    expect(generated.clicks[0]?.href).toMatch(/^data:image\/png;base64,/u);
  });

  it("добавляет подсказку WebView на iOS и Android", async () => {
    const { document } = fakeDocument();
    const ios = await exportShareCardPng(pngBlob(), {
      document,
      dataUrl: "data:image/png;base64,AA==",
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)",
    });
    expect(ios.method).toBe("download");
    expect(ios.hint).toContain("удерживай");
    expect(ios.hint).toBe(
      "Если файл не появился, открой картинку и удерживай её.",
    );
    const android = await exportShareCardPng(pngBlob(), {
      document,
      dataUrl: "data:image/png;base64,AA==",
      userAgent: "Android",
    });
    expect(android.method).toBe("download");
    expect(android.hint).toBe(
      "Если файл не появился, открой картинку и удерживай её.",
    );
  });

  it("sharePreparedFile вызывает share синхронно в клике, сохраняет receiver и не скачивает при отказе", async () => {
    let calledSynchronously = false;
    const file = new File([pngBlob()], defaultShareCardFileName, {
      type: "image/png",
    });
    const nav = {
      canShare(this: unknown) {
        if (this !== nav) throw new TypeError("Illegal invocation");
        return true;
      },
      share(this: unknown, data: { files: File[] }) {
        if (this !== nav) throw new TypeError("Illegal invocation");
        expect(data.files[0]).toBe(file);
        calledSynchronously = true;
        return Promise.resolve();
      },
    };
    const pending = sharePreparedFile(file, { navigator: nav });
    expect(calledSynchronously).toBe(true);
    expect(await pending).toEqual({ method: "share", shared: true });

    const denied = {
      canShare: () => false,
      share: async () => {
        throw new Error("must not be called");
      },
    };
    const outcome = await sharePreparedFile(file, { navigator: denied });
    expect(outcome.method).toBe("share");
    expect(outcome.shared).toBe(false);
    expect(outcome.hint).toContain("недоступно");

    const aborted = {
      canShare: () => true,
      share: () => {
        const error = new Error("cancelled");
        error.name = "AbortError";
        return Promise.reject(error);
      },
    };
    const cancelled = await sharePreparedFile(file, { navigator: aborted });
    expect(cancelled).toMatchObject({
      method: "share",
      shared: false,
      cancelled: true,
      hint: "Отправка отменена.",
    });
  });

  it("безопасно падает, если navigator.canShare бросает", async () => {
    const { document } = fakeDocument();
    const outcome = await exportShareCardPng(pngBlob(), {
      navigator: {
        canShare() {
          throw new Error("canShare is broken");
        },
        share: async () => {},
      },
      document,
      dataUrl: "data:image/png;base64,AA==",
    });
    expect(outcome.method).toBe("download");
  });

  it("Telegram downloadFile только для явного HTTPS URL, insecure URL — fallback", async () => {
    const calls: Array<{ url: string; file_name: string }> = [];
    const document: ExportDocumentLike = { createElement: () => null };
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
    for (const url of ["http://example.test/card.png", null]) {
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

  it("платформенные подсказки iOS/Android/desktop", () => {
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
      "Если файл не появился, открой картинку и удерживай её.",
    );
    expect(fallbackHintFor("desktop")).toContain("Сохранить");
  });

  it("переживает бросающий клик и не содержит серверной загрузки и blob:", async () => {
    const outcome = await exportShareCardPng(pngBlob(), {
      userAgent: "Android",
      dataUrl: "data:image/png;base64,AA==",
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
      "createObjectURL",
      "blob:",
    ]) {
      expect(source, forbidden).not.toContain(forbidden);
    }
  });
});
