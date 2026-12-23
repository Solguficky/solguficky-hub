/// Хранилище изменяемых таблиц состава пришедших и отметок «Я не был» (ADR-088).
/// Все операции живут рядом с `meetups` вне неизменяемого журнала `meetup_events`
/// и не порождают доменных событий.
///
/// Доменные решения и проверки прав передаются из срезов функциями-решениями:
/// хранилище владеет только SQL, транзакциями и строгим порядком блокировок
/// (`lockSubjectShared`/`lockSubjectExclusive` -> `meetups FOR SHARE` ->
/// `lockUsernamePair(meetup_id, normalized_username)` -> непривязанная строка
/// `meetup_attendees FOR UPDATE` -> `pg_advisory_xact_lock(meetup_id, person_id)`),
/// который сериализует стирание субъекта по RFC-009 со всеми переходами его
/// состояния и исключает взаимные блокировки.
module Meetups.Infrastructure.AttendanceStore

open System
open System.Data
open System.Threading.Tasks
open Dapper
open Meetups.Domain
open Npgsql

do Db.ensureTypeHandlers ()

[<CLIMutable>]
type private AttendanceSnapshotRow =
    {
        IdentityId: Nullable<Guid>
        NormalizedUsername: string
        IsViewerDeclined: bool
    }

[<CLIMutable>]
type private PendingClaimRow =
    {
        MeetupId: Guid
        ClaimToken: string
    }

[<RequireQualifiedAccess>]
type VisibilityLookupError =
    | Missing
    | NotVisible

type EraseSubjectSummary =
    {
        BoundRowsDeleted: int
        UnboundRowsDeleted: int
        DeclinesDeleted: int
        AddedByCleared: int
    }

[<Literal>]
let private SelectMeetupForShareSql =
    """
    SELECT
        id AS Id,
        author AS Author,
        title AS Title,
        title_entities AS TitleEntities,
        description AS Description,
        description_entities AS DescriptionEntities,
        venue AS Venue,
        kind AS Kind,
        calendar_link AS CalendarLink,
        materials AS Materials,
        lifecycle AS Lifecycle,
        visibility AS Visibility,
        first_published_at AS FirstPublishedAt,
        scheduled_publish_at AS ScheduledPublishAt,
        organizers AS Organizers,
        version AS Version,
        schedule_form AS ScheduleForm,
        schedule_precision AS SchedulePrecision,
        schedule_start_date AS ScheduleStartDate,
        schedule_start_time AS ScheduleStartTime,
        schedule_end_date AS ScheduleEndDate,
        schedule_end_time AS ScheduleEndTime
    FROM meetups
    WHERE id = @id
    FOR SHARE
    """

[<Literal>]
let private SelectVisibleMeetupSql =
    """
    SELECT
        id AS Id,
        author AS Author,
        title AS Title,
        title_entities AS TitleEntities,
        description AS Description,
        description_entities AS DescriptionEntities,
        venue AS Venue,
        kind AS Kind,
        calendar_link AS CalendarLink,
        materials AS Materials,
        lifecycle AS Lifecycle,
        visibility AS Visibility,
        first_published_at AS FirstPublishedAt,
        scheduled_publish_at AS ScheduledPublishAt,
        organizers AS Organizers,
        version AS Version,
        schedule_form AS ScheduleForm,
        schedule_precision AS SchedulePrecision,
        schedule_start_date AS ScheduleStartDate,
        schedule_start_time AS ScheduleStartTime,
        schedule_end_date AS ScheduleEndDate,
        schedule_end_time AS ScheduleEndTime
    FROM meetups
    WHERE (
        visibility = 'visible'
        OR author = @viewer_id
        OR @viewer_id = ANY (organizers)
        OR @can_manage_meetups
    )
      AND id = @id
    """

[<Literal>]
let private SelectVisibleMeetupForShareSql = SelectVisibleMeetupSql + "\nFOR SHARE"

[<Literal>]
let private ExistsMeetupByIdSql =
    "SELECT EXISTS (SELECT 1 FROM meetups WHERE id = @id)"

[<Literal>]
let private LockSubjectSharedSql =
    "SELECT pg_advisory_xact_lock_shared(hashtextextended('meetup_attendance_subject:' || @identity_id::text, 0))"

[<Literal>]
let private LockSubjectExclusiveSql =
    "SELECT pg_advisory_xact_lock(hashtextextended('meetup_attendance_subject:' || @subject_id::text, 0))"

[<Literal>]
let private LockUsernamePairSql =
    "SELECT pg_advisory_xact_lock(hashtextextended('meetup_attendance_username:' || @meetup_id::text || ':' || @normalized_username, 0))"

[<Literal>]
let private LockAttendancePairSql =
    "SELECT pg_advisory_xact_lock(hashtextextended('meetup_attendance:' || @meetup_id::text || ':' || @identity_id::text, 0))"

[<Literal>]
let private LockUnboundAttendeeSql =
    """
    SELECT id
    FROM meetup_attendees
    WHERE meetup_id = @meetup_id
      AND normalized_username = @normalized_username
    FOR UPDATE
    """

/// Единый снимок состава и отметки отказа смотрящего одним SQL-оператором:
/// гарантирует согласованность `identity_ids` и `viewer_state` даже в READ COMMITTED.
[<Literal>]
let private SelectAttendanceSnapshotSql =
    """
    SELECT
        identity_id AS IdentityId,
        normalized_username AS NormalizedUsername,
        FALSE AS IsViewerDeclined
    FROM meetup_attendees
    WHERE meetup_id = @meetup_id
    UNION ALL
    SELECT
        NULL::uuid AS IdentityId,
        NULL::text AS NormalizedUsername,
        TRUE AS IsViewerDeclined
    FROM meetup_attendance_declines
    WHERE meetup_id = @meetup_id
      AND identity_id = @viewer_id
    """

[<Literal>]
let private ExistsBoundAttendeeSql =
    """
    SELECT EXISTS (
        SELECT 1
        FROM meetup_attendees
        WHERE meetup_id = @meetup_id
          AND identity_id = @identity_id
    )
    """

[<Literal>]
let private ExistsDeclineSql =
    """
    SELECT EXISTS (
        SELECT 1
        FROM meetup_attendance_declines
        WHERE meetup_id = @meetup_id
          AND identity_id = @identity_id
    )
    """

[<Literal>]
let private InsertBoundAttendeeSql =
    """
    INSERT INTO meetup_attendees (id, meetup_id, identity_id, added_by, added_at)
    VALUES (@id, @meetup_id, @identity_id, @added_by, @added_at)
    ON CONFLICT (meetup_id, identity_id) WHERE identity_id IS NOT NULL
    DO NOTHING
    """

[<Literal>]
let private InsertUnboundAttendeeSql =
    """
    INSERT INTO meetup_attendees (id, meetup_id, normalized_username, added_by, added_at)
    VALUES (@id, @meetup_id, @normalized_username, @added_by, @added_at)
    ON CONFLICT (meetup_id, normalized_username) WHERE normalized_username IS NOT NULL
    DO NOTHING
    """

[<Literal>]
let private DeleteBoundAttendeeSql =
    """
    DELETE FROM meetup_attendees
    WHERE meetup_id = @meetup_id
      AND identity_id = @identity_id
    """

[<Literal>]
let private DeleteUnboundAttendeeSql =
    """
    DELETE FROM meetup_attendees
    WHERE meetup_id = @meetup_id
      AND normalized_username = @normalized_username
    """

[<Literal>]
let private InsertDeclineSql =
    """
    INSERT INTO meetup_attendance_declines (meetup_id, identity_id, declined_at)
    VALUES (@meetup_id, @identity_id, @declined_at)
    ON CONFLICT (meetup_id, identity_id)
    DO NOTHING
    """

[<Literal>]
let private DeleteDeclineSql =
    """
    DELETE FROM meetup_attendance_declines
    WHERE meetup_id = @meetup_id
      AND identity_id = @identity_id
    """

[<Literal>]
let private SelectClaimCandidateMeetupsSql =
    """
    SELECT DISTINCT a.meetup_id
    FROM meetup_attendees a
    INNER JOIN meetups m ON m.id = a.meetup_id
    WHERE a.normalized_username = @normalized_username
      AND m.visibility = 'visible'
      AND m.lifecycle <> 'cancelled'
    ORDER BY a.meetup_id
    """

[<Literal>]
let private LockClaimableMeetupForShareSql =
    """
    SELECT id
    FROM meetups
    WHERE id = @id
      AND visibility = 'visible'
      AND lifecycle <> 'cancelled'
    FOR SHARE
    """

[<Literal>]
let private DeleteAttendeeByIdSql = "DELETE FROM meetup_attendees WHERE id = @id"

[<Literal>]
let private ClaimAttendeeByIdSql =
    """
    UPDATE meetup_attendees
    SET identity_id = @identity_id,
        normalized_username = NULL,
        claimed_at = @claimed_at,
        claim_token = @claim_token,
        claim_acknowledged_at = NULL
    WHERE id = @id
    """

[<Literal>]
let private SelectUnacknowledgedClaimsSql =
    """
    SELECT
        a.meetup_id AS MeetupId,
        a.claim_token AS ClaimToken
    FROM meetup_attendees a
    INNER JOIN meetups m ON m.id = a.meetup_id
    WHERE a.identity_id = @identity_id
      AND a.claimed_at IS NOT NULL
      AND a.claim_acknowledged_at IS NULL
      AND m.visibility = 'visible'
      AND m.lifecycle <> 'cancelled'
    ORDER BY a.claimed_at, a.meetup_id
    """

[<Literal>]
let private AcknowledgeClaimSql =
    """
    UPDATE meetup_attendees
    SET claim_acknowledged_at = @acknowledged_at
    WHERE meetup_id = @meetup_id
      AND identity_id = @identity_id
      AND claim_token = @claim_token
      AND claimed_at IS NOT NULL
      AND claim_acknowledged_at IS NULL
    """

[<Literal>]
let private SelectConfirmedAttendeesSql =
    """
    SELECT identity_id
    FROM meetup_attendees
    WHERE meetup_id = @meetup_id
      AND identity_id = ANY (@identity_ids)
    """

[<Literal>]
let private EraseUnboundRowsSql =
    "DELETE FROM meetup_attendees WHERE normalized_username = ANY (@usernames)"

[<Literal>]
let private EraseBoundRowsSql =
    "DELETE FROM meetup_attendees WHERE identity_id = @subject_id"

[<Literal>]
let private EraseDeclinesSql =
    "DELETE FROM meetup_attendance_declines WHERE identity_id = @subject_id"

[<Literal>]
let private ClearAddedBySql =
    "UPDATE meetup_attendees SET added_by = NULL WHERE added_by = @subject_id"

let private parseStoredUsername (raw: string) : NormalizedUsername =
    match NormalizedUsername.create raw with
    | Ok username -> username
    | Error _ -> invalidOp $"stored meetup_attendees.normalized_username is malformed: {raw}"

let private parseStoredClaimToken (raw: string) : ClaimToken =
    match ClaimToken.create raw with
    | Ok token -> token
    | Error _ -> invalidOp "stored meetup_attendees.claim_token is empty"

let private lockSubjectShared (connection: NpgsqlConnection) (transaction: NpgsqlTransaction) (personId: Guid) =
    task {
        let! _ =
            connection.ExecuteScalarAsync(
                LockSubjectSharedSql,
                {|
                    identity_id = personId
                |},
                transaction
            )

        return ()
    }

let private lockSubjectExclusive (connection: NpgsqlConnection) (transaction: NpgsqlTransaction) (subjectId: Guid) =
    task {
        let! _ =
            connection.ExecuteScalarAsync(
                LockSubjectExclusiveSql,
                {|
                    subject_id = subjectId
                |},
                transaction
            )

        return ()
    }

let private lockUsernamePair
    (connection: NpgsqlConnection)
    (transaction: NpgsqlTransaction)
    (meetupId: Guid)
    (username: NormalizedUsername)
    =
    task {
        let! _ =
            connection.ExecuteScalarAsync(
                LockUsernamePairSql,
                {|
                    meetup_id = meetupId
                    normalized_username = NormalizedUsername.value username
                |},
                transaction
            )

        return ()
    }

let private lockPair (connection: NpgsqlConnection) (transaction: NpgsqlTransaction) (meetupId: Guid) (personId: Guid) =
    task {
        let! _ =
            connection.ExecuteScalarAsync(
                LockAttendancePairSql,
                {|
                    meetup_id = meetupId
                    identity_id = personId
                |},
                transaction
            )

        return ()
    }

let private readViewerStateLocked
    (connection: NpgsqlConnection)
    (transaction: NpgsqlTransaction)
    (meetupGuid: Guid)
    (viewerId: PersonId)
    : Task<AttendanceViewerState> =
    task {
        let (PersonId viewerGuid) = viewerId
        do! lockPair connection transaction meetupGuid viewerGuid

        let! hasBound =
            connection.ExecuteScalarAsync<bool>(
                ExistsBoundAttendeeSql,
                {|
                    meetup_id = meetupGuid
                    identity_id = viewerGuid
                |},
                transaction
            )

        let! hasDecline =
            connection.ExecuteScalarAsync<bool>(
                ExistsDeclineSql,
                {|
                    meetup_id = meetupGuid
                    identity_id = viewerGuid
                |},
                transaction
            )

        let boundSet = if hasBound then Set.singleton viewerId else Set.empty
        return Attendance.viewerState viewerId boundSet hasDecline
    }

let private readAttendanceInTransaction
    (connection: NpgsqlConnection)
    (transaction: NpgsqlTransaction)
    (meetupId: Guid)
    (viewerId: PersonId)
    : Task<MeetupAttendance> =
    task {
        let (PersonId viewerGuid) = viewerId

        let! rows =
            connection.QueryAsync<AttendanceSnapshotRow>(
                SelectAttendanceSnapshotSql,
                {|
                    meetup_id = meetupId
                    viewer_id = viewerGuid
                |},
                transaction
            )

        let bound = ResizeArray<PersonId>()
        let unbound = ResizeArray<NormalizedUsername>()
        let mutable declined = false

        for row in rows do
            if row.IsViewerDeclined then declined <- true
            elif row.IdentityId.HasValue then bound.Add(PersonId row.IdentityId.Value)
            elif not (isNull row.NormalizedUsername) then unbound.Add(parseStoredUsername row.NormalizedUsername)
            else invalidOp "stored meetup_attendees row has neither identity_id nor normalized_username"

        let boundList = List.ofSeq bound

        return
            {
                Bound = boundList
                Unbound = List.ofSeq unbound
                ViewerState = Attendance.viewerState viewerId (Set.ofList boundList) declined
            }
    }

/// Двухшаговое чтение видимой сходки внутри транзакции: отсутствующая и скрытая
/// сходка исполняют ту же пару SQL-запросов, что и `MeetupReading.read`, не создавая
/// оракула существования по времени.
let private loadVisibleMeetupInTransaction
    (connection: NpgsqlConnection)
    (transaction: NpgsqlTransaction)
    (selectSql: string)
    (viewer: Viewer)
    (MeetupId meetupId)
    : Task<Result<MeetupSnapshot, VisibilityLookupError>> =
    task {
        let (PersonId viewerGuid) = viewer.IdentityId

        let! rows =
            connection.QueryAsync<MeetupRow.MeetupRow>(
                selectSql,
                {|
                    id = meetupId
                    viewer_id = viewerGuid
                    can_manage_meetups = Viewer.canManageMeetups viewer
                |},
                transaction
            )

        let! exists =
            connection.ExecuteScalarAsync<bool>(
                ExistsMeetupByIdSql,
                {|
                    id = meetupId
                |},
                transaction
            )

        match rows |> Seq.map MeetupRow.toSnapshot |> List.ofSeq with
        | [ snapshot ] -> return Ok snapshot
        | [] when exists -> return Error VisibilityLookupError.NotVisible
        | [] -> return Error VisibilityLookupError.Missing
        | _ -> return invalidOp "a primary-key lookup returned more than one meetup"
    }

/// Атомарное чтение видимой сходки и её состава в одной `RepeatableRead`-транзакции:
/// исключает TOCTOU между проверкой видимости и чтением состава.
let readForVisibleMeetup
    (source: NpgsqlDataSource)
    (viewer: Viewer)
    (meetupId: MeetupId)
    : Task<Result<MeetupAttendance, VisibilityLookupError>> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync(IsolationLevel.RepeatableRead)

        match! loadVisibleMeetupInTransaction connection transaction SelectVisibleMeetupSql viewer meetupId with
        | Error visibilityError ->
            do! transaction.CommitAsync()
            return Error visibilityError
        | Ok _ ->
            let (MeetupId meetupGuid) = meetupId
            let! attendance = readAttendanceInTransaction connection transaction meetupGuid viewer.IdentityId
            do! transaction.CommitAsync()
            return Ok attendance
    }

/// Атомарная проверка видимости сходки и подтверждение подмножества `identity_id`
/// в одной `RepeatableRead`-транзакции: исключает TOCTOU между проверкой видимости
/// и чтением привязанного состава (ADR-088, п. 4).
let confirmForVisibleMeetup
    (source: NpgsqlDataSource)
    (viewer: Viewer)
    (meetupId: MeetupId)
    (people: PersonId list)
    : Task<Result<PersonId list, VisibilityLookupError>> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync(IsolationLevel.RepeatableRead)

        match! loadVisibleMeetupInTransaction connection transaction SelectVisibleMeetupSql viewer meetupId with
        | Error visibilityError ->
            do! transaction.CommitAsync()
            return Error visibilityError
        | Ok _ ->
            if List.isEmpty people then
                do! transaction.CommitAsync()
                return Ok []
            else
                let (MeetupId meetupGuid) = meetupId

                let ids =
                    people
                    |> List.map (fun (PersonId id) -> id)
                    |> List.toArray

                let! confirmed =
                    connection.QueryAsync<Guid>(
                        SelectConfirmedAttendeesSql,
                        {|
                            meetup_id = meetupGuid
                            identity_ids = ids
                        |},
                        transaction
                    )

                do! transaction.CommitAsync()
                return Ok(confirmed |> Seq.map PersonId |> List.ofSeq)
    }

/// Транзакция добавления в состав: порядок блокировок `lockSubjectShared` (для Bound) ->
/// `meetups FOR SHARE` -> `lockUsernamePair(meetup_id, username)` ->
/// `lockPair(meetup_id, person_id)` совпадает с `claimPending` и `eraseSubject`.
let runAddTransaction<'Error>
    (source: NpgsqlDataSource)
    (viewer: Viewer)
    (MeetupId meetupId)
    (target: AddAttendeeTarget)
    (newRowId: Guid)
    (now: DateTimeOffset)
    (decideMeetup: MeetupSnapshot option -> Result<unit, 'Error>)
    (decideDecline: bool -> Result<unit, 'Error>)
    : Task<Result<MeetupAttendance, 'Error>> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync()

        match target with
        | AddAttendeeTarget.Bound(PersonId personGuid, _) -> do! lockSubjectShared connection transaction personGuid
        | AddAttendeeTarget.Unbound _ -> ()

        let! row =
            connection.QuerySingleOrDefaultAsync<MeetupRow.MeetupRow>(
                SelectMeetupForShareSql,
                {|
                    id = meetupId
                |},
                transaction
            )

        let existing = if isNull (box row) then None else Some(MeetupRow.toSnapshot row)

        // Решение о праве, существовании и `Cancelled` принимается срезом сразу
        // после одного запроса: чужая, скрытая и отсутствующая сходка проходят
        // одинаковую последовательность запросов.
        match decideMeetup existing with
        | Error error ->
            do! transaction.RollbackAsync()
            return Error error
        | Ok() ->
            let (PersonId actorGuid) = viewer.IdentityId

            match target with
            | AddAttendeeTarget.Bound(PersonId personGuid, cleanupUsername) ->
                // Блокируем ключ `(meetup_id, username)` ДО `lockPair`, даже если
                // непривязанной строки ещё нет: так параллельные `Add(Unbound)` и
                // `claimPending` не вклинятся между `lockPair` и `DELETE` очистки.
                match cleanupUsername with
                | Some username -> do! lockUsernamePair connection transaction meetupId username
                | None -> ()

                do! lockPair connection transaction meetupId personGuid

                let! isDeclined =
                    connection.ExecuteScalarAsync<bool>(
                        ExistsDeclineSql,
                        {|
                            meetup_id = meetupId
                            identity_id = personGuid
                        |},
                        transaction
                    )

                match decideDecline isDeclined with
                | Error error ->
                    do! transaction.RollbackAsync()
                    return Error error
                | Ok() ->
                    let! _ =
                        connection.ExecuteAsync(
                            InsertBoundAttendeeSql,
                            {|
                                id = newRowId
                                meetup_id = meetupId
                                identity_id = personGuid
                                added_by = actorGuid
                                added_at = now
                            |},
                            transaction
                        )

                    match cleanupUsername with
                    | Some username ->
                        let! _ =
                            connection.ExecuteAsync(
                                DeleteUnboundAttendeeSql,
                                {|
                                    meetup_id = meetupId
                                    normalized_username = NormalizedUsername.value username
                                |},
                                transaction
                            )

                        ()
                    | None -> ()

                    let! attendance = readAttendanceInTransaction connection transaction meetupId viewer.IdentityId
                    do! transaction.CommitAsync()
                    return Ok attendance
            | AddAttendeeTarget.Unbound username ->
                do! lockUsernamePair connection transaction meetupId username

                let! _ =
                    connection.ExecuteAsync(
                        InsertUnboundAttendeeSql,
                        {|
                            id = newRowId
                            meetup_id = meetupId
                            normalized_username = NormalizedUsername.value username
                            added_by = actorGuid
                            added_at = now
                        |},
                        transaction
                    )

                let! attendance = readAttendanceInTransaction connection transaction meetupId viewer.IdentityId
                do! transaction.CommitAsync()
                return Ok attendance
    }

let runRemoveTransaction<'Error>
    (source: NpgsqlDataSource)
    (viewer: Viewer)
    (MeetupId meetupId)
    (target: RemoveAttendeeTarget)
    (decideMeetup: MeetupSnapshot option -> Result<unit, 'Error>)
    : Task<Result<MeetupAttendance, 'Error>> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync()

        match target with
        | RemoveAttendeeTarget.Bound(PersonId personGuid) -> do! lockSubjectShared connection transaction personGuid
        | RemoveAttendeeTarget.Unbound _ -> ()

        let! row =
            connection.QuerySingleOrDefaultAsync<MeetupRow.MeetupRow>(
                SelectMeetupForShareSql,
                {|
                    id = meetupId
                |},
                transaction
            )

        let existing = if isNull (box row) then None else Some(MeetupRow.toSnapshot row)

        match decideMeetup existing with
        | Error error ->
            do! transaction.RollbackAsync()
            return Error error
        | Ok() ->
            match target with
            | RemoveAttendeeTarget.Bound(PersonId personGuid) ->
                do! lockPair connection transaction meetupId personGuid

                let! _ =
                    connection.ExecuteAsync(
                        DeleteBoundAttendeeSql,
                        {|
                            meetup_id = meetupId
                            identity_id = personGuid
                        |},
                        transaction
                    )

                ()
            | RemoveAttendeeTarget.Unbound username ->
                do! lockUsernamePair connection transaction meetupId username

                let! _ =
                    connection.ExecuteAsync(
                        DeleteUnboundAttendeeSql,
                        {|
                            meetup_id = meetupId
                            normalized_username = NormalizedUsername.value username
                        |},
                        transaction
                    )

                ()

            let! attendance = readAttendanceInTransaction connection transaction meetupId viewer.IdentityId
            do! transaction.CommitAsync()
            return Ok attendance
    }

let runDeclineTransaction<'Error>
    (source: NpgsqlDataSource)
    (viewer: Viewer)
    (meetupId: MeetupId)
    (now: DateTimeOffset)
    (onNotFound: VisibilityLookupError -> 'Error)
    (decide: AttendanceViewerState -> Result<DeclineDecision, 'Error>)
    : Task<Result<MeetupAttendance, 'Error>> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync()
        let (PersonId viewerGuid) = viewer.IdentityId
        do! lockSubjectShared connection transaction viewerGuid

        match! loadVisibleMeetupInTransaction connection transaction SelectVisibleMeetupForShareSql viewer meetupId with
        | Error visibilityError ->
            do! transaction.RollbackAsync()
            return Error(onNotFound visibilityError)
        | Ok _ ->
            let (MeetupId meetupGuid) = meetupId
            let! currentState = readViewerStateLocked connection transaction meetupGuid viewer.IdentityId

            match decide currentState with
            | Error error ->
                do! transaction.RollbackAsync()
                return Error error
            | Ok DeclineDecision.AlreadyDeclined ->
                let! attendance = readAttendanceInTransaction connection transaction meetupGuid viewer.IdentityId
                do! transaction.CommitAsync()
                return Ok attendance
            | Ok DeclineDecision.RecordDecline ->
                let! _ =
                    connection.ExecuteAsync(
                        DeleteBoundAttendeeSql,
                        {|
                            meetup_id = meetupGuid
                            identity_id = viewerGuid
                        |},
                        transaction
                    )

                let! _ =
                    connection.ExecuteAsync(
                        InsertDeclineSql,
                        {|
                            meetup_id = meetupGuid
                            identity_id = viewerGuid
                            declined_at = now
                        |},
                        transaction
                    )

                let! attendance = readAttendanceInTransaction connection transaction meetupGuid viewer.IdentityId
                do! transaction.CommitAsync()
                return Ok attendance
    }

let runReturnTransaction<'Error>
    (source: NpgsqlDataSource)
    (viewer: Viewer)
    (meetupId: MeetupId)
    (newRowId: Guid)
    (now: DateTimeOffset)
    (onNotFound: VisibilityLookupError -> 'Error)
    (decide: MeetupLifecycle -> AttendanceViewerState -> Result<ReturnDecision, 'Error>)
    : Task<Result<MeetupAttendance, 'Error>> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync()
        let (PersonId viewerGuid) = viewer.IdentityId
        do! lockSubjectShared connection transaction viewerGuid

        match! loadVisibleMeetupInTransaction connection transaction SelectVisibleMeetupForShareSql viewer meetupId with
        | Error visibilityError ->
            do! transaction.RollbackAsync()
            return Error(onNotFound visibilityError)
        | Ok snapshot ->
            let (MeetupId meetupGuid) = meetupId
            let! currentState = readViewerStateLocked connection transaction meetupGuid viewer.IdentityId

            match decide snapshot.Lifecycle currentState with
            | Error error ->
                do! transaction.RollbackAsync()
                return Error error
            | Ok ReturnDecision.AlreadyAttending ->
                let! attendance = readAttendanceInTransaction connection transaction meetupGuid viewer.IdentityId
                do! transaction.CommitAsync()
                return Ok attendance
            | Ok ReturnDecision.RestoreAttendance ->
                let! _ =
                    connection.ExecuteAsync(
                        DeleteDeclineSql,
                        {|
                            meetup_id = meetupGuid
                            identity_id = viewerGuid
                        |},
                        transaction
                    )

                let! _ =
                    connection.ExecuteAsync(
                        InsertBoundAttendeeSql,
                        {|
                            id = newRowId
                            meetup_id = meetupGuid
                            identity_id = viewerGuid
                            added_by = viewerGuid
                            added_at = now
                        |},
                        transaction
                    )

                let! attendance = readAttendanceInTransaction connection transaction meetupGuid viewer.IdentityId
                do! transaction.CommitAsync()
                return Ok attendance
    }

let claimPending
    (source: NpgsqlDataSource)
    (PersonId viewerGuid)
    (username: NormalizedUsername option)
    (newClaimToken: unit -> ClaimToken)
    (now: DateTimeOffset)
    : Task<PendingClaim list> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync()
        do! lockSubjectShared connection transaction viewerGuid

        match username with
        | Some normalized ->
            let! candidateMeetups =
                connection.QueryAsync<Guid>(
                    SelectClaimCandidateMeetupsSql,
                    {|
                        normalized_username = NormalizedUsername.value normalized
                    |},
                    transaction
                )

            for candidateMeetupId in candidateMeetups do
                let! lockedMeetups =
                    connection.QueryAsync<Guid>(
                        LockClaimableMeetupForShareSql,
                        {|
                            id = candidateMeetupId
                        |},
                        transaction
                    )

                if not (Seq.isEmpty lockedMeetups) then
                    do! lockUsernamePair connection transaction candidateMeetupId normalized

                    let! unboundRowIds =
                        connection.QueryAsync<Guid>(
                            LockUnboundAttendeeSql,
                            {|
                                meetup_id = candidateMeetupId
                                normalized_username = NormalizedUsername.value normalized
                            |},
                            transaction
                        )

                    for unboundRowId in unboundRowIds do
                        do! lockPair connection transaction candidateMeetupId viewerGuid

                        let! hasBound =
                            connection.ExecuteScalarAsync<bool>(
                                ExistsBoundAttendeeSql,
                                {|
                                    meetup_id = candidateMeetupId
                                    identity_id = viewerGuid
                                |},
                                transaction
                            )

                        let! hasDecline =
                            connection.ExecuteScalarAsync<bool>(
                                ExistsDeclineSql,
                                {|
                                    meetup_id = candidateMeetupId
                                    identity_id = viewerGuid
                                |},
                                transaction
                            )

                        if hasBound || hasDecline then
                            let! _ =
                                connection.ExecuteAsync(
                                    DeleteAttendeeByIdSql,
                                    {|
                                        id = unboundRowId
                                    |},
                                    transaction
                                )

                            ()
                        else
                            let token = newClaimToken ()

                            let! _ =
                                connection.ExecuteAsync(
                                    ClaimAttendeeByIdSql,
                                    {|
                                        id = unboundRowId
                                        identity_id = viewerGuid
                                        claimed_at = now
                                        claim_token = ClaimToken.value token
                                    |},
                                    transaction
                                )

                            ()
        | None -> ()

        let! claimRows =
            connection.QueryAsync<PendingClaimRow>(
                SelectUnacknowledgedClaimsSql,
                {|
                    identity_id = viewerGuid
                |},
                transaction
            )

        do! transaction.CommitAsync()

        return
            claimRows
            |> Seq.map (fun row ->
                ({
                    MeetupId = MeetupId row.MeetupId
                    ClaimToken = parseStoredClaimToken row.ClaimToken
                }
                : PendingClaim)
            )
            |> List.ofSeq
    }

/// Сортировка пар по `(meetup_id, claim_token)` задаёт единый порядок блокировок
/// при параллельных подтверждениях одного зрителя с разным порядком списка.
let acknowledgeClaims
    (source: NpgsqlDataSource)
    (PersonId viewerGuid)
    (claims: PendingClaim list)
    (now: DateTimeOffset)
    : Task<unit> =
    task {
        let ordered =
            claims
            |> List.distinct
            |> List.sortBy (fun claim ->
                let (MeetupId id) = claim.MeetupId
                id, ClaimToken.value claim.ClaimToken
            )

        if not (List.isEmpty ordered) then
            use! connection = source.OpenConnectionAsync()
            use! transaction = connection.BeginTransactionAsync()
            do! lockSubjectShared connection transaction viewerGuid

            for claim in ordered do
                let (MeetupId meetupGuid) = claim.MeetupId

                let! _ =
                    connection.ExecuteAsync(
                        AcknowledgeClaimSql,
                        {|
                            meetup_id = meetupGuid
                            identity_id = viewerGuid
                            claim_token = ClaimToken.value claim.ClaimToken
                            acknowledged_at = now
                        |},
                        transaction
                    )

                ()

            do! transaction.CommitAsync()
    }

/// Стирание субъекта по RFC-009 (ADR-088, п. 7; решение D-3 плана эпика PER-898):
/// берёт эксклюзивную субъектную advisory-блокировку (`lockSubjectExclusive`),
/// сериализующую стирание со всеми переходами состояния субъекта (`add`, `remove`,
/// `decline`, `return`, `claim`, `acknowledge`), затем одной транзакцией удаляет
/// непривязанные строки по явно названным никам, привязанные строки субъекта и
/// его отметки «Я не был», а в чужих строках состава обнуляет `added_by`.
/// Неизменяемый журнал `meetup_events` не затрагивается.
let eraseSubject
    (source: NpgsqlDataSource)
    (PersonId subjectGuid)
    (usernames: NormalizedUsername list)
    : Task<EraseSubjectSummary> =
    task {
        use! connection = source.OpenConnectionAsync()
        use! transaction = connection.BeginTransactionAsync()
        do! lockSubjectExclusive connection transaction subjectGuid

        let! unboundDeleted =
            task {
                if List.isEmpty usernames then
                    return 0
                else
                    let names =
                        usernames
                        |> List.map NormalizedUsername.value
                        |> List.toArray

                    return!
                        connection.ExecuteAsync(
                            EraseUnboundRowsSql,
                            {|
                                usernames = names
                            |},
                            transaction
                        )
            }

        let! boundDeleted =
            connection.ExecuteAsync(
                EraseBoundRowsSql,
                {|
                    subject_id = subjectGuid
                |},
                transaction
            )

        let! declinesDeleted =
            connection.ExecuteAsync(
                EraseDeclinesSql,
                {|
                    subject_id = subjectGuid
                |},
                transaction
            )

        let! addedByCleared =
            connection.ExecuteAsync(
                ClearAddedBySql,
                {|
                    subject_id = subjectGuid
                |},
                transaction
            )

        do! transaction.CommitAsync()

        return
            {
                BoundRowsDeleted = boundDeleted
                UnboundRowsDeleted = unboundDeleted
                DeclinesDeleted = declinesDeleted
                AddedByCleared = addedByCleared
            }
    }
