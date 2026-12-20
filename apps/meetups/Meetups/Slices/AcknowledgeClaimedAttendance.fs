/// Срез «подтвердить показ экрана автопривязки» (ADR-088, п. 6; integration.md).
/// Гасит неподтверждённые привязки зрителя по паре `(meetup_id, claim_token)`
/// независимо от текущей видимости сходки; устаревшие, чужие и неизвестные пары
/// игнорируются без раскрытия.
module Meetups.Slices.AcknowledgeClaimedAttendance

open System
open System.Threading.Tasks
open Meetups.Domain
open Meetups.Infrastructure

type Command =
    {
        Viewer: Viewer
        Claims: PendingClaim list
    }

[<RequireQualifiedAccess; NoComparison>]
type AcknowledgeClaimedAttendanceError = Malformed of Contract.InvalidRequest

[<NoEquality; NoComparison>]
type Deps =
    {
        Acknowledge: PersonId -> PendingClaim list -> DateTimeOffset -> Task<unit>
        Now: unit -> DateTimeOffset
    }

let execute (deps: Deps) (command: Command) : Task<Result<unit, AcknowledgeClaimedAttendanceError>> =
    task {
        if not (List.isEmpty command.Claims) then
            do! deps.Acknowledge command.Viewer.IdentityId command.Claims (deps.Now())

        return Ok()
    }

module Composition =

    open Microsoft.Extensions.DependencyInjection
    open Npgsql

    let buildDeps (services: IServiceProvider) : Deps =
        let source = services.GetRequiredService<NpgsqlDataSource>()

        {
            Acknowledge = AttendanceStore.acknowledgeClaims source
            Now = fun () -> DateTimeOffset.UtcNow
        }

module Api =

    open Grpc.Core

    let private toStatus (error: AcknowledgeClaimedAttendanceError) : Status =
        match error with
        | AcknowledgeClaimedAttendanceError.Malformed invalid ->
            Status(StatusCode.InvalidArgument, $"{invalid.Field} {invalid.Problem}")

    let private parseClaims
        (claims: Meetups.V1.PendingAttendanceClaim seq)
        : Result<PendingClaim list, Contract.InvalidRequest> =
        let rec loop acc remaining =
            match remaining with
            | [] -> Ok(List.rev acc)
            | (claim: Meetups.V1.PendingAttendanceClaim) :: tail ->
                if isNull (box claim) then
                    Error(Contract.invalid "claims" "must not contain null entries")
                else
                    match
                        Contract.Inbound.meetupIdField "claims.meetup_id" claim.MeetupId,
                        Contract.Inbound.claimToken "claims.claim_token" claim.ClaimToken
                    with
                    | Ok meetupId, Ok token ->
                        let parsed =
                            {
                                MeetupId = meetupId
                                ClaimToken = token
                            }

                        loop (parsed :: acc) tail
                    | Error invalid, _
                    | _, Error invalid -> Error invalid

        loop [] (List.ofSeq claims)

    let private toCommand
        (request: Meetups.V1.AcknowledgeClaimedAttendanceRequest)
        : Result<Command, Contract.InvalidRequest> =
        match Contract.Inbound.viewer request.Viewer, parseClaims request.Claims with
        | Ok viewer, Ok claims ->
            {
                Viewer = viewer
                Claims = claims
            }
            |> Ok
        | Error invalid, _
        | _, Error invalid -> Error invalid

    let handle
        (deps: Deps)
        (request: Meetups.V1.AcknowledgeClaimedAttendanceRequest)
        : Task<Meetups.V1.AcknowledgeClaimedAttendanceResponse> =
        task {
            match toCommand request with
            | Error invalid ->
                return raise (RpcException(toStatus (AcknowledgeClaimedAttendanceError.Malformed invalid)))
            | Ok command ->
                match! execute deps command with
                | Ok() -> return Meetups.V1.AcknowledgeClaimedAttendanceResponse()
                | Error error -> return raise (RpcException(toStatus error))
        }
