// Оболочка Mini App Rewind 2026: статика без данных снимка (ADR-090).
// HTML и CSS — чистые строки, клиентский TS собирается обычным `tsc` и
// раздаётся из `/app/rewind/client/*.js` (без бандлера, PER-981).
export const shellCsp =
  "default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'";

export const devProfilesMetaName = "rewind-dev-profiles";

export type ShellOptions = {
  devProfiles?: boolean;
};

export function shellHtmlFor(options: ShellOptions = {}): string {
  const meta =
    options.devProfiles === true
      ? `\n    <meta name="${devProfilesMetaName}" content="1">`
      : "";
  return `<!doctype html>
<html lang="ru">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">${meta}
    <title>Распаковка 2026</title>
    <link rel="stylesheet" href="/app/rewind/style.css">
    <script src="https://telegram.org/js/telegram-web-app.js"></script>
    <script type="module" src="/app/rewind/app.js"></script>
  </head>
  <body>
    <main id="app" data-state="loading">
      <section id="state" class="state" aria-live="polite">
        <p id="status" class="state__message">Загружаем итоги…</p>
        <p id="state-hint" class="state__hint" hidden></p>
        <button id="retry" class="button" type="button" hidden>Повторить</button>
      </section>
      <section id="story" class="story" hidden>
        <div id="progress" class="progress" aria-label="Прогресс"></div>
        <div id="slide" class="slide" aria-live="polite"></div>
        <div id="dev-profiles" class="dev" hidden></div>
      </section>
    </main>
  </body>
</html>
`;
}

export const shellHtml = shellHtmlFor();

export const shellCss = `:root {
  color-scheme: dark;
  --rw-bg: #0c1018;
  --rw-bg-deep: #070a10;
  --rw-surface: #151c2a;
  --rw-surface-strong: #1e293b;
  --rw-text: #f4f7fb;
  --rw-text-muted: #9fb0c8;
  --rw-accent: #7dd3fc;
  --rw-accent-soft: rgba(125, 211, 252, 0.16);
  --rw-warning: #fbbf24;
  --rw-radius: 20px;
  --rw-font: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  --rw-card-bg: #0f172a;
  --rw-card-text: #f8fafc;
  --rw-card-accent: #7dd3fc;
  --rw-card-muted: #94a3b8;
  font-family: var(--rw-font);
}
* {
  box-sizing: border-box;
}
html,
body {
  margin: 0;
  min-height: 100%;
  background: radial-gradient(circle at 20% 0%, #1b2a44 0%, var(--rw-bg) 48%, var(--rw-bg-deep) 100%);
  color: var(--rw-text);
}
body {
  padding: env(safe-area-inset-top) env(safe-area-inset-right)
    env(safe-area-inset-bottom) env(safe-area-inset-left);
  min-height: 100vh;
}
#app {
  margin: 0 auto;
  max-width: 420px;
  min-height: 100vh;
  min-height: 100dvh;
  position: relative;
}
.state {
  display: grid;
  gap: 14px;
  min-height: 100vh;
  padding: 32px 24px;
  place-content: center;
  text-align: center;
}
.state__message {
  font-size: 20px;
  line-height: 1.35;
  margin: 0;
}
.state__hint {
  color: var(--rw-text-muted);
  font-size: 14px;
  line-height: 1.45;
  margin: 0;
}
.button {
  appearance: none;
  background: var(--rw-accent);
  border: 0;
  border-radius: 999px;
  color: #08111f;
  cursor: pointer;
  font: inherit;
  font-weight: 650;
  padding: 12px 22px;
}
.button--ghost {
  background: transparent;
  border: 1px solid var(--rw-surface-strong);
  color: var(--rw-text);
}
.story {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 12px 0 18px;
  position: relative;
  user-select: none;
  -webkit-user-select: none;
  touch-action: pan-y;
}
.progress {
  display: flex;
  gap: 4px;
  padding: 0 14px;
}
.progress__segment {
  background: rgba(255, 255, 255, 0.18);
  border-radius: 999px;
  flex: 1;
  height: 3px;
  overflow: hidden;
}
.progress__fill {
  background: var(--rw-accent);
  height: 100%;
  transform-origin: left center;
  transform: scaleX(0);
  width: 100%;
}
.slide {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 14px;
  justify-content: center;
  min-height: 0;
  padding: 18px 22px 26px;
  position: relative;
}
.slide__chapter {
  color: var(--rw-accent);
  font-size: 12px;
  font-weight: 650;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.slide__title {
  font-size: 30px;
  font-weight: 750;
  letter-spacing: -0.02em;
  line-height: 1.08;
  margin: 0;
}
.slide__subtitle {
  color: var(--rw-text-muted);
  font-size: 15px;
  line-height: 1.4;
  margin: 0;
}
.slide__body {
  font-size: 17px;
  line-height: 1.45;
  margin: 0;
}
.slide__lines {
  display: grid;
  gap: 8px;
  list-style: none;
  margin: 0;
  padding: 0;
}
.slide__lines li {
  background: var(--rw-surface);
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 14px;
  font-size: 15px;
  line-height: 1.4;
  padding: 11px 13px;
}
.slide__stats {
  display: grid;
  gap: 10px;
  grid-template-columns: repeat(2, minmax(0, 1fr));
}
.stat {
  background: var(--rw-surface);
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 16px;
  display: grid;
  gap: 4px;
  padding: 12px;
}
.stat__value {
  color: var(--rw-accent);
  font-size: 24px;
  font-weight: 750;
  line-height: 1.05;
}
.stat__label {
  color: var(--rw-text-muted);
  font-size: 12px;
  line-height: 1.3;
}
.slide__companions {
  display: grid;
  gap: 10px;
}
.companion {
  align-items: center;
  background: var(--rw-surface);
  border-radius: 16px;
  display: flex;
  gap: 12px;
  padding: 10px 12px;
}
.slide__avatar {
  align-items: center;
  background: var(--rw-accent-soft);
  border-radius: 50%;
  color: var(--rw-accent);
  display: inline-flex;
  flex: 0 0 44px;
  font-size: 17px;
  font-weight: 700;
  height: 44px;
  justify-content: center;
  overflow: hidden;
  width: 44px;
}
.slide__avatar-image {
  height: 100%;
  object-fit: cover;
  width: 100%;
}
.companion__name {
  font-size: 16px;
  font-weight: 650;
}
.companion__meta {
  color: var(--rw-text-muted);
  font-size: 13px;
}
.slide__lectures {
  color: var(--rw-text-muted);
  font-size: 14px;
  line-height: 1.45;
  margin: 0;
}
.slide__image {
  border-radius: 16px;
  max-height: 180px;
  object-fit: cover;
  width: 100%;
}
.share {
  display: grid;
  gap: 14px;
}
.share__canvas {
  background: var(--rw-card-bg);
  border-radius: 18px;
  display: block;
  height: auto;
  margin: 0 auto;
  max-height: 46vh;
  max-width: 100%;
  width: auto;
}
.share__fields,
.share__pledges {
  display: grid;
  gap: 8px;
}
.share__field {
  align-items: flex-start;
  background: var(--rw-surface);
  border-radius: 12px;
  display: flex;
  font-size: 14px;
  gap: 10px;
  padding: 9px 11px;
}
.share__field input {
  accent-color: var(--rw-accent);
  margin-top: 2px;
}
.share__label {
  color: var(--rw-text-muted);
  font-size: 12px;
  letter-spacing: 0.05em;
  margin: 0;
  text-transform: uppercase;
}
.share__actions {
  display: grid;
  gap: 8px;
}
.share__hint {
  color: var(--rw-warning);
  font-size: 13px;
  line-height: 1.4;
  margin: 0;
}
.dev {
  display: grid;
  gap: 6px;
  padding: 0 14px;
}
.dev label {
  color: var(--rw-text-muted);
  font-size: 12px;
}
.dev select {
  background: var(--rw-surface);
  border: 1px solid var(--rw-surface-strong);
  border-radius: 10px;
  color: var(--rw-text);
  font: inherit;
  padding: 8px 10px;
}
.slide__cta {
  align-self: flex-start;
}
.slide--animate .slide__title,
.slide--animate .stat__value,
.slide--animate .slide__lines li {
  animation: rw-rise 700ms cubic-bezier(0.2, 0.7, 0.2, 1) both;
}
@keyframes rw-rise {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
  to {
    opacity: 1;
    transform: translateY(0);
  }
}
@media (prefers-reduced-motion: reduce) {
  .slide--animate .slide__title,
  .slide--animate .stat__value,
  .slide--animate .slide__lines li {
    animation: none;
  }
}
[hidden] { display: none !important; }
`;

// Точка входа модуля клиента: `app.js` остаётся стабильным адресом оболочки,
// а исполняемый код лежит модулями в `/app/rewind/client/` и собирается `tsc`.
export const shellJs = 'import "/app/rewind/client/main.js";\n';
