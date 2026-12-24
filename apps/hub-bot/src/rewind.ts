import { marked, pictogram } from "./core/pictograms.js";

// Вход в Mini App Rewind 2026 (PER-950, PER-952): сезонный блок и кнопка
// «🎁 Распаковка 2026» в меню хаба и команда `/rewind`. Полный адрес задаёт
// конфигурация процесса `BOT_REWIND_URL`; пустое значение выключает вход
// целиком — и кнопку, и сезонный блок, — а `/rewind` отвечает подсказкой.
export const rewindLabel = marked(pictogram.gift, "Распаковка 2026");

/** Короткое пояснение сезонного блока: «Распаковка 2026» — это итоги года. */
export const rewindIntro =
  "Итоги года: собрали главное за 2026 год сообщества — твои сходки, аукцион и рекорды.";

/** Подсказка на `/rewind`, когда адрес в конфигурации не задан. */
export const rewindUnavailableText =
  "Распаковка 2026 сейчас недоступна. Загляни в меню — там разделы бота.";

const REWIND_URL = "BOT_REWIND_URL";
const REWIND_PATH = "/app/rewind/";
const URL_LIMIT = 2048;

function isIpAddress(host: string): boolean {
  return host.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(host);
}

const DNS_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isPublicHost(host: string): boolean {
  if (isIpAddress(host)) return false;
  const labels = host.split(".");
  if (labels.length < 2) return false;
  const last = labels[labels.length - 1];
  if (last === "localhost" || last === "local") return false;
  return labels.every((label) => DNS_LABEL.test(label));
}

export type RewindUrlResult =
  | { ok: true; url?: string }
  | { ok: false; error: string };

// Адрес необязателен: без него Rewind выключен. Значение — полный HTTPS-адрес
// маршрута `/app/rewind/` (ADR-090) публичным именем хоста без query и
// fragment: тот же предел 2048 и те же проверки, что у адресов экрана зала
// (`auction-hall.ts`). Иное значение — отказ старта с именем переменной, а не
// молча пропавшая кнопка.
export function readRewindUrl(
  env: Readonly<Record<string, string | undefined>>,
): RewindUrlResult {
  const raw = env[REWIND_URL]?.trim();
  if (raw === undefined || raw === "") return { ok: true };
  if (raw.length > URL_LIMIT) {
    return {
      ok: false,
      error: `${REWIND_URL} exceeds ${URL_LIMIT} characters`,
    };
  }
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { ok: false, error: refusalMessage() };
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== REWIND_PATH ||
    /[?#]/.test(raw)
  ) {
    return { ok: false, error: refusalMessage() };
  }
  if (!isPublicHost(url.hostname)) {
    return {
      ok: false,
      error: `${REWIND_URL} must have a public host name, not an IP address or a local name`,
    };
  }
  return { ok: true, url: url.href };
}

function refusalMessage(): string {
  return `${REWIND_URL} must be an HTTPS URL of ${REWIND_PATH} without credentials, query or fragment`;
}
