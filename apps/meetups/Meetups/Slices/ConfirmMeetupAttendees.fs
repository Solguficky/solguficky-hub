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
        ConfirmForVisibleMeetup:
            Viewer -> MeetupId -> PersonId list -> Task<Result<PersonId list, AttendanceStore.VisibilityLookupError>>
    }

let execute (deps: Deps) (query: Query) : Task<Result<PersonId list, ConfirmMeetupAttendeesError>> =
    task {
        let baseViewer: Viewer =
            {
                IdentityId = query.Viewer
                Rights = Set.empty
            }

        match! deps.ConfirmForVisibleMeetup baseViewer query.MeetupId query.People with
        | Ok confirmed -> return Ok(confirmed |> List.distinct)
        | Error AttendanceStore.VisibilityLookupError.Missing
        | Error AttendanceStore.VisibilityLookupError.NotVisible ->
            match deps.AskRight with
            | None -> return Error(ConfirmMeetupAttendeesError.IdentityUnavailable "identity is not configured")
            | Some ask ->
                match! ask query.Viewer ManageMeetups with
                | Error(IdentityFailure.Unavailable reason) ->
                    return Error(ConfirmMeetupAttendeesError.IdentityUnavailable reason)
                | Error(IdentityFailure.Failed reason) ->
                    return Error(ConfirmMeetupAttendeesError.IdentityFailed reason)
                | Ok false -> return Error ConfirmMeetupAttendeesError.NotFound
                | Ok true ->
                    let managerViewer: Viewer =
                        {
                            IdentityId = query.Viewer
                            Rights = Set.singleton ManageMeetups
                        }

                    match! deps.ConfirmForVisibleMeetup managerViewer query.MeetupId query.People with
                    | Ok confirmed -> return Ok(confirmed |> List.distinct)
                    | Error AttendanceStore.VisibilityLookupError.Missing
                    | Error AttendanceStore.VisibilityLookupError.NotVisible ->
                        return Error ConfirmMeetupAttendeesError.NotFound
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
            ConfirmForVisibleMeetup =
                fun viewer meetupId people ->
                    AttendanceStore.confirmForVisibleMeetup
                        (services.GetRequiredService<NpgsqlDataSource>())
                        viewer
                        meetupId
                        people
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
