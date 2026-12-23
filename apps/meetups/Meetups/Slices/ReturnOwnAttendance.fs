/// Срез «вернуть себя в состав пришедших» (ADR-088, п. 5).
/// Срабатывает только поверх существующей отметки «Я не был» на видимой
/// неотменённой сходке по чистому правилу `Attendance.decideReturn`.
module Meetups.Slices.ReturnOwnAttendance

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
type ReturnOwnAttendanceError =
    | Malformed of Contract.InvalidRequest
    | NotFound of reason: Contract.VisibilityNotFoundReason
    | Domain of ReturnDomainError

[<NoEquality; NoComparison>]
type Deps =
    {
        RunTransaction:
            Viewer
                -> MeetupId
                -> Guid
                -> DateTimeOffset
                -> (AttendanceStore.VisibilityLookupError -> ReturnOwnAttendanceError)
                -> (MeetupLifecycle -> AttendanceViewerState -> Result<ReturnDecision, ReturnOwnAttendanceError>)
                -> Task<Result<MeetupAttendance, ReturnOwnAttendanceError>>
        NewRowId: unit -> Guid
        Now: unit -> DateTimeOffset
    }

let execute (deps: Deps) (command: Command) : Task<Result<MeetupAttendance, ReturnOwnAttendanceError>> =
    let onNotFound reason = ReturnOwnAttendanceError.NotFound(Contract.ofVisibilityLookup reason)

    let decide (lifecycle: MeetupLifecycle) (state: AttendanceViewerState) =
        Attendance.decideReturn lifecycle state
        |> Result.mapError ReturnOwnAttendanceError.Domain

    deps.RunTransaction command.Viewer command.MeetupId (deps.NewRowId()) (deps.Now()) onNotFound decide

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            RunTransaction = AttendanceStore.runReturnTransaction source
            NewRowId = Guid.CreateVersion7
            Now = fun () -> DateTimeOffset.UtcNow
        }

module Api =

    open Grpc.Core

    let private toStatus (error: ReturnOwnAttendanceError) : Status =
        match error with
        | ReturnOwnAttendanceError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | ReturnOwnAttendanceError.NotFound _ -> Status(StatusCode.NotFound, "meetup not found")
        | ReturnOwnAttendanceError.Domain ReturnDomainError.CancelledMeetup ->
            Status(StatusCode.FailedPrecondition, "cannot return attendance on a cancelled meetup")
        | ReturnOwnAttendanceError.Domain ReturnDomainError.NotDeclined ->
            Status(StatusCode.FailedPrecondition, "the viewer has no declined attendance mark for this meetup")

    let private toCommand (request: Meetups.V1.ReturnOwnAttendanceRequest) : Result<Command, Contract.InvalidRequest> =
        match Contract.Inbound.viewer request.Viewer, Contract.Inbound.meetupIdField "meetup_id" request.MeetupId with
        | Ok viewer, Ok meetupId ->
            {
                Viewer = viewer
                MeetupId = meetupId
            }
            |> Ok
        | Error invalid, _
        | _, Error invalid -> Error invalid

    let handle (deps: Deps) (request: Meetups.V1.ReturnOwnAttendanceRequest) : Task<Meetups.V1.MeetupAttendees> =
        task {
            match toCommand request with
            | Error invalid -> return raise (RpcException(toStatus (ReturnOwnAttendanceError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok attendance -> return Contract.Outbound.meetupAttendees attendance
                | Error(ReturnOwnAttendanceError.NotFound reason) -> return raise (Contract.notFoundException reason)
                | Error error -> return raise (RpcException(toStatus error))
        }
