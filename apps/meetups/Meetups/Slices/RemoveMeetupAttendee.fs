/// Срез «убрать человека из состава пришедших на сходку» (ADR-088, п. 2).
/// Право ведущего проверяется по `Access.actOnBehalf`, существование — `Attendance.decideRemove`;
/// удаление допустимо на всех состояниях, включая `Cancelled`, а отсутствие строки — идемпотентный успех.
module Meetups.Slices.RemoveMeetupAttendee

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure

type Command =
    {
        Viewer: Viewer
        MeetupId: MeetupId
        Target: RemoveAttendeeTarget
    }

[<RequireQualifiedAccess; NoComparison>]
type RemoveMeetupAttendeeError =
    | Malformed of Contract.InvalidRequest
    | Forbidden of AccessDenied
    | Domain of RemoveAttendeeDomainError

[<NoEquality; NoComparison>]
type Deps =
    {
        RunTransaction:
            Viewer
                -> MeetupId
                -> RemoveAttendeeTarget
                -> (MeetupSnapshot option -> Result<unit, RemoveMeetupAttendeeError>)
                -> Task<Result<MeetupAttendance, RemoveMeetupAttendeeError>>
    }

let execute (deps: Deps) (command: Command) : Task<Result<MeetupAttendance, RemoveMeetupAttendeeError>> =
    let decideMeetup (existing: MeetupSnapshot option) : Result<unit, RemoveMeetupAttendeeError> =
        match Access.actOnBehalf command.Viewer existing with
        | Error denied -> Error(RemoveMeetupAttendeeError.Forbidden denied)
        | Ok() ->
            Attendance.decideRemove existing
            |> Result.mapError RemoveMeetupAttendeeError.Domain

    deps.RunTransaction command.Viewer command.MeetupId command.Target decideMeetup

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            RunTransaction = AttendanceStore.runRemoveTransaction source
        }

module Api =

    open Grpc.Core

    let private toStatus (error: RemoveMeetupAttendeeError) : Status =
        match error with
        | RemoveMeetupAttendeeError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | RemoveMeetupAttendeeError.Forbidden CannotActOnMeetup ->
            Status(StatusCode.PermissionDenied, "the viewer may not edit attendance for this meetup")
        | RemoveMeetupAttendeeError.Domain RemoveAttendeeDomainError.MeetupNotFound ->
            Status(StatusCode.NotFound, "meetup not found")

    let private parseTarget
        (request: Meetups.V1.RemoveMeetupAttendeeRequest)
        : Result<RemoveAttendeeTarget, Contract.InvalidRequest> =
        let hasIdentity = not (String.IsNullOrEmpty request.IdentityId)
        let hasUsername = not (String.IsNullOrEmpty request.NormalizedUsername)

        match hasIdentity, hasUsername with
        | false, false -> Error(Contract.invalid "identity_id" "or normalized_username is required")
        | true, true -> Error(Contract.invalid "identity_id" "cannot be set together with normalized_username")
        | true, false ->
            Contract.Inbound.identityId request.IdentityId
            |> Result.map RemoveAttendeeTarget.Bound
        | false, true ->
            Contract.Inbound.normalizedUsername "normalized_username" request.NormalizedUsername
            |> Result.map RemoveAttendeeTarget.Unbound

    let private toCommand (request: Meetups.V1.RemoveMeetupAttendeeRequest) : Result<Command, Contract.InvalidRequest> =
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

    let handle (deps: Deps) (request: Meetups.V1.RemoveMeetupAttendeeRequest) : Task<Meetups.V1.MeetupAttendees> =
        task {
            match toCommand request with
            | Error invalid -> return raise (RpcException(toStatus (RemoveMeetupAttendeeError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok attendance -> return Contract.Outbound.meetupAttendees attendance
                | Error error -> return raise (RpcException(toStatus error))
        }
