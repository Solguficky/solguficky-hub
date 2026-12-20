/// Срез «добавить человека в состав пришедших на сходку» (ADR-088, пп. 2–3).
/// Право ведущего проверяется по `Access.actOnBehalf`, инварианты — чистым доменом
/// `Attendance.decideAdd`: добавление открыто на `Planned` и `Held` и закрыто на
/// `Cancelled` и поверх отметки «Я не был».
module Meetups.Slices.AddMeetupAttendee

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure

type Command =
    {
        Viewer: Viewer
        MeetupId: MeetupId
        Target: AddAttendeeTarget
    }

[<RequireQualifiedAccess; NoComparison>]
type AddMeetupAttendeeError =
    | Malformed of Contract.InvalidRequest
    | Forbidden of AccessDenied
    | Domain of AddAttendeeDomainError

[<NoEquality; NoComparison>]
type Deps =
    {
        RunTransaction:
            Viewer
                -> MeetupId
                -> AddAttendeeTarget
                -> Guid
                -> DateTimeOffset
                -> (MeetupSnapshot option -> Result<unit, AddMeetupAttendeeError>)
                -> (bool -> Result<unit, AddMeetupAttendeeError>)
                -> Task<Result<MeetupAttendance, AddMeetupAttendeeError>>
        NewRowId: unit -> Guid
        Now: unit -> DateTimeOffset
    }

let execute (deps: Deps) (command: Command) : Task<Result<MeetupAttendance, AddMeetupAttendeeError>> =
    let decideMeetup (existing: MeetupSnapshot option) : Result<unit, AddMeetupAttendeeError> =
        match Access.actOnBehalf command.Viewer existing with
        | Error denied -> Error(AddMeetupAttendeeError.Forbidden denied)
        | Ok() ->
            Attendance.decideAddOnMeetup existing
            |> Result.mapError AddMeetupAttendeeError.Domain

    let decideDecline (isDeclined: bool) : Result<unit, AddMeetupAttendeeError> =
        match command.Target with
        | AddAttendeeTarget.Bound _ when isDeclined ->
            Error(AddMeetupAttendeeError.Domain AddAttendeeDomainError.AttendeeDeclined)
        | AddAttendeeTarget.Bound _
        | AddAttendeeTarget.Unbound _ -> Ok()

    deps.RunTransaction
        command.Viewer
        command.MeetupId
        command.Target
        (deps.NewRowId())
        (deps.Now())
        decideMeetup
        decideDecline

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            RunTransaction = AttendanceStore.runAddTransaction source
            NewRowId = Guid.CreateVersion7
            Now = fun () -> DateTimeOffset.UtcNow
        }

module Api =

    open Grpc.Core

    let private toStatus (error: AddMeetupAttendeeError) : Status =
        match error with
        | AddMeetupAttendeeError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | AddMeetupAttendeeError.Forbidden CannotActOnMeetup ->
            Status(StatusCode.PermissionDenied, "the viewer may not edit attendance for this meetup")
        | AddMeetupAttendeeError.Domain AddAttendeeDomainError.MeetupNotFound ->
            Status(StatusCode.NotFound, "meetup not found")
        | AddMeetupAttendeeError.Domain AddAttendeeDomainError.CancelledMeetup ->
            Status(StatusCode.FailedPrecondition, "cannot add an attendee to a cancelled meetup")
        | AddMeetupAttendeeError.Domain AddAttendeeDomainError.AttendeeDeclined ->
            Status(StatusCode.FailedPrecondition, "the person declined attendance for this meetup")

    let private parseTarget
        (request: Meetups.V1.AddMeetupAttendeeRequest)
        : Result<AddAttendeeTarget, Contract.InvalidRequest> =
        let hasIdentity = not (String.IsNullOrEmpty request.IdentityId)
        let hasUsername = not (String.IsNullOrEmpty request.NormalizedUsername)

        let hasCurrentUsername =
            not (String.IsNullOrEmpty request.CurrentNormalizedUsername)

        match hasIdentity, hasUsername with
        | false, false -> Error(Contract.invalid "identity_id" "or normalized_username is required")
        | true, true -> Error(Contract.invalid "identity_id" "cannot be set together with normalized_username")
        | true, false ->
            match
                Contract.Inbound.identityId request.IdentityId,
                Contract.Inbound.optionalNormalizedUsername
                    "current_normalized_username"
                    request.CurrentNormalizedUsername
            with
            | Ok person, Ok cleanup -> Ok(AddAttendeeTarget.Bound(person, cleanup))
            | Error invalid, _
            | _, Error invalid -> Error invalid
        | false, true ->
            if hasCurrentUsername then
                Error(Contract.invalid "current_normalized_username" "can be set only together with identity_id")
            else
                Contract.Inbound.normalizedUsername "normalized_username" request.NormalizedUsername
                |> Result.map AddAttendeeTarget.Unbound

    let private toCommand (request: Meetups.V1.AddMeetupAttendeeRequest) : Result<Command, Contract.InvalidRequest> =
        match
            Contract.Inbound.viewer request.Viewer,
            Contract.Inbound.meetupIdField "meetup_id" request.MeetupId,
            parseTarget request
        with
        | Ok viewer, Ok meetupId, Ok target ->
            {
                Viewer = viewer
                MeetupId = meetupId
                Target = target
            }
            |> Ok
        | Error invalid, _, _
        | _, Error invalid, _
        | _, _, Error invalid -> Error invalid

    let handle (deps: Deps) (request: Meetups.V1.AddMeetupAttendeeRequest) : Task<Meetups.V1.MeetupAttendees> =
        task {
            match toCommand request with
            | Error invalid -> return raise (RpcException(toStatus (AddMeetupAttendeeError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok attendance -> return Contract.Outbound.meetupAttendees attendance
                | Error error -> return raise (RpcException(toStatus error))
        }
