namespace Meetups.Domain

open System
open System.Text.RegularExpressions

/// Нормализованный Telegram-ник без `@`, в нижнем регистре: 1..32 символа
/// `^[a-z0-9_]{1,32}$` (ADR-088, п. 1; ADR-038). Инвариант держит `create`.
type NormalizedUsername = private NormalizedUsername of string

[<RequireQualifiedAccess>]
type NormalizedUsernameError = | InvalidFormat

module NormalizedUsername =

    /// `\A` и `\z`, а не `^` и `$`: в .NET `$` допускает завершающий перевод
    /// строки `\n`, тогда как PostgreSQL `~ '^[a-z0-9_]{1,32}$'` его отвергает.
    let private pattern = Regex(@"\A[a-z0-9_]{1,32}\z", RegexOptions.CultureInvariant)

    let create (value: string) : Result<NormalizedUsername, NormalizedUsernameError> =
        if not (isNull value) && pattern.IsMatch value then
            Ok(NormalizedUsername value)
        else
            Error NormalizedUsernameError.InvalidFormat

    let value (NormalizedUsername username) : string = username

/// Непрозрачный непустой токен одной автопривязки (ADR-088, п. 6; integration.md).
/// При повторной привязке той же сходки после удаления прежней строки рождается
/// новый токен (генерация живёт в императивной оболочке), поэтому устаревшее
/// подтверждение не гасит новую привязку.
type ClaimToken = private ClaimToken of string

[<RequireQualifiedAccess>]
type ClaimTokenError = | Empty

module ClaimToken =

    let create (value: string) : Result<ClaimToken, ClaimTokenError> =
        if String.IsNullOrWhiteSpace value then Error ClaimTokenError.Empty else Ok(ClaimToken value)

    let value (ClaimToken token) : string = token

/// Состояние самого смотрящего в составе пришедших одной сходки (ADR-088, п. 5).
[<RequireQualifiedAccess>]
type AttendanceViewerState =
    | None
    | Attending
    | Declined

/// Цель удаления из состава: либо привязанная строка по `PersonId`, либо
/// непривязанная строка по нормализованному нику.
[<RequireQualifiedAccess>]
type RemoveAttendeeTarget =
    | Bound of PersonId
    | Unbound of NormalizedUsername

/// Цель добавления в состав: привязанный участник (с опциональным текущим ником
/// для очистки дублирующей непривязанной строки в той же транзакции) либо
/// непривязанный человек по нормализованному нику (ADR-088, п. 3).
[<RequireQualifiedAccess>]
type AddAttendeeTarget =
    | Bound of person: PersonId * cleanupUsername: NormalizedUsername option
    | Unbound of NormalizedUsername

/// Снимок состава пришедших одной сходки для одного смотрящего.
type MeetupAttendance =
    {
        Bound: PersonId list
        Unbound: NormalizedUsername list
        ViewerState: AttendanceViewerState
    }

/// Одна неподтверждённая автопривязка, ожидающая показа человеку.
type PendingClaim =
    {
        MeetupId: MeetupId
        ClaimToken: ClaimToken
    }

/// Доменные инварианты добавления в состав: право ведущего (`Access.actOnBehalf`)
/// проверяется отдельно на уровне среза и сюда не смешивается.
[<RequireQualifiedAccess>]
type AddAttendeeDomainError =
    | MeetupNotFound
    | CancelledMeetup
    | AttendeeDeclined

[<RequireQualifiedAccess>]
type RemoveAttendeeDomainError = | MeetupNotFound

[<RequireQualifiedAccess>]
type DeclineDecision =
    | RecordDecline
    | AlreadyDeclined

[<RequireQualifiedAccess>]
type DeclineDomainError = | NotInAttendance

[<RequireQualifiedAccess>]
type ReturnDecision =
    | RestoreAttendance
    | AlreadyAttending

[<RequireQualifiedAccess>]
type ReturnDomainError =
    | CancelledMeetup
    | NotDeclined

/// Чистые доменные правила состава пришедших (ADR-088, пп. 2–6).
module Attendance =

    /// Состояние смотрящего определяется наличием его привязанной строки и отметки
    /// «Я не был». Оба признака одновременно невозможны при соблюдении транзакционного
    /// инварианта, но привязанная строка имеет приоритет при выводе состояния.
    let viewerState (viewer: PersonId) (bound: Set<PersonId>) (declined: bool) : AttendanceViewerState =
        if Set.contains viewer bound then AttendanceViewerState.Attending
        elif declined then AttendanceViewerState.Declined
        else AttendanceViewerState.None

    /// Проверка состояния сходки до обращения к таблице отказов:
    /// существование, затем запрет добавления на `Cancelled`.
    let decideAddOnMeetup (meetup: MeetupSnapshot option) : Result<unit, AddAttendeeDomainError> =
        match meetup with
        | None -> Error AddAttendeeDomainError.MeetupNotFound
        | Some snapshot when snapshot.Lifecycle = Cancelled -> Error AddAttendeeDomainError.CancelledMeetup
        | Some _ -> Ok()

    /// Полная проверка доменных инвариантов добавления в состав:
    /// существование, `Cancelled`, затем отметка «Я не был» для привязанной цели.
    let decideAdd
        (meetup: MeetupSnapshot option)
        (target: AddAttendeeTarget)
        (isDeclined: bool)
        : Result<unit, AddAttendeeDomainError> =
        match decideAddOnMeetup meetup with
        | Error error -> Error error
        | Ok() ->
            match target with
            | AddAttendeeTarget.Bound _ when isDeclined -> Error AddAttendeeDomainError.AttendeeDeclined
            | AddAttendeeTarget.Bound _
            | AddAttendeeTarget.Unbound _ -> Ok()

    /// Инвариант удаления из состава: существование сходки (удаление открыто и на `Cancelled`).
    let decideRemove (meetup: MeetupSnapshot option) : Result<unit, RemoveAttendeeDomainError> =
        match meetup with
        | None -> Error RemoveAttendeeDomainError.MeetupNotFound
        | Some _ -> Ok()

    /// Решение «Я не был» (ADR-088, п. 5; решение D-2 плана эпика PER-898):
    /// ставит отметку только если человек в привязанном составе; повтор при уже
    /// стоящей отметке идемпотентен; без строки и без отметки — отказ.
    let decideDecline (state: AttendanceViewerState) : Result<DeclineDecision, DeclineDomainError> =
        match state with
        | AttendanceViewerState.Attending -> Ok DeclineDecision.RecordDecline
        | AttendanceViewerState.Declined -> Ok DeclineDecision.AlreadyDeclined
        | AttendanceViewerState.None -> Error DeclineDomainError.NotInAttendance

    /// Решение возврата себя в состав (ADR-088, п. 5):
    /// повтор при уже существующей строке идемпотентен; возврат срабатывает только
    /// поверх существующей отметки «Я не был» на неотменённой сходке.
    let decideReturn
        (lifecycle: MeetupLifecycle)
        (state: AttendanceViewerState)
        : Result<ReturnDecision, ReturnDomainError> =
        match state with
        | AttendanceViewerState.Attending -> Ok ReturnDecision.AlreadyAttending
        | AttendanceViewerState.Declined when lifecycle = Cancelled -> Error ReturnDomainError.CancelledMeetup
        | AttendanceViewerState.Declined -> Ok ReturnDecision.RestoreAttendance
        | AttendanceViewerState.None -> Error ReturnDomainError.NotDeclined
