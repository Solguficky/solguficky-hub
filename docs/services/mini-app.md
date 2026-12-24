# Telegram Mini App

> **Слой:** Future (вне MVP сходок). **Зрелость:** архитектура Accepted для первого сценария — Rewind 2026 ([ADR-090](../decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), [PER-950](https://linear.app/anticnvm/issue/per-950), [PER-894](https://linear.app/anticnvm/issue/per-894)); walking skeleton HTTP-границы, общего туннеля и синтетической фикстуры поднят ([PER-976](https://linear.app/anticnvm/issue/per-976)), продуктовый состав слайдов и дизайн остаются открытыми в [PER-951](https://linear.app/anticnvm/issue/per-951). **Стек:** чистый TypeScript + CSS / Web Animations API + `<canvas>` 2D (без React/Vue/Vite), HTTP-граница в отдельном workload `mini-app` из общего образа `apps/hub-bot`.

Mini App по-прежнему **не входит в MVP сходок** (решение 15 августа 2026 года для MVP сохраняется). В декабре 2026 года Mini App возвращён для первого сценария, который не помещается в интерфейс бота — итогов года **Rewind 2026** (утверждённый нейминг входа для [PER-952](https://linear.app/anticnvm/issue/per-952): кнопка и сезонный блок `🎁 Распаковка 2026`, команда `/rewind`, маршрут `/app/rewind/`), только для текущих участников сообщества (`access_hub`) и без текстового fallback. Вход в Mini App включается необязательным полным адресом `BOT_REWIND_URL` бота хаба (`https://<app-hostname>/app/rewind/`); пустое значение выключает и блок, и кнопку, и команду в списке, а `/rewind` отвечает безопасной подсказкой ([PER-952](https://linear.app/anticnvm/issue/per-952)).

## Принятая архитектура ([ADR-090](../decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md))

- **Размещение и процесс:** отдельный workload `mini-app` из общего образа `apps/hub-bot` (`SHARED_IMAGES`, `SWITCHED`, отдельный `CMD` без long polling, grammY и NATS), с HTTP-пробами и минимальным caller-токеном `mini-app` ([ADR-056](../decisions/ADR-056-service-calls-per-caller-token-and-closed-network.md)). В `hub-bot` входящий HTTP-порт не добавляется ([ADR-030](../decisions/ADR-030-telegram-bot.md)).
- **Публичный вход:** общий `cloudflared` (заменяет [ADR-071](../decisions/ADR-071-public-entry-through-cloudflare-tunnel.md)) маршрутизирует точные пары `host + path` (`<app-hostname>` + `^/app/` → `mini-app`, `<screen-hostname>` + `^/screen/` → `auction`; перекрёстные пары, `/health` и всё остальное → `404`). Снаружи хоста по-прежнему открыт только SSH.
- **Browser / backend transport:** JSON поверх same-origin HTTPS (`GET /app/api/rewind/2026`), без CORS и без общих cookies с экраном зала; сырой `initData` передаётся только в заголовке `Authorization: tma <initData>` (никогда в query string и никогда в логах), ответы API идут с `Cache-Control: no-store`; оболочка задаёт явный CSP с разрешением Telegram WebApp SDK.
- **Авторизация и негативный путь (fail-closed):** на каждый запрос API сервер проверяет подпись `initData` (через Ed25519 с фиксированным `bot_id` среды либо производный ключ HMAC `HMAC-SHA256("WebAppData", BOT_TOKEN)` — **без сырого `HUB_BOT_TOKEN` в процессе `mini-app` и без egress к `api.telegram.org`**), TTL и запрет будущей `auth_date`, затем вызывает узкий read-only RPC Identity (`telegram_user_id` → `{ granted, identity_id }` по праву `access_hub`, без создания профиля и без `username`).
  - Статическая оболочка `/app/rewind/` не содержит ни одной цифры снимка.
  - Отсутствует/поддельный/просроченный/будущий `initData` → `401 Unauthorized`.
  - Неизвестный, гость, пониженный или заблокированный → `403 Forbidden` (единый отказ без оракула; ни личный, ни общий снимок не отдаются; профиль в Identity не создаётся).
  - Недоступность Identity → `503 Service Unavailable` (без кэша).
- **Данные, доступные браузеру (оболочечный JSON-конверт v1):** только `{ schema_version: 1, year, generated_at, community, personal }` одного авторизованного `identity_id` (`personal: null` для участника без записей в снимке или вошедшего после заморозки; сопоставления `personal_by_username` нет). На горячем пути Mini App не ходит в Meetups и Auction. Для walking skeleton ([PER-976](https://linear.app/anticnvm/issue/per-976)) достаточно оболочечного JSON-конверта v1 (`schema_version: 1`, `community`, `personal_by_identity_id`).
- **Хранение снимка:** JSON v1 (`< 1 MiB`) на проде лежит отдельным файлом `0600` у `ops` рядом с `prod.env` и попадает в под через отдельный Kubernetes `Secret` вне Helm values и истории релизов (без SOPS до [PER-675](https://linear.app/anticnvm/issue/per-675)), с аннотацией ревизии/хэша для гарантированного рестарта при обновлении и стирании по [RFC-009](../rfcs/RFC-009-identity-access-data-retention.md). На `stage` и локально используется только синтетическая фикстура без ПДн.
- **Фронтенд и экспорт:** чистый TypeScript + CSS/WAAPI + `<canvas>` 9:16 с предпросмотром, соблюдением минимизации данных ([RFC-009](../rfcs/RFC-009-identity-access-data-retention.md), без чужих имён, пересечений и чувствительных сумм) и локальным сохранением / Share без `sendPhoto` и без публичных URL личных картинок.

## Walking skeleton (PER-976)

HTTP-границу держит отдельный процесс `node dist/src/mini-app/main.js` того же образа `apps/hub-bot` (ADR-090, A1-А): без long polling, grammY и NATS. В чарте это workload `mini-app` (включается `enabled.mini_app: true`), локально — профиль `mini-app`.

- **Маршруты:** статика `/app/rewind/` (HTML, `app.js`, `style.css`, без данных снимка), `GET /app/api/rewind/2026` и внутренний `GET /health` (наружу через `cloudflared` не пробрасывается: правила ведут только `^/app/` и `^/screen/`). Сырой `initData` читается только из `Authorization: tma <initData>`, query string не используется.
- **Проверка `initData`:** производный ключ верификации `HMAC-SHA256("WebAppData", BOT_TOKEN)` передаётся в `REWIND_INIT_DATA_KEY` 64 hex-символами; сырого `HUB_BOT_TOKEN` и egress к `api.telegram.org` в процессе нет. Проверяется подпись, `auth_date` не старше 3600 секунд (`PER-976`) и не в будущем, положительный `user.id`; при отказе Identity не вызывается. Все ответы — `Cache-Control: no-store`, CSP `default-src 'none'; script-src 'self' https://telegram.org; style-src 'self'; connect-src 'self'; img-src 'self' data:; font-src 'self'; base-uri 'none'; form-action 'none'`, без CORS и без общих cookies. `initData` и токены в логи не попадают.
- **Данные и отказы:** валидный `initData` и `CheckHubAccess(granted = true)` отдают `200` с `{ schema_version, year, generated_at, community, personal }` только своего `identity_id`; участник без записи в снимке получает `personal: null`. Нет/битый/поддельный/просроченный/будущий `initData` — `401`; гость, профиль без круга, заблокированный и неизвестный — `403` без данных снимка; любой сбой Identity — `503`; все отказы без данных снимка.
- **Снимок:** путь приходит в `REWIND_SNAPSHOT_PATH`; JSON v1 `{ schema_version: 1, year, generated_at, community, personal_by_identity_id }`, строго без сопоставления по нику, размер `< 1 MiB`. В чарте файл приходит из внешнего Secret `mini-app-rewind-snapshot` (ключ `snapshot.json`), смонтированного read-only в `/etc/mini-app/rewind`; `REWIND_SNAPSHOT_REVISION` и аннотация pod template `rewind.solguficky/snapshot-revision` берутся из `config.mini_app.rewind_snapshot_revision` и перекатывают под при обновлении или стирании. В репозитории лежит только синтетическая фикстура `apps/hub-bot/fixtures/rewind/snapshot.synthetic.json` (для локального запуска и stage).
- **Tunnel:** правила `cloudflared` — точные пары `hostname + path` из `config.cloudflared.screen_hostname` + `^/screen/` → `http://auction-service:8080` и, только при `enabled.mini_app: true`, `config.cloudflared.app_hostname` + `^/app/` → `http://mini-app-service:8080`; перекрёстные пары, `/health`, `/healthz`, gRPC и остальное отвечают `404`. Выключение `app` оставляет экран зала и его SSE нетронутыми, `checksum/ingress` считается по отрендеренному ConfigMap правил.
- **Память:** лимит пода `mini-app` — `128 Mi` (`10m`/`32Mi` запросы, `200m`/`128Mi` лимиты по умолчанию); проверка запаса в квоте `stage` `1424 Mi` и сужение базовой pod-to-pod `NetworkPolicy` — предпосылки `solguficky-ops`, описанные в [stage.md](../development/stage.md#mini-app-rewind-2026).

## Обязательные технические состояния клиента

1. `loading` — оболочка загружена, идёт запрос `/app/api/rewind/2026`;
2. `ready` — показ данных снимка;
3. `empty_personal` (`personal = null`) — показ общего блока без личной записи в снимке;
4. `invalid_context` (`401`) — открыто вне Telegram либо невалидный/просроченный `initData`;
5. `access_denied` (`403`) — нет права `access_hub` (единый нейтральный экран);
6. `unavailable` (`503` / сеть) — временная недоступность с кнопкой «Повторить».

Операций с elevated permissions и мутаций доменных данных в Mini App для Rewind 2026 нет.

## Открытые вопросы

- **Продуктовый состав и дизайн Rewind 2026 ([PER-951](https://linear.app/anticnvm/issue/per-951), [PER-977](https://linear.app/anticnvm/issue/per-977)):** состав слайдов, категории, формулы метрик, типажи, конкретный перечень полей итоговой карточки 9:16 и визуальный стиль вынесены на отдельный продуктовый брейншторм владельца; для walking skeleton ([PER-976](https://linear.app/anticnvm/issue/per-976)) достаточно оболочечного JSON-конверта v1.
- Выбор между Ed25519 + `bot_id` и производным HMAC-ключом для проверки `initData` подтверждается на опорных клиентах (iOS, Android, Desktop) при проверке walking skeleton на stage ([PER-976](https://linear.app/anticnvm/issue/per-976)).
- Поведение локального сохранения / Share карточки из `<canvas>` на iOS и Android Telegram WebView (с учётом ограничения `Telegram.WebApp.downloadFile` на HTTPS URL) проверяется на stage ([PER-978](https://linear.app/anticnvm/issue/per-978), [PER-974](https://linear.app/anticnvm/issue/per-974)).
- Фактический запас лимита `128 Mi` для пода `mini-app` в квоте `stage` `1424 Mi` и сужение базовой pod-to-pod `NetworkPolicy` ([PER-380](https://linear.app/anticnvm/issue/per-380)) проверяются на stage ([PER-976](https://linear.app/anticnvm/issue/per-976)); предпосылки ops — [stage.md](../development/stage.md#mini-app-rewind-2026).

## Связанные материалы

- [ADR-090: архитектура Mini App и общий публичный вход](../decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md)
- [Дизайн-заготовка Mini App](../design/mini-app/README.md)
- [Telegram Mini Apps](https://core.telegram.org/bots/webapps)
