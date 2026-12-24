# Контракты Solguficky Hub

`contracts/proto/` — единственный источник Protobuf wire-схем для NATS и gRPC. Generated code создаётся сборкой потребляющего сервиса и не является источником правды.

## Фактическая структура

```text
contracts/proto/
├── buf.yaml
├── achievements/
│   └── v1/
│       ├── achievements.proto
│       ├── achievements_events.proto
│       └── achievements_service.proto
├── auction/
│   └── v1/
│       ├── auction.proto
│       ├── auction_events.proto
│       └── auction_service.proto
├── identity/
│   └── v1/
│       ├── access.proto
│       ├── identity_events.proto
│       └── identity_service.proto
├── meetups/
│   └── v1/
│       ├── meetups.proto
│       ├── meetups_events.proto
│       └── meetups_service.proto
└── notifications/
    └── v1/
        ├── notifications.proto
        └── notifications_service.proto
```

Схемы раскладываются по домену-владельцу и major-версии: `<domain>/v<major>/`. Protobuf package повторяет путь: `achievements.v1`, `auction.v1`, `identity.v1`, `meetups.v1`, `notifications.v1`. Транспорт каталогом не является — то, что операция идёт по gRPC, а не по NATS, записано в [integration catalog](../docs/architecture/integration.md), а не в раскладке.

Корень buf-модуля — сам `contracts/proto/`, поэтому импорты между схемами считаются от него. Как потребитель указывает этот корень — в [стандарте Protobuf](../docs/standards/contracts/protobuf.md).

Схемы прежнего аукциона удалены и контрактом не являются; `auction/v1` написан заново по словарю [ADR-047](../docs/decisions/ADR-047-auction-trading-domain-vocabulary-and-event-form.md): публичные факты журналов лота и аукциона, команды участника и чтение состояния торгов. Первый NATS-контракт — `notifications/v1/notifications.proto`: адресный факт уведомления, который Notifications публикует каналам. Второй — `meetups/v1/meetups_events.proto`: исходящие факты журнала сходок. Третий — `identity/v1/identity_events.proto`: исходящие факты о доступе человека. `achievements/v1` описывает чтения ботов, ручную выдачу и факт выдачи ачивки; сервер его ещё не обслуживает, и сегодня схему читают только `contracts-build`, `contracts-codegen` и `tools/nats-tester`. Контракт Telegram Bot ещё не спроектирован.

Файл домена делится по признаку «сервис, значения или исходящие факты», а не по транспорту: `meetups/v1/meetups.proto` и `identity/v1/access.proto` несут только типы значений, `*_service.proto` — сам сервис и его запросы, а `*_events.proto` — то, что домен публикует наружу. Последние вынесены по той же причине, по которой вынесены значения: потребителю событий не нужен ни `MeetupsService` с его запросами, ни `IdentityService` с его операциями. Импорт через границу домена целится в файл значений: так `notifications/v1/notifications.proto` берёт расписание, жизненный цикл и видимость сходки, не зная `MeetupsService`. Внутри домена работает то же правило: `identity/v1/identity_events.proto` берёт `Circle`, `Preset` и `AccessRight` из файла значений своего домена.

Потребителя это не освобождает от импортированного файла — фильтр `paths` отбирает, что генерируется, а не что резолвится, и срез из одного каталога `contracts/proto/notifications` даёт код с импортом на несгенерированный `meetups/v1/meetups_pb`. Но расширяется такой фильтр одним файлом значений, а не чужим сервисом с десятком его запросов и клиентской заглушкой.

`notifications/v1` используют Notifications.Contracts при сборке C#-сервиса и пакет Hub Bot при генерации TypeScript для обеих поверхностей; `tools/nats-tester` генерирует Python-классы для проверки сообщений. При этом каждый генератор сужает вход своим списком файлов или `paths`, поэтому схемы, не импортированные конкретным сервисом, проверяет отдельная компиляция всего модуля — `just contracts-build` и одноимённая джоба CI. Генерацию на всех языках потребителей держит `just contracts-codegen`: Go и TypeScript — шаблоном `contracts/buf.gen.codegen.yaml` в игнорируемый `tmp/`, Scala — сборкой Auction. Так схема `auction/v1`, которую сегодня читает только Scala, проверяется и Go-, и TypeScript-генератором, а `gen/` Identity и бота чужого кода не получают.

## Владение

- `.proto` задаёт сообщение и номера полей.
- [Integration catalog](../docs/architecture/integration.md) задаёт NATS subject, producer и consumers.
- Каждый сервис хранит только configuration кодогенерации и использует сгенерированные типы. У Go и TypeScript это `buf.gen.yaml`, у .NET — элементы `Protobuf` и `ProtoRoot` в контрактном `.csproj`.
- `tools/nats-tester` генерирует Python-типы из тех же схем.

## Изменение

Норматив совместимости — в [Protobuf standard](../docs/standards/contracts/protobuf.md). Пошаговый workflow — в skill `proj-change-contract`.

Минимальный порядок:

1. изменить схему без переиспользования field numbers;
2. найти всех producers и consumers по имени сообщения и subject;
3. обновить их в одном изменении;
4. пересобрать затронутые сервисы;
5. обновить `nats-tester` и integration catalog;
6. отдельно зафиксировать версионирование любого breaking change.

## Текущее управление схемами

Git остаётся источником схем. ADR-014 описывает текущий Protobuf-in-Git подход. Проверка совместимости в CI введена — `just contracts-check` и джоба `contracts` ([Protobuf standard](../docs/standards/contracts/protobuf.md)). Schema Registry остаётся открытым архитектурным вопросом: его необходимость и роль не решены.

## Ссылки

- [Protobuf language guide](https://protobuf.dev/programming-guides/proto3/)
- [Integration catalog](../docs/architecture/integration.md)
- [ADR index](../docs/decisions/README.md)

## Порядок материалов Meetups

`MeetupsService.ReorderMaterials` принимает полный список `material_ids` и версию показанного снимка `expected_version`. Чтения и событие `MaterialsReordered` передают результат порядком repeated-поля `materials`, без отдельного поля позиции. Новый повод — `events.meetups.materials_reordered`; подробные отказы и права описаны в integration catalog.

## Состав организаторов Meetups

Состав организаторов сходки ([ADR-076](../docs/decisions/ADR-076-meetup-organizers.md), [PER-744](https://linear.app/anticnvm/issue/per-744)) — аддитивное расширение `meetups.v1`: поле `organizers` (номер 15) в `MeetupSnapshot` и `MeetupState`, значение `MEETUP_RELATION_ORGANIZER`, команды `AppointMeetupOrganizer`, `DismissMeetupOrganizer` и `LeaveMeetupOrganizers`, повода `meetup_organizer_appointed` и `meetup_organizer_dismissed` (номера 20 и 21 в `oneof occasion`) и узкий вопрос Identity к Meetups `ConfirmMeetupContact` с пустым ответом. `ResolveOrganizerUsernameRequest` в `identity.v1` получил для него поле `meetup_id` (номер 3, аддитивно, [PER-747](https://linear.app/anticnvm/issue/per-747)); Identity теперь генерирует и клиента `meetups.v1`. Отказы и вызывающие — в integration catalog.

## Состав пришедших на сходку Meetups

Состав пришедших на сходку ([ADR-088](../docs/decisions/ADR-088-meetup-attendance.md), [PER-959](https://linear.app/anticnvm/issue/per-959)) — аддитивное расширение `meetups.v1`: чтение `GetMeetupAttendees`, команды правки `AddMeetupAttendee` и `RemoveMeetupAttendee`, самообслуживание `DeclineOwnAttendance`, `ReturnOwnAttendance`, `ClaimPendingAttendance`, `AcknowledgeClaimedAttendance`, а для Identity — служебный батч `ConfirmMeetupAttendees` с подтверждённым подмножеством `identity_ids` (без нового события в `MeetupEvent`, без публикации в шину и без gRPC-метода стирания). Тип ответа чтения и команд правки — `MeetupAttendees` (`identity_ids`, `normalized_usernames`, `viewer_state`); отказы, права и вызывающие — в [integration catalog](../docs/architecture/integration.md#meetups-grpc).

Чтения Identity для того же состава ([PER-961](https://linear.app/anticnvm/issue/per-961)) — аддитивное расширение `identity.v1` на два метода: `SearchCommunityMembers` (подстрока ника среди незаблокированных участников круга `member`, а с `exact = true` — точный разбор введённого ника на привязанную или непривязанную запись с раздельными отказами `UsernameUnresolved`, `IdentityNotMember`, `IdentityBlocked`) и `ResolveMeetupAttendeeUsernames` (батч текущих ников привязанных пришедших по подтверждению Meetups `ConfirmMeetupAttendees`). Права `organize_meetups | manage_meetups` и `access_hub`, отказы и вызывающие — в [integration catalog](../docs/architecture/integration.md#identity-grpc).

## Read-only проверка `access_hub` для Mini App

Проверка входа в Mini App Rewind 2026 ([ADR-090](../docs/decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), п. 3; [PER-975](https://linear.app/anticnvm/issue/per-975)) — аддитивное расширение `identity.v1`: метод `CheckHubAccess` с запросом `telegram_user_id` и ответом `{ granted, identity_id }`, без `username` и без `personal_by_username`. Вызывающий один — `mini-app`; метод строго read-only, гость, профиль без круга, заблокированный и неизвестный Telegram id получают `granted = false` с пустым `identity_id`. Условия, коды и порядок выкладки токена — в [integration catalog](../docs/architecture/integration.md#identity-grpc).

## Форматируемые тексты Meetups (`{ text, entities }`)

Хранение форматируемых названия и описания сходки ([ADR-089](../docs/decisions/ADR-089-telegram-formatted-text-entities.md), [PER-964](https://linear.app/anticnvm/issue/per-964)) — аддитивное расширение `meetups.v1`: в `meetups.proto` добавлены `TextEntityKind` (11 форматирующих видов Telegram, включая `custom_emoji`, без `text_mention`) и `TextEntity` (`kind`, `offset`, `length` в UTF-16 code units, `url`, `custom_emoji_id`, `language`); в `ChangeMeetupAttributesRequest` (поля 9 и 10), `MeetupSnapshot` (поля 16 и 17) и `MeetupState` (поля 16 и 17) добавлены `title_entities` и `description_entities`, а в `MeetupSummary` (поле 7) — `title_entities`. Правила валидации и отказов — в [integration catalog](../docs/architecture/integration.md#meetups-grpc).
