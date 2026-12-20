/// Срез «прочитать состав пришедших на сходку» (ADR-088, п. 4).
/// Видимость сходки и чтение состава выполняются в одной `RepeatableRead`-транзакции
/// по правилу `Access.canView`: отсутствующая и скрытая сходка сходятся в один
/// `NOT_FOUND` без окна TOCTOU.
module Meetups.Slices.GetMeetupAttendees

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure

type Query =
    {
        MeetupId: MeetupId
        Viewer: Viewer
    }

[<RequireQualifiedAccess; NoComparison>]
type GetMeetupAttendeesError =
    | Malformed of Contract.InvalidRequest
    | NotFound of reason: Contract.VisibilityNotFoundReason

[<NoEquality; NoComparison>]
type Deps =
    {
        Read: Viewer -> MeetupId -> Task<Result<MeetupAttendance, AttendanceStore.VisibilityLookupError>>
    }

let execute (deps: Deps) (query: Query) : Task<Result<MeetupAttendance, GetMeetupAttendeesError>> =
    task {
        match! deps.Read query.Viewer query.MeetupId with
        | Ok attendance -> return Ok attendance
        | Error reason -> return Error(GetMeetupAttendeesError.NotFound(Contract.ofVisibilityLookup reason))
    }

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            Read = AttendanceStore.readForVisibleMeetup source
        }

module Api =

    open Grpc.Core

    let private toStatus (error: GetMeetupAttendeesError) : Status =
        match error with
        | GetMeetupAttendeesError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | GetMeetupAttendeesError.NotFound _ -> Status(StatusCode.NotFound, "meetup not found")

    let private toQuery (request: Meetups.V1.GetMeetupAttendeesRequest) : Result<Query, Contract.InvalidRequest> =
        match Contract.Inbound.viewer request.Viewer, Contract.Inbound.meetupIdField "meetup_id" request.MeetupId with
        | Ok viewer, Ok meetupId ->
            {
                MeetupId = meetupId
                Viewer = viewer
            }
            |> Ok
        | Error invalid, _
        | _, Error invalid -> Error invalid

    let handle (deps: Deps) (request: Meetups.V1.GetMeetupAttendeesRequest) : Task<Meetups.V1.MeetupAttendees> =
        task {
            match toQuery request with
            | Error invalid -> return raise (RpcException(toStatus (GetMeetupAttendeesError.Malformed invalid)))
            | Ok query ->
                match! execute deps query with
                | Ok attendance -> return Contract.Outbound.meetupAttendees attendance
                | Error(GetMeetupAttendeesError.NotFound reason) -> return raise (Contract.notFoundException reason)
                | Error error -> return raise (RpcException(toStatus error))
        }
