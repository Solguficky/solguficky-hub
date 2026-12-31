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
  --curated .work/rewind/curated-2026.json \
  --out .work/rewind/snapshot.json
```

- Приватные файлы (`curated-2026.json`, `snapshot.json`, `backfill.json`, `backfill.sql`) держите в `.work/rewind/`: каталог `.work/` погашен в `.gitignore` и не попадает в Git. Шаблон конфига — [`config/curated-2026.example.json`](config/curated-2026.example.json), скопируйте его в `.work/rewind/curated-2026.json` и заполните своими данными.
- Адреса БД также принимаются флагами `--meetups-db`, `--auction-db`, `--identity-db`.
- `--curated` обязателен: JSON-файл с разметкой 20 сходок `kind` + `tags`, `lot_creators`, `lot_image_assets`, `display_name_overrides`, `archetype_overrides`, `avatars` и не-БД фактами `curated_facts`.
- `--out` не задан — компактный JSON пишется в stdout без завершающего перевода строки, диагностика — в stderr; файлы пишутся с правами `0600`.
- `--generated-at` фиксирует поле `generated_at` (непустой ISO-8601 UTC) для воспроизводимости.
- Роль соединения по умолчанию — `ops_readonly`; сразу после `BEGIN TRANSACTION READ ONLY` выполняется `SELECT current_user AS role` и при несовпадении бросается `ReadOnlyViolationError`. Для локальных прогонов роль меняется `--expected-db-role <role>`, а проверка роли отключается явным `--allow-non-readonly-role`.
- Аватары (`К-1`): при `avatars.enabled: true` и заданном токене Telegram (`--telegram-token` или `REWIND_TELEGRAM_BOT_TOKEN`) генератор тянет фото через `getUserProfilePhotos` + `getFile` по `profiles.telegram_user_id`; без токена/сети или для имени — детерминированный fallback на `initials`. `getChat` даёт `first_name`/`last_name`; поле `username` не используется никогда (`@username` запрещён в снимке).

**Только чтение.** Каждое соединение pg открывается с `options: "-c default_transaction_read_only=on"`, повторяет `SET default_transaction_read_only = on`, работает в `BEGIN TRANSACTION READ ONLY` и проверяет `current_user` (по умолчанию `ops_readonly`). Все запросы `readerQueries` — `SELECT`; `guardReadOnlyExecutor`/`assertReadOnlySql` отклоняет любой не-`SELECT` (и мутирующие ключевые слова) до отправки. `personal_by_username` и `allowed_usernames` не читаются: непогашенные белые ники не попадают в снимок до привязки и пересборки (`ADR-090`).

`generate` фильтрует `meetups` по `visibility = 'visible'`, `lifecycle = 'held'`, `schedule_start_date` в году снимка, вычитает `meetup_attendance_declines`, считает посещения строго по `meetup_attendees.identity_id IS NOT NULL`, а личные записи — только для активных участников хаба `NOT p.blocked AND 'access_hub' = ANY (identity_access_rights(p.id))`.

### `matrix` / `diagnose` — локальная диагностика (`К-5`)

```sh
node tools/rewind/dist/cli.js matrix --snapshot tools/rewind/fixtures/snapshot.synthetic.json
node tools/rewind/dist/cli.js diagnose --snapshot .work/rewind/snapshot.json --json
```

Печатает распределение профилей `0 / 1 / 2+` по сходкам и аукциону, краевые случаи и по каждому профилю (псевдоним `P-<hash>`, без `identity_id`, имён, аватаров и сумм) основной портрет и все подходящие альтернативы `portrait_candidates`, список вошедших кадров/веток, их число и оценку длительности в секундах. Только локально, без прод-имперсонации.

### `backfill-sql` — тихая заливка БД `meetups` (`К-4`)

```sh
node tools/rewind/dist/cli.js backfill-sql \
  --input .work/rewind/backfill.json \
  --out .work/rewind/backfill.sql \
  --performed-by 0190c0de-0000-7000-8000-0000000000aa
```

Чистая команда: **не подключается ни к одной БД** (в т.ч. не импортирует pg), пишет в stdout или `--out` (с правами `0600`) идемпотентный транзакционный SQL по разделу 2.5 аудита К-4. Вход:

```json
{
  "performed_by": "0190c0de-0000-7000-8000-0000000000aa",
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
- `performed_by` — UUID администратора-исполнителя для `meetup_events.performed_by`; обязателен, если хотя бы у одной сходки задан `kind`; CLI-флаг `--performed-by` имеет приоритет над полем JSON.
- `attendees`: `identity_id` (привязанный) или `normalized_username` (непривязанный ник `^[a-z0-9_]{1,32}$`); `clear_normalized_username` (или `normalized_username` рядом с `identity_id`) удаляет старый дубль непривязанного ника. Дубликаты `identity_id`/`normalized_username`, повторная очистка и пересечение очищаемого ника с непривязанным в одной сходке отклоняются.
- В начале транзакции `meetups` берутся блокировки в порядке `AttendanceStore`: shared advisory-lock субъектов, `FOR SHARE` сходок, advisory-lock ников и advisory-lock пар `(сходка, человек)`.
- SQL состоит из двух раздельно выполняемых транзакций: `-- === БД meetups ===` (блокировки, посещения с пропуском `lifecycle = 'cancelled'` и `meetup_attendance_declines`, очистка дубля `normalized_username`, `INSERT ... ON CONFLICT DO NOTHING`; `UPDATE meetups SET kind = ..., version = version + 1 WHERE ... kind IS DISTINCT FROM ... AND lifecycle <> 'cancelled'`; `INSERT INTO meetup_events` с `event_type = 'meetup_changed'`, полным каноническим `MeetupSnapshot` payload, `performed_by` администратора и `dispatched_at = now()`, с `RETURNING meetup_id, version, payload->>'kind' AS kind`) и `-- === БД notifications ===` (`UPDATE meetup_replica SET kind = ..., version = <new_version>, applied_at = now() WHERE meetup_id = ... AND version = <old_version> AND lifecycle <> 'cancelled' AND kind IS DISTINCT FROM <kind>`; выполнять только для `meetup_id`, вернувшихся из `RETURNING` шага `meetups`).

## Каноническая схема JSON v1 и валидатор

- Ровно 5 разрешённых ключей верхнего уровня: `schema_version: 1`, `year: 2026`, `generated_at`, `community`, `personal_by_identity_id`; неизвестные отвергаются. `generated_at` обязателен и должен быть непустой валидной строкой ISO-8601 UTC; генератор проверяет это до сборки. Валидатор также требует обязательные вложенные секции `community`/`personal` и неотрицательные целые счётчики по схеме потребителя PER-981.
- Размер файла строго `< 1 MiB` (`< 1 048 576` байт UTF-8).
- Ключи `personal_by_identity_id` и `personal_by_username` рекурсивно запрещены внутри `community` и каждой личной записи (включая вложенные объекты и массивы).
- `avatar_data_url`: `null` или `^data:image/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$`, не более `16 384` байт UTF-8 на аватар; при приближении снимка к бюджету (`avatars.max_total_snapshot_bytes`, по умолчанию `1 000 000`) аватары детерминированно вытесняются в `null` (сначала самые тяжёлые), после чего снимок проверяется повторно.
- `image_asset`: `null` или безопасный путь `^/app/rewind/assets/(?:[a-z0-9][a-z0-9._-]*/)*[a-z0-9][a-z0-9._-]*\.(webp|png|jpe?g|svg)$` (без `..`, скрытых сегментов и внешних URL).

## Правила сборки, которые закреплены тестами

- `community.meetups`: 20 видимых `held` сходок, `active_months_count`, `by_month` 1..12, два `peak_months` (`count DESC, month ASC`), `by_kind` в каноническом порядке 8 категорий, `uncategorized_count`, календарь; «Безмолвный пациент» (`2026-04-05`) остаётся в календаре и статистике `book_club`, но заголовок нейтральный «Книжный клуб #1» и строка исключена из текстов и портретов.
- `community.chat`: счётчики `beglov`, `ya_ne_pridu`, `i_bez_nas`, `top_drop` (`9`, обязательная пометка «не число обзоров») и `do_in_advance` (`13`, обязательная непустая пометка «Последнее — 25 декабря»); `do_in_advance_note` остаётся для совместимости; `conditional_stories.halloween.food_story` исключён и пишется пустой строкой.
- Название выпуска — «Солегуфики: Распаковка 2026».
- Личные метрики: `attended_count`; `peak_month` при `>= 2` (`count DESC, month ASC`); `favorite_kinds` без `kind = ""`; `unique_people_met` по привязанным `identity_id` и уникальным `normalized_username`; `consecutive_months_streak` только при `>= 3`, иначе `null`; `full_kinds` только для `kind` с `>= 2` сходками в году; `companions` — только с максимальным числом общих сходок (`>= 2`, до 3, сортировка `shared_meetups DESC, display_name ASC, identity_id ASC`); `memories` строго по датам/типам (`oprichnik_2026_08_15`, `halloween_2026_10_31`, `jazz_visits_count` 0/1/2, `dnd_2026_02_28`, `murino_2026_03_01`, `cottage_2026_07_18`).
- Аукцион: ставки `lot_bid WHERE NOT removed` включая `source = 'Floor'` и `Manual`/`Proxy`; счета `auction_invoice WHERE status <> 'Unredeemed'` (только лоты аукциона; `lots_sold` — число лотов с действующим счётом, без fallback на `lot.sold`; цены креатора и покупки — по счетам); розыгрыш и итоги прогнозов — из JSONB `event_journal`/`snapshot` (`raffle|<auction_id>`, `results|<auction_id>`); креатор — из `lot_creators` конфига с тремя метриками (`lots_count`, `sold_revenue_rub`, `bids_count`); участник с невыигравшим билетом сохраняет `personal.auction`, «только неудачные прогнозы» без билета дают `personal.auction = null`; «Пророк аукциона» — только при `predictions.is_prophet === true`; рекорды «Свыня», «Костяной инженер», «Обличия Гуфена» не попадают в `featured_lots`; `fallbackInitials` даёт две детерминированные кириллические буквы по SHA-256 `identity_id`.
- Портреты (PER-982): каталог 40 образов `01–40` с условиями, визуалом (`hat`, `props`, `palette`, `tag`) и репликами Гуфена; порядок примерки `01–09, 10, 21, 17–20, 22–24, 11–16, 25–38, 39–40`; `personal.portrait_candidates` (все подходящие, опционален в схеме v1) и совместимый `personal.archetype = portrait_candidates[0] ?? null`; `attended_count === 1` даёт портреты встречи № `25–38` (плюс аукционные № `10–16`); «Свой человек» (`39`) с пяти встреч, «Добрый знакомый» (`40`) — для 2–4 встреч без другого портрета; № `15` «Герой номинации» — `predictions.is_prophet === true` (личная номинация «Пророк Аукциона»; вне-БД номинации при необходимости назначаются через `archetype_overrides` в `PER-980`); `archetype_overrides` с опциональным визуалом всегда на позиции 0 (дефолты `hat=""`, `props=[]`, `palette=accent_slug`, `tag=""`); при `0/0`, `personal = null` и «только билет розыгрыша» список пуст и `archetype = null`; `share_card_defaults` без личных сумм, чужих имён и нулей `0 сходок`.

## Тесты и гейт

```sh
npm --prefix tools/rewind run typecheck
npm --prefix tools/rewind run lint
npm --prefix tools/rewind test
```

Синтетическая фикстура [`fixtures/snapshot.synthetic.json`](fixtures/snapshot.synthetic.json) покрывает все ветки: `0/0`, `1/0`, только аукцион, только неудачные прогнозы, креатор, полный ветеран с напарниками, ничьими и аватаром; подслучай «0 сходок + только билет розыгрыша» профилем фикстуры не представлен и проверяется unit-тестами `test/compute.test.ts`, `test/archetype.test.ts` и `test/matrix.test.ts`. Файл пишется без завершающего перевода строки. Обновить её после изменения синтетического среза: `UPDATE_REWIND_FIXTURE=1 npm --prefix tools/rewind test -- test/fixtures.test.ts`, затем `npm --prefix tools/rewind run format` (форматтер не должен добавлять trailing LF).

Рецепты `rewind-typecheck`, `rewind-lint`, `rewind-test` входят в `just verify` и джобу CI `rewind`; `tools/verify/select-recipes.sh` выбирает их по пути `tools/rewind/**`.
