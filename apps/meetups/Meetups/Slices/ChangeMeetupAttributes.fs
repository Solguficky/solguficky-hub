/// Срез «изменить атрибуты». Команда несёт целевое состояние всех пяти
/// информационных атрибутов целиком, поэтому совпадение с текущими значениями всё
/// равно порождает событие (ADR-031): пустой diff — забота потребителя, а не
/// причина промолчать.
module Meetups.Slices.ChangeMeetupAttributes

open System
open System.Threading.Tasks
open Meetups
open Meetups.Domain
open Meetups.Infrastructure

type Command =
    {
        Id: MeetupId
        Viewer: Viewer
        /// Версия показанного снимка, из которого принято решение (PER-78).
        ExpectedVersion: int64
        Attributes: MeetupAttributes
    }

[<RequireQualifiedAccess; NoComparison>]
type ChangeMeetupAttributesError =
    | Malformed of Contract.InvalidRequest
    | Forbidden of AccessDenied
    | Domain of DomainError
    | Conflict

[<NoEquality; NoComparison>]
type Deps =
    {
        Load: MeetupId -> Task<MeetupSnapshot option>
        Commit:
            MeetupStore.EventEnvelope
                -> int64 option
                -> MeetupState
                -> MeetupEvent
                -> Task<Result<MeetupSnapshot, MeetupStore.VersionConflict>>
        Now: unit -> DateTimeOffset
        NewEventId: unit -> Guid
        /// Запрос, начавший команду (PER-227). `None` — граница его не получила.
        RequestId: RequestId option
    }

let execute (deps: Deps) (command: Command) : Task<Result<MeetupSnapshot, ChangeMeetupAttributesError>> =
    task {
        // Загрузка идёт раньше решения о праве: организатор — это запись в составе
        // сходки. Чужая и отсутствующая сходка проходят одну и ту же последовательность
        // запросов и получают один отказ (ADR-076, п. 12).
        let! existing = deps.Load command.Id

        match Access.actOnBehalf command.Viewer existing with
        | Error denied -> return Error(ChangeMeetupAttributesError.Forbidden denied)
        | Ok() ->
            let state = Meetup.restore existing

            // Решение этой команды события не опускает: единственный её отказ —
            // несуществующая сходка, поэтому ветки «успех без события» здесь нет.
            match Meetup.decideChangeAttributes command.Attributes state with
            | Error error -> return Error(ChangeMeetupAttributesError.Domain error)
            | Ok event ->
                let envelope: MeetupStore.EventEnvelope =
                    {
                        EventId = deps.NewEventId()
                        PerformedBy = command.Viewer.IdentityId
                        OccurredAt = deps.Now()
                        RequestId = deps.RequestId
                    }

                match! deps.Commit envelope (Some command.ExpectedVersion) state event with
                | Ok snapshot -> return Ok snapshot
                // Расхождение версий ещё не конфликт: PER-78 велит перечитать
                // состояние и различить безопасный повтор от настоящего конфликта.
                | Error MeetupStore.VersionConflict ->
                    match! SafeRetry.discriminate deps.Load event command.Id with
                    | Some snapshot -> return Ok snapshot
                    | None -> return Error ChangeMeetupAttributesError.Conflict
    }

/// Composition root среза: здесь заканчивается DI. Ниже живут только функции и
/// значения, поэтому workflow не знает ни про контейнер, ни про строку подключения.
/// Каждый срез собирает свои зависимости сам: единый набор функций на весь сервис
/// вернул бы связность, ради устранения которой выбраны срезы.
module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) (requestId: RequestId option) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            Load = MeetupStore.load source
            Commit = MeetupStore.commit source
            // UtcNow, а не Now: TIMESTAMPTZ принимает DateTimeOffset только с нулевым
            // смещением, и локальное время упало бы уже в рантайме.
            Now = fun () -> DateTimeOffset.UtcNow
            NewEventId = Guid.CreateVersion7
            RequestId = requestId
        }

/// Транспортная граница среза: разбор запроса и отображение отказов в коды.
/// Отображение объявляет срез, а не диспетчер — общий mapError на сервис заставил бы
/// каждую операцию разбирать чужие отказы и убил бы проверку полноты.
module Api =

    open Grpc.Core

    let private toStatus (error: ChangeMeetupAttributesError) : Status =
        match error with
        | ChangeMeetupAttributesError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | ChangeMeetupAttributesError.Forbidden CannotActOnMeetup ->
            Status(StatusCode.PermissionDenied, "the viewer may not act on this meetup")
        | ChangeMeetupAttributesError.Domain MeetupNotFound
        | ChangeMeetupAttributesError.Domain DraftBelongsToAnotherAuthor ->
            Status(StatusCode.NotFound, "meetup not found")
        // Правка стирает заголовок у сходки с назначенным моментом: воркер её не
        // опубликовал бы (PER-457). Чинится сходка, а не значение поля в отрыве от
        // неё, поэтому FAILED_PRECONDITION, как у назначения без заголовка.
        | ChangeMeetupAttributesError.Domain TitleRequiredForPublication ->
            Status(StatusCode.FailedPrecondition, "a meetup with a scheduled publication needs a title")
        // Момент назначения правка не решает: пара невозможна, поэтому нарушение
        // внутреннего контракта, а не код отказа.
        | ChangeMeetupAttributesError.Domain PublicationMomentInThePast ->
            invalidOp "changing attributes does not decide a publication moment"
        | ChangeMeetupAttributesError.Domain TransitionNotAllowed ->
            Status(StatusCode.FailedPrecondition, "a cancelled meetup cannot be edited")
        // ABORTED — реализационный выбор, а не контрактное обещание: код и его место
        // среди описанных закрепляет PER-78 (integration.md).
        | ChangeMeetupAttributesError.Conflict -> Status(StatusCode.Aborted, "the meetup changed concurrently")

    /// Текстовые атрибуты тотальны: пустая строка — легитимное значение «не указано»
    /// (ADR-031). Сущности разметки названия и описания проверяются на границе
    /// относительно UTF-16 длины соответствующих строк; невалидные смещения и
    /// неизвестный вид отклоняются как INVALID_ARGUMENT.
    let private toCommand
        (request: Meetups.V1.ChangeMeetupAttributesRequest)
        : Result<Command, Contract.InvalidRequest> =
        match
            Contract.Inbound.viewer request.Viewer,
            Contract.Inbound.meetupId request.Id,
            Contract.Inbound.expectedVersion request.ExpectedVersion,
            Contract.Inbound.textEntities "title_entities" request.Title request.TitleEntities,
            Contract.Inbound.textEntities "description_entities" request.Description request.DescriptionEntities
        with
        | Ok viewer, Ok id, Ok expectedVersion, Ok titleEntities, Ok descriptionEntities ->
            Ok
                {
                    Id = id
                    Viewer = viewer
                    ExpectedVersion = expectedVersion
                    Attributes =
                        {
                            Title = request.Title
                            TitleEntities = titleEntities
                            Description = request.Description
                            DescriptionEntities = descriptionEntities
                            Venue = request.Venue
                            Kind = request.Kind
                            CalendarLink = request.CalendarLink
                        }
                }
        | Error invalid, _, _, _, _
        | _, Error invalid, _, _, _
        | _, _, Error invalid, _, _
        | _, _, _, Error invalid, _
        | _, _, _, _, Error invalid -> Error invalid

    let handle (deps: Deps) (request: Meetups.V1.ChangeMeetupAttributesRequest) : Task<Meetups.V1.MeetupSnapshot> =
        task {
            match toCommand request with
            | Error invalid -> return raise (RpcException(toStatus (ChangeMeetupAttributesError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok snapshot -> return Contract.Outbound.snapshot snapshot
                | Error error -> return raise (RpcException(toStatus error))
        }
