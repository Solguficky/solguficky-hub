# ADR-089: Единый формат хранения форматируемых текстов `{ text, entities }` с поддержкой `custom_emoji`

> **Дата:** 2026-12-20  
> **Статус:** Accepted

## Контекст

На живой приёмке сходок 11 декабря ([PER-942](https://linear.app/anticnvm/issue/per-942)) и при разборе унификации редактирования текстов ([PER-956](https://linear.app/anticnvm/issue/per-956)) проявились системные ограничения временного решения [PER-902](https://linear.app/anticnvm/issue/per-902) (вариант A владельца от 19.11.2026) и хранения анонсов в `hub-bot`:

- в текущем коде (`apps/hub-bot/src/surfaces/hub/presentation/description-markup.ts`) описание сходки хранится в `Meetups` строкой Telegram HTML в поле `description` без отдельного признака формата; `hub-bot` отличает форматированное описание от старого plain-описания эвристикой `strictTokens`, а при правке вынужден отдавать сырой HTML в блоке `<pre>` и склеивать нативные сущности поверх тегов;
- `custom_emoji` в описании сходки отбрасывается (`customEmoji` по умолчанию `false` в `description-markup.ts`), а в названии сходки форматирование и `custom_emoji` не хранятся вовсе — `title` остаётся плоской строкой;
- в реестре постов анонсов `hub-bot-announcement-posts` (`apps/hub-bot/src/surfaces/hub/presentation/announcement-posts-kv.ts`, [ADR-087](ADR-087-hub-bot-meetup-announcement-in-community-chat.md)) хранятся только `chatId`, `messageId`, `meetupId`, `signature`, `keyboard` и необязательные `publishedAt` / `preview` (~50 знаков), без полного исходного текста и сущностей поста — при правке анонса человек не может скопировать текущий оформленный текст целиком.

При разборе эпика [PER-953](https://linear.app/anticnvm/issue/per-953) 20 декабря 2026 года владелец утвердил переход на единый формат хранения форматируемых текстов `{ text, entities }` во всей платформе (решения **956-1, вариант В** и **956-2, вариант Б**).

## Варианты

**Общее допущение:** форматирование и собственные эмодзи (`custom_emoji`) Telegram сохраняются между правками и показами как часть данных платформы, а не отбрасываются до плоского текста. Вариант, снимающий допущение, — **ничего не менять**: оставить HTML-строку `PER-902` в `description`, плоское `title` без `custom_emoji` и отсутствие полного исходника анонса в KV. Владелец отверг его 20.12.2026: HTML в `<pre>` ломает нативное редактирование в Telegram copy-paste'ом, эвристика `strictTokens` путает буквальные теги в plain-тексте с разметкой, `custom_emoji` в названиях и описаниях теряются, а правка анонса идёт вслепую без исходника.

Внутри допущения выбирались две связанные развилки:

| Развилка | Варианты | Выбор владельца (20.12.2026) |
|---|---|---|
| **956-1:** формат хранения форматируемых текстов (Meetups и KV анонсов `hub-bot`) | **А:** продолжать хранить HTML-строки (расширив `<tg-emoji>` и HTML-исходник в KV); **Б:** `{ text, entities }` только для описания сходки и KV анонсов, название сходки оставить плоской строкой; **В:** единый формат `{ text, entities }` для названия и описания сходки в Meetups и полного исходника анонса в KV `hub-bot` | **Вариант В** |
| **956-2:** `custom_emoji` в названии и описании сходки и деградация в plain-местах | **А:** запретить `custom_emoji` в названии/описании сходки; **Б:** разрешить `custom_emoji` в названии и описании сходки через `{ text, entities }`, а в inline-кнопках и plain-потребителях деградировать к базовому plain text / обычному Unicode-эмодзи | **Вариант Б** |

## Решение

1. **Единый формат `{ text, entities }`.** Все форматируемые тексты платформы — название и описание сходки в Meetups и полный исходник поста анонса в KV `hub-bot-announcement-posts` — хранятся парой «чистый текст `text` + список Telegram-сущностей `entities`». Сам `text` остаётся обычной строкой без HTML-тегов и экранирования; в позициях `custom_emoji` в `text` лежит стандартный fallback Unicode-эмодзи, который присылает Telegram.
2. **Закрытый словарь сущностей и исключение структурированных PII.** Платформа хранит только форматирующие сущности Telegram Bot API (11 видов): `bold`, `italic`, `underline`, `strikethrough`, `spoiler`, `code`, `pre` (с необязательным `language`), `blockquote`, `expandable_blockquote`, `text_link` (с обязательным `url`) и `custom_emoji` (с обязательным `custom_emoji_id`). Автоопределяемые сущности (`mention`, `hashtag`, `cashtag`, `bot_command`, `url`, `email`, `phone_number`) и сущность `text_mention` (которая несёт структурированный объект Telegram `User`) в хранилище не входят. Строки `title`, `description` и `url` в `text_link` остаются свободным текстом администратора, который Meetups не разбирает (как и `calendar_link` в [services/meetups.md](../services/meetups.md)).
3. **Координаты UTF-16 и строгая валидация на границе.** Поля `offset` и `length` каждой сущности измеряются в единицах UTF-16 (`UTF-16 code units`) в полном соответствии со спецификацией Telegram Bot API, строками JavaScript и `System.String` в .NET. Граница Meetups отклоняет с `INVALID_ARGUMENT` любую сущность с неизвестным или пустым (`UNSPECIFIED`) типом, `offset < 0`, `length <= 0`, `offset + length > text.Length`, границей, разрезающей суррогатную пару UTF-16, символом NUL (`\u0000`) в строковых атрибутах (`url`, `custom_emoji_id`, `language` — PostgreSQL `JSONB` его не принимает), отсутствующим обязательным атрибутом (`url` у `text_link`, `custom_emoji_id` у `custom_emoji`) либо лишним атрибутом у чужого типа. Частичное перекрытие диапазонов сущностей допустимо, как в Telegram Bot API `entities`.
4. **Plain-fallback без разбора `entities`.** Inline-кнопки Telegram (где API не поддерживает entities), уведомления Notifications (`MeetupCard`), логи и любые потребители, которым не нужна разметка, читают напрямую `title` и `description` как plain text (включая базовый Unicode-эмодзи на месте `custom_emoji`), игнорируя `entities`.
5. **Аддитивное расширение контракта `meetups.v1` и хранилища Meetups.**
   - В `contracts/proto/meetups/v1/meetups.proto` вводятся перечисление `TextEntityKind` и сообщение `TextEntity` (`kind`, `offset`, `length`, `url`, `custom_emoji_id`, `language`).
   - В `ChangeMeetupAttributesRequest` (поля 9 и 10), `MeetupSnapshot` (поля 16 и 17) и `MeetupState` в `meetups_events.proto` (поля 16 и 17) аддитивно добавляются `repeated TextEntity title_entities` и `repeated TextEntity description_entities`; в `MeetupSummary` (поле 7) — `repeated TextEntity title_entities`.
   - В таблице `meetups` PostgreSQL добавляются колонки `title_entities JSONB NOT NULL DEFAULT '[]'::jsonb` и `description_entities JSONB NOT NULL DEFAULT '[]'::jsonb` с `CHECK (jsonb_typeof(...) = 'array')`; новые записи неизменяемого журнала `meetup_events` несут `title_entities` и `description_entities` в JSONB-снимке `payload`.
6. **Обратная совместимость без деструктивной миграции.**
   - Существующие строки `meetups` получают пустые массивы `[]` по умолчанию; старые строки неизменяемого журнала `meetup_events` без ключей `title_entities` / `description_entities` читаются как пустые списки `[]`.
   - Существующие описания сходки, записанные HTML-разметкой по `PER-902`, имеют `description_entities = []` и остаются валидными строками в Meetups; их обратная совместимость при показе и пересохранении на `{ text, entities }` обеспечивается на стороне `hub-bot` ([PER-956](https://linear.app/anticnvm/issue/per-956)).
   - Старые записи KV `hub-bot-announcement-posts` без полного исходника `{ text, entities }` продолжают читаться без сбоя с фолбэком в `hub-bot` ([PER-956](https://linear.app/anticnvm/issue/per-956)).
   - Выкладка идёт в два независимых релиза: сначала контракт и Meetups ([PER-964](https://linear.app/anticnvm/issue/per-964)), затем перевод экранов и KV `hub-bot` ([PER-956](https://linear.app/anticnvm/issue/per-956)). После начала записи `entities` из `hub-bot` откат одного лишь `Meetups` на версию до `012_meetup_text_entities.sql` небезопасен (старый код не обновляет `*_entities` при правке текста и мог бы оставить смещения вне длины строки); при необходимости отката сначала откатывается `hub-bot` и очищаются `*_entities` у отредактированных строк.

## Обоснование

- **Нативное редактирование в Telegram без HTML-исходника.** Формат `{ text, entities }` позволяет боту присылать текущий текст чистым отформатированным сообщением (через `entities` без `parse_mode`), которое пользователь копирует и правит нативными инструментами Telegram с сохранением всех стилей и `custom_emoji` — без `<pre>`, сырых тегов и хрупкого парсера `strictTokens`.
- **Единообразие вместо двух разных форматов.** Хранить один и тот же вид текста (название, описание, анонс) в разных представлениях (plain, HTML, `{ text, entities }`) заставляло бы `hub-bot` поддерживать несколько несовместимых рендереров и редакторов.
- **Plain text остаётся чистым.** Поля `title` и `description` снова содержат обычный текст без `&lt;` и `<b>`, поэтому inline-кнопки, Notifications и любые будущие plain-потребители работают без HTML-разбора и без риска показать пользователю сырые теги.
- **Контроль целостности у владельца данных.** Проверка границ UTF-16, суррогатных пар и закрытого словаря `TextEntityKind` в Meetups не пропускает битые смещения в PostgreSQL и в шину событий и не допускает попадания PII (`text_mention`) в атрибуты сходки.
- **Аддитивность и нулевой простой.** Добавление `repeated TextEntity` и колонок `JSONB NOT NULL DEFAULT '[]'::jsonb` полностью совместимо по `buf breaking` и не требует переписывать ни существующие строки `meetups`, ни неизменяемый журнал `meetup_events`.

## Последствия

### Что становится проще

- Пользователь правит описание сходки, название и анонс нативным форматированием Telegram, включая `custom_emoji`, без ручного HTML.
- Inline-кнопки, Notifications и любые plain-потребители читают `title` и `description` напрямую, получая автоматический fallback на обычный текст и базовый Unicode-эмодзи.
- Валидация границ и словаря сущностей выполняется в одном месте (граница Meetups) и покрывает и состояние, и события журнала.

### Что становится сложнее

- В `meetups.v1` появляются два новых типа (`TextEntityKind`, `TextEntity`) и дополнительные repeated-поля в `ChangeMeetupAttributesRequest`, `MeetupSnapshot`, `MeetupSummary` и `MeetupState`.
- В таблице `meetups` появляются две JSONB-колонки (`title_entities`, `description_entities`), а `Meetup.targetReached` (безопасный повтор `ChangeMeetupAttributes`) обязан сравнивать и списки сущностей.
- На переходный период `hub-bot` ([PER-956](https://linear.app/anticnvm/issue/per-956)) обязан сохранять fallback-чтение для старых HTML-описаний `PER-902` (где `description_entities = []`, но `description` содержит HTML-теги) и старых записей KV анонсов без исходника.
- При редактировании сходки старым клиентом, не знающим новых полей (до выкладки `PER-956`), `ChangeMeetupAttributes` с пустыми `title_entities`/`description_entities` заменяет целевое состояние на plain text (это безопасно при выкладке `PER-964` до `PER-956`, пока сущностей в базе нет).

## Предсказание и пересмотр

Ожидаем, что после выкладки [PER-964](https://linear.app/anticnvm/issue/per-964) и [PER-956](https://linear.app/anticnvm/issue/per-956) все новые и отредактированные названия, описания и анонсы хранятся и редактируются через `{ text, entities }` без ошибок Bot API и без потери `custom_emoji`, а старые сходки с HTML-описаниями `PER-902` постепенно переходят на новый формат при правках.

Пересматриваем, если:

- **Telegram Bot API добавит новый вид форматирующей сущности**, нужный организаторам (например, `date_time`), — словарь `TextEntityKind` расширяется аддитивно новым значением enum без ломающих изменений;
- **потребуется отдавать форматирование в `Notifications` или на веб-страницы** — из `{ text, entities }` строится детерминированный рендерер в целевой формат (Telegram entities / HTML) без смены хранилища;
- **старые HTML-описания `PER-902` начнут мешать поддержке** (например, понадобится убрать эвристику HTML-fallback в `hub-bot`) — выполняется разовая миграция оставшихся HTML-строк в `{ text, entities }` и снятие legacy-ветки;
- **объём `entities` на одно поле окажется заметной нагрузкой** — вводятся явные лимиты числа сущностей на границе `Meetups`.

## Связанные документы

- RFC: нет (решение принято владельцем в плане эпика [PER-953](https://linear.app/anticnvm/issue/per-953) 20.12.2026)
- Standards: [standards/contracts/protobuf.md](../standards/contracts/protobuf.md), [standards/languages/fsharp.md](../standards/languages/fsharp.md)
- Другие ADR: [ADR-024](ADR-024-meetups-state-storage-with-domain-event-log.md) — хранение состояния и неизменяемый журнал Meetups; [ADR-031](ADR-031-meetups-domain-vocabulary-and-event-form.md) — тотальные атрибуты `ChangeMeetupAttributes` и снимок в событиях; [ADR-034](ADR-034-telegram-bot-rich-presentation.md) — представление сообщений бота; [ADR-087](ADR-087-hub-bot-meetup-announcement-in-community-chat.md) — реестр постов анонсов `hub-bot-announcement-posts`
- Сервисы и контракты: [services/meetups.md](../services/meetups.md), [services/hub-bot.md](../services/hub-bot.md), [architecture/integration.md](../architecture/integration.md)
- Задачи: [PER-902](https://linear.app/anticnvm/issue/per-902), [PER-942](https://linear.app/anticnvm/issue/per-942), [PER-953](https://linear.app/anticnvm/issue/per-953), [PER-964](https://linear.app/anticnvm/issue/per-964), [PER-956](https://linear.app/anticnvm/issue/per-956)
