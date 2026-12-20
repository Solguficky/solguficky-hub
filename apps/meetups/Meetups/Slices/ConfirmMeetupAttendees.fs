/// Срез «батч-подтверждение пришедших для Identity» (ADR-088, п. 4; решение D-1
/// плана эпика PER-898). Identity спрашивает его перед выдачей текущих ников
/// привязанных участников в карточке сходки.
///
/// Видимость сходки — та же, что в `ConfirmMeetupContact`: опубликованную видит
/// любой, скрытую — автор, организаторы и держатель `manage_meetups` (его право
/// Meetups спрашивает у Identity сам; для отсутствующей и скрытой от постороннего
/// сходки последовательность запросов одна). На видимой сходке ответ `OK` несёт
/// только подтверждённое подмножество запрошенных `identity_id`; неподтверждённые
/// отбрасываются без раскрытия.
module Meetups.Slices.ConfirmMeetupAttendees

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure
open Meetups.Slices.CheckMeetupAuthority

type Query =
    {
        MeetupId: MeetupId
        Viewer: PersonId
        People: PersonId list
    }

[<RequireQualifiedAccess; NoComparison>]
type ConfirmMeetupAttendeesError =
    | Malformed of Contract.InvalidRequest
    | NotFound
    | IdentityUnavailable of string
    | IdentityFailed of string

[<NoComparison; NoEquality>]
type Deps =
    {
        AskRight: AskRight option
        LoadMeetup: MeetupId -> Task<MeetupSnapshot option>
        LoadConfirmedAttendees: MeetupId -> PersonId list -> Task<PersonId list>
    }

let private seenWithoutRight (viewer: PersonId) (meetup: MeetupSnapshot) : bool =
    Access.canView
        {
            IdentityId = viewer
            Rights = Set.empty
        }
        meetup

let execute (deps: Deps) (query: Query) : Task<Result<PersonId list, ConfirmMeetupAttendeesError>> =
    task {
        let! stored = deps.LoadMeetup query.MeetupId

        let seen =
            stored
            |> Option.exists (seenWithoutRight query.Viewer)

        let! viewerSees =
            task {
                if seen then
                    return Ok true
                else
                    match deps.AskRight with
                    | None -> return Error(ConfirmMeetupAttendeesError.IdentityUnavailable "identity is not configured")
                    | Some ask ->
                        match! ask query.Viewer ManageMeetups with
                        | Ok granted -> return Ok granted
                        | Error(IdentityFailure.Unavailable reason) ->
                            return Error(ConfirmMeetupAttendeesError.IdentityUnavailable reason)
                        | Error(IdentityFailure.Failed reason) ->
                            return Error(ConfirmMeetupAttendeesError.IdentityFailed reason)
            }

        match viewerSees, stored with
        | Error error, _ -> return Error error
        | Ok true, Some _ ->
            if List.isEmpty query.People then
                return Ok []
            else
                let! confirmed = deps.LoadConfirmedAttendees query.MeetupId query.People
                return Ok(confirmed |> List.distinct)
        | Ok _, _ -> return Error ConfirmMeetupAttendeesError.NotFound
    }

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) (forwarded: Forwarded) : Deps =
        {
            AskRight =
                match services.GetRequiredService<Port>() with
                | Port.Unconfigured -> None
                | Port.Connected connect -> Some(connect forwarded)
            LoadMeetup = fun id -> MeetupStore.load (services.GetRequiredService<NpgsqlDataSource>()) id
            LoadConfirmedAttendees =
                fun meetupId people ->
                    AttendanceStore.confirmAttendees (services.GetRequiredService<NpgsqlDataSource>()) meetupId people
        }

module Api =

    open Grpc.Core

    let private toStatus (error: ConfirmMeetupAttendeesError) : Status =
        match error with
        | ConfirmMeetupAttendeesError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | ConfirmMeetupAttendeesError.NotFound -> Status(StatusCode.NotFound, "meetup not found")
        | ConfirmMeetupAttendeesError.IdentityUnavailable reason ->
            Status(StatusCode.Unavailable, $"the attendees cannot be confirmed now: {reason}")
        | ConfirmMeetupAttendeesError.IdentityFailed reason ->
            Status(StatusCode.Internal, $"identity refused the right check: {reason}")

    /// Разбор целиком до загрузки и Identity: невалидный запрос ни в базу, ни в
    /// Identity не уходит.
    let private toQuery (request: Meetups.V1.ConfirmMeetupAttendeesRequest) : Result<Query, Contract.InvalidRequest> =
        match
            Contract.Inbound.meetupIdField "meetup_id" request.MeetupId,
            Contract.Inbound.viewerIdentityId request.ViewerIdentityId,
            Contract.Inbound.identityIds request.IdentityIds
        with
        | Ok meetupId, Ok viewer, Ok people ->
            {
                MeetupId = meetupId
                Viewer = viewer
                People = people
            }
            |> Ok
        | Error invalid, _, _
        | _, Error invalid, _
        | _, _, Error invalid -> Error invalid

    let handle
        (deps: Deps)
        (request: Meetups.V1.ConfirmMeetupAttendeesRequest)
        : Task<Meetups.V1.MeetupAttendeesConfirmation> =
        task {
            match toQuery request with
            | Error invalid -> return raise (RpcException(toStatus (ConfirmMeetupAttendeesError.Malformed invalid)))
            | Ok query ->
                match! execute deps query with
                | Ok confirmed ->
                    let response = Meetups.V1.MeetupAttendeesConfirmation()

                    response.IdentityIds.AddRange(
                        confirmed
                        |> Seq.distinct
                        |> Seq.map (fun (PersonId id) -> id.ToString "D")
                    )

                    return response
                | Error error -> return raise (RpcException(toStatus error))
        }
