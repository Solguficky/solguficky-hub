/// SQL-инспекция и помощники для L1-сценариев состава пришедших и стирания по RFC-009.
/// Прямые обращения к `NpgsqlConnection` живут здесь, а не в теле сценариев.
module Meetups.IntegrationTests.Infrastructure.AttendanceReader

open System
open System.IO
open Npgsql

let eventCount (dsn: string) : int64 =
    use conn = new NpgsqlConnection(dsn)
    conn.Open()
    use cmd = new NpgsqlCommand("SELECT COUNT(*) FROM meetup_events", conn)
    cmd.ExecuteScalar() :?> int64

let remainingAddedByCount (dsn: string) (subjectId: string) : int64 =
    use conn = new NpgsqlConnection(dsn)
    conn.Open()

    use cmd =
        new NpgsqlCommand("SELECT COUNT(*) FROM meetup_attendees WHERE added_by = @subject_id", conn)

    cmd.Parameters.AddWithValue("subject_id", Guid.Parse subjectId)
    |> ignore

    cmd.ExecuteScalar() :?> int64

let private findRepoRoot () =
    let rec walk (dir: DirectoryInfo) =
        if isNull dir then failwith "repository root not found from test directory"
        elif File.Exists(Path.Combine(dir.FullName, "justfile")) then dir.FullName
        else walk dir.Parent

    walk (DirectoryInfo(AppContext.BaseDirectory))

/// Исполняет канонический SQL-скрипт мейнтейнера `tools/meetups/erase-subject-attendance.sql`,
/// подставляя psql-переменные `:'subject_id'` и `:'usernames_csv'` так же, как `psql -v`.
let runMaintainerErasureSql (dsn: string) (subjectId: string) (usernamesCsv: string) : unit =
    let sqlPath =
        Path.Combine(findRepoRoot (), "tools", "meetups", "erase-subject-attendance.sql")

    let rawSql = File.ReadAllText sqlPath

    let renderedSql =
        rawSql.Replace(":'subject_id'", $"'{subjectId}'").Replace(":'usernames_csv'", $"'{usernamesCsv}'")

    use conn = new NpgsqlConnection(dsn)
    conn.Open()
    use cmd = new NpgsqlCommand(renderedSql, conn)
    cmd.ExecuteNonQuery() |> ignore
