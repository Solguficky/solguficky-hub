/// Техническое действие стирания субъекта по RFC-009 (ADR-088, п. 7; решение D-3
/// плана эпика PER-898).
///
/// Одной транзакцией удаляет все привязанные строки субъекта в составе пришедших,
/// все непривязанные строки по явно названным в запросе субъекта нормализованным
/// никам и все его отметки «Я не был», а в чужих строках состава обнуляет
/// `added_by`. Неизменяемый журнал `meetup_events` не затрагивается.
///
/// Нового gRPC-метода в `meetups.v1` и нового секрета не заводит: до появления
/// события стирания от Identity действие исполняется мейнтейнером
/// (`tools/meetups/erase-subject-attendance.sh` / `.sql`).
module Meetups.Slices.EraseSubjectAttendance

open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure
open Npgsql

type Command =
    {
        Subject: PersonId
        /// Явно указанные в запросе субъекта нормализованные ники (текущий и
        /// прошлые, если субъект менял ник): вслепую чужой ник не стирается.
        Usernames: NormalizedUsername list
    }

type ResultSummary = AttendanceStore.EraseSubjectSummary

[<NoEquality; NoComparison>]
type Deps =
    {
        Erase: PersonId -> NormalizedUsername list -> Task<ResultSummary>
    }

let execute (deps: Deps) (command: Command) : Task<ResultSummary> =
    let uniqueUsernames = command.Usernames |> List.distinct
    deps.Erase command.Subject uniqueUsernames

module Composition =

    let buildDeps (source: NpgsqlDataSource) : Deps =
        {
            Erase = AttendanceStore.eraseSubject source
        }
