# Архитектурный обзор

> **Статус:** Canonical для общего состояния Current / MVP / Future. Фактическое поведение подтверждается кодом и конфигурацией; принятые решения — ADR.

## Как читать статусы

Временной слой и зрелость решения — разные характеристики.

| Слой | Значение |
|---|---|
| **Current** | Фактически существует в репозитории |
| **MVP** | Требуется для первой живой сходки через бота |
| **Future** | Возможное направление после MVP без текущего обязательства реализации |

| Зрелость | Значение |
|---|---|
| **Accepted** | Направление принято; нетривиальное техническое решение закрепляется ADR |
| **Proposed** | Есть предпочтительный вариант, но решение ещё проектируется или утверждается |
| **Open** | Варианты исследуются |
| **Superseded** | Решение больше не определяет целевую архитектуру |

Например, у Hub Bot устройство и стек приняты в [ADR-030](../decisions/ADR-030-telegram-bot.md), имя уточнено [ADR-044](../decisions/ADR-044-two-telegram-bots-and-shared-auction-screens.md#уточнение-2026-10-03-полное-переименование-бота-хаба), а четырнадцать пользовательских операций бот → Meetups идут синхронным gRPC ([integration.md](integration.md)). Scala/Pekko-аукцион относится к Future: стек и хранилище приняты в [ADR-045](../decisions/ADR-045-auction-scala-pekko-persistence-jdbc.md), доменная модель торгов принята в [RFC-011](../rfcs/RFC-011-auction-trading-domain-model.md), а словарь и форма события зафиксированы [ADR](../decisions/ADR-047-auction-trading-domain-vocabulary-and-event-form.md); схемы `auction/v1` описаны ([integration.md](integration.md)), реализации ещё нет.

## Источники правды

При расхождении источников:

1. код, конфигурация, тесты и миграции определяют фактическое состояние;
2. действующие ADR с учётом замен определяют принятую архитектуру;
3. профильные документы `product/`, `architecture/` и `services/` определяют границы и открытые вопросы;
4. архив используется только как историческое свидетельство.

Linear является источником правды для порядка работ, milestones, задач и прогресса. Отдельного Git-roadmap нет.

## Current

В Auction внутренний ход передачи невыкупленного лота хранит отдельный расчётный агрегат ([решение](../decisions/ADR-081-auction-lot-settlement-aggregate.md), PER-694). Он подтверждает закрытие прежнего счёта перед предложением следующему участнику; пользовательская граница остаётся продолжениями PER-805–808.

Продуктовое ядро сходок реализовано у Meetups. У Notifications его нет: в репозитории лежит скелет сервиса — силос Orleans со своей базой и миграциями, без подписок, реплики и публикации. Meetups держит доменное ядро среза и отвечает на пятнадцать операций контракта своими срезами: одиннадцать команд записи, три продуктовых запроса чтения со смотрящим и служебное перечисление состояний. Identity разрешает Telegram-личность во внутренний идентификатор. Hub Bot обрабатывает `/start`, создаёт или повторно разрешает профиль через Identity и отвечает приветствием. Репозиторий содержит контракты, инфраструктурный задел и инструменты.

| Компонент | Фактическое состояние | Отношение к MVP |
|---|---|---|
| Hub Bot | Long polling, Identity на каждом продуктовом действии, форма создания и публикации, список видимых сходок и карточка с deep link `m_<токен>` — `m_` и 22 символа base64url; карточка по умолчанию использует Rich Messages, плоский рендерер включается тоглом процесса; канал доставки уведомлений о новой сходке из шины с журналом попыток в JetStream KV | Единственный вход пользователя |
| Meetups | gRPC-сервис на F#: доменное ядро обеих осей состояния и коллекции материалов, пятнадцать операций контракта своими срезами, запись состояния и события одной транзакцией с отклонением конфликта по версии, чтение со смотрящим через единый reader с фильтром видимости ADR-022, health, каркас лога границы и миграции состояния и журнала событий с отметкой публикации | Владелец данных о сходках |
| Identity | gRPC-сервер: `ResolveIdentity` и обратное `ResolveTelegramUserId` поверх PostgreSQL, health, структурные логи и миграции профиля, круга, наборов и прав | Telegram identity, круг сообщества, наборы и права |
| Notifications | Силос Orleans, своя база, миграции при старте, грин на сходку, реплика Identity и Meetups, outbox адресных фактов с маршрутом по кругу и публикацией в отдельные subject `.hub` и `.auction` | Подписки, реплика чужих фактов, адресные уведомления и доставка через каналы |
| Mini App | Отсутствует | Вне MVP, см. [service brief](../services/mini-app.md) |
| `contracts/proto` | Identity `ResolveIdentity`, шесть команд администратора и обратное разрешение `ResolveTelegramUserId` с Go- и TypeScript-кодогенерацией, словарь исходящих событий доступа `identity.v1.IdentityEvent`, пятнадцать gRPC-операций среза Meetups и словарь их исходящих событий `meetups.v1.MeetupEvent`, десять операций command plane Notifications и словарь публикуемых уведомлений `notifications.v1.Notification`, три команды участника и два запроса чтения торгов `auction.v1.AuctionService` и словари публичных фактов лота `auction.v1.LotEvent` и аукциона `auction.v1.AuctionEvent`; обе схемы `notifications/v1` потребляет контрактный проект Notifications, схемы `auction/v1` — сборка Auction с серверными стабами, модуль целиком собирает и генерирует на Go и TypeScript джоба `contracts` | Current |
| `nats-tester` | Python CLI; в реестре 64 subjects: два маршрута Notifications, четырнадцать поводов Meetups, десять Identity, тридцать семь Auction и один Achievements; гейт выводит имена доменных subjects из схем и сверяет конверт событий трёх доменов фактов | Current tooling |
| Aspire AppHost | Граф узлов и профили-данные; состав подтверждённого живым прогоном ведёт [руководство по локальной разработке](../development/local-development.md), непроверенной остаётся тестовая среда Telegram | Current, partially verified |

Наличие принятого решения не означает наличия кода, а наличие кода не означает production readiness. В частности, не подтверждены живым прогоном ни тестовая среда Telegram, ни end-to-end через живого Telegram-бота до отрисовки ответа, ни production deployment.

## MVP

| Область | Зрелость | Направление |
|---|---|---|
| Hub Bot | Устройство и стек Accepted: [ADR-030](../decisions/ADR-030-telegram-bot.md); форма сообщений Accepted: [ADR-034](../decisions/ADR-034-telegram-bot-rich-presentation.md); журнал доставки Accepted: [ADR-052](../decisions/ADR-052-telegram-bot-delivery-journal-in-jetstream-kv.md); бот поддержки Accepted, не реализован: [ADR-068](../decisions/ADR-068-support-bot-with-operator-topics.md); шёпот в чате сообщества Accepted, не реализован: [ADR-078](../decisions/ADR-078-hub-bot-whispers-in-community-chat.md); анонс сходки в чате сообщества Accepted, не реализован: [ADR-087](../decisions/ADR-087-hub-bot-meetup-announcement-in-community-chat.md) | TypeScript + grammY, long polling, состояние экрана в самом сообщении; карточка по умолчанию `sendRichMessage`, плоский текст за тоглом процесса. Будущий общий слой аукциона, второй процесс и уточнение имени `hub-bot` определены ADR-044; третий процесс — бот поддержки с темой на человека в группе операторов. В чате сообщества бот хаба — участник без админки, отвечает шёпотом на невидимые команды и публикует один вид видимого поста — анонс сходки |
| Meetups | Граница, техническая модель, стек, внутренние application slices, словарь домена и gRPC-контракт среза Accepted: ADR-024, ADR-025, ADR-031, ADR-033, [integration.md](integration.md) | Владелец продуктовых данных сходок |
| Identity | Граница, модель доступа, retention допуска к хабу и стек Accepted: ADR-026, ADR-027, [ADR-038](../decisions/ADR-038-identity-hub-access-retention.md); статус допуска заменён, блокировка — поле профиля: [ADR-043](../decisions/ADR-043-identity-roles-and-community-circles.md); круг без ранга, наборы `admin` и `maintainer` и права с глаголом: [ADR-065](../decisions/ADR-065-circle-presets-and-verb-rights.md); первая выдача набора в срезе — только служебный endpoint: [ADR-036](../decisions/ADR-036-first-admin-via-service-endpoint.md); authentication endpoint — общий секрет в metadata gRPC: [ADR-037](../decisions/ADR-037-identity-maintainer-shared-secret.md); контракт разрешения личности Accepted, служебные операции Open | Telegram identity, круг сообщества, наборы и права |
| Notifications | Устройство, границы и стек Accepted: ADR-028, ADR-029; технический дизайн скелета зафиксирован, схема подписок Open; выпуск «Что нового» как данные среды Accepted, не реализован: [ADR-069](../decisions/ADR-069-release-notes-as-environment-data.md) | Подписки, реплика чужих фактов и публикация уведомлений в шину |
| Mini App | Вне MVP, Accepted для Rewind 2026 ([ADR-090](../decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), не реализован) | Отдельный workload `mini-app` из общего образа `apps/hub-bot`, общий `cloudflared` с парами `host + path`, узкий read-only RPC Identity, внешний файловый `Secret` снимка и чистый TS + `<canvas>` без сырого `HUB_BOT_TOKEN`; см. [service brief](../services/mini-app.md) (продуктовый состав открыт в [PER-951](https://linear.app/anticnvm/issue/per-951)) |
| Local orchestration | Accepted, partially verified | Aspire как inner loop; механизм режимов заменён профилями-данными ([ADR-021](../decisions/ADR-021-aspire-local-orchestration.md), пересмотр 2026-09-04) |
| Production hosting | Accepted, not implemented | Начальный self-hosting размещается вместе с dev/agents/test на одном Linux VPS; отдельный production VPS вводится по сигналам ADR-039. Рантайм — k3s с чартом из графа AppHost и доставкой через Flux ([ADR-055](../decisions/ADR-055-k3s-runtime-from-aspire-chart.md)) |
| Contract governance | Open, частично закрыто | Раскладка контрактов, Go, .NET, TypeScript и Scala codegen приняты; CI breaking checks и `buf lint` введены, Schema Registry остаётся открытым |

Основной архитектурный поток строится вокруг сходок.

## Future

- Передача невыкупленного лота — Accepted, не реализована ([ADR-075](../decisions/ADR-075-auction-unredeemed-lot-settlement.md)): ручная отметка администратора, предложения следующим участникам и новый счёт живут в расчётах Auction; завершённые торги не переоткрываются. Просрочка не запускает передачу автоматически. Домен реализации — [PER-694](https://linear.app/anticnvm/issue/per-694).

- Аукцион — Future-направление после MVP: новый сервис на Scala 3 + Apache Pekko Typed с полным Event Sourcing агрегатов лота и аукциона через Pekko Persistence JDBC в PostgreSQL ([ADR-045](../decisions/ADR-045-auction-scala-pekko-persistence-jdbc.md)); каталожные атрибуты лота хранятся строкой состояния вне журнала ([ADR-057](../decisions/ADR-057-auction-lot-catalog-as-state.md)), а строка журнала — JSON отдельной модели хранения, не Protobuf ([ADR-058](../decisions/ADR-058-auction-journal-row-json-storage-model.md)). Знание, извлечённое из удалённой реализации, собрано в [архиве](../archive/services/auction-domain-and-lessons.md). Реализованы ядро и entity лота — открытие торгов и приём ставки с журналом — и агрегат аукциона в той части, что рождает его у сходки и ведёт реестр лотов; машины аукциона — планирования, открытия торгов и финала — ещё нет.
- Аукцион доступен через два независимых TypeScript/grammY-процесса, `hub-bot` и `auction-bot`, из одного пакета `apps/hub-bot`: поверхность выбирает переменная процесса ([ADR-064](../decisions/ADR-064-two-bots-by-audience-circle-and-rights.md), п. 18). Общими являются аукционные юзкейсы края, каноническое тело экрана и кнопки в аукционном дереве `apps/hub-bot/src/auction-ui` а также процесс целиком — конфигурация, наблюдаемость, остановка и механика доставки уведомлений — в `apps/hub-bot/src/core` (дополнение ADR-044 от 2026-10-04, PER-542); политики входа, оболочки, тексты и токены раздельны ([ADR-044](../decisions/ADR-044-two-telegram-bots-and-shared-auction-screens.md)). `hub` сохраняет только бот хаба; профиль для одновременного запуска обоих ресурсов появится вместе со вторым приложением.
- Read-only Big Screen и страницы зрителей получают состояние через SSE внутри Auction Service ([ADR-040](../decisions/ADR-040-auction-screen-sse.md)); отдельный gateway не вводится. Страница открыта любому по ссылке, а из интернета её маршруты достижимы через исходящий Cloudflare Tunnel ([ADR-040, дополнение 2026-10-19](../decisions/ADR-040-auction-screen-sse.md#дополнение-2026-10-19-страница-доступ-состав-и-формат-экрана)); с возвратом Telegram Mini App для Rewind 2026 публичный вход перепроектирован как общий с точными парами `host + path` ([ADR-090](../decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), заменяет [ADR-071](../decisions/ADR-071-public-entry-through-cloudflare-tunnel.md)).
- Telegram Mini App для Rewind 2026 — архитектура Accepted, walking skeleton HTTP-границы, общего туннеля и синтетической фикстуры реализован ([ADR-090](../decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), [PER-950](https://linear.app/anticnvm/issue/per-950), [PER-894](https://linear.app/anticnvm/issue/per-894), [PER-976](https://linear.app/anticnvm/issue/per-976)): отдельный workload `mini-app` из образа `apps/hub-bot` с минимальным caller-токеном Identity, server-side проверкой `initData` без сырого `HUB_BOT_TOKEN`, узким read-only RPC Identity `{ granted, identity_id }`, замороженным снимком во внешнем файловом `Secret` по `identity_id` и локальным экспортом карточки 9:16 на `<canvas>`; продуктовый состав слайдов и дизайн остаются открытыми в [PER-951](https://linear.app/anticnvm/issue/per-951).
- Модули сходки — Accepted, не реализованы ([RFC-001](../rfcs/RFC-001-meetup-modules-topology.md)): связь со сходкой держит модуль и публикует факт обнаружения экземпляра, индекс «какие расширения у сходки» ведёт компонент композиции в процессе Meetups ([ADR-082](../decisions/ADR-082-module-owns-meetup-binding.md)); экраны модуля рисует его плагин в боте ([ADR-083](../decisions/ADR-083-module-plugin-in-bot.md)); простой модуль — плейлист — живёт в процессе и базе Meetups своей схемой, аукцион остаётся отдельным сервисом ([ADR-085](../decisions/ADR-085-simple-module-in-meetups-process.md)).
- Состав пришедших на сходку — Accepted, не реализован ([ADR-088](../decisions/ADR-088-meetup-attendance.md), [PER-898](https://linear.app/anticnvm/issue/per-898)): изменяемые таблицы привязанных участников, непривязанных ников и отметок «Я не был» в базе Meetups вне неизменяемого `meetup_events`, без публикации в шину; правка ведущими сходки (в том числе на `Held`), показ всем, кто видит сходку, батч-выдача ников Identity по подтверждению Meetups, автопривязка при входе в бот и стирание по [RFC-009](../rfcs/RFC-009-identity-access-data-retention.md).
- Ачивки — Future, сквозной сервис Achievements, Accepted, реализуется ([ADR-077](../decisions/ADR-077-achievements-cross-cutting-service.md), [бриф](../services/achievements.md)). Ачивка — единица кода в сервисе вместе со своим критерием. Критерий читает публичные устоявшиеся факты модулей, модули об ачивках не знают. Ручную выдачу принимает Achievements, а о новой ачивке Notifications узнаёт фактом сервиса. Стек — Elixir на OTP, актор на ачивку со своим курсором стрима ([дополнение 2026-10-26](../decisions/ADR-077-achievements-cross-cutting-service.md#дополнение-2026-10-26-стек-актор-на-ачивку-дата-начала-действия-факт-на-выдачу)); контракт описан, реестр выдач с акторами и чтения сделаны ([PER-752](https://linear.app/anticnvm/issue/per-752)), ачивок в поставке и ручной выдачи пока нет, а в чарте прода workload выключен.
- Kotlin, Go и Ruby остаются technology pool и не назначаются вымышленным сервисам заранее.

## Первый архитектурный срез

Состав среза утверждён владельцем и описан в [first-slice.md](first-slice.md): администратор создаёт и публикует сходку, солегуфик находит её и открывает карточку. Материалы сходки, уведомления и подписки в срез не входят.

Логическая зависимость:

```text
Telegram user
→ новый Hub Bot на TypeScript
→ Identity
→ Meetups
→ наблюдаемый ответ пользователю
```

Это не roadmap. Transport четырнадцати пользовательских операций бот → Meetups зафиксирован как gRPC ([integration.md](integration.md)). Срез проверяет реальные границы сервисов, authentication/authorization, persistence, failure semantics и локальную оркестрацию. Порядок исполнения ведётся в Linear.

## Сквозные ограничения

- Аукцион не входит в MVP.
- Межсервисные NATS и gRPC payload используют Protobuf; JSON в шине не является целевым форматом.
- Core NATS не даёт durable delivery без JetStream consumers и согласованной идемпотентности.
- Язык назначается существующей задаче после требований.
- Продуктовые и архитектурные решения принимает владелец; агент исследует, оппонирует и реализует утверждённый срез.

## Навигация

- [Межсервисное взаимодействие](integration.md)
- [Инфраструктурные контуры](infrastructure.md)
- [Выбор технологий](technology-selection.md)
- [Карта сервисов](../services/README.md)
- [Индекс ADR](../decisions/README.md)
- [Процесс проектирования](../development/design-process.md)
- [Локальная разработка](../development/local-development.md)
