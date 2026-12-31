# ADR-090: Архитектура Telegram Mini App для Rewind 2026 и общий публичный вход через Cloudflare Tunnel

> **Дата:** 2026-12-24  
> **Статус:** Accepted

## Контекст

По решению владельца от 09.12.2026 годовые итоги сообщества Rewind 2026 ([PER-894](https://linear.app/anticnvm/issue/per-894), [PER-950](https://linear.app/anticnvm/issue/per-950)) реализуются как Telegram Mini App без текстового fallback, только для текущих участников сообщества с правом `access_hub`, на замороженном снимке данных 2026 года.

Это возвращает Mini App из состояния `Deferred` ([mini-app.md](../services/mini-app.md)) и запускает явное условие пересмотра [ADR-071](ADR-071-public-entry-through-cloudflare-tunnel.md): в кластере появляется вторая публичная поверхность помимо экрана зала Auction, поэтому вход через Cloudflare Tunnel проектируется как общий.

Фактические ограничения текущего кода и кластера (сверены по `origin/develop` на `e3630b20`):

- **Публичный вход и чарт:** `infra/apphost/AppHost/Configuration/Services/CloudflaredSetup.cs` (строки 104–129) зашивает один маршрут `^/screen/` к `auction-service:8080` без `hostname`, а `tools/apphost/check-chart.py` (строки 187–225) проверяет ровно один upstream и один префикс пути.
- **Квота и сеть кластера:** один Linux VPS (`4 vCPU / 8 GB RAM`), квота `stage` — `1424 Mi` ([stage.md](../development/stage.md#из-чего-состоит)), базовая `NetworkPolicy` среды сегодня разрешает трафик «поды своей среды между собой» на все порты ([stage.md](../development/stage.md#публичный-вход), [ADR-055](ADR-055-k3s-runtime-from-aspire-chart.md#дополнение-2026-10-06-stage-в-namespace-test), [PER-380](https://linear.app/anticnvm/issue/per-380)): добавление узкой политики само по себе не отменяет существующую широкую.
- **Границы `hub-bot` и `Identity`:** `hub-bot` работает только по long polling без входящего HTTP ([ADR-030](ADR-030-telegram-bot.md)) и обладает токеном `CallerHubBot` на 28 RPC `IdentityService`, включая привилегированные операции управления составом и администраторами (`apps/identity/internal/server/callers.go`). В `contracts/proto/identity/v1/identity_service.proto` (включая методы [PER-961](https://linear.app/anticnvm/issue/per-961)) нет read-only RPC, который по `telegram_user_id` возвращает `identity_id` и проверяет `access_hub` без побочных эффектов: `ResolveIdentity` всегда создаёт профиль (`upsertProfile`), пишет `ProfileRegistered` и гасит `allowed_usernames`, а `CheckAccessRight` принимает только `identity_id` UUIDv7. При старте `apps/identity/cmd/identity/main.go` (строки 53–56) и `callers.go` (строки 90–155) требуют непустой токен каждого объявленного вызывающего, даже если этот вызывающий в среде выключен; список вызывающих задаёт `infra/apphost/AppHost/Configuration/Services/IdentitySetup.cs` (строки 100–107).
- **Приватность и секреты среды:** SOPS в средах ещё не введён (отложен до [PER-675](https://linear.app/anticnvm/issue/per-675) / [PER-383](https://linear.app/anticnvm/issue/per-383)); секреты среды живут на хосте в `~/.config/solguficky/<env>.env` с правами `0600` под пользователем `ops` ([stage.md](../development/stage.md#секреты)). По [ADR-088](ADR-088-meetup-attendance.md) и [RFC-009](../rfcs/RFC-009-identity-access-data-retention.md) Telegram-ник не уникален, переиспользуется и не может служить ключом доступа к чужим посещениям, а стирание по запросу субъекта исполняется без исключений.
- **Фронтенд-тулинг:** в репозитории нет React, Preact, Vue, Svelte и Vite; пакеты TypeScript собираются `tsc`, `biome` и `vitest`, а единственная веб-поверхность кластера (экран зала `apps/auction/src/main/resources/screen/`) написана на чистом HTML/CSS/ES modules с локальными шрифтами `Manrope` и `Unbounded`.

Владелец утвердил все пять архитектурных развилок `A-1..A-5` (`PER-950`) и базовый нейминг входа (`🎁 Распаковка 2026`, команда `/rewind`, маршрут `/app/rewind/` для [PER-952](https://linear.app/anticnvm/issue/per-952)) 24 декабря 2026 года с учётом 2-го мнения в плане эпика [PER-894](https://linear.app/anticnvm/issue/per-894). Продуктовый состав слайдов, категории, формулы метрик, типажи, конкретный перечень полей карточки 9:16 и визуальный дизайн Rewind 2026 этим решением не фиксируются и остаются открытыми в [PER-951](https://linear.app/anticnvm/issue/per-951) до отдельного продуктового брейншторма владельца.

## Варианты

**Общие допущения:**

1. Проверка подписи Telegram `initData` и актуального права `access_hub` выполняется на сервере в нашем кластере, а браузер WebView никогда не ходит в внутренний gRPC напрямую ([ADR-030](ADR-030-telegram-bot.md), [mini-app.md](../services/mini-app.md)). Снять это допущение нельзя: ключ проверки `initData` и закрытая сеть Identity не могут находиться в браузере.
2. Публичный вход в кластер остаётся через исходящий `cloudflared` без открытия входящих портов хоста («снаружи только SSH», [ADR-055](ADR-055-k3s-runtime-from-aspire-chart.md)). Альтернатива «свой Traefik + порт 443» уже отвергнута в [ADR-071](ADR-071-public-entry-through-cloudflare-tunnel.md), и её сигналы возврата не сработали.

Внутри этих допущений выбирались пять развилок:

| Развилка | Рассмотренные варианты | Выбор владельца (2026-12-24) |
|---|---|---|
| **A-1:** размещение HTTP-границы Mini App | **A1-А:** отдельный workload `mini-app` из общего образа `apps/hub-bot` (`SHARED_IMAGES`, `SWITCHED`); **A1-Б:** HTTP-порт внутри процесса `hub-bot`; **A1-В:** новый сервис `apps/mini-app/` со своим образом и CI; **A1-Г:** статика на Netlify + API в кластере | **A1-А** (с замером запаса `128 Mi` в квоте `1424 Mi` и сужением базовой pod-to-pod `NetworkPolicy`) |
| **A-2:** общий публичный вход через Cloudflare Tunnel | **A2-А:** path-based правила без `hostname` в чарте (`^/screen/` и `^/app/`); **A2-Б:** точные пары `host + path` в values чарта (`screen.*` + `^/screen/` → `auction`, `app.*` + `^/app/` → `mini-app`, остальное `404`) | **A2-Б** (заменяет [ADR-071](ADR-071-public-entry-through-cloudflare-tunnel.md)) |
| **A-3:** проверка `initData` и `access_hub` в Identity | **A3-А:** новый узкий read-only RPC Identity (`telegram_user_id` → `{ granted, identity_id }`, без `username` и без `personal_by_username`); **A3-Б:** таблица `telegram_user_id → identity_id` в снимке + `CheckAccessRight`; **A3-В:** существующий `ResolveIdentity` | **A3-А** (строго без `personal_by_username` и без возврата `username`) |
| **A-4:** формат, хранение и обновление замороженного снимка | **A4-А (SOPS):** SOPS Secret в `solguficky-ops`; **A4 (внешний файловый `Secret` без SOPS):** JSON-файл `0600` у `ops` рядом с `prod.env` → отдельный Kubernetes `Secret` вне Helm values и истории релизов; **A4-Б:** JSON в Git и образе; **A4-В:** NATS JetStream KV / PostgreSQL | **Внешний файловый `Secret` без SOPS** (до [PER-675](https://linear.app/anticnvm/issue/per-675), строго без `personal_by_username`) |
| **A-5:** фронтенд-стек и экспорт карточки 9:16 | Стек: **A5-А1** (чистый TS + CSS/WAAPI + `<canvas>`) vs **A5-А2** (Vite + Preact/React). Экспорт: **Вариант А** (локальный `<canvas>` + предпросмотр + локальное сохранение/Share без сырого `HUB_BOT_TOKEN` и без `sendPhoto`) vs **A5-Э1** (`sendPhoto` через бота) vs **A5-Э2** (`shareToStory` с 60-сек публичным URL) | **A5-А1 + Вариант А** (локальный экспорт без `sendPhoto`, без сырого `HUB_BOT_TOKEN` и без egress к `api.telegram.org`) |

## Решение

### 1. Размещение HTTP-границы Mini App (`A1-А`)

- HTTP-граница Mini App работает **отдельным workload `mini-app`** из общего образа `apps/hub-bot` (`SHARED_IMAGES`, как `auction-bot` и `support-bot`), с отдельным `CMD` (без long polling, без grammY и без NATS), собственными HTTP-пробами (`readiness` / `liveness`) и флагом включения среды `SWITCHED` (`enabled.mini_app: true`).
- Процесс `hub-bot` не открывает входящий HTTP-порт и сохраняет границу [ADR-030](ADR-030-telegram-bot.md).
- `mini-app` получает минимальный собственный caller-токен `mini-app` ([ADR-056](ADR-056-service-calls-per-caller-token-and-closed-network.md)) с доступом только к одному read-only RPC Identity.
- **Память и сетевая изоляция:** на этапе walking skeleton на stage измеряется фактический запас лимита `128 Mi` для пода `mini-app` в квоте `stage` `1424 Mi` ([stage.md](../development/stage.md#из-чего-состоит)). В рамках сетевой изоляции фиксируется необходимость сужения базовой pod-to-pod `NetworkPolicy` среды ([PER-380](https://linear.app/anticnvm/issue/per-380)): отдельная узкая политика для `mini-app` не отменяет существующую широкую политику «поды среды между собой» ([stage.md](../development/stage.md#публичный-вход), [ADR-055](ADR-055-k3s-runtime-from-aspire-chart.md#дополнение-2026-10-06-stage-в-namespace-test)). Исходящий доступ `mini-app` в публичный интернет (включая `api.telegram.org`) не требуется и не открывается.

### 2. Общий публичный вход через Cloudflare Tunnel (`A2-Б`, заменяет `ADR-071`)

- [ADR-071](ADR-071-public-entry-through-cloudflare-tunnel.md) переводится в статус `Superseded` и заменяется этим решением. Инвариант «снаружи хоста открыт только SSH» ([ADR-055](ADR-055-k3s-runtime-from-aspire-chart.md)) и локальное управление туннелем (`cloudflared tunnel create`) сохраняются.
- Правила `cloudflared-ingress` задаются **точными парами `hostname + path`** из values среды:
  - `<screen-hostname>` + `^/screen/` → `http://auction-service:<http-port>`;
  - `<app-hostname>` + `^/app/` → `http://mini-app-service:<http-port>` (включается флагом `app` / `enabled.mini_app`; первый маршрут Mini App — `/app/rewind/`, точка входа из `hub-bot` — кнопка `🎁 Распаковка 2026` и команда `/rewind` в [PER-952](https://linear.app/anticnvm/issue/per-952));
  - всё остальное — перекрёстные пары (`screen.*` + `/app/`, `app.*` + `/screen/`), `/health`, `/healthz`, gRPC и любые прочие пути — отвечает `http_status:404` на уровне самого `cloudflared`.
- API Mini App живёт на том же origin (`https://<app-hostname>/app/api/...`), без CORS и без общих cookies между поверхностями.
- Ответы оболочки Mini App выставляют явный `Content-Security-Policy` с разрешением официального Telegram WebApp SDK (`https://telegram.org`), запретом посторонних скриптов и без inline-секретов.
- В `infra/apphost/AppHost/Configuration/Services/CloudflaredSetup.cs` (строки 104–129) `TunnelIngress` переводится на рендер обеих пар `host + path` с выключателем `app` и расчётом `checksum/ingress` по отрендеренным правилам (чтобы изменение хоста или маршрута гарантированно перекатывало под `cloudflared`); `tools/apphost/check-chart.py` (строки 187–225) проверяет оба `Service`, запрет перекрёстных пар и `404` по умолчанию.
- На stage обязательно проверяются обе публичные поверхности через один туннель: открытие Mini App в Telegram WebView (iOS/Android/Desktop) и работа SSE экрана зала Auction без регрессии.

### 3. Server-side проверка `initData`, read-only RPC Identity и явный негативный путь (`A3-А`)

- **Транспорт browser ↔ backend:** JSON поверх same-origin HTTPS (`GET /app/api/rewind/2026`); сырая строка `initData` передаётся только в HTTP-заголовке (`Authorization: tma <initData>`), никогда в query string. Все ответы API возвращают `Cache-Control: no-store`. Логировать `initData` (целиком или фрагментами с подписью/полями пользователя) **запрещено**.
- **Проверка `initData` без сырого `HUB_BOT_TOKEN` в процессе `mini-app`:** на каждый запрос API сервер `mini-app` проверяет:
  1. криптографическую подпись `initData` для бота конкретной среды (см. п. 5 — проверка Ed25519 по публичному ключу Telegram с фиксированным `bot_id` среды либо проверка HMAC-SHA256 по **производному ключу верификации** `HMAC-SHA256("WebAppData", BOT_TOKEN)`, вычисленному вне пода `mini-app`; сырой `BOT_TOKEN` процессу `mini-app` не передаётся);
  2. окно свежести `auth_date` (TTL против replay) и **явный запрет будущей `auth_date`**;
  3. наличие корректного положительного `user.id` (`telegram_user_id`).
- **Узкий read-only RPC в `IdentityService`:** добавляется новый read-only RPC (доступный исключительно `CallerMiniApp`), принимающий подписанный `telegram_user_id` и проверяющий актуальное право `access_hub` в текущей базе Identity:
  - возвращает **ТОЛЬКО `{ granted: bool, identity_id: string }`** (`identity_id` заполнен только при `granted = true`);
  - не принимает произвольного `right` и **не возвращает `telegram_username`**;
  - строго read-only: не создаёт профиль, не пишет в `identity_outbox` и не гасит `allowed_usernames`.
- **Порядок выкладки нового вызывающего `mini-app`:** поскольку `apps/identity/cmd/identity/main.go` (строки 53–56) и `callers.go` (строки 90–155) роняют старт Identity при отсутствии токена любого объявленного вызывающего, обновление `IdentitySetup.cs` (строки 100–107) и подготовка ключа `MINI_APP_SERVICE_TOKEN` в файлах секретов `ops` (`stage.env`/`prod.env`), из которого в Identity попадает `IDENTITY_CALLER_TOKEN_MINI_APP`, выполняются **до выкладки нового образа `identity`** ([PER-975](https://linear.app/anticnvm/issue/per-975)).
- **Полный запрет `personal_by_username`:** ни RPC Identity, ни JSON-схема снимка v1, ни генератор снимка ([PER-979](https://linear.app/anticnvm/issue/per-979)) не сопоставляют данные по Telegram-нику. Ник в Telegram не уникален, может смениться или перейти другому человеку — сопоставление по нику могло бы раскрыть чужую историю посещений и обойти отметку «Я не был» ([ADR-088](ADR-088-meetup-attendance.md)). Новые участники `member` (например, из непогашенных `allowed_usernames`), вошедшие в бот уже после заморозки снимка, получают `{ community, personal: null }` и экран ожидания «Подводим твои персональные итоги» с автопроверкой и кнопкой «Проверить сейчас», а не общую историю; личные данные появляются у них только после штатной автопривязки по [ADR-088](ADR-088-meetup-attendance.md) и пересборки снимка.

#### Явный негативный путь авторизации (fail-closed)

| Условие запроса | HTTP-статус | Ответ API и поведение UI | Побочные эффекты |
|---|---|---|---|
| Запрос статической оболочки `/app/rewind/` | `200` | Только пустой каркас HTML/CSS/JS без единой цифры снимка | Нет |
| Отсутствует `initData`, битый формат, неверная подпись, истёкший TTL или `auth_date` в будущем | `401 Unauthorized` | Пустое тело ошибки без данных снимка; экран «Открой через бот сообщества» | Identity не вызывается |
| Валидный `initData`, но Identity вернул `granted = false` (неизвестный `telegram_user_id`, гость `guest`, профиль без круга, пониженный или заблокированный участник) | `403 Forbidden` | Единый отказ без оракула причины; **не отдаются ни личный, ни общий снимок**; экран «Доступ только для участников сообщества» | Профиль в Identity **не создаётся**, `allowed_usernames` не гасятся |
| Таймаут, сетевая ошибка или `UNAVAILABLE` / любой сбой Identity | `503 Service Unavailable` | Fail-closed без кэша и без данных снимка; экран временной недоступности с кнопкой «Повторить» | Нет |
| Валидный `initData` и Identity вернул `granted = true` + `identity_id` | `200 OK` | JSON `{ schema_version, year, generated_at, community, personal }` **только одного** `identity_id` (`personal: null`, если ключа нет в снимке) | Нет обращений к Meetups/Auction |

### 4. Замороженный снимок года — внешний файловый `Secret` без SOPS (`A4`)

- **Формат (оболочечный JSON-конверт v1):** версионированный JSON (`schema_version: 1`) со структурой верхнего уровня `{ schema_version: 1, year, generated_at, community, personal_by_identity_id }`. Ключа `personal_by_username` в схеме нет. Для walking skeleton ([PER-976](https://linear.app/anticnvm/issue/per-976)) достаточно этого оболочечного JSON-конверта v1 с минимальной синтетической фикстурой; конкретный продуктовый состав полей внутри `community` и `personal` утверждается отдельно в [PER-951](https://linear.app/anticnvm/issue/per-951).
- **Хранение на `prod`:** отдельный JSON-файл на хосте с правами `0600` под пользователем `ops` рядом с `~/.config/solguficky/prod.env` — без SOPS до его введения в [PER-675](https://linear.app/anticnvm/issue/per-675), и без попадания в Git-репозиторий кода, Docker-образ, Helm values, историю релизов Helm, `hostPath` или NATS KV.
- **Выкладка и обновление в `deploy.sh`:**
  - скрипт выкладки проверяет валидность JSON-схемы и размер файла **`< 1 MiB`** (лимит etcd/Secret);
  - создаёт или обновляет отдельный Kubernetes `Secret` вне Helm values и вне истории релизов Helm;
  - `Secret` монтируется `readOnly: true` исключительно в под `mini-app` по пути `REWIND_SNAPSHOT_PATH`;
  - ревизия / SHA-256 хэш содержимого снимка передаётся в аннотацию `podTemplate` пода `mini-app`, гарантируя рестарт пода при каждом обновлении снимка;
  - **стирание по запросу субъекта ([RFC-009](../rfcs/RFC-009-identity-access-data-retention.md)):** из JSON-файла на хосте удаляется запись `personal_by_identity_id[identity_id]`, `deploy.sh` перезаписывает внешний Kubernetes `Secret` на месте и перекатывает под по новой ревизии/хэшу; поскольку `Secret` живёт вне истории релизов Helm, откат чарта не способен вернуть прежнюю копию снимка со стёртыми данными.
- **Хранение на `stage` и локально:** используется исключительно синтетическая фикстура без персональных данных.

### 5. Фронтенд-стек и локальный экспорт карточки без сырого `HUB_BOT_TOKEN` (`A5-А1` + Вариант А)

- **Стек клиента:** чистый TypeScript (компилируется текущим `tsc`, проверяется `biome` и `vitest` в `apps/hub-bot` без нового бандлера и без React/Preact/Vue/Vite), нативные CSS-анимации / Web Animations API, `requestAnimationFrame` для счётчиков, `Telegram.WebApp.HapticFeedback` и `<canvas>` 2D для рендера итоговой карточки `9:16` с локальными шрифтами `.woff2`.
- **Локальный экспорт карточки `9:16`:**
  - на итоговом кадре пользователь видит **предпросмотр** сгенерированной на `<canvas>` карточки и сохраняет/делится ею локально (Web Share API / сохранение изображения; фактическое поведение на iOS, Android и Desktop проверяется на stage, с учётом того что нативный `Telegram.WebApp.downloadFile` требует HTTPS URL);
  - на уровне политики безопасности и минимизации данных ([RFC-009](../rfcs/RFC-009-identity-access-data-retention.md)) экспортируемая карточка не раскрывает чужие имена, пересечения и чувствительные суммы; конкретный продуктовый состав её полей утверждается в [PER-951](https://linear.app/anticnvm/issue/per-951);
  - серверной отправки через `sendPhoto` и публичных URL личных картинок для `Telegram.WebApp.shareToStory` в этом решении нет.
- **Отсутствие сырого `HUB_BOT_TOKEN` в `mini-app`:** поскольку `mini-app` не вызывает Bot API, сырой `HUB_BOT_TOKEN` процессу не передаётся и egress к `api.telegram.org` не открывается. На этапе walking skeleton ([PER-976](https://linear.app/anticnvm/issue/per-976)) для проверки `initData` применяется один из двух равноценно безопасных способов без сырого токена:
  - **Ed25519 с фиксированным `bot_id` среды** (проверка поля `signature` официальным публичным ключом Telegram для продакшн-среды — нулевой секрет на стороне `mini-app`, если подтверждается на всех опорных клиентах при проверке [PER-976](https://linear.app/anticnvm/issue/per-976));
  - либо **производный ключ верификации HMAC** (`HMAC-SHA256("WebAppData", BOT_TOKEN)`), вычисляемый на хосте в `deploy.sh` из `HUB_BOT_TOKEN` и передаваемый в `Secret` пода `mini-app` (односторонняя деривация: компрометация ключа не раскрывает `BOT_TOKEN` и не даёт доступа к Bot API).

## Обоснование

- **Отдельный workload `mini-app` из общего образа (`A1-А`)** сохраняет изоляцию blast radius (компрометация публичного HTTP не даёт доступа к 28 RPC `CallerHubBot`, к `BOT_TOKEN` и к long polling бота хаба) и использует уже проверенный механизм `SHARED_IMAGES` без затрат на новый `Containerfile` и CI-контур `image-*.yml`.
- **Точные пары `host + path` (`A2-Б`)** исключают перекрёстные маршруты между экраном зала и Mini App на самом рубеже `cloudflared`, обеспечивают полную изоляцию origin (cookies, CSP, хранилище браузера) и масштабируются на будущие публичные поверхности кластера.
- **Узкий read-only RPC Identity (`A3-А`) без `personal_by_username`** — единственный способ одновременно защититься от неявной регистрации посторонних (`ResolveIdentity`), проверять отзыв права и блокировку в реальном времени (fail-closed) и исключить уязвимость подмены истории при смене или переиспользовании Telegram-ника.
- **Внешний файловый `Secret` без SOPS (`A4`)** соответствует текущему устройству секретов хоста (`stage.md`), не вводит преждевременной зависимости от SOPS ([PER-675](https://linear.app/anticnvm/issue/per-675)), удерживает ПДн прода вне Git/GHCR/истории релизов Helm и делает стирание по RFC-009 необратимым даже при откате чарта.
- **Чистый TypeScript + локальный `<canvas>` без сырого `HUB_BOT_TOKEN` (`A5-А1` + Вариант А)** убирает секрет бота и сетевой egress к Telegram из публично достижимого пода, не вводит новую фронтенд-инфраструктуру ради одного сезонного сценария и не выставляет личные картинки по публичным URL.

## Последствия

### Что становится проще

- Публичный вход кластера становится общим и масштабируемым без открытия входящих портов хоста и без переписывания `cloudflared` под каждую новую поверхность.
- Публичный под `mini-app` имеет минимальный радиус поражения: нет сырого `HUB_BOT_TOKEN`, нет egress к Telegram, нет доступа к Meetups/Auction/NATS/PostgreSQL, а в Identity открыт ровно один read-only RPC.
- Снимок 2026 обновляется и очищается по RFC-009 за минуту через `deploy.sh` без пересборки Docker-образа и без следов в Git или истории релизов Helm.
- Клиент Mini App собирается и проверяется существующим тулингом `apps/hub-bot` (`tsc`, `biome`, `vitest`).

### Что становится сложнее

- В чарте появляется четвёртый workload из образа `hub-bot` (`mini-app`, `SWITCHED`, `+128 Mi` лимита памяти), что требует контроля запаса в квоте `stage` `1424 Mi` и доведения задачи сужения базовой `NetworkPolicy` ([PER-380](https://linear.app/anticnvm/issue/per-380)).
- В `IdentityService` появляется новый read-only RPC и новый вызывающий `mini-app`; из-за строгой проверки всех вызывающих на старте Identity (`main.go`, `callers.go`) `IDENTITY_CALLER_TOKEN_MINI_APP` необходимо разложить в `ops` **до выкладки нового образа `identity`**.
- `CloudflaredSetup.cs` и `check-chart.py` усложняются параметрами хостов среды, переключателем `app` и проверкой обеих пар `host + path` с `checksum` по отрендеренным правилам.
- В `solguficky-ops/stage/deploy.sh` появляется логика валидации JSON-снимка (`< 1 MiB`), управления внешним `Secret` вне Helm и деривации ключа проверки `initData` (если используется производный HMAC-ключ).
- Новые участники `member`, вошедшие в бот после заморозки снимка, до пересборки снимка видят при `personal: null` экран ожидания «Подводим твои персональные итоги» с обратным отсчётом до автопроверки (30 с, при `503`/сети до 60 с), кнопкой «Проверить сейчас» и остановкой опроса на `401`/`403`, а не общую историю и не мгновенный матч по нику. Участник `0/0` с персональной записью (`personal !== null`, `edge_case = zero_activity`) по-прежнему сразу видит общую историю из 12 слайдов и карточку «Наш год».
- Локальное сохранение / Share из Telegram WebView на iOS и Android требует живой проверки на stage (включая ограничения `downloadFile` без HTTPS URL).

## Предсказание и пересмотр

Ожидается, что `mini-app` уложится в лимит `128 Mi` в квоте `stage` `1424 Mi`, сквозная проверка на stage подтвердит работу WebView и SSE через единый `cloudflared`, а чистый TS + `<canvas>` покроет Rewind 2026 без нового фронтенд-бандлера.

Решение пересматривается, если:

- **Mini App вырастет в постоянное многоэкранное приложение со сложными формами и мутациями** — выделяется отдельный сервис `apps/mini-app/` со своим образом и при необходимости выбирается компонентный фронтенд-фреймворк;
- **локальное сохранение / Share карточки из `<canvas>` окажется нерабочим на iOS или Android Telegram WebView на проверке stage** — добавляется отдельный ограниченный механизм экспорта (например, явный opt-in эфемерный HTTPS URL или отдельная команда бота без передачи сырого токена в `mini-app`);
- **в средах появится SOPS и Flux ([PER-675](https://linear.app/anticnvm/issue/per-675), [PER-383](https://linear.app/anticnvm/issue/per-383))** — внешний файловый снимок и секреты переводятся на единую модель управления секретами;
- **появится потребность в динамическом live-чтении данных в Mini App** — модель «замороженный снимок на файле» остаётся специфичной для Rewind, а новые сценарии получают свои read-only контракты к доменным сервисам.

## Дополнение (2026-12-31)

По итогам продуктового брейншторма и утверждения спецификации Rewind 2026 ([PER-951](https://linear.app/anticnvm/issue/per-951), [docs/product/future/rewind-2026.md](../product/future/rewind-2026.md)) уточняются три границы этого решения:

1. **«Напарник по сходкам» и опциональный inline `avatar_data_url` (`К-1`):**
   - Внутри личной сторис (в разделе `personal.companions` снимка JSON v1) допускается показ до `2–3` напарников по сходкам при пороге **`>= 2` общих сходок** (детерминированная сортировка при ничьей).
   - Показывается только человеческое `display_name` (строго без `@username`) и опциональный inline `avatar_data_url` (`data:image/(webp|jpeg|png);base64,...`, совместимый с CSP `img-src 'self' data:`, с жёстким лимитом **`<= 16 KiB`** на один аватар при сохранении общего лимита файла снимка **`< 1 MiB`**) и детерминированным fallback на инициалы (`initials`).
   - На экспортируемой карточке `9:16` напарники, чужие имена и ники по-прежнему **строго запрещены** (п. 5 исходного решения остаётся без ослаблений).
   - Пересборка снимка различает два случая: (1) стирание субъекта по [RFC-009](../rfcs/RFC-009-identity-access-data-retention.md) удаляет всю запись `personal_by_identity_id[identity_id]` и упоминания человека в `companions` других участников; (2) отзыв «Я не был» по [ADR-088](ADR-088-meetup-attendance.md) пересчитывает посещения, условные воспоминания, типаж и `companions` без этой одной сходки, сохраняя остальные сходки и блок аукциона. В обоих случаях внешний `Secret` перезаписывается, и под `mini-app` перекатывается по `rewind_snapshot_revision`.
2. **Опциональные статические изображения лотов (`К-3`):**
   - Для карточек лотов в снимке JSON v1 допускается опциональное поле `image_asset` — локальный путь вида `/app/rewind/assets/...`, совместимый с текущим CSP `img-src 'self' data:` без внешних URL и без inline base64 лотов в снимке. Сами файлы ассетов добавляются в статику образа на финальной сборке, только если фото лотов останутся в монтажной ([PER-977](https://linear.app/anticnvm/issue/per-977)).
3. **Предпросмотр чужих сборок — только локально (`К-5`):**
   - Админский предпросмотр чужих личных записей снимка на `prod` отклонён: `IdentityService.CheckHubAccess` и production `mini-app` не получают режима подмены `identity_id`. Проверка распределения кадров и краевых случаев выполняется локально — через CLI-матрицу генератора ([PER-979](https://linear.app/anticnvm/issue/per-979)) и локальный переключатель профилей на синтетической фикстуре ([PER-981](https://linear.app/anticnvm/issue/per-981)).

## Связанные документы

- Продуктовая спецификация и схема JSON v1: [product/future/rewind-2026.md](../product/future/rewind-2026.md)
- Бриф сервиса: [services/mini-app.md](../services/mini-app.md), [services/hub-bot.md](../services/hub-bot.md), [services/identity.md](../services/identity.md)
- Заменяемый ADR: [ADR-071](ADR-071-public-entry-through-cloudflare-tunnel.md) (`Superseded`)
- Связанные ADR и RFC: [ADR-030](ADR-030-telegram-bot.md), [ADR-040](ADR-040-auction-screen-sse.md), [ADR-055](ADR-055-k3s-runtime-from-aspire-chart.md), [ADR-056](ADR-056-service-calls-per-caller-token-and-closed-network.md), [ADR-088](ADR-088-meetup-attendance.md), [RFC-009](../rfcs/RFC-009-identity-access-data-retention.md)
- Среда и инфраструктура: [development/stage.md](../development/stage.md), [architecture/integration.md](../architecture/integration.md)
- Задачи: [PER-894](https://linear.app/anticnvm/issue/per-894), [PER-950](https://linear.app/anticnvm/issue/per-950), [PER-951](https://linear.app/anticnvm/issue/per-951), [PER-952](https://linear.app/anticnvm/issue/per-952), [PER-974](https://linear.app/anticnvm/issue/per-974), [PER-975](https://linear.app/anticnvm/issue/per-975), [PER-976](https://linear.app/anticnvm/issue/per-976), [PER-977](https://linear.app/anticnvm/issue/per-977) (визуал и монтажная — открыты), [PER-978](https://linear.app/anticnvm/issue/per-978), [PER-979](https://linear.app/anticnvm/issue/per-979), [PER-980](https://linear.app/anticnvm/issue/per-980), [PER-981](https://linear.app/anticnvm/issue/per-981), [PER-380](https://linear.app/anticnvm/issue/per-380), [PER-675](https://linear.app/anticnvm/issue/per-675)
- Первоисточник Telegram Mini Apps: [Validating data received via the Mini App](https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app)
