# Identity

gRPC-сервис разрешения Telegram-личности во внутренний идентификатор, служебной выдачи наборов прав общим секретом и синхронной проверки права для соседних сервисов. Схема профилей, кругов, наборов и записей прав применяется миграциями PostgreSQL при старте. `ResolveIdentity` создаёт профиль при первом обращении и возвращает внутренний идентификатор, круг, наборы, права и отметку блокировки отдельным полем. `RequestAccess` — вход на `/start`: той же транзакцией гасит белый список по кругу записи или ставит заявку в очередь поверхности и отвечает исходом ([integration.md](../../docs/architecture/integration.md#identity-grpc)). `CheckHubAccess` — read-only проверка права `access_hub` по Telegram id для сервера Mini App: отвечает `{ granted, identity_id }` без создания профиля, записи в outbox и гашения белого списка ([ADR-090](../../docs/decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), [PER-975](https://linear.app/anticnvm/issue/per-975)). Модель доступа — круг без ранга, наборы и права с глаголом ([ADR о наборах](../../docs/decisions/ADR-065-circle-presets-and-verb-rights.md)).

Сгенерированный контракт лежит в `gen/` и в Git не хранится. Команда сборки сначала вызывает `buf generate`.

## Команды

Из корня репозитория:

```bash
just identity-tools
just identity-proto
just identity-build
just identity-test
just identity-test-integration
just identity-lint
just identity-run
```

В составе локальной топологии профиль `hub` запускает Identity через AppHost: отдельные ресурсы выполняют ту же Protobuf-кодогенерацию и `go build` в `bin/` (в Git тоже не хранится), после чего AppHost запускает собранный бинарник с динамическим gRPC-портом и PostgreSQL URI:

```bash
dotnet user-secrets --project infra/apphost/AppHost set Parameters:identity-maintainer-token "<secret>"
just aspire hub
```

Фактический endpoint при таком запуске смотри в Aspire dashboard или `aspire describe`; фиксированный `localhost:50051` относится только к ручному `just identity-run` без переопределения адреса.

По умолчанию сервис слушает `:50051`. Адрес задаётся `IDENTITY_GRPC_ADDR`, строка подключения к PostgreSQL — `IDENTITY_DATABASE_URL` (обязательна), секрет служебных RPC — `IDENTITY_MAINTAINER_TOKEN` (пустое или отсутствующее значение закрывает методы), токены вызывающих — `IDENTITY_CALLER_TOKEN_HUB_BOT`, `IDENTITY_CALLER_TOKEN_AUCTION_BOT`, `IDENTITY_CALLER_TOKEN_SUPPORT_BOT`, `IDENTITY_CALLER_TOKEN_MEETUPS`, `IDENTITY_CALLER_TOKEN_MINI_APP`, `IDENTITY_CALLER_TOKEN_NOTIFICATIONS` и `IDENTITY_CALLER_TOKEN_AUCTION` (обязательны, [ADR-056](../../docs/decisions/ADR-056-service-calls-per-caller-token-and-closed-network.md); токен `mini-app` обязателен и при выключенной Mini App, до выкладки нового образа `identity` его готовят в `ops` — [ADR-090](../../docs/decisions/ADR-090-mini-app-architecture-and-shared-public-entry.md), п. 3), уровень лога — `IDENTITY_LOG_LEVEL` (`debug` | `info` | `warn` | `error`, по умолчанию `info`), режим очереди сообщества — `IDENTITY_COMMUNITY_QUEUE` (`open` | `closed`, по умолчанию `open`; в `closed` `RequestAccess` в очередь сообщества заявок не ставит и без записи белого списка отвечает `INVITATION_ONLY`, иное значение останавливает процесс до базы, а запись `identity listening` называет режим полем `community_queue`, [ADR-060, дополнение 2026-10-25](../../docs/decisions/ADR-060-auction-access-premoderation.md#дополнение-2026-10-25-закрытая-очередь-сообщества)). При старте процесс применяет миграции из `internal/migrations/` и только потом начинает слушать. Пул `database/sql` ограничен 16 открытыми соединениями, время жизни соединения — 30 минут. Успешный RPC пишется на `Info`, как у Meetups и бота; успешная проба `grpc.health.v1` остаётся на `Debug`, потому что идёт каждые несколько секунд. Успешные maintainer-вызовы дополнительно пишут на `Info` запись о выдаче или снятии набора с `identity_id` цели и без значения секрета. При заданном `OTEL_EXPORTER_OTLP_ENDPOINT` (его выставляет AppHost) те же записи уходят ещё и по OTLP в Structured logs dashboard, с тем же порогом `IDENTITY_LOG_LEVEL`; stdout остаётся. Тот же адрес включает трейсы: серверный спан на каждый RPC продолжает трейс из входящего `traceparent` и несёт `request_id` вызывающего атрибутом, запросы к PostgreSQL внутри него — дочерние спаны с текстом запроса без параметров, а публикация outbox — свой спан со ссылкой на трейс запроса. Пробы `grpc.health.v1` и запросы вне спана — тик релея, миграции — не трассируются. Без адреса провайдер трейсов пустой, и сервис работает как прежде.

Адрес Meetups для подтверждения ника организатора и состава пришедших (`ResolveOrganizerUsername`, `ResolveMeetupAttendeeUsernames`) — `IDENTITY_MEETUPS_GRPC_URL` (`http://host:port` или `host:port`), свой токен вызова — `IDENTITY_SERVICE_TOKEN`. Без адреса клиента нет, и `ResolveOrganizerUsername` с `ResolveMeetupAttendeeUsernames` отвечают `UNAVAILABLE`; адрес без токена останавливает процесс на старте. Вызов — три секунды, без повторов и без кэша ([ADR-076](../../docs/decisions/ADR-076-meetup-organizers.md), п. 10; [ADR-088](../../docs/decisions/ADR-088-meetup-attendance.md), п. 4). Meetups допускает этот токен для `ConfirmMeetupContact` с PER-745; вызов `ConfirmMeetupAttendees` Meetups принимает отдельным листом PER-960: до него `ResolveMeetupAttendeeUsernames` получает `UNAUTHENTICATED` и отвечает `UNAVAILABLE`.

Адрес NATS для релея outbox — `IDENTITY_NATS_URL`. Без него релей не запускается: сервис работает, а события копятся в таблице `identity_outbox` и уйдут, когда адрес появится. С адресом процесс раз в секунду публикует очередь в стрим `IDENTITY_EVENTS`; устройство и поля лога тика — [бриф](../../docs/services/identity.md#outbox-и-релей).

Интеграционные тесты схемы и разрешения лежат в `*_integration_test.go` под тегом сборки `integration` и идут рецептом `just identity-test-integration`; `just identity-test` гоняет только unit-файлы и базы не требует. Интеграционные тесты поднимают изолированную базу на PostgreSQL из `IDENTITY_DATABASE_URL`. Умолчания у адреса нет: прежнее `127.0.0.1:5432` отдавало вердикт тому, что слушает общий порт машины, и посторонний PostgreSQL с другим паролем ронял гейт. Без переменной `just identity-test-integration` отказывает до `go test` и называет это отказом среды; локально подойдёт одноразовый контейнер, например `docker run -d --rm -p 55439:5432 -e POSTGRES_PASSWORD=postgres postgres:17-alpine` и `IDENTITY_DATABASE_URL=postgres://postgres:postgres@127.0.0.1:55439/postgres?sslmode=disable` — порт выбирай свободный, соседние сессии занимают свои. Без доступной базы прогон падает и локально, и в CI. Пропуска `internal/testdb` не даёт намеренно: зелёный прогон на пропущенных тестах неотличим от проверки ([PER-241](https://linear.app/anticnvm/issue/per-241)). Тесты релея поднимают встроенный `nats-server` в процессе теста, поэтому ни Docker, ни внешний NATS им не нужны. Фикстуры с состоянием мимо сервиса выключают триггеры схемы в своей транзакции через `session_replication_role`, поэтому пользователь из `IDENTITY_DATABASE_URL` должен быть суперпользователем — `postgres` одноразового контейнера и CI им и открываются.

`just identity-tools` ставит buf, плагины кодогенерации и golangci-lint закреплённых в `justfile` версий; без него `just verify` падает на линте.

## Production-образ

```bash
just identity-image
IMAGE_ENGINE=docker just identity-image
```

Образ собирается по `Containerfile` из контекста корня репозитория: `buf generate` нужен `contracts/proto`. Что попадает в контекст, решает `Containerfile.dockerignore` — список разрешённого, поэтому `gen/`, `bin/` и тесты рабочего дерева в сборку не доезжают. Стадия `build` на `golang` ставит плагины кодогенерации из директивы `tool` в `go.mod`, генерирует код и собирает статический бинарник с `CGO_ENABLED=0`; финальная стадия берёт из неё только бинарник и корневые сертификаты.

- Каждая внешняя база, включая образ `bufbuild/buf`, закреплена по digest; `tools/image/check-containerfile.sh` роняет сборку на теге кодом `SOLG-IMG-TAG`, а на версии buf, разошедшейся с `BUF_VERSION` в `justfile`, — кодом `SOLG-IMG-BUF`. Версия Go в базе сборки обязана совпадать с директивой `go` в `go.mod`: сверка в стадии `build` роняет сборку на расхождении в любую сторону, а `GOTOOLCHAIN=local` не даёт скачать другой тулчейн. Сменить базу — заменить digest целиком.
- Финальная база — `debian:bookworm-slim`, а не distroless: `podman run --rm <образ> id` исполняет `id` из образа, а канарейки `tools/image/check-test.sh` собираются на ней же и исполняют `RUN`. Процесс идёт от uid 1000, команда стоит в CMD, конфигурация — только переменные окружения из раздела выше.
- Read-only rootfs проверен запуском с `--read-only --cap-drop=all --security-opt no-new-privileges` против PostgreSQL: миграции применяются, проба готовности отвечает `SERVING`, `ResolveIdentity` возвращает идентификатор. Сервис на диск не пишет: миграции встроены в бинарник.

Публикацию делает только CI: `.github/workflows/image-identity.yml` вызывает переиспользуемый `image-publish.yml` веткой `containerfile`, как образ Hub Bot. Базы проверяются до публикации, uid — общим шагом по опубликованному digest. Общий шаг ищет в образе и токен Bot API; Identity его не получает, и секретов самой Identity — `IDENTITY_MAINTAINER_TOKEN` и пароля в `IDENTITY_DATABASE_URL` — эта проверка не видит: их выдаёт только среда запуска, и в Containerfile нет ни `ARG`, ни `ENV` с ними. Pull request собирает и проверяет образ, ничего не записывая в реестр. Push в `develop` публикует `ghcr.io/solguficky/identity`, снимает SBOM, сканирует его в режиме report-only и выпускает attestation на registry digest; digest печатается в summary прогона. Происхождение проверяет та же команда, что и хост перед выкаткой:

```bash
gh attestation verify oci://ghcr.io/solguficky/identity@sha256:<digest> --repo Solguficky/solguficky-hub --signer-workflow Solguficky/solguficky-hub/.github/workflows/image-publish.yml --source-ref refs/heads/develop
```

## Проверка

```bash
grpcurl -plaintext localhost:50051 grpc.health.v1.Health/Check
grpcurl -plaintext -d '{"service": "identity.v1.IdentityService"}'   localhost:50051 grpc.health.v1.Health/Check
export IDENTITY_CALLER_TOKEN_HUB_BOT='<bot-token>'
grpcurl -plaintext -H "authorization: Bearer ${IDENTITY_CALLER_TOKEN_HUB_BOT}" \
  -d '{"telegram_user_id": 1}' \
  localhost:50051 identity.v1.IdentityService/ResolveIdentity
```

Доменный метод принимает только вызывающих из колонки Caller [каталога](../../docs/architecture/integration.md#identity-grpc) и узнаёт их по токену в `authorization: Bearer <token>`. Нет заголовка, токен неизвестен или вызывающий не объявлен у метода — `UNAUTHENTICATED`, а причину называет поле `caller_refusal` записи границы; у допущенного вызова поле `caller` называет узел вызывающего, значение токена в запись не попадает. Health и reflection токена не требуют, `GrantPreset` и `RevokePreset` открывает только maintainer-секрет. Таблица проверяется до миграций и листенера: пустое или отсутствующее значение, два вызывающих с одним значением или значение, равное `IDENTITY_MAINTAINER_TOKEN`, останавливают процесс, и ошибка называет переменные, а не значения.

Пустое имя в пробе отвечает liveness и базу не спрашивает; имя `identity.v1.IdentityService` отвечает готовностью и при недоступной базе даёт `NOT_SERVING`. Недоступная база отвечает доменному вызову `UNAVAILABLE` за одну-две секунды: предел подключения сервис ставит сам, если `IDENTITY_DATABASE_URL` не задал `connect_timeout` ([ADR-054](../../docs/decisions/ADR-054-storage-unavailability-visible-outside.md)).

Повторный вызов с тем же `telegram_user_id` возвращает тот же `identity_id`. Reflection включена, чтобы `grpcurl` работал без локальных `.proto`.

Сначала зарегистрируйте профиль через `ResolveIdentity`, затем используйте возвращённый `identity_id`. Bootstrap на пустой базе — набор `maintainer` первому человеку; человек без круга `member` получает его тем же вызовом:

```bash
export IDENTITY_MAINTAINER_TOKEN='<secret>'
grpcurl -plaintext -H "authorization: Bearer ${IDENTITY_MAINTAINER_TOKEN}" \
  -d '{"identity_id":"<identity-id>","preset":"PRESET_MAINTAINER"}' \
  localhost:50051 identity.v1.IdentityService/GrantPreset
grpcurl -plaintext -H "authorization: Bearer ${IDENTITY_MAINTAINER_TOKEN}" \
  -d '{"identity_id":"<identity-id>","preset":"PRESET_MAINTAINER"}' \
  localhost:50051 identity.v1.IdentityService/RevokePreset
```

Набор `admin` выдаётся тем же методом с `PRESET_ADMIN`, но обычно его выдаёт человек: держатель `grant_admins` назначает и снимает `admin` из бота хаба методами `AppointAdministrator` и `DismissAdministrator` без секрета, в том числе себе. Набор `maintainer` выдаёт только секрет.

Повтор операции успешен с `changed: false`. Выдача заблокированному профилю отвечает `FAILED_PRECONDITION`, отличимо от `NOT_FOUND` для отсутствующего профиля; каждое изменение ложится в журнал доступа в той же транзакции. Не передавайте секрет параметром `-vv` и не печатайте его в журнал.

Проверка права maintainer-секрета не требует, её принимают токены Meetups, Notifications и бота аукциона: вызывающий называет право и получает `granted`. Ответ читается из текущего состояния, так что после `RevokePreset` тот же вызов сразу отвечает `false`:

```bash
grpcurl -plaintext -H "authorization: Bearer ${IDENTITY_CALLER_TOKEN_MEETUPS}" \
  -d '{"identity_id":"<identity-id>","right":"ACCESS_RIGHT_MANAGE_MEETUPS"}' \
  localhost:50051 identity.v1.IdentityService/CheckAccessRight
```
