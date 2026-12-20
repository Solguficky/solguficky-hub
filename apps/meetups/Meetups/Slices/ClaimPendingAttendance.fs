/// Срез «привязать непривязанные отметки по нику при входе в бот» (ADR-088, п. 6).
/// Требует право `ACCESS_HUB`. Привязывает строки только видимых и неотменённых
/// сходок (`FOR UPDATE`), чистит дубли поверх существующей строки или «Я не был» и
/// возвращает все неподтверждённые привязки зрителя на видимых неотменённых сходках.
module Meetups.Slices.ClaimPendingAttendance

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure

type Command =
    {
        Viewer: Viewer
        Username: NormalizedUsername option
    }

[<RequireQualifiedAccess; NoComparison>]
type ClaimPendingAttendanceError =
    | Malformed of Contract.InvalidRequest
    | Forbidden

[<NoEquality; NoComparison>]
type Deps =
    {
        Claim:
            PersonId -> NormalizedUsername option -> (unit -> ClaimToken) -> DateTimeOffset -> Task<PendingClaim list>
        NewClaimToken: unit -> ClaimToken
        Now: unit -> DateTimeOffset
    }

let execute (deps: Deps) (command: Command) : Task<Result<PendingClaim list, ClaimPendingAttendanceError>> =
    task {
        if not (Viewer.canAccessHub command.Viewer) then
            return Error ClaimPendingAttendanceError.Forbidden
        else
            let! claims = deps.Claim command.Viewer.IdentityId command.Username deps.NewClaimToken (deps.Now())
            return Ok claims
    }

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let private freshClaimToken () : ClaimToken =
        match ClaimToken.create (Guid.CreateVersion7().ToString "D") with
        | Ok token -> token
        | Error _ -> invalidOp "UUIDv7 string is never empty"

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            Claim = AttendanceStore.claimPending source
            NewClaimToken = freshClaimToken
            Now = fun () -> DateTimeOffset.UtcNow
        }

module Api =

    open Grpc.Core

    let private toStatus (error: ClaimPendingAttendanceError) : Status =
        match error with
        | ClaimPendingAttendanceError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")
        | ClaimPendingAttendanceError.Forbidden ->
            Status(StatusCode.PermissionDenied, "the viewer must hold access_hub to claim pending attendance")

    let private toCommand
        (request: Meetups.V1.ClaimPendingAttendanceRequest)
        : Result<Command, Contract.InvalidRequest> =
        match
            Contract.Inbound.viewer request.Viewer,
            Contract.Inbound.optionalNormalizedUsername "normalized_username" request.NormalizedUsername
        with
        | Ok viewer, Ok username ->
            {
                Viewer = viewer
                Username = username
            }
            |> Ok
        | Error invalid, _
        | _, Error invalid -> Error invalid

    let handle
        (deps: Deps)
        (request: Meetups.V1.ClaimPendingAttendanceRequest)
        : Task<Meetups.V1.ClaimPendingAttendanceResponse> =
        task {
            match toCommand request with
            | Error invalid -> return raise (RpcException(toStatus (ClaimPendingAttendanceError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok claims ->
                    let response = Meetups.V1.ClaimPendingAttendanceResponse()
                    response.Claims.AddRange(claims |> Seq.map Contract.Outbound.pendingClaim)
                    return response
                | Error error -> return raise (RpcException(toStatus error))
        }
