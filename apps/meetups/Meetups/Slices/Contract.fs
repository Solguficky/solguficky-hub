/// Перевод между сгенерированным контрактом meetups.v1 и доменным словарём.
///
/// Общий модуль срезов, а не Infrastructure/: функция знает два контракта сразу и
/// переводит один в другой, а MeetupSnapshot — целевая модель отображения, а не
/// словарь значений. Оба проверочных вопроса норматива дают «нет», и файл
/// принадлежит срезам.
///
/// Здесь лежит только то, у чего сегодня несколько потребителей: смотрящий,
/// идентификатор и снимок нужны всем четырём командам. Разбор расписания и
/// атрибутов остаётся в своих срезах — там у них ровно один потребитель.
///
/// Контрактные типы пишутся квалифицированно: `open Meetups.V1` молча переопределил
/// бы MeetupSnapshot в сигнатурах, потому что доменный тип назван так же.
module Meetups.Slices.Contract

open System
open Grpc.Core
open Meetups.Domain
open Meetups.Infrastructure

/// Отказ разбора запроса. Общим типом ошибок приложения не является: он называет
/// неуспех одной функции перевода — так же, как MeetupStore.VersionConflict называет
/// неуспех записи. Ветвиться по нему негде, весь тип отображается ровно в
/// INVALID_ARGUMENT, поэтому проверку полноты он не убивает.
///
/// Значение поля сюда не попадает: там произвольный ввод вызывающей стороны, а текст
/// уходит и клиенту, и в запись границы (logging.md).
type InvalidRequest =
    {
        Field: string
        Problem: string
    }

/// Конструктор отказа. Метки полей записи видны только внутри этого модуля, а
/// собирать отказ приходится и в срезах, которые разбирают своё поле сами.
let invalid (field: string) (problem: string) : InvalidRequest =
    {
        Field = field
        Problem = problem
    }

/// Причина отказа `NOT_FOUND` для чтения и самообслуживания сходки: наружу уходит
/// один `StatusCode.NotFound`, а настоящая причина кладётся в `meetups.denial_reason`
/// для записи границы (ADR-022). Вынесено в общий модуль срезов, когда потребителей
/// стало больше одного.
[<RequireQualifiedAccess>]
type VisibilityNotFoundReason =
    | Missing
    | NotVisible

let ofVisibilityLookup (reason: AttendanceStore.VisibilityLookupError) : VisibilityNotFoundReason =
    match reason with
    | AttendanceStore.VisibilityLookupError.Missing -> VisibilityNotFoundReason.Missing
    | AttendanceStore.VisibilityLookupError.NotVisible -> VisibilityNotFoundReason.NotVisible

let notFoundException (reason: VisibilityNotFoundReason) : RpcException =
    let declined = RpcException(Status(StatusCode.NotFound, "meetup not found"))

    declined.Data["meetups.denial_reason"] <-
        match reason with
        | VisibilityNotFoundReason.Missing -> "missing"
        | VisibilityNotFoundReason.NotVisible -> "not_visible"

    declined

module Inbound =

    /// Канонический вид строки и версию UUID проверяет граница сервиса, а не домен —
    /// обещание из Domain/Ids.fs, которое исполняется здесь.
    ///
    /// Сравнение с `Guid.ToString "D"` закрывает и регистр, и дефисы одним шагом:
    /// TryParseExact "D" принимает верхний регистр, а канонический вид нижний.
    let private uuidV7 (field: string) (value: string) : Result<Guid, InvalidRequest> =
        match Guid.TryParseExact(value, "D") with
        | true, parsed when value = parsed.ToString "D" ->
            // Версия и вариант проверяются вместе: строка с верной версией и чужим
            // вариантом каноническим UUIDv7 по RFC 9562 не является, а Guid её
            // разбирает — формат "D" о смысле битов ничего не знает.
            //
            // Guid.Variant отдаёт сам ниббл, а не номер варианта, поэтому сравнение
            // идёт по двум старшим битам: RFC 9562 — это 10xx, то есть 8..B.
            if parsed.Version = 7 && parsed.Variant >>> 2 = 0b10 then
                Ok parsed
            else
                Error(invalid field "must be a UUIDv7")
        | _ -> Error(invalid field "must be a canonical lowercase UUID with hyphens")

    let meetupId (value: string) : Result<MeetupId, InvalidRequest> = uuidV7 "id" value |> Result.map MeetupId

    /// Идентификатор сходки с явным именем поля: новые методы состава пришедших
    /// называют поле `meetup_id`, а не `id`.
    let meetupIdField (field: string) (value: string) : Result<MeetupId, InvalidRequest> =
        uuidV7 field value |> Result.map MeetupId

    /// Человек, о котором спрашивает другой сервис, приходит одним идентификатором —
    /// без прав: их Meetups спрашивает у Identity сам (ADR-051).
    let identityId (value: string) : Result<PersonId, InvalidRequest> =
        uuidV7 "identity_id" value |> Result.map PersonId

    /// Список идентификаторов людей для батч-подтверждения: каждый элемент обязан
    /// быть каноническим UUIDv7; дубли схлопываются после проверки всех элементов.
    let identityIds (values: string seq) : Result<PersonId list, InvalidRequest> =
        let rec loop acc remaining =
            match remaining with
            | [] -> Ok(List.rev acc |> List.distinct)
            | head :: tail ->
                match uuidV7 "identity_ids" head with
                | Ok parsed -> loop (PersonId parsed :: acc) tail
                | Error invalid -> Error invalid

        loop [] (List.ofSeq values)

    /// Нормализованный Telegram-ник без `@` в нижнем регистре `^[a-z0-9_]{1,32}$`.
    let normalizedUsername (field: string) (value: string) : Result<NormalizedUsername, InvalidRequest> =
        match NormalizedUsername.create value with
        | Ok username -> Ok username
        | Error NormalizedUsernameError.InvalidFormat ->
            Error(invalid field "must be a normalized lowercase Telegram username without @")

    /// Опциональный нормализованный ник: пустая строка означает отсутствие значения,
    /// непустая обязана соответствовать нормализованной форме.
    let optionalNormalizedUsername (field: string) (value: string) : Result<NormalizedUsername option, InvalidRequest> =
        if String.IsNullOrEmpty value then Ok None else normalizedUsername field value |> Result.map Some

    /// Непрозрачный непустой токен автопривязки.
    let claimToken (field: string) (value: string) : Result<ClaimToken, InvalidRequest> =
        match ClaimToken.create value with
        | Ok token -> Ok token
        | Error ClaimTokenError.Empty -> Error(invalid field "must not be empty")

    /// Смотрящий, который приходит одним идентификатором, а не значением `Viewer`:
    /// права у него нет, и Meetups спрашивает их у Identity сам (ADR-076, п. 10).
    let viewerIdentityId (value: string) : Result<PersonId, InvalidRequest> =
        uuidV7 "viewer_identity_id" value
        |> Result.map PersonId

    /// Принимаемые отношения, в отличие от прав смотрящего, неизвестного значения
    /// не прощают: пустой набор, UNSPECIFIED и значение вне словаря — ошибка
    /// вызывающего, и молчаливый отказ спрятал бы её (ADR-051, п. 2). Отбросить
    /// неизвестное здесь значило бы сузить набор, который вызывающий объявил.
    let acceptedRelations (values: Meetups.V1.MeetupRelation seq) : Result<Set<MeetupRelation>, InvalidRequest> =
        let field = "accepted_relations"

        let relation (value: Meetups.V1.MeetupRelation) =
            match value with
            | Meetups.V1.MeetupRelation.CommunityAdministrator -> Some CommunityAdministrator
            | Meetups.V1.MeetupRelation.AuctionRunner -> Some AuctionRunner
            | Meetups.V1.MeetupRelation.Organizer -> Some Organizer
            | _ -> None

        let parsed = values |> Seq.map relation |> List.ofSeq

        if List.isEmpty parsed then Error(invalid field "must not be empty")
        elif List.contains None parsed then Error(invalid field "must contain only known relations")
        else Ok(parsed |> List.choose id |> Set.ofList)

    let materialId (value: string) : Result<MaterialId, InvalidRequest> =
        uuidV7 "material_id" value
        |> Result.map MaterialId

    /// Разбор календарной даты и местного времени переехал сюда из среза расписания,
    /// когда у него появился второй потребитель — назначение момента публикации.
    /// Значения остаются локальными: часовой пояс применяется при интерпретации, а
    /// не при разборе (ADR-031), поэтому ни одна из функций зоны не знает.
    let calendarDate (field: string) (value: Meetups.V1.CalendarDate) : Result<DateOnly, InvalidRequest> =
        if isNull (box value) then
            Error(invalid field "is required")
        else
            try
                Ok(DateOnly(value.Year, value.Month, value.Day))
            with :? ArgumentOutOfRangeException ->
                Error(invalid field "is not a calendar date")

    let localTime (field: string) (value: Meetups.V1.LocalTime) : Result<LocalTime, InvalidRequest> =
        if isNull (box value) then
            Error(invalid field "is required")
        elif
            value.Hours < 0
            || value.Hours > 23
            || value.Minutes < 0
            || value.Minutes > 59
        then
            Error(invalid field "must be a time of day at minute precision")
        else
            TimeOnly(value.Hours, value.Minutes)
            |> LocalTime.create
            |> Result.mapError (fun _ -> invalid field "must be a time of day at minute precision")

    let localDateTime (field: string) (value: Meetups.V1.LocalDateTime) : Result<LocalDateTime, InvalidRequest> =
        if isNull (box value) then
            Error(invalid field "is required")
        else
            match calendarDate $"{field}.date" value.Date, localTime $"{field}.time" value.Time with
            | Ok date, Ok time ->
                Ok
                    {
                        Date = date
                        Time = time
                    }
            | Error invalid, _
            | _, Error invalid -> Error invalid

    /// Ожидаемая версия состояния, из которого принято решение (PER-78). Поле
    /// обязательное: в proto3 скаляр без presence не отличает пропуск от нуля, но
    /// нулевой версии у сходки не существует — версия начинается с единицы. Поэтому
    /// отсутствие и ноль одинаково отвергаются, а не читаются как «последняя версия».
    let expectedVersion (value: int64) : Result<int64, InvalidRequest> =
        if value > 0L then Ok value else Error(invalid "expected_version" "must be a positive aggregate version")

    /// Неизвестное право отбрасывается, а не отвергается. Схема сама объявляет
    /// ACCESS_RIGHT_UNSPECIFIED значением «право неизвестно потребителю», и
    /// неизвестное право ничего не разрешает — отбрасывание остаётся fail-closed.
    /// Отказ по нему превратил бы расширение словаря прав в Identity в отказ
    /// обслуживания у Meetups до согласованного деплоя обоих сервисов.
    ///
    /// Известные права переходят в доменный словарь целиком: решения читают только
    /// ManageMeetups, но словарь типа совпадает со словарём контракта.
    let private right (value: Identity.V1.AccessRight) : AccessRight option =
        match value with
        | Identity.V1.AccessRight.AccessHub -> Some AccessHub
        | Identity.V1.AccessRight.PlaceBids -> Some PlaceBids
        | Identity.V1.AccessRight.ManageMembers -> Some ManageMembers
        | Identity.V1.AccessRight.AdmitBidders -> Some AdmitBidders
        | Identity.V1.AccessRight.ManageMeetups -> Some ManageMeetups
        | Identity.V1.AccessRight.GrantAdmins -> Some GrantAdmins
        | Identity.V1.AccessRight.RunAuctions -> Some RunAuctions
        | Identity.V1.AccessRight.OrganizeMeetups -> Some OrganizeMeetups
        | _ -> None

    let viewer (value: Meetups.V1.Viewer) : Result<Viewer, InvalidRequest> =
        if isNull (box value) then
            Error(invalid "viewer" "is required")
        else
            uuidV7 "viewer.identity_id" value.IdentityId
            |> Result.map (fun identity ->
                {
                    IdentityId = PersonId identity
                    Rights = value.Rights |> Seq.choose right |> Set.ofSeq
                }
            )

    let private rejectExtraEntityFields
        (path: string)
        (item: Meetups.V1.TextEntity)
        (allowUrl: bool)
        (allowEmojiId: bool)
        (allowLanguage: bool)
        : Result<unit, InvalidRequest> =
        if not allowUrl && item.Url <> "" then
            Error(invalid $"{path}.url" "is only allowed for text_link entities")
        elif not allowEmojiId && item.CustomEmojiId <> "" then
            Error(invalid $"{path}.custom_emoji_id" "is only allowed for custom_emoji entities")
        elif not allowLanguage && item.Language <> "" then
            Error(invalid $"{path}.language" "is only allowed for pre entities")
        else
            Ok()

    /// Разбор одной форматирующей сущности относительно текста. Неизвестный или
    /// неуказанный вид (`TEXT_ENTITY_KIND_UNSPECIFIED`) отклоняется явно: тихий
    /// пропуск или дефолт превратил бы чужое или битое форматирование в неверные
    /// данные.
    let private textEntity
        (path: string)
        (text: string)
        (item: Meetups.V1.TextEntity)
        : Result<TextEntity, InvalidRequest> =
        if isNull (box item) then
            Error(invalid path "must not be null")
        else
            let kindResult =
                match item.Kind with
                | Meetups.V1.TextEntityKind.Bold ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Bold)
                | Meetups.V1.TextEntityKind.Italic ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Italic)
                | Meetups.V1.TextEntityKind.Underline ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Underline)
                | Meetups.V1.TextEntityKind.Strikethrough ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Strikethrough)
                | Meetups.V1.TextEntityKind.Spoiler ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Spoiler)
                | Meetups.V1.TextEntityKind.Code ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Code)
                | Meetups.V1.TextEntityKind.Pre ->
                    rejectExtraEntityFields path item false false true
                    |> Result.map (fun () ->
                        let language = if item.Language = "" then None else Some item.Language
                        Pre language
                    )
                | Meetups.V1.TextEntityKind.Blockquote ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> Blockquote)
                | Meetups.V1.TextEntityKind.ExpandableBlockquote ->
                    rejectExtraEntityFields path item false false false
                    |> Result.map (fun () -> ExpandableBlockquote)
                | Meetups.V1.TextEntityKind.TextLink ->
                    rejectExtraEntityFields path item true false false
                    |> Result.map (fun () -> TextLink item.Url)
                | Meetups.V1.TextEntityKind.CustomEmoji ->
                    rejectExtraEntityFields path item false true false
                    |> Result.map (fun () -> CustomEmoji item.CustomEmojiId)
                | _ -> Error(invalid $"{path}.kind" "must be a known text entity kind")

            match kindResult with
            | Error err -> Error err
            | Ok kind ->
                match TextEntity.create text item.Offset item.Length kind with
                | Ok entity -> Ok entity
                | Error NegativeOffset -> Error(invalid $"{path}.offset" "must not be negative")
                | Error NonPositiveLength -> Error(invalid $"{path}.length" "must be positive")
                | Error OutOfTextBounds -> Error(invalid path "exceeds the UTF-16 bounds of the text")
                | Error SplitsSurrogatePair -> Error(invalid path "must not split a UTF-16 surrogate pair")
                | Error EmptyUrl -> Error(invalid $"{path}.url" "is required for text_link entities")
                | Error EmptyCustomEmojiId ->
                    Error(invalid $"{path}.custom_emoji_id" "is required for custom_emoji entities")
                | Error BlankLanguage -> Error(invalid $"{path}.language" "must not be blank")
                | Error ContainsNulCharacter ->
                    let attrField =
                        match kind with
                        | TextLink _ -> $"{path}.url"
                        | CustomEmoji _ -> $"{path}.custom_emoji_id"
                        | Pre _ -> $"{path}.language"
                        | _ -> path

                    Error(invalid attrField "must not contain NUL characters")

    let textEntities
        (field: string)
        (text: string)
        (values: Meetups.V1.TextEntity seq)
        : Result<TextEntity list, InvalidRequest> =
        if isNull (box values) then
            Ok []
        else
            let rec loop index acc (items: Meetups.V1.TextEntity list) =
                match items with
                | [] -> Ok(List.rev acc)
                | head :: tail ->
                    match textEntity $"{field}[{index}]" text head with
                    | Ok parsed -> loop (index + 1) (parsed :: acc) tail
                    | Error err -> Error err

            loop 0 [] (List.ofSeq values)

module Outbound =

    let private calendarDate (date: DateOnly) : Meetups.V1.CalendarDate =
        Meetups.V1.CalendarDate(Year = date.Year, Month = date.Month, Day = date.Day)

    let private localDateTime (value: LocalDateTime) : Meetups.V1.LocalDateTime =
        let time = LocalTime.value value.Time

        Meetups.V1.LocalDateTime(
            Date = calendarDate value.Date,
            Time = Meetups.V1.LocalTime(Hours = time.Hour, Minutes = time.Minute)
        )

    let private dateValue (value: DateValue) : Meetups.V1.DateValue =
        match value with
        | Day date -> Meetups.V1.DateValue(Day = calendarDate date)
        | DayStart moment -> Meetups.V1.DateValue(DayStart = localDateTime moment)
        | Interval interval ->
            Meetups.V1.DateValue(
                Interval =
                    Meetups.V1.LocalInterval(
                        Start = localDateTime (LocalInterval.start interval),
                        End = localDateTime (LocalInterval.finish interval)
                    )
            )

    let schedule (value: Schedule) : Meetups.V1.Schedule =
        match value with
        | NoDate -> Meetups.V1.Schedule(NoDate = Meetups.V1.NoDate())
        | Tentative date -> Meetups.V1.Schedule(Tentative = dateValue date)
        | Fixed date -> Meetups.V1.Schedule(Fixed = dateValue date)

    let lifecycle (value: MeetupLifecycle) : Meetups.V1.MeetupLifecycle =
        match value with
        | Planned -> Meetups.V1.MeetupLifecycle.Planned
        | Held -> Meetups.V1.MeetupLifecycle.Held
        | Cancelled -> Meetups.V1.MeetupLifecycle.Cancelled

    let visibility (value: MeetupVisibility) : Meetups.V1.MeetupVisibility =
        match value with
        | Hidden -> Meetups.V1.MeetupVisibility.Hidden
        | Visible -> Meetups.V1.MeetupVisibility.Visible

    let materialSource (value: MaterialSource) : Meetups.V1.MeetupMaterialSource =
        match value with
        | MessageLink link -> Meetups.V1.MeetupMaterialSource(MessageLink = link)
        | FileId(fileId, Photo) ->
            Meetups.V1.MeetupMaterialSource(FileId = fileId, FileKind = Meetups.V1.MeetupMaterialFileKind.Photo)
        | FileId(fileId, OtherFile) -> Meetups.V1.MeetupMaterialSource(FileId = fileId)

    /// Материал на проводе несёт только то, что видит потребитель: порядок
    /// передаётся порядком repeated-поля, а авторство привязки остаётся внутренним —
    /// это единственное поле материала, указывающее на человека (PER-200).
    let material (value: MeetupMaterial) : Meetups.V1.MeetupMaterial =
        let (MaterialId id) = value.Id

        Meetups.V1.MeetupMaterial(Id = id.ToString "D", Title = value.Title, Source = materialSource value.Source)

    let textEntity (value: TextEntity) : Meetups.V1.TextEntity =
        let contract =
            Meetups.V1.TextEntity(Offset = TextEntity.offset value, Length = TextEntity.length value)

        match TextEntity.kind value with
        | Bold -> contract.Kind <- Meetups.V1.TextEntityKind.Bold
        | Italic -> contract.Kind <- Meetups.V1.TextEntityKind.Italic
        | Underline -> contract.Kind <- Meetups.V1.TextEntityKind.Underline
        | Strikethrough -> contract.Kind <- Meetups.V1.TextEntityKind.Strikethrough
        | Spoiler -> contract.Kind <- Meetups.V1.TextEntityKind.Spoiler
        | Code -> contract.Kind <- Meetups.V1.TextEntityKind.Code
        | Pre language ->
            contract.Kind <- Meetups.V1.TextEntityKind.Pre

            match language with
            | Some lang -> contract.Language <- lang
            | None -> ()
        | Blockquote -> contract.Kind <- Meetups.V1.TextEntityKind.Blockquote
        | ExpandableBlockquote -> contract.Kind <- Meetups.V1.TextEntityKind.ExpandableBlockquote
        | TextLink url ->
            contract.Kind <- Meetups.V1.TextEntityKind.TextLink
            contract.Url <- url
        | CustomEmoji customEmojiId ->
            contract.Kind <- Meetups.V1.TextEntityKind.CustomEmoji
            contract.CustomEmojiId <- customEmojiId

        contract

    /// Краткие сведения списков. Живут здесь, а не в срезе: потребителей двое —
    /// актуальный список и архив, — и разошедшиеся копии отрисовки отличались бы
    /// только тем, какой из списков её забыл обновить.
    let summary (value: Meetups.Domain.MeetupSnapshot) : Meetups.V1.MeetupSummary =
        let (MeetupId id) = value.Id

        let contract =
            Meetups.V1.MeetupSummary(
                Id = id.ToString "D",
                Title = value.Title,
                Venue = value.Venue,
                Schedule = schedule value.Schedule,
                Lifecycle = lifecycle value.Lifecycle,
                Visibility = visibility value.Visibility
            )

        contract.TitleEntities.AddRange(value.TitleEntities |> Seq.map textEntity)
        contract

    let snapshot (value: Meetups.Domain.MeetupSnapshot) : Meetups.V1.MeetupSnapshot =
        let (MeetupId id) = value.Id
        let (PersonId author) = value.Author

        let contract =
            Meetups.V1.MeetupSnapshot(
                // "D" даёт каноническую нижнюю регистровую форму с дефисами — ту же,
                // которую граница требует на входе.
                Id = id.ToString "D",
                Author = author.ToString "D",
                Title = value.Title,
                Description = value.Description,
                Venue = value.Venue,
                Kind = value.Kind,
                CalendarLink = value.CalendarLink,
                Schedule = schedule value.Schedule,
                Lifecycle = lifecycle value.Lifecycle,
                Visibility = visibility value.Visibility,
                Version = value.Version
            )

        contract.Materials.AddRange(value.Materials |> Seq.map material)

        contract.Organizers.AddRange(
            value.Organizers
            |> Seq.map (fun (PersonId person) -> person.ToString "D")
        )

        contract.TitleEntities.AddRange(value.TitleEntities |> Seq.map textEntity)
        contract.DescriptionEntities.AddRange(value.DescriptionEntities |> Seq.map textEntity)

        // Единственное настоящее отсутствие в сообщении: unset означает «никогда не
        // публиковалась». UtcDateTime, а не сам DateTimeOffset: формат "o" у второго
        // печатает смещение +00:00, а контракт требует RFC 3339 UTC с Z.
        match value.FirstPublishedAt with
        | Some at -> contract.FirstPublishedAt <- at.ToUniversalTime().UtcDateTime.ToString "o"
        | None -> ()

        // Момент отложенной публикации читается тем же правилом: назначенный момент
        // уезжает мгновением, а в каком поясе его показать, решает вызывающая
        // сторона. Локальная пара осталась во входе команды — там она и есть выбор
        // человека.
        match value.ScheduledPublishAt with
        | Some at -> contract.ScheduledPublishAt <- at.ToUniversalTime().UtcDateTime.ToString "o"
        | None -> ()

        contract

    /// Состояние в теле события. Отдельное сообщение, а не `MeetupSnapshot`, —
    /// решение контракта (PER-206); отображение же одно по смыслу, поэтому
    /// собирается из тех же помощников и тех же правил моментов, что снимок выше.
    /// Версии в нём нет: она значение конверта, и две копии одного числа могли бы
    /// разойтись.
    let state (value: Meetups.Domain.MeetupSnapshot) : Meetups.V1.MeetupState =
        let (MeetupId id) = value.Id
        let (PersonId author) = value.Author

        let contract =
            Meetups.V1.MeetupState(
                Id = id.ToString "D",
                Author = author.ToString "D",
                Title = value.Title,
                Description = value.Description,
                Venue = value.Venue,
                Kind = value.Kind,
                CalendarLink = value.CalendarLink,
                Schedule = schedule value.Schedule,
                Lifecycle = lifecycle value.Lifecycle,
                Visibility = visibility value.Visibility
            )

        contract.Materials.AddRange(value.Materials |> Seq.map material)

        contract.Organizers.AddRange(
            value.Organizers
            |> Seq.map (fun (PersonId person) -> person.ToString "D")
        )

        contract.TitleEntities.AddRange(value.TitleEntities |> Seq.map textEntity)
        contract.DescriptionEntities.AddRange(value.DescriptionEntities |> Seq.map textEntity)

        match value.FirstPublishedAt with
        | Some at -> contract.FirstPublishedAt <- at.ToUniversalTime().UtcDateTime.ToString "o"
        | None -> ()

        match value.ScheduledPublishAt with
        | Some at -> contract.ScheduledPublishAt <- at.ToUniversalTime().UtcDateTime.ToString "o"
        | None -> ()

        contract

    let attendanceViewerState (value: AttendanceViewerState) : Meetups.V1.MeetupAttendanceViewerState =
        match value with
        | AttendanceViewerState.None -> Meetups.V1.MeetupAttendanceViewerState.None
        | AttendanceViewerState.Attending -> Meetups.V1.MeetupAttendanceViewerState.Attending
        | AttendanceViewerState.Declined -> Meetups.V1.MeetupAttendanceViewerState.Declined

    let meetupAttendees (value: MeetupAttendance) : Meetups.V1.MeetupAttendees =
        let contract =
            Meetups.V1.MeetupAttendees(ViewerState = attendanceViewerState value.ViewerState)

        contract.IdentityIds.AddRange(
            value.Bound
            |> Seq.distinct
            |> Seq.map (fun (PersonId id) -> id.ToString "D")
        )

        contract.NormalizedUsernames.AddRange(
            value.Unbound
            |> Seq.distinct
            |> Seq.map NormalizedUsername.value
        )

        contract

    let pendingClaim (value: PendingClaim) : Meetups.V1.PendingAttendanceClaim =
        let (MeetupId id) = value.MeetupId

        Meetups.V1.PendingAttendanceClaim(MeetupId = id.ToString "D", ClaimToken = ClaimToken.value value.ClaimToken)
