// Локальный экспорт PNG-карточки 9:16 (ADR-090 A5-А1 + Вариант А, PER-981/978):
// Web Share API с файлом → скачивание data: URL через <a download> →
// Telegram.WebApp.downloadFile только при явном HTTPS URL → безопасная
// подсказка для iOS/Android Telegram WebView. Никаких сетевых вызовов,
// отправки картинки на сервер, публичных URL и временных URL-объектов модуль
// не делает.
export type ExportPlatform = "ios" | "android" | "desktop";

export type ExportOutcome = {
  method: "share" | "download" | "telegram_download" | "fallback";
  shared?: boolean;
  cancelled?: boolean;
  fileName?: string;
  hint?: string;
};

export type ShareFileLike = File;

export type ShareNavigatorLike = {
  canShare?: (data: { files: ShareFileLike[] }) => boolean;
  share?: (data: { files: ShareFileLike[]; title?: string }) => Promise<void>;
};

export type AnchorLike = {
  href: string;
  download: string;
  rel?: string;
  click(): void;
};

export type ExportDocumentLike = {
  createElement(tagName: string): AnchorLike | null;
  body?: {
    appendChild(node: AnchorLike): void;
    removeChild?(node: AnchorLike): void;
  } | null;
};

export type ExportEnvironment = {
  navigator?: ShareNavigatorLike;
  document?: ExportDocumentLike | null;
  userAgent?: string;
  dataUrl?: string | null;
  telegramWebApp?: {
    downloadFile?: (params: { url: string; file_name: string }) => void;
  };
  httpsUrl?: string | null;
  fileName?: string;
};

export const defaultShareCardFileName = "solegufiki-2026-our-year.png";
export const myYearCardFileName = "solegufiki-2026-my-year.png";
export const shareCardTitle = "Солегуфики: Распаковка 2026";

export function detectExportPlatform(userAgent: string): ExportPlatform {
  const ua = userAgent.toLowerCase();
  if (
    ua.includes("iphone") ||
    ua.includes("ipad") ||
    ua.includes("ipod") ||
    ua.includes("ios")
  ) {
    return "ios";
  }
  if (ua.includes("android")) return "android";
  return "desktop";
}

export function fallbackHintFor(platform: ExportPlatform): string {
  if (platform === "ios") {
    return "Нажми и удерживай картинку, затем выбери «Сохранить изображение».";
  }
  if (platform === "android") {
    return "Удерживай картинку выше, чтобы сохранить её.";
  }
  return "Нажми правой кнопкой по картинке и выбери «Сохранить изображение».";
}

function isHttpsUrl(url: string | null | undefined): url is string {
  return typeof url === "string" && /^https:\/\//i.test(url);
}

function makeShareFile(content: Blob, fileName: string): ShareFileLike {
  return new File([content], fileName, { type: "image/png" });
}

async function blobToDataUrl(content: Blob): Promise<string | null> {
  try {
    const bytes = new Uint8Array(await content.arrayBuffer());
    let binary = "";
    const chunk = 0x8000;
    for (let index = 0; index < bytes.length; index += chunk) {
      binary += String.fromCharCode(...bytes.subarray(index, index + chunk));
    }
    return `data:${content.type || "image/png"};base64,${btoa(binary)}`;
  } catch {
    return null;
  }
}

export async function exportShareCardPng(
  content: Blob,
  env: ExportEnvironment = {},
): Promise<ExportOutcome> {
  const fileName = env.fileName ?? defaultShareCardFileName;
  const platform = detectExportPlatform(env.userAgent ?? "");

  let file: File | null = null;
  try {
    file = makeShareFile(content, fileName);
  } catch {
    // Среда без конструктора File уходит в скачивание или подсказку.
  }
  const nav = env.navigator;
  if (file !== null && nav !== undefined && typeof nav.share === "function") {
    try {
      if (
        typeof nav.canShare !== "function" ||
        nav.canShare({ files: [file] })
      ) {
        await nav.share({ files: [file], title: shareCardTitle });
        return { method: "share", shared: true };
      }
    } catch (cause) {
      const name =
        typeof cause === "object" && cause !== null && "name" in cause
          ? String((cause as { name?: unknown }).name)
          : "";
      if (name === "AbortError") {
        return {
          method: "share",
          shared: false,
          cancelled: true,
          hint: "Сохранение отменено.",
        };
      }
    }
  }

  const anchor = env.document?.createElement("a") ?? null;
  if (anchor !== null) {
    const href =
      typeof env.dataUrl === "string" && env.dataUrl.startsWith("data:")
        ? env.dataUrl
        : await blobToDataUrl(content);
    if (href !== null) {
      try {
        anchor.href = href;
        anchor.download = fileName;
        anchor.rel = "noopener";
        env.document?.body?.appendChild(anchor);
        anchor.click();
        env.document?.body?.removeChild?.(anchor);
        return {
          method: "download",
          fileName,
          ...(platform === "desktop"
            ? {}
            : { hint: fallbackHintFor(platform) }),
        };
      } catch {
        // Падение скачивания в WebView уходит в безопасный fallback ниже.
      }
    }
  }

  const webApp = env.telegramWebApp;
  if (
    webApp !== undefined &&
    typeof webApp.downloadFile === "function" &&
    isHttpsUrl(env.httpsUrl)
  ) {
    try {
      webApp.downloadFile({ url: env.httpsUrl, file_name: fileName });
      return { method: "telegram_download", fileName };
    } catch {
      // Ниже — fallback с подсказкой.
    }
  }

  return {
    method: "fallback",
    hint: fallbackHintFor(platform),
  };
}
