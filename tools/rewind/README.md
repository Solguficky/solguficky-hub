# tools/rewind — генератор замороженного снимка Rewind 2026

Самостоятельная TypeScript/Node.js единица (PER-979): read-only читает PostgreSQL `meetups`, `auction` и `identity` и собирает оффлайн-снимок Rewind 2026 в каноническом JSON v1 для Mini App (`apps/hub-bot/src/mini-app/snapshot.ts`). Спецификация снимка, формулы, пороги, правила ничьих и матрица источников — в `docs/product/future/rewind-2026.md` (PER-951) и аудите К-4; генератор реализует именно их.

Запуск на прод-данных, тихая заливка прод-БД, внешний Secret и выкладка — PER-980, не эта команда.

## Команды

Сборка и запуск локально:

```sh
npm --prefix tools/rewind ci
npm --prefix tools/rewind run build
node tools/rewind/dist/cli.js --help
# или: npm --prefix tools/rewind run rewind -- --help
```

### `generate` — собрать снимок

```sh
REWIND_MEETUPS_DATABASE_URL='postgresql://ops_readonly:...@host/meetups' \
REWIND_AUCTION_DATABASE_URL='postgresql://ops_readonly:...@host/auction' \
REWIND_IDENTITY_DATABASE_URL='postgresql://ops_readonly:...@host/identity' \
node tools/rewind/dist/cli.js generate \
  --curated tools/rewind/config/curated-2026.json \
  --out snapshot.json
```

- Адреса БД также принимаются флагами `--meetups-db`, `--auction-db`, `--identity-db`.
- `--curated` обязателен: JSON-файл с разметкой 20 сходок `kind` + `tags`, `lot_creators`, `lot_image_assets`, `display_name_overrides`, `archetype_overrides`, `avatars` и не-БД фактами `curated_facts`. Пример без ПДн — [`config/curated-2026.example.json`](config/curated-2026.example.json).
- `--out` не задан — компактный JSON пишется в stdout, диагностика — в stderr.
- `--generated-at` фиксирует поле `generated_at` (ISO-8601 UTC) для воспроизводимости.
- Аватары (`К-1`): при `avatars.enabled: true` и заданном токене Telegram (`--telegram-token` или `REWIND_TELEGRAM_BOT_TOKEN`) генератор тянет фото через `getUserProfilePhotos` + `getFile` по `profiles.telegram_user_id`; без токена/сети или для имени — детерминированный fallback на `initials`. `getChat` даёт `first_name`/`last_name`; поле `username` не используется никогда (`@username` запрещён в снимке).

**Только чтение.** Каждое соединение pg открывается с `options: "-c default_transaction_read_only=on"`, повторяет `SET default_transaction_read_only = on` и работает в `BEGIN TRANSACTION READ ONLY`. Все запросы `readerQueries` — `SELECT`; `guardReadOnlyExecutor`/`assertReadOnlySql` отклоняет любой не-`SELECT` (и мутирующие ключевые слова) до отправки. `personal_by_username` и `allowed_usernames` не читаются: непогашенные белые ники не попадают в снимок до привязки и пересборки (`ADR-090`).

`generate` фильтрует `meetups` по `visibility = 'visible'`, `lifecycle = 'held'`, `schedule_start_date` в году снимка, вычитает `meetup_attendance_declines`, считает посещения строго по `meetup_attendees.identity_id IS NOT NULL`, а личные записи — только для активных участников хаба `NOT p.blocked AND 'access_hub' = ANY (identity_access_rights(p.id))`.

### `matrix` / `diagnose` — локальная диагностика (`К-5`)

```sh
node tools/rewind/dist/cli.js matrix --snapshot tools/rewind/fixtures/snapshot.synthetic.json
node tools/rewind/dist/cli.js diagnose --snapshot snapshot.json --json
```

Печатает распределение профилей `0 / 1 / 2+` по сходкам и аукциону, краевые случаи и по каждому профилю (псевдоним `P-<hash>`, без `identity_id`, имён, аватаров и сумм) список вошедших кадров/веток, их число и оценку длительности в секундах. Только локально, без прод-имперсонации.

### `backfill-sql` — тихая заливка БД `meetups` (`К-4`)

```sh
node tools/rewind/dist/cli.js backfill-sql --input backfill.json --out backfill.sql
```

Чистая команда: **не подключается ни к одной БД** (в т.ч. не импортирует pg), пишет в stdout или `--out` идемпотентный транзакционный SQL по разделу 2.5 аудита К-4. Вход:

```json
{
  "meetups": [
    {
      "meetup_id": "01940000-0000-7000-8000-000000000008",
      "version": 12,
      "kind": "Книжный клуб",
      "attendees": [
        {
          "identity_id": "0190c0de-0000-7000-8000-000000000001",
          "clear_normalized_username": "old_nick"
        },
        { "normalized_username": "new_guest" }
      ]
    }
  ]
}
```

- `version` — текущая версия сходки в БД; новая версия события `version + 1`.
- `attendees`: `identity_id` (привязанный) или `normalized_username` (непривязанный ник `^[a-z0-9_]{1,32}$`); `clear_normalized_username` (или `normalized_username` рядом с `identity_id`) удаляет старый дубль непривязанного ника.
- SQL состоит из двух раздельно выполняемых транзакций: `-- === БД meetups ===` (посещения с пропуском `lifecycle = 'cancelled'` и `meetup_attendance_declines`, очистка дубля `normalized_username`, `INSERT ... ON CONFLICT DO NOTHING`; `UPDATE meetups SET kind = ..., version = version + 1 WHERE ... kind IS DISTINCT FROM ... AND lifecycle <> 'cancelled'`; `INSERT INTO meetup_events` с `event_type = 'meetup_changed'`, полным каноническим `MeetupSnapshot` payload и `dispatched_at = now()`, поэтому outbox не отправит событие в NATS и уведомлений не будет) и `-- === БД notifications ===` (`UPDATE meetup_replica SET kind = ..., version = <new_version>, applied_at = now() WHERE meetup_id = ... AND version < <new_version>`).

## Каноническая схема JSON v1 и валидатор

- Ровно 5 разрешённых ключей верхнего уровня: `schema_version: 1`, `year: 2026`, `generated_at`, `community`, `personal_by_identity_id`; неизвестные отвергаются. Для совместимости с `snapshot.ts` отсутствие `year`/`generated_at` читается как `2026`/`""`, но генератор пишет все 5 и валидный ISO-8601 UTC.
- Размер файла строго `< 1 MiB` (`< 1 048 576` байт UTF-8).
- Ключи `personal_by_identity_id` и `personal_by_username` рекурсивно запрещены внутри `community` и каждой личной записи (включая вложенные объекты и массивы).
- `avatar_data_url`: `null` или `^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$`, не более `16 384` байт UTF-8 на аватар; при приближении снимка к бюджету (`avatars.max_total_snapshot_bytes`, по умолчанию `1 000 000`) аватары детерминированно вытесняются в `null` (сначала самые тяжёлые), после чего снимок проверяется повторно.
- `image_asset`: `null` или безопасный путь `^/app/rewind/assets/(?:[a-z0-9][a-z0-9._-]*/)*[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|svg)$` (без `..`, скрытых сегментов и внешних URL).

## Правила сборки, которые закреплены тестами

- `community.meetups`: 20 видимых `held` сходок, `active_months_count`, `by_month` 1..12, два `peak_months` (`count DESC, month ASC`), `by_kind` в каноническом порядке 8 категорий, `uncategorized_count`, календарь; «Безмолвный пациент» (`2026-04-05`) остаётся в календаре и статистике `book_club`, но заголовок нейтральный «Книжный клуб #1» и строка исключена из текстов и типажей.
- Личные метрики: `attended_count`; `peak_month` при `>= 2` (`count DESC, month ASC`); `favorite_kinds` без `kind = ""`; `unique_people_met` по привязанным `identity_id` и уникальным `normalized_username`; `consecutive_months_streak` только при `>= 3`, иначе `null`; `full_kinds` только для `kind` с `>= 2` сходками в году; `companions` — `>= 2` общих сходок среди привязанных, сортировка `shared_meetups DESC, display_name ASC, identity_id ASC`, до 3; `memories` строго по датам/типам (`oprichnik_2026_08_15`, `halloween_2026_10_31`, `jazz_visits_count` 0/1/2, `dnd_2026_02_28`, `murino_2026_03_01`, `cottage_2026_07_18`).
- Аукцион: ставки `lot_bid WHERE NOT removed` включая `source = 'Floor'` и `Manual`/`Proxy`; счета `auction_invoice WHERE status <> 'Unredeemed'`; розыгрыш и итоги прогнозов — из JSONB `event_journal`/`snapshot` (`raffle|<auction_id>`, `results|<auction_id>`); креатор — из `lot_creators` конфига с тремя метриками (`lots_count`, `sold_revenue_rub` по итоговым ценам проданных работ, `bids_count`); «только неудачные прогнозы» даёт `personal.auction = null`; рекорды «Свыня», «Костяной инженер», «Обличия Гуфена» не попадают в `featured_lots`.
- Краевые случаи: `zero_activity`, `one_meetup`, `auction_only`, `active`; тёплые fallback-типажи (`fallback_start_2027`, `fallback_first_meetup`, `fallback_auction_*`) и детерминированные ничьи роли/прилагательного; `archetype_overrides` по `identity_id`; `share_card_defaults` без личных сумм, чужих имён и нулей `0 сходок`.

## Тесты и гейт

```sh
npm --prefix tools/rewind run typecheck
npm --prefix tools/rewind run lint
npm --prefix tools/rewind test
```

Синтетическая фикстура [`fixtures/snapshot.synthetic.json`](fixtures/snapshot.synthetic.json) покрывает все ветки: `0/0`, `1/0`, только аукцион, только неудачные прогнозы, креатор, полный ветеран с напарниками, ничьими и аватаром. Обновить её после изменения синтетического среза: `UPDATE_REWIND_FIXTURE=1 npm --prefix tools/rewind test -- test/fixtures.test.ts`, затем `npm --prefix tools/rewind run format`.

Рецепты `rewind-typecheck`, `rewind-lint`, `rewind-test` входят в `just verify` и джобу CI `rewind`; `tools/verify/select-recipes.sh` выбирает их по пути `tools/rewind/**`.
