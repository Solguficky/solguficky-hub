namespace Meetups.IntegrationTests.Scenarios

open System
open Meetups.IntegrationTests.Infrastructure
open Npgsql
open Swensen.Unquote
open Xunit

module SchemaSql =
    let absent: obj = DBNull.Value

    let applyIsolated () =
        let db = new IsolatedDatabase()

        try
            Meetups.Migrations.apply db.ConnectionString
            db
        with _ ->
            (db :> IDisposable).Dispose()
            reraise ()

    let exec (dsn: string) (sql: string) (parameters: (string * obj) list) =
        use conn = new NpgsqlConnection(dsn)
        conn.Open()
        use command = new NpgsqlCommand(sql, conn)

        for name, value in parameters do
            command.Parameters.AddWithValue(name, value)
            |> ignore

        command.ExecuteNonQuery() |> ignore

    let scalar<'T> (dsn: string) (sql: string) (parameters: (string * obj) list) =
        use conn = new NpgsqlConnection(dsn)
        conn.Open()
        use command = new NpgsqlCommand(sql, conn)

        for name, value in parameters do
            command.Parameters.AddWithValue(name, value)
            |> ignore

        command.ExecuteScalar() :?> 'T

    let queryIds (dsn: string) (sql: string) (parameters: (string * obj) list) =
        use conn = new NpgsqlConnection(dsn)
        conn.Open()
        use command = new NpgsqlCommand(sql, conn)

        for name, value in parameters do
            command.Parameters.AddWithValue(name, value)
            |> ignore

        use reader = command.ExecuteReader()

        [
            while reader.Read() do
                reader.GetGuid(0)
        ]

    let isCheckViolation (ex: exn) =
        match ex with
        | :? PostgresException as pg -> pg.SqlState = "23514"
        | _ -> false

    let isUniqueViolation (ex: exn) =
        match ex with
        | :? PostgresException as pg -> pg.SqlState = "23505"
        | _ -> false

    let attempt (action: unit -> unit) =
        try
            action ()
            None
        with ex ->
            Some ex

    let isForeignKeyViolation (ex: exn) =
        match ex with
        | :? PostgresException as pg -> pg.SqlState = "23503"
        | _ -> false

    /// Каждая колонка — параметр, включая lifecycle и version: пока они стояли
    /// литералами в SQL, свои CHECK нельзя было проверить ни одним тестом.
    let insertMeetupRow
        (dsn: string)
        (id: Guid)
        (lifecycle: string)
        (visibility: string)
        (version: int)
        (firstPublishedAt: obj)
        (scheduledPublishAt: obj)
        (form: string)
        (precision: obj)
        (startDate: obj)
        (startTime: obj)
        (endDate: obj)
        (endTime: obj)
        =
        exec
            dsn
            """
            INSERT INTO meetups (
                id, author, organizers, lifecycle, visibility, version,
                first_published_at, scheduled_publish_at,
                schedule_form, schedule_precision,
                schedule_start_date, schedule_start_time,
                schedule_end_date, schedule_end_time
            ) VALUES (
                @id, @author, ARRAY[@author], @lifecycle, @visibility, @version,
                @first_published_at, @scheduled_publish_at,
                @form, @precision,
                @start_date, @start_time,
                @end_date, @end_time
            )
            """
            [
                "id", box id
                "author", box (Guid.Parse("0199c0de-0000-7000-8000-00000000000a"))
                "lifecycle", box lifecycle
                "visibility", box visibility
                "version", box version
                "first_published_at", firstPublishedAt
                "scheduled_publish_at", scheduledPublishAt
                "form", box form
                "precision", precision
                "start_date", startDate
                "start_time", startTime
                "end_date", endDate
                "end_time", endTime
            ]

    let insertMeetup
        (dsn: string)
        (id: Guid)
        (visibility: string)
        (firstPublishedAt: obj)
        (scheduledPublishAt: obj)
        (form: string)
        (precision: obj)
        (startDate: obj)
        (startTime: obj)
        (endDate: obj)
        (endTime: obj)
        =
        insertMeetupRow
            dsn
            id
            "planned"
            visibility
            1
            firstPublishedAt
            scheduledPublishAt
            form
            precision
            startDate
            startTime
            endDate
            endTime

    let insertNoDate (dsn: string) (id: Guid) (visibility: string) (firstPublishedAt: obj) (scheduledPublishAt: obj) =
        insertMeetup dsn id visibility firstPublishedAt scheduledPublishAt "no_date" absent absent absent absent absent

    let insertEventRow
        (dsn: string)
        (eventId: Guid)
        (meetupId: Guid)
        (version: int)
        (eventType: string)
        (payload: string)
        =
        // Повод материала без идентификатора схема не примет
        // (`meetup_events_material_id_occasion`), поэтому помощник, пишущий
        // допустимую строку, ставит его сам: сценариям схемы материал не важен.
        let materialId: obj =
            match eventType with
            | "meetup_material_attached"
            | "meetup_material_removed" -> box (Guid.Parse("0199c0de-0000-7000-8000-0000000000a1"))
            | _ -> absent

        exec
            dsn
            """
            INSERT INTO meetup_events (
                event_id, meetup_id, version, event_type, payload, performed_by, occurred_at, material_id
            ) VALUES (
                @event_id, @meetup_id, @version, @event_type, CAST(@payload AS jsonb), @performed_by, @occurred_at,
                @material_id
            )
            """
            [
                "event_id", box eventId
                "meetup_id", box meetupId
                "version", box version
                "event_type", box eventType
                "payload", box payload
                "performed_by", box (Guid.Parse("0199c0de-0000-7000-8000-00000000000a"))
                "occurred_at", box (DateTimeOffset.Parse("2026-09-06T12:00:00Z"))
                "material_id", materialId
            ]

    let insertEvent (dsn: string) (eventId: Guid) (meetupId: Guid) (version: int) (eventType: string) =
        insertEventRow dsn eventId meetupId version eventType "{}"

type SchemaTests() =
    [<Fact>]
    member _.``Apply succeeds twice on a clean database``() =
        use db = SchemaSql.applyIsolated ()
        Meetups.Migrations.apply db.ConnectionString

        let count =
            SchemaSql.scalar<int64> db.ConnectionString "SELECT COUNT(*) FROM meetups_schema_versions" []

        test <@ count = int64 (Meetups.Migrations.list ()).Length @>

    [<Fact>]
    member _.``Schema SQL is idempotent without the journal``() =
        use db = SchemaSql.applyIsolated ()
        SchemaSql.exec db.ConnectionString "DELETE FROM meetups_schema_versions" []
        Meetups.Migrations.apply db.ConnectionString

        let tables =
            SchemaSql.scalar<int64>
                db.ConnectionString
                """
                SELECT COUNT(*) FROM information_schema.tables
                WHERE table_schema = 'public'
                  AND table_name IN ('meetups', 'meetup_events')
                """
                []

        let journal =
            SchemaSql.scalar<int64> db.ConnectionString "SELECT COUNT(*) FROM meetups_schema_versions" []

        test
            <@
                tables = 2L
                && journal = int64 (Meetups.Migrations.list ()).Length
            @>

    [<Fact>]
    member _.``Concurrent apply finishes without error``() =
        use db = new IsolatedDatabase()

        [|
            async { Meetups.Migrations.apply db.ConnectionString }
            async { Meetups.Migrations.apply db.ConnectionString }
        |]
        |> Async.Parallel
        |> Async.RunSynchronously
        |> ignore

        let count =
            SchemaSql.scalar<int64> db.ConnectionString "SELECT COUNT(*) FROM meetups_schema_versions" []

        test <@ count = int64 (Meetups.Migrations.list ()).Length @>

    [<Fact>]
    member _.``A day schedule cannot carry a start time``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertMeetup
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000001"))
                    "hidden"
                    SchemaSql.absent
                    SchemaSql.absent
                    "fixed"
                    "day"
                    (DateOnly.Parse("2026-09-06"))
                    (TimeOnly.Parse("18:00"))
                    SchemaSql.absent
                    SchemaSql.absent

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``An interval cannot end before it starts``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertMeetup
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000002"))
                    "hidden"
                    SchemaSql.absent
                    SchemaSql.absent
                    "fixed"
                    "interval"
                    (DateOnly.Parse("2026-09-06"))
                    (TimeOnly.Parse("20:00"))
                    (DateOnly.Parse("2026-09-06"))
                    (TimeOnly.Parse("18:00"))

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``An interval cannot drop the end time``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertMeetup
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000003"))
                    "hidden"
                    SchemaSql.absent
                    SchemaSql.absent
                    "tentative"
                    "interval"
                    (DateOnly.Parse("2026-09-06"))
                    (TimeOnly.Parse("18:00"))
                    (DateOnly.Parse("2026-09-06"))
                    SchemaSql.absent

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A no-date schedule cannot carry a calendar date``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertMeetup
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000004"))
                    "hidden"
                    SchemaSql.absent
                    SchemaSql.absent
                    "no_date"
                    SchemaSql.absent
                    (DateOnly.Parse("2026-09-06"))
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``Every accepted schedule form can be stored``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString

        SchemaSql.insertNoDate
            dsn
            (Guid.Parse("0199c0de-0000-7000-8000-000000000010"))
            "hidden"
            SchemaSql.absent
            SchemaSql.absent

        SchemaSql.insertMeetup
            dsn
            (Guid.Parse("0199c0de-0000-7000-8000-000000000011"))
            "hidden"
            SchemaSql.absent
            SchemaSql.absent
            "tentative"
            "day"
            (DateOnly.Parse("2026-09-07"))
            SchemaSql.absent
            SchemaSql.absent
            SchemaSql.absent

        SchemaSql.insertMeetup
            dsn
            (Guid.Parse("0199c0de-0000-7000-8000-000000000012"))
            "hidden"
            SchemaSql.absent
            SchemaSql.absent
            "fixed"
            "day_start"
            (DateOnly.Parse("2026-09-08"))
            (TimeOnly.Parse("19:30"))
            SchemaSql.absent
            SchemaSql.absent

        SchemaSql.insertMeetup
            dsn
            (Guid.Parse("0199c0de-0000-7000-8000-000000000013"))
            "visible"
            (DateTimeOffset.Parse("2026-09-01T10:00:00Z"))
            SchemaSql.absent
            "fixed"
            "interval"
            (DateOnly.Parse("2026-09-09"))
            (TimeOnly.Parse("18:00"))
            (DateOnly.Parse("2026-09-09"))
            (TimeOnly.Parse("22:00"))

        let count = SchemaSql.scalar<int64> dsn "SELECT COUNT(*) FROM meetups" []
        test <@ count = 4L @>

    [<Fact>]
    member _.``Hidden drafts and unpublished meetups are distinct in a query``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let draft = Guid.Parse("0199c0de-0000-7000-8000-000000000021")
        let unpublished = Guid.Parse("0199c0de-0000-7000-8000-000000000022")

        SchemaSql.insertNoDate dsn draft "hidden" SchemaSql.absent SchemaSql.absent

        SchemaSql.insertNoDate dsn unpublished "hidden" (DateTimeOffset.Parse("2026-09-01T10:00:00Z")) SchemaSql.absent

        let drafts =
            SchemaSql.queryIds
                dsn
                "SELECT id FROM meetups WHERE visibility = 'hidden' AND first_published_at IS NULL"
                []

        let unpublishedRows =
            SchemaSql.queryIds
                dsn
                "SELECT id FROM meetups WHERE visibility = 'hidden' AND first_published_at IS NOT NULL"
                []

        test <@ drafts = [ draft ] @>
        test <@ unpublishedRows = [ unpublished ] @>

    [<Fact>]
    member _.``A visible meetup cannot omit the first publication mark``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertNoDate
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000024"))
                    "visible"
                    SchemaSql.absent
                    SchemaSql.absent

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A visible meetup cannot keep a scheduled publication moment``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertNoDate
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000023"))
                    "visible"
                    (DateTimeOffset.Parse("2026-09-01T10:00:00Z"))
                    (DateTimeOffset.Parse("2026-09-10T10:00:00Z"))

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    /// Отменённая сходка не оставляет назначенного момента: поле очищает применение
    /// события, а ограничение держит то же свойство строки независимо от кода
    /// (PER-204).
    [<Fact>]
    member _.``A cancelled meetup cannot keep a scheduled publication moment``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            try
                SchemaSql.insertMeetupRow
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000025"))
                    "cancelled"
                    "hidden"
                    1
                    SchemaSql.absent
                    (DateTimeOffset.Parse("2026-09-10T10:00:00Z"))
                    "no_date"
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent

                None
            with ex ->
                Some ex

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``Due publication moments are selected without visible rows``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let due = Guid.Parse("0199c0de-0000-7000-8000-000000000031")
        let later = Guid.Parse("0199c0de-0000-7000-8000-000000000032")
        let visible = Guid.Parse("0199c0de-0000-7000-8000-000000000033")

        SchemaSql.insertNoDate dsn due "hidden" SchemaSql.absent (DateTimeOffset.Parse("2026-09-06T11:00:00Z"))

        SchemaSql.insertNoDate dsn later "hidden" SchemaSql.absent (DateTimeOffset.Parse("2026-09-06T13:00:00Z"))

        SchemaSql.insertNoDate dsn visible "visible" (DateTimeOffset.Parse("2026-09-01T10:00:00Z")) SchemaSql.absent

        let found =
            SchemaSql.queryIds
                dsn
                """
                SELECT id FROM meetups
                WHERE visibility = 'hidden'
                  AND scheduled_publish_at IS NOT NULL
                  AND scheduled_publish_at <= @now
                ORDER BY scheduled_publish_at
                """
                [
                    "now", box (DateTimeOffset.Parse("2026-09-06T12:00:00Z"))
                ]

        test <@ found = [ due ] @>

    [<Fact>]
    member _.``Visible meetups are listed without hidden rows``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let hidden = Guid.Parse("0199c0de-0000-7000-8000-000000000041")
        let first = Guid.Parse("0199c0de-0000-7000-8000-000000000042")
        let second = Guid.Parse("0199c0de-0000-7000-8000-000000000043")

        SchemaSql.insertNoDate dsn hidden "hidden" SchemaSql.absent SchemaSql.absent

        SchemaSql.insertMeetup
            dsn
            first
            "visible"
            (DateTimeOffset.Parse("2026-09-01T10:00:00Z"))
            SchemaSql.absent
            "fixed"
            "day"
            (DateOnly.Parse("2026-09-08"))
            SchemaSql.absent
            SchemaSql.absent
            SchemaSql.absent

        SchemaSql.insertMeetup
            dsn
            second
            "visible"
            (DateTimeOffset.Parse("2026-09-01T10:00:00Z"))
            SchemaSql.absent
            "fixed"
            "day"
            (DateOnly.Parse("2026-09-10"))
            SchemaSql.absent
            SchemaSql.absent
            SchemaSql.absent

        let found =
            SchemaSql.queryIds
                dsn
                """
                SELECT id FROM meetups
                WHERE visibility = 'visible'
                ORDER BY schedule_start_date ASC NULLS LAST, schedule_start_time ASC NULLS LAST
                """
                []

        test <@ found = [ first; second ] @>

    [<Fact>]
    member _.``Journal events are addressed by event_id and ordered by position``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000051")
        let firstEvent = Guid.Parse("0199c0de-0000-7000-8000-000000000061")
        let secondEvent = Guid.Parse("0199c0de-0000-7000-8000-000000000062")

        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent
        SchemaSql.insertEvent dsn firstEvent meetupId 1 "meetup_created"
        SchemaSql.insertEvent dsn secondEvent meetupId 2 "meetup_changed"

        let ordered =
            SchemaSql.queryIds dsn "SELECT event_id FROM meetup_events ORDER BY position" []

        test <@ ordered = [ firstEvent; secondEvent ] @>

        let duplicateId =
            try
                SchemaSql.insertEvent dsn firstEvent meetupId 3 "meetup_published"
                None
            with ex ->
                Some ex

        test
            <@
                duplicateId
                |> Option.exists SchemaSql.isUniqueViolation
            @>

        let duplicateVersion =
            try
                SchemaSql.insertEvent
                    dsn
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000063"))
                    meetupId
                    2
                    "meetup_published"

                None
            with ex ->
                Some ex

        test
            <@
                duplicateVersion
                |> Option.exists SchemaSql.isUniqueViolation
            @>

    [<Fact>]
    member _.``Pending dispatch survives reversed commit order``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let firstMeetup = Guid.Parse("0199c0de-0000-7000-8000-000000000081")
        let secondMeetup = Guid.Parse("0199c0de-0000-7000-8000-000000000082")
        let firstEvent = Guid.Parse("0199c0de-0000-7000-8000-000000000091")
        let secondEvent = Guid.Parse("0199c0de-0000-7000-8000-000000000092")

        use firstTransaction = new CommandTransaction(dsn)
        let firstPosition = firstTransaction.Insert(firstMeetup, firstEvent)

        use secondTransaction = new CommandTransaction(dsn)
        let secondPosition = secondTransaction.Insert(secondMeetup, secondEvent)
        secondTransaction.Commit()

        let dispatched = DispatchScenario.simulateDispatch dsn
        firstTransaction.Commit()

        let missedByHighWater = DispatchScenario.eventsAfter dsn secondPosition
        let pending = DispatchScenario.pendingEvents dsn

        test
            <@
                firstPosition < secondPosition
                && dispatched = [ secondEvent ]
                && missedByHighWater = []
                && pending = [ firstEvent ]
            @>

    [<Fact>]
    member _.``The dispatch mark moves while the event record stays put``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000083")
        let eventId = Guid.Parse("0199c0de-0000-7000-8000-000000000093")

        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent
        SchemaSql.insertEvent dsn eventId meetupId 1 "meetup_created"

        let before = DispatchScenario.readRecord dsn eventId
        let markBefore = DispatchScenario.readDispatchMark dsn eventId
        let dispatched = DispatchScenario.simulateDispatch dsn
        let after = DispatchScenario.readRecord dsn eventId
        let markAfter = DispatchScenario.readDispatchMark dsn eventId

        test
            <@
                dispatched = [ eventId ]
                && after = before
                && markBefore = None
                && markAfter = Some DispatchScenario.dispatchedAt
            @>

    [<Fact>]
    member _.``The event record can be neither rewritten nor deleted``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000084")
        let eventId = Guid.Parse("0199c0de-0000-7000-8000-000000000094")
        let rejectedEvent = Guid.Parse("0199c0de-0000-7000-8000-000000000096")

        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent
        SchemaSql.insertEvent dsn eventId meetupId 1 "meetup_created"

        let rewrite = DispatchScenario.recordUpdateCode dsn eventId
        let delete = DispatchScenario.rowDeleteCode dsn eventId
        let truncate = DispatchScenario.tableTruncateCode dsn
        let ordinaryCheck = DispatchScenario.checkViolationCode dsn meetupId rejectedEvent

        test
            <@
                rewrite = Some "MT001"
                && delete = Some "MT002"
                && truncate = Some "MT002"
                && ordinaryCheck = Some "23514"
            @>

    [<Fact>]
    member _.``Rolling back a command transaction removes state and event``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000085")
        let eventId = Guid.Parse("0199c0de-0000-7000-8000-000000000095")

        do
            use transaction = new CommandTransaction(dsn)
            transaction.Insert(meetupId, eventId) |> ignore

        let counts = DispatchScenario.recordCounts dsn meetupId eventId
        test <@ counts = (0L, 0L) @>

    [<Fact>]
    member _.``A meetup cannot carry a lifecycle outside the contract``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertMeetupRow
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000071"))
                    "archived"
                    "hidden"
                    1
                    SchemaSql.absent
                    SchemaSql.absent
                    "no_date"
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A meetup cannot carry a visibility outside the contract``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertMeetupRow
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000072"))
                    "planned"
                    "secret"
                    1
                    SchemaSql.absent
                    SchemaSql.absent
                    "no_date"
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A meetup version cannot start below one``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertMeetupRow
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000073"))
                    "planned"
                    "hidden"
                    0
                    SchemaSql.absent
                    SchemaSql.absent
                    "no_date"
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    /// LocalTime контракта не представляет секунды, поэтому 18:00:30 — состояние,
    /// которого в снимке быть не может, и схема обязана его отвергнуть сама.
    [<Fact>]
    member _.``A schedule time cannot carry seconds``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertMeetup
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000074"))
                    "hidden"
                    SchemaSql.absent
                    SchemaSql.absent
                    "fixed"
                    "day_start"
                    (DateOnly.Parse("2026-09-06"))
                    (TimeOnly.Parse("18:00:30"))
                    SchemaSql.absent
                    SchemaSql.absent
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A journal event cannot carry a type outside the contract``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000075")
        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertEvent
                    dsn
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000076"))
                    meetupId
                    1
                    "meetup_deleted"
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A journal payload cannot be anything but an object``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000077")
        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertEventRow
                    dsn
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000078"))
                    meetupId
                    1
                    "meetup_created"
                    "[]"
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    [<Fact>]
    member _.``A journal event cannot reference a missing meetup``() =
        use db = SchemaSql.applyIsolated ()

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.insertEvent
                    db.ConnectionString
                    (Guid.Parse("0199c0de-0000-7000-8000-000000000079"))
                    (Guid.Parse("0199c0de-0000-7000-8000-00000000007a"))
                    1
                    "meetup_created"
            )

        test
            <@
                thrown
                |> Option.exists SchemaSql.isForeignKeyViolation
            @>

    /// Материалы — массив в колонке состояния: порядок коллекции держит порядок
    /// элементов, а не отдельная таблица. Объект или скаляр в колонке — порча,
    /// которую схема обязана отвергнуть сама.
    [<Fact>]
    member _.``A material collection cannot be anything but an array``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let id = Guid.Parse("0199c0de-0000-7000-8000-00000000007b")

        SchemaSql.insertNoDate dsn id "hidden" SchemaSql.absent SchemaSql.absent

        let thrown =
            SchemaSql.attempt (fun () ->
                SchemaSql.exec dsn "UPDATE meetups SET materials = '{}'::jsonb WHERE id = @id" [ "id", box id ]
            )

        test <@ thrown |> Option.exists SchemaSql.isCheckViolation @>

    /// Миграция материалов расширяет перечисление поводов: строка с новым именем
    /// записывается, а подтвердить это может только настоящая база.
    [<Fact>]
    member _.``The journal admits the material events``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let id = Guid.Parse("0199c0de-0000-7000-8000-00000000007c")

        SchemaSql.insertNoDate dsn id "hidden" SchemaSql.absent SchemaSql.absent
        SchemaSql.insertEvent dsn (Guid.Parse("0199c0de-0000-7000-8000-00000000007d")) id 1 "meetup_material_attached"
        SchemaSql.insertEvent dsn (Guid.Parse("0199c0de-0000-7000-8000-00000000007e")) id 2 "meetup_material_removed"

        let count =
            SchemaSql.scalar<int64> dsn "SELECT COUNT(*) FROM meetup_events WHERE meetup_id = @id" [ "id", box id ]

        test <@ count = 2L @>

    /// Миграция 008: `request_id` — часть неизменяемой записи, а не подвижная
    /// отметка, и схема отвергает пустое и слишком длинное значение. Граница строже
    /// схемы, поэтому всё, что пишет команда, схема примет.
    [<Fact>]
    member _.``The request id of an event can be neither rewritten nor stored malformed``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-000000000085")
        let eventId = Guid.Parse("0199c0de-0000-7000-8000-000000000095")

        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent
        SchemaSql.insertEvent dsn eventId meetupId 1 "meetup_created"

        let rewrite = DispatchScenario.requestIdUpdateCode dsn eventId
        let blank = DispatchScenario.requestIdStoreCode dsn eventId "  "
        let oversized = DispatchScenario.requestIdStoreCode dsn eventId (String('r', 129))

        test
            <@
                rewrite = Some "MT001"
                && blank = Some "23514"
                && oversized = Some "23514"
            @>

    /// Миграция 012: таблицы состава пришедших и отметок «Я не был» идемпотентны,
    /// держат взаимное исключение цели, формат ника, согласованность автопривязки,
    /// частичную уникальность и ссылку на `meetups`.
    [<Fact>]
    member _.``Attendance tables enforce mutual exclusion, uniqueness, claim consistency and foreign keys``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let meetupId = Guid.Parse("0199c0de-0000-7000-8000-0000000000c1")
        let personId = Guid.Parse("0199c0de-0000-7000-8000-0000000000c2")
        let now = DateTimeOffset.Parse("2026-12-20T12:00:00Z")

        SchemaSql.insertNoDate dsn meetupId "hidden" SchemaSql.absent SchemaSql.absent

        let insertAttendee
            (rowId: Guid)
            (targetMeetup: Guid)
            (identity: obj)
            (username: obj)
            (claimedAt: obj)
            (claimToken: obj)
            (ackAt: obj)
            =
            SchemaSql.exec
                dsn
                """
                INSERT INTO meetup_attendees (
                    id, meetup_id, identity_id, normalized_username, added_by, added_at,
                    claimed_at, claim_token, claim_acknowledged_at
                ) VALUES (
                    @id, @meetup_id, @identity_id, @normalized_username, NULL, @added_at,
                    @claimed_at, @claim_token, @ack_at
                )
                """
                [
                    "id", box rowId
                    "meetup_id", box targetMeetup
                    "identity_id", identity
                    "normalized_username", username
                    "added_at", box now
                    "claimed_at", claimedAt
                    "claim_token", claimToken
                    "ack_at", ackAt
                ]

        // Валидные привязанная и непривязанная строки принимаются.
        insertAttendee
            (Guid.CreateVersion7())
            meetupId
            (box personId)
            SchemaSql.absent
            SchemaSql.absent
            SchemaSql.absent
            SchemaSql.absent

        insertAttendee
            (Guid.CreateVersion7())
            meetupId
            SchemaSql.absent
            (box "guest_42")
            SchemaSql.absent
            SchemaSql.absent
            SchemaSql.absent

        // Оба поля пустые или оба заданы — CHECK.
        let neitherTarget =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        let bothTargets =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    (box personId)
                    (box "guest_99")
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        // Ненормализованный ник — CHECK.
        let badUsername =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    SchemaSql.absent
                    (box "@Guest")
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        // Дубль по identity_id и по normalized_username — UNIQUE.
        let dupBound =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    (box personId)
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        let dupUnbound =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    SchemaSql.absent
                    (box "guest_42")
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        // Несогласованные отметки автопривязки — CHECK.
        let claimedWithoutToken =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    (box (Guid.CreateVersion7()))
                    SchemaSql.absent
                    (box now)
                    SchemaSql.absent
                    SchemaSql.absent
            )

        let ackWithoutClaim =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    meetupId
                    (box (Guid.CreateVersion7()))
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    (box now)
            )

        // Ссылка на отсутствующую сходку — FK.
        let missingMeetup =
            SchemaSql.attempt (fun () ->
                insertAttendee
                    (Guid.CreateVersion7())
                    (Guid.CreateVersion7())
                    (box personId)
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
                    SchemaSql.absent
            )

        // Таблица отказов: повтор (meetup_id, identity_id) — UNIQUE, чужая сходка — FK.
        SchemaSql.exec
            dsn
            "INSERT INTO meetup_attendance_declines (meetup_id, identity_id, declined_at) VALUES (@m, @p, @at)"
            [
                "m", box meetupId
                "p", box personId
                "at", box now
            ]

        let dupDecline =
            SchemaSql.attempt (fun () ->
                SchemaSql.exec
                    dsn
                    "INSERT INTO meetup_attendance_declines (meetup_id, identity_id, declined_at) VALUES (@m, @p, @at)"
                    [
                        "m", box meetupId
                        "p", box personId
                        "at", box now
                    ]
            )

        let missingDeclineMeetup =
            SchemaSql.attempt (fun () ->
                SchemaSql.exec
                    dsn
                    "INSERT INTO meetup_attendance_declines (meetup_id, identity_id, declined_at) VALUES (@m, @p, @at)"
                    [
                        "m", box (Guid.CreateVersion7())
                        "p", box personId
                        "at", box now
                    ]
            )

        test
            <@
                neitherTarget
                |> Option.exists SchemaSql.isCheckViolation
                && bothTargets
                   |> Option.exists SchemaSql.isCheckViolation
                && badUsername
                   |> Option.exists SchemaSql.isCheckViolation
                && dupBound
                   |> Option.exists SchemaSql.isUniqueViolation
                && dupUnbound
                   |> Option.exists SchemaSql.isUniqueViolation
                && claimedWithoutToken
                   |> Option.exists SchemaSql.isCheckViolation
                && ackWithoutClaim
                   |> Option.exists SchemaSql.isCheckViolation
                && missingMeetup
                   |> Option.exists SchemaSql.isForeignKeyViolation
                && dupDecline
                   |> Option.exists SchemaSql.isUniqueViolation
                && missingDeclineMeetup
                   |> Option.exists SchemaSql.isForeignKeyViolation
            @>

    [<Fact>]
    member _.``Text entity columns cannot be anything but arrays``() =
        use db = SchemaSql.applyIsolated ()
        let dsn = db.ConnectionString
        let id = Guid.Parse("0199c0de-0000-7000-8000-000000000099")

        SchemaSql.insertNoDate dsn id "hidden" SchemaSql.absent SchemaSql.absent

        let badTitle =
            SchemaSql.attempt (fun () ->
                SchemaSql.exec dsn "UPDATE meetups SET title_entities = '{}'::jsonb WHERE id = @id" [ "id", box id ]
            )

        let badDescription =
            SchemaSql.attempt (fun () ->
                SchemaSql.exec
                    dsn
                    "UPDATE meetups SET description_entities = '{}'::jsonb WHERE id = @id"
                    [ "id", box id ]
            )

        test
            <@
                badTitle
                |> Option.exists SchemaSql.isCheckViolation
                && badDescription
                   |> Option.exists SchemaSql.isCheckViolation
            @>
