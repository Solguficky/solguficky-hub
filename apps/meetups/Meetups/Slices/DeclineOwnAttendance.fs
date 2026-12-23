/// Срез «Я не был» самого участника (ADR-088, п. 5; решение D-2 плана эпика PER-898).
/// На видимой сходке (включая `Cancelled`) удаляет привязанную строку смотрящего и
/// ставит отметку отказа по чистому правилу `Attendance.decideDecline`.
module Meetups.Slices.DeclineOwnAttendance

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure

type Command =
    {
        Viewer: Viewer
        MeetupId: MeetupId
    }

[<RequireQualifiedAccess; NoComparison>]
type DeclineOwnAttendanceError =
    | Malformed of Contract.InvalidRequest
    | NotFound of reason: Contract.VisibilityNotFoundReason
    | Domain of DeclineDomainError

[<NoEquality; NoComparison>]
type Deps =
    {
        RunTransaction:
            Viewer
                -> MeetupId
                -> DateTimeOffset
                -> (AttendanceStore.VisibilityLookupError -> DeclineOwnAttendanceError)
                -> (AttendanceViewerState -> Result<DeclineDecision, DeclineOwnAttendanceError>)
                -> Task<Result<MeetupAttendance, DeclineOwnAttendanceError>>
        Now: unit -> DateTimeOffset
    }

let execute (deps: Deps) (command: Command) : Task<Result<MeetupAttendance, DeclineOwnAttendanceError>> =
    let onNotFound reason = DeclineOwnAttendanceError.NotFound(Contract.ofVisibilityLookup reason)

    let decide (state: AttendanceViewerState) =
        Attendance.decideDecline state
        |> Result.mapError DeclineOwnAttendanceError.Domain

    deps.RunTransaction command.Viewer command.MeetupId (deps.Now()) onNotFound decide

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            RunTransaction = AttendanceStore.runDeclineTransaction source
            Now = fun () -> DateTimeOffset.UtcNow
        }

module Api =

    open Grpc.Core

    let private toStatus (error: DeclineOwnAttendanceError) : Status =
        match error with
        | DeclineOwnAttendanceError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | DeclineOwnAttendanceError.NotFound _ -> Status(StatusCode.NotFound, "meetup not found")
        | DeclineOwnAttendanceError.Domain DeclineDomainError.NotInAttendance ->
            Status(StatusCode.FailedPrecondition, "the viewer is not in the meetup attendance")

    let private toCommand (request: Meetups.V1.DeclineOwnAttendanceRequest) : Result<Command, Contract.InvalidRequest> =
        match Contract.Inbound.viewer request.Viewer, Contract.Inbound.meetupIdField "meetup_id" request.MeetupId with
        | Ok viewer, Ok meetupId ->
            {
                Viewer = viewer
                MeetupId = meetupId
            }
            |> Ok
        | Error invalid, _
        | _, Error invalid -> Error invalid

    let handle (deps: Deps) (request: Meetups.V1.DeclineOwnAttendanceRequest) : Task<Meetups.V1.MeetupAttendees> =
        task {
            match toCommand request with
            | Error invalid -> return raise (RpcException(toStatus (DeclineOwnAttendanceError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok attendance -> return Contract.Outbound.meetupAttendees attendance
                | Error(DeclineOwnAttendanceError.NotFound reason) -> return raise (Contract.notFoundException reason)
                | Error error -> return raise (RpcException(toStatus error))
        }
