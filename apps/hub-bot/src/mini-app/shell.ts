// Оболочка Mini App Rewind 2026 (walking skeleton PER-976): статика без
// данных снимка. Финальная вёрстка и анимации — PER-977/PER-978; здесь только
// состояния экрана и запрос к same-origin API с initData в заголовке.
export const shellCsp =
  "default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'";

export const shellHtml = `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
    <title>Распаковка 2026</title>
    <link rel="stylesheet" href="/app/rewind/style.css">
    <script src="https://telegram.org/js/telegram-web-app.js"></script>
    <script type="module" src="/app/rewind/app.js"></script>
  </head>
  <body>
    <main id="app" data-state="loading">
      <p id="status">Загружаем итоги…</p>
      <pre id="content" hidden></pre>
      <button id="retry" type="button" hidden>Повторить</button>
    </main>
  </body>
</html>
`;

export const shellCss = `:root {
  color-scheme: light dark;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
}
html,
body {
  margin: 0;
  min-height: 100%;
}
body {
  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) env(safe-area-inset-left);
}
main {
  box-sizing: border-box;
  display: grid;
  gap: 12px;
  margin: 0 auto;
  max-width: 420px;
  min-height: 100vh;
  padding: 24px 16px;
  place-content: center;
  text-align: center;
}
#status {
  font-size: 18px;
  line-height: 1.4;
  margin: 0;
}
#content {
  max-width: 100%;
  overflow-wrap: anywhere;
  text-align: left;
  white-space: pre-wrap;
}
#retry {
  justify-self: center;
  padding: 10px 18px;
}
`;

export const shellJs = `const app = document.getElementById("app");
const status = document.getElementById("status");
const content = document.getElementById("content");
const retry = document.getElementById("retry");

const messages = {
  loading: "Загружаем итоги…",
  ready: "Готово",
  empty_personal: "Готово",
  invalid_context: "Открой через бот сообщества",
  access_denied: "Доступ только для участников сообщества",
  unavailable: "Итоги временно недоступны. Попробуй ещё раз.",
};

function setState(state, payload) {
  app.dataset.state = state;
  status.textContent = messages[state] || messages.unavailable;
  retry.hidden = state !== "unavailable";
  if (payload) {
    content.textContent = JSON.stringify(payload, null, 2);
    content.hidden = false;
  } else {
    content.textContent = "";
    content.hidden = true;
  }
}

async function load() {
  setState("loading");
  try {
    const response = await fetch("/app/api/rewind/2026", {
      method: "GET",
      credentials: "omit",
      cache: "no-store",
      headers: { Authorization: "tma " + initData },
    });
    if (response.status === 200) {
      const payload = await response.json();
      setState(payload.personal === null ? "empty_personal" : "ready", payload);
      return;
    }
    if (response.status === 401) {
      setState("invalid_context");
      return;
    }
    if (response.status === 403) {
      setState("access_denied");
      return;
    }
    setState("unavailable");
  } catch {
    setState("unavailable");
  }
}

const telegram = window.Telegram && window.Telegram.WebApp;
if (telegram && typeof telegram.ready === "function") {
  telegram.ready();
}
const initData =
  telegram && typeof telegram.initData === "string" ? telegram.initData : "";

if (!initData) {
  setState("invalid_context");
} else {
  retry.addEventListener("click", load);
  load();
}
`;
