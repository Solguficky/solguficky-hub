// Оболочка Mini App Rewind 2026: статика без данных снимка (ADR-090).
// HTML и CSS — чистые строки, клиентский TS собирается обычным `tsc` и
// раздаётся из `/app/rewind/client/*.js` (без бандлера, PER-981).
// Финальный визуал, типографика и анимации — PER-977/PER-978/PER-983;
// внешних зависимостей нет, кроме официального telegram-web-app.js (ADR-090 §2).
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
    <title>Солегуфики: Распаковка 2026</title>
    <link rel="stylesheet" href="/app/rewind/style.css">
    <script async src="https://telegram.org/js/telegram-web-app.js"></script>
    <script type="module" src="/app/rewind/app.js"></script>
  </head>
  <body>
    <main id="app" data-state="loading">
      <section id="state" class="state" aria-live="polite">
        <p id="status" class="state__message">Загружаем итоги…</p>
        <p id="state-hint" class="state__hint" hidden></p>
        <p id="state-timer" class="state__timer" hidden></p>
        <button id="retry" class="button" type="button" hidden>Повторить</button>
      </section>
      <section id="story" class="story" hidden>
        <div id="progress" class="progress" aria-label="Прогресс"></div>
        <div id="slide" class="slide" aria-live="polite"></div>
      </section>
      <div id="dev-profiles" class="dev" hidden></div>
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
  --rw-surface-strong: #1d273b;
  --rw-border: rgba(148, 176, 216, 0.22);
  --rw-text: #f4f7fb;
  --rw-text-muted: #9fb0c8;
  --rw-accent: #7dd3fc;
  --rw-accent-soft: rgba(125, 211, 252, 0.16);
  --rw-warning: #fbbf24;
  --rw-gold: #ffc947;
  --rw-gold-soft: #ffdc7a;
  --rw-red: #e83b25;
  --rw-ink: #142e57;
  --rw-paper: #fff2d6;
  --rw-sky: #9fcde9;
  --rw-radius: 20px;
  --rw-font: Arial, sans-serif;
  --rw-serif: Georgia, serif;
  --rw-card-bg: #0f172a;
  --rw-card-text: #f8fafc;
  --rw-card-accent: #7dd3fc;
  --rw-card-muted: #94a3b8;
  --rw-safe-top: calc(max(env(safe-area-inset-top, 0px), var(--tg-safe-area-inset-top, 0px)) + var(--tg-content-safe-area-inset-top, 0px) + 6px);
  --rw-safe-bottom: calc(max(env(safe-area-inset-bottom, 0px), var(--tg-safe-area-inset-bottom, 0px)) + var(--tg-content-safe-area-inset-bottom, 0px));
  --rw-safe-left: calc(max(env(safe-area-inset-left, 0px), var(--tg-safe-area-inset-left, 0px)) + var(--tg-content-safe-area-inset-left, 0px));
  --rw-safe-right: calc(max(env(safe-area-inset-right, 0px), var(--tg-safe-area-inset-right, 0px)) + var(--tg-content-safe-area-inset-right, 0px));
  font-family: var(--rw-font);
}
* {
  box-sizing: border-box;
}
html,
body {
  margin: 0;
  min-height: 100%;
  background: radial-gradient(circle at 20% 0%, #1a2842 0%, var(--rw-bg) 48%, var(--rw-bg-deep) 100%);
  color: var(--rw-text);
  font: 14px/1.45 Arial, sans-serif;
}
body {
  padding: max(12px, env(safe-area-inset-top)) max(14px, env(safe-area-inset-right))
    max(28px, env(safe-area-inset-bottom)) max(14px, env(safe-area-inset-left));
  min-height: 100vh;
}
h1,
h2,
h3,
.serif {
  font-family: Georgia, serif;
}
button,
input,
select {
  font: inherit;
  color: inherit;
}
button {
  cursor: pointer;
  background: var(--rw-surface);
  color: var(--rw-text);
  border: 1px solid var(--rw-border);
  border-radius: 10px;
  padding: 7px 11px;
  font-weight: 700;
  font-size: 12px;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
  transition: transform 0.12s;
}
@media (hover: hover) and (pointer: fine) {
  :where(button:not(:disabled):not(.on):not(.primary):not([aria-pressed="true"]):not(.button):not(.hot button):hover) {
    background: var(--rw-surface-strong);
    border-color: rgba(125, 211, 252, 0.48);
    color: var(--rw-text);
  }
}
button:active:not(:disabled) {
  transform: scale(0.97);
}
button:focus-visible,
input:focus-visible,
select:focus-visible,
a:focus-visible {
  outline: 2px solid var(--rw-accent);
  outline-offset: 2px;
}
button:disabled {
  opacity: 0.38;
  cursor: default;
}
button.on,
button[aria-pressed="true"] {
  background: var(--rw-accent);
  color: #071222;
  border-color: transparent;
}
@media (hover: hover) and (pointer: fine) {
  button.on:hover:not(:disabled),
  button[aria-pressed="true"]:hover:not(:disabled) {
    background: var(--rw-accent);
    color: #071222;
    border-color: transparent;
  }
}
button.primary {
  background: var(--rw-gold);
  color: var(--rw-ink);
  border-color: transparent;
}
@media (hover: hover) and (pointer: fine) {
  button.primary:hover:not(:disabled) {
    background: var(--rw-gold-soft);
    color: var(--rw-ink);
    border-color: transparent;
  }
}
#app,
#slide,
.scene,
.scene__stage,
.hot,
.hot button,
a,
input,
select,
textarea {
  -webkit-tap-highlight-color: transparent;
}
#app {
  margin: 0 auto;
  max-width: 420px;
  min-height: 100vh;
  min-height: 100dvh;
  position: relative;
}
#app[data-final="1"] {
  max-width: 820px;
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
  font-family: Georgia, serif;
}
.state__hint {
  color: var(--rw-text-muted);
  font-size: 14px;
  line-height: 1.45;
  margin: 0;
}
.state__timer {
  color: var(--rw-text-muted);
  font-size: 13px;
  font-variant-numeric: tabular-nums;
  line-height: 1.4;
  margin: 0;
}
.button {
  appearance: none;
  background: var(--rw-gold);
  border: 0;
  border-radius: 999px;
  color: var(--rw-ink);
  cursor: pointer;
  font: inherit;
  font-weight: 700;
  padding: 12px 22px;
}
@media (hover: hover) and (pointer: fine) {
  .button:hover:not(:disabled) {
    background: var(--rw-gold-soft);
    color: var(--rw-ink);
  }
}
.button--ghost {
  background: transparent;
  border: 1px solid var(--rw-surface-strong);
  color: var(--rw-text);
}
@media (hover: hover) and (pointer: fine) {
  .button--ghost:hover:not(:disabled) {
    background: var(--rw-surface-strong);
    color: var(--rw-text);
  }
}
.story {
  display: flex;
  flex-direction: column;
  gap: 10px;
  min-height: 100vh;
  min-height: 100dvh;
  padding: 10px 0 16px;
  position: relative;
  touch-action: pan-y pinch-zoom;
}
.progress {
  display: flex;
  gap: 3px;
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
  background: var(--rw-gold);
  height: 100%;
  transform-origin: left center;
  transform: scaleX(0);
  width: 100%;
}
.progress__segment--passed .progress__fill {
  background: var(--rw-paper);
}
.progress__segment--current .progress__fill {
  background: var(--rw-gold);
}
.slide {
  display: flex;
  flex: 1;
  flex-direction: column;
  min-height: 0;
  padding: 0 10px;
  position: relative;
}
.slide--skipped *,
.slide--skipped *::before,
.slide--skipped *::after {
  animation: none !important;
  transition: none !important;
}
.slide--skipped .knock {
  transform: rotate(55deg);
}
.scene {
  position: relative;
  container-type: inline-size;
  width: 100%;
  aspect-ratio: 9 / 16;
  max-height: calc(100dvh - 96px);
  margin: 0 auto;
  border-radius: 18px;
  overflow: hidden;
  background: #142e57;
  isolation: isolate;
  cursor: pointer;
  -webkit-user-select: none;
  user-select: none;
}
.scene__bg {
  position: absolute;
  inset: 0;
  z-index: 0;
  pointer-events: none;
  overflow: hidden;
}
.scene__bg > svg {
  width: 100%;
  height: 100%;
  display: block;
}
.scene__stage {
  position: absolute;
  inset: 0;
  z-index: 1;
  container-type: inline-size;
  -webkit-user-select: none;
  user-select: none;
}
.scene__stage > svg {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  display: block;
  pointer-events: none;
}
.slide--skipped .scene__stage > svg * {
  animation: none !important;
  transition: none !important;
}
svg {
  font-family: Arial, sans-serif;
  font-weight: 700;
  letter-spacing: -0.02em;
}
.print,
.big {
  font-family: Georgia, serif;
  font-weight: 700;
  letter-spacing: -0.04em;
}
.tiny {
  font-weight: 700;
  letter-spacing: 0.025em;
  font-variant-numeric: tabular-nums;
}
.strong,
.arc {
  font-weight: 700;
  letter-spacing: -0.025em;
}
.pen {
  font-weight: 400;
  letter-spacing: -0.015em;
}
.smileEye {
  opacity: 0;
}
.paper-grain {
  mix-blend-mode: multiply;
  pointer-events: none;
}
.rings {
  opacity: 0.25;
}
.hot {
  position: absolute;
  display: flex;
  gap: 3%;
  left: 6%;
  width: 88%;
  z-index: 3;
  justify-content: center;
}
.hot--bars {
  top: 74%;
}
.hot--cinema {
  top: 80%;
}
.hot--cinema--spun {
  top: 89%;
}
.hot--portrait {
  top: 79%;
}
.hot--wide {
  width: 88%;
}
.hot--hammer {
  top: 73.5%;
}
.hot button {
  border: 2px solid #11264a;
  line-height: 1.1;
  font-family: Arial, sans-serif;
  font-weight: 800;
  font-size: 5.3cqw;
  pointer-events: auto;
  padding: 0 5%;
  height: 12.5cqw;
  min-width: 25%;
  border-radius: 6px;
  background: #162e58;
  color: #fff9de;
  box-shadow: 0 4px #db3726;
  touch-action: manipulation;
}
@media (hover: hover) and (pointer: fine) {
  .hot button:hover:not(:disabled) {
    transform: translateY(-2px);
    background: #1f3d70;
    color: #fff9de;
  }
  .hot button.right:hover:not(:disabled) {
    background: #c9ff57;
    color: #142e57;
  }
}
.hot button:active:not(:disabled) {
  background: #0e2042;
  color: #fff9de;
}
.hot button.right {
  background: #c9ff57;
  color: #142e57;
  border-color: #142e57;
  box-shadow: 0 4px #142e57;
}
.hot button.wrong {
  text-decoration: line-through;
  opacity: 0.62;
}
.hot--wide button {
  min-width: 68%;
  font-size: 4.6cqw;
}
.hot--hammer button {
  min-width: 72%;
  font-size: 4.4cqw;
  background: var(--rw-gold);
  color: var(--rw-ink);
  border-color: var(--rw-ink);
  box-shadow: 0 4px var(--rw-ink);
}
@media (hover: hover) and (pointer: fine) {
  .hot--hammer button:hover:not(:disabled) {
    background: var(--rw-gold-soft);
    color: var(--rw-ink);
  }
}
.hot--hammer button:active:not(:disabled) {
  background: var(--rw-gold-soft);
  color: var(--rw-ink);
}
.final {
  display: grid;
  gap: 14px;
  padding: 8px 2px 16px;
  -webkit-user-select: text;
  user-select: text;
  touch-action: auto;
}
.final__intro {
  color: var(--rw-text-muted);
  font-size: 13px;
  line-height: 1.45;
  margin: 0;
}
.final-jumps {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}
.final-jumps button {
  flex: 1;
  min-width: 140px;
}
.final-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 16px;
  align-items: start;
}
.final-grid--single {
  grid-template-columns: minmax(0, 375px);
  justify-content: center;
}
.card-col {
  background: rgba(21, 28, 42, 0.78);
  border: 1px solid var(--rw-border);
  border-radius: var(--rw-radius);
  padding: 12px;
  display: grid;
  gap: 10px;
  scroll-margin-top: 12px;
}
.card-cap {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}
.card-cap b {
  font-family: Georgia, serif;
  font-size: 20px;
}
.card-cap span {
  color: var(--rw-text-muted);
  font-size: 12px;
}
.card-preview {
  display: block;
  width: 100%;
  border-radius: 12px;
  border: 1px solid var(--rw-border);
  background: #142e57;
}
.card-fallback {
  display: block;
  width: 100%;
  border-radius: 12px;
  border: 1px solid var(--rw-border);
  background: #142e57;
  -webkit-user-select: auto;
  user-select: auto;
  -webkit-touch-callout: default;
  touch-action: auto;
}
.card-actions {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.card-actions button {
  flex: 1;
  padding: 9px 8px;
}
.field-block {
  border-top: 1px solid var(--rw-border);
  padding-top: 10px;
  display: grid;
  gap: 7px;
}
.field-block > b {
  font-size: 12px;
  color: var(--rw-text-muted);
  text-transform: uppercase;
  letter-spacing: 0.05em;
}
.field-btns {
  display: flex;
  gap: 6px;
  flex-wrap: wrap;
}
.field-btns button {
  white-space: normal;
  text-align: left;
}
.portrait-picks {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 3px;
  max-height: 240px;
  overflow: auto;
  padding-right: 2px;
}
.portrait-picks button {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  gap: 6px;
  text-align: left;
  padding: 6px 8px;
  white-space: normal;
}
.portrait-picks button.on,
.portrait-picks button[aria-pressed="true"] {
  background: var(--rw-accent);
  color: #071222;
  border-color: transparent;
}
.portrait-picks button > span:first-child {
  display: grid;
  gap: 3px;
  min-width: 0;
}
.portrait-picks b,
.portrait-picks small {
  color: inherit;
}
.portrait-picks b {
  font-size: 12px;
  line-height: 1.25;
}
.portrait-picks small {
  font-size: 11px;
  line-height: 1.25;
}
.portrait-picks .pick-check {
  opacity: 0;
  font-size: 15px;
  font-weight: 800;
}
.portrait-picks button.on .pick-check,
.portrait-picks button[aria-pressed="true"] .pick-check {
  opacity: 1;
}
.card-note {
  color: var(--rw-text-muted);
  font-size: 12px;
  line-height: 1.45;
  margin: 0;
}
.card-hint {
  color: var(--rw-warning);
  font-size: 13px;
  line-height: 1.4;
  margin: 0;
}
.final-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding: 12px 14px;
  background: rgba(21, 28, 42, 0.72);
  border: 1px solid var(--rw-border);
  border-radius: var(--rw-radius);
}
.final-footer__text {
  color: var(--rw-text-muted);
  font-size: 12px;
  line-height: 1.45;
  margin: 0;
}
.layout-button {
  border: 0;
  background: transparent;
  padding: 0;
  min-height: 0;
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
@media (max-width: 540px) {
  .final-grid {
    grid-template-columns: 1fr;
    max-width: 375px;
    margin: 0 auto;
    width: 100%;
  }
}
@media (max-width: 520px) {
  body.rw-story {
    padding: 0;
    margin: 0;
    height: 100vh;
    height: 100dvh;
    min-height: 0;
    overflow: hidden;
    background: #0c1018;
  }
  body.rw-story #app {
    max-width: none;
    width: 100vw;
    height: 100vh;
    height: 100dvh;
    min-height: 0;
    overflow: hidden;
  }
  body.rw-story #story {
    min-height: 0;
    height: 100%;
    gap: 0;
    padding: 0;
    touch-action: pan-y pinch-zoom;
  }
  body.rw-story .progress {
    position: relative;
    z-index: 2;
    flex: 0 0 auto;
    padding: var(--rw-safe-top) calc(var(--rw-safe-right) + 12px) 6px calc(var(--rw-safe-left) + 12px);
    background: rgba(12, 16, 24, 0.35);
  }
  body.rw-story .progress__segment {
    background: rgba(12, 16, 24, 0.45);
    box-shadow: 0 0 0 1px rgba(255, 255, 255, 0.25);
  }
  body.rw-story .slide {
    flex: 1 1 auto;
    min-height: 0;
    padding: 0;
    container-type: size;
  }
  body.rw-story .scene {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 100%;
    height: 100%;
    aspect-ratio: auto;
    max-height: none;
    margin: 0;
    border-radius: 0;
    background: transparent;
    overflow: visible;
    cursor: default;
  }
  body.rw-story .scene__bg {
    position: fixed;
    inset: 0;
    z-index: 0;
  }
  body.rw-story .scene__stage {
    position: relative;
    inset: auto;
    z-index: 1;
    width: min(calc(100cqw - var(--rw-safe-left) - var(--rw-safe-right)), calc((100cqh - var(--rw-safe-bottom)) * 9 / 16));
    max-width: 100%;
    aspect-ratio: 9 / 16;
    container-type: inline-size;
    margin: auto;
    flex: 0 0 auto;
  }
  body.rw-story .scene__stage > svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
  }
  body.rw-story .scene__stage .hot {
    width: 88%;
    left: 6%;
  }
}
@media (prefers-reduced-motion: no-preference) {
  .rise,.stamp,.pop,.flip,.fly,.lid,.curious,.watchTool,.sideEye,.scan,.whisk,.smileEye,.bowtie,.tipHat,.bobHat,.lightHat,.greetBody,.swingBody,.musicBody,.braced,.still,.impactLines,.scarf,.noteHop,.glint,.mark,.spinVinyl,.swayAll,.filmSpin,.filmWait,.filmResult,.smoke,.bulb,.ticketIn {
    transform-box: fill-box;
    transform-origin: center;
  }
  .helloArm,.helloWrist,.tempoL,.tempoR,.idleL,.idleR,.cueArm,.kickA,.kickB,.knock,.armed,.tuft,.toeL,.toeR,.flick,.nodHand {
    transform-box: view-box;
    transform-origin: 0 0;
  }
  .rise { animation: rise 0.52s cubic-bezier(0.15, 0.7, 0.21, 1) both; }
  .stamp { animation: print 0.54s cubic-bezier(0.24, 0.86, 0.29, 1.3) both; }
  .pop { animation: pop 0.42s cubic-bezier(0.15, 0.78, 0.26, 1.27) both; }
  .flip { animation: flip 0.5s ease-out both; }
  .fly { animation: fly 0.6s cubic-bezier(0.12, 0.77, 0.13, 1) both; }
  .ticketIn { animation: land 0.39s ease-out both; }
  .helloArm { animation: raiseArm 1.53s cubic-bezier(0.36, 0.03, 0.24, 1) both; }
  .helloWrist { animation: greetHand 1.53s both; }
  .greetBody { transform-origin: 50% 95%; animation: greet 1.65s both, rest 3.8s 1.65s infinite; }
  .lid { animation: lid 4.7s infinite; }
  .smileEye { opacity: 0; animation: squint 4.7s infinite; }
  .curious { animation: curious 5.1s infinite; }
  .watchTool { animation: toolLook 1.2s ease-out both; }
  .sideEye { animation: sides 2.4s ease-in-out infinite; }
  .scan { animation: scan 1.46s ease-in-out both; }
  .whisk { animation: whisk 4.2s infinite; }
  .tuft { animation: tuft 2.73s ease-in-out infinite; }
  .bobHat { animation: cap 1.4s ease-out; }
  .scarf { animation: rest 2.6s infinite; }
  .idleL, .idleR { animation: armIdle 3.5s ease-in-out infinite alternate; }
  .idleR { animation-direction: alternate-reverse; }
  .still { transform-origin: 50% 96%; animation: rest 3s ease-in-out infinite; }
  .tipHat { animation: tipIt 0.69s cubic-bezier(0.2, 0.8, 0.2, 1) both; }
  .bowtie { animation: bop 0.65s ease infinite; }
  .swingBody { transform-origin: 50% 94%; animation: lilt 1.3s ease-in-out infinite; }
  .kickA, .kickB, .tempoL, .tempoR, .cueArm { animation: swing 0.65s ease-in-out infinite alternate; }
  .kickB, .tempoL { animation-direction: alternate-reverse; }
  .musicBody { animation: lilt 1.08s ease-in-out infinite; }
  .noteHop { animation: hopNote 1.3s ease-in-out infinite; }
  .spinVinyl { animation: turnRecord 3.8s linear infinite; }
  .armed { animation: prepare 1.7s ease infinite; }
  .knock { animation: strike 0.87s both; }
  .braced { animation: brace 0.85s both; }
  .impactLines { animation: bang 0.39s both; }
  .glint { animation: twinkle 2.1s infinite ease-in-out; }
  .mark { animation: markIt 0.33s ease-out both; }
  .swayAll { animation: roll 3.8s ease-in-out infinite; }
  .filmSpin { animation: spinReel 1.48s cubic-bezier(0.12, 0.45, 0.2, 1) both; }
  .filmWait { animation: waitReel 4s ease-in-out infinite alternate; }
  .smoke { animation: puff 3.5s ease-out infinite; }
  .bulb { animation: shine 1.4s infinite alternate; }
  .toeL { animation: toe 5.2s ease-in-out infinite; }
  .toeR { animation: toe2 5.2s ease-in-out infinite; }
  .flick { animation: handBeat 6.1s ease-in-out infinite; }
  .nodHand { animation: handBeat 5s 1.4s ease-in-out infinite; }
  .freeze * { animation-play-state: paused !important; }
  .ad1 { animation-delay: 0.15s; }
  .ad2 { animation-delay: 0.3s; }
  .ad3 { animation-delay: 0.45s; }
  .ad4 { animation-delay: 0.6s; }
  .ad5 { animation-delay: 0.75s; }
  .ad6 { animation-delay: 0.9s; }
  .ad7 { animation-delay: 1.05s; }
  .ad8 { animation-delay: 1.2s; }
  .ad9 { animation-delay: 1.35s; }
  .ad10 { animation-delay: 1.5s; }
  .answerPause { animation: rise 0.52s cubic-bezier(0.15, 0.7, 0.21, 1) 0.9s both; }
  .filmResult { animation: rise 0.37s both 1.1s; }
  @keyframes rise { from { transform: translateY(32px); opacity: 0; } }
  @keyframes print { from { transform: scale(1.65) rotate(-8deg); opacity: 0; } }
  @keyframes pop { from { transform: scale(0.4); opacity: 0; } }
  @keyframes flip { from { transform: perspective(650px) rotateY(90deg); } }
  @keyframes fly { from { transform: translateX(-270px); } }
  @keyframes land { from { transform: translateY(12px); opacity: 0; } }
  @keyframes raiseArm { 0%, 100% { transform: rotate(-30deg); } 24%, 72% { transform: rotate(30deg); } }
  @keyframes greetHand { 0%, 100% { transform: rotate(-8deg); } 26%, 51%, 72% { transform: rotate(-18deg); } 38%, 62% { transform: rotate(11deg); } }
  @keyframes greet { 0% { transform: translateY(12px) scale(1.05, 0.92); } 28% { transform: translateY(-5px) rotate(4deg); } 53% { transform: rotate(1deg); } 74% { transform: rotate(5deg); } 100% { transform: rotate(0); } }
  @keyframes lid { 0%, 37%, 46%, 85%, 90%, 100% { transform: scaleY(1); opacity: 1; } 39%, 44%, 87% { transform: scaleY(0.04); opacity: 0; } }
  @keyframes squint { 0%, 38%, 45%, 86%, 89%, 100% { opacity: 0; } 39%, 44%, 87% { opacity: 1; } }
  @keyframes scan { 0%, 18% { transform: translate(-5px, -6px); } 85%, 100% { transform: translate(5px, -6px); } }
  @keyframes curious { 0%, 20%, 75%, 100% { transform: translateX(0); } 24%, 43% { transform: translate(-4px, 1px); } 48%, 69% { transform: translate(3px, -3px); } }
  @keyframes sides { 0%, 100% { transform: translateX(-7px); } 50% { transform: translateX(6px); } }
  @keyframes toolLook { 0%, 24% { transform: translateY(-5px); } 44%, 68% { transform: translateY(4px); } 100% { transform: translateX(-3px); } }
  @keyframes whisk { 0%, 36%, 51%, 100% { transform: rotate(0); } 41%, 48% { transform: rotate(5deg) translateY(-2px); } 45% { transform: rotate(-4deg); } }
  @keyframes tuft { 0%, 60%, 100% { transform: translate(0, 0); } 33% { transform: translate(1px, 4px); } 48% { transform: translate(-1px, -1px); } }
  @keyframes cap { 0%, 100% { transform: rotate(0); } 30% { transform: translateY(-6px) rotate(-6deg); } 60% { transform: rotate(3deg); } }
  @keyframes armIdle { from { transform: rotate(-8deg); } to { transform: rotate(9deg); } }
  @keyframes rest { 50% { transform: scale(1.012, 0.979); } }
  @keyframes tipIt { 0% { transform: translate(27px, -27px) rotate(27deg); opacity: 0; } 35% { opacity: 1; } 64% { transform: translateY(2px) rotate(-5deg); } 85% { transform: translateY(-3px) rotate(3deg); } 100% { transform: none; } }
  @keyframes swing { from { transform: rotate(-16deg); } to { transform: rotate(15deg); } }
  @keyframes bop { 50% { transform: rotate(9deg) translateY(2px); } }
  @keyframes lilt { 0%, 100% { transform: rotate(5deg); } 25%, 75% { transform: scale(1.018, 0.967); } 50% { transform: rotate(-5deg); } }
  @keyframes turnRecord { to { transform: rotate(360deg); } }
  @keyframes hopNote { 50% { transform: translateY(-10px) rotate(12deg); } }
  @keyframes prepare { 0%, 100% { transform: rotate(-7deg); } 60% { transform: rotate(2deg); } }
  @keyframes strike { 0% { transform: rotate(-5deg); } 27% { transform: rotate(-22deg); animation-timing-function: cubic-bezier(0.6, 0, 1, 0.6); } 49% { transform: rotate(55deg); } 66% { transform: rotate(37deg); } 81%, 100% { transform: rotate(55deg); } }
  @keyframes brace { 0%, 100% { transform: none; } 25% { transform: rotate(-2deg); } 49% { transform: translateY(2px); } 70% { transform: translateY(-2px); } }
  @keyframes bang { 0% { opacity: 0; transform: scale(0.3); } 24% { opacity: 1; } 100% { opacity: 0; transform: scale(1.35); } }
  @keyframes twinkle { 0%, 100% { transform: scale(0.55); opacity: 0.7; } 45% { transform: scale(1.1) rotate(15deg); opacity: 1; } }
  @keyframes markIt { 0% { opacity: 0; transform: scale(1.42); } 68% { opacity: 1; transform: scale(0.94); } 100% { transform: none; } }
  @keyframes roll { 0%, 100% { transform: rotate(-3deg); } 50% { transform: rotate(3deg) translateY(-2px); } }
  @keyframes waitReel { from { transform: rotate(-38deg); } to { transform: rotate(-18deg); } }
  @keyframes spinReel { 0% { transform: rotate(-30deg); } 88% { transform: rotate(730deg); } 100% { transform: rotate(720deg); } }
  @keyframes puff { from { opacity: 0; transform: translateY(12px); } 35% { opacity: 0.9; } to { opacity: 0; transform: translate(-9px, -15px); } }
  @keyframes shine { to { filter: drop-shadow(0 0 5px #ffe4a0); transform: scale(1.13); } }
  @keyframes toe { 0%, 20%, 39%, 100% { transform: none; } 25%, 34% { transform: rotate(21deg) translateY(-2px); } 29%, 37% { transform: rotate(-4deg); } }
  @keyframes toe2 { 0%, 69%, 86%, 100% { transform: none; } 74% { transform: rotate(-25deg) translateY(-2px); } 78% { transform: rotate(4deg); } 82% { transform: rotate(-16deg); } }
  @keyframes handBeat { 0%, 40%, 58%, 100% { transform: none; } 45% { transform: rotate(-22deg); } 49% { transform: rotate(4deg); } 53% { transform: rotate(-13deg); } }
}
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation: none !important;
    transition: none !important;
    scroll-behavior: auto !important;
  }
  .knock { transform: rotate(55deg); }
  .impactLines { display: none; }
}
[hidden] { display: none !important; }
`;

// Точка входа модуля клиента: `app.js` остаётся стабильным адресом оболочки,
// а исполняемый код лежит модулями в `/app/rewind/client/` и собирается `tsc`.
export const shellJs = 'import "/app/rewind/client/main.js";\n';
