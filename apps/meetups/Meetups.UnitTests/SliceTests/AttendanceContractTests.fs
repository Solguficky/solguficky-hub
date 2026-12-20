module Meetups.SliceTests.AttendanceContractTests

open System
open Meetups.Domain
open Meetups.Slices
open Meetups.TestData
open Swensen.Unquote
open Xunit

let private validUuid1 = "0199c0de-0000-7000-8000-000000000001"
let private validUuid2 = "0199c0de-0000-7000-8000-000000000002"

[<Fact>]
let ``Inbound meetupIdField should preserve the named field in errors`` () =
    test
        <@
            Contract.Inbound.meetupIdField "meetup_id" "" = Error(
                Contract.invalid "meetup_id" "must be a canonical lowercase UUID with hyphens"
            )
            && Contract.Inbound.meetupIdField "claims.meetup_id" validUuid1 = Ok(MeetupId(Guid.Parse validUuid1))
        @>

[<Fact>]
let ``Inbound optionalNormalizedUsername should accept empty as None and reject malformed non-empty`` () =
    test
        <@
            Contract.Inbound.optionalNormalizedUsername "normalized_username" "" = Ok None
            && Contract.Inbound.optionalNormalizedUsername "normalized_username" null = Ok None
            && (Contract.Inbound.optionalNormalizedUsername "normalized_username" "alice_1"
                |> Result.map (Option.map NormalizedUsername.value)) = Ok(Some "alice_1")
            && Result.isError (Contract.Inbound.optionalNormalizedUsername "normalized_username" "@alice")
        @>

[<Fact>]
let ``Inbound identityIds should deduplicate valid UUIDv7 values and reject any malformed entry`` () =
    let valid = Contract.Inbound.identityIds [ validUuid1; validUuid2; validUuid1 ]
    let invalid = Contract.Inbound.identityIds [ validUuid1; "not-a-uuid" ]
    let empty = Contract.Inbound.identityIds []

    test
        <@
            valid = Ok
                [
                    PersonId(Guid.Parse validUuid1)
                    PersonId(Guid.Parse validUuid2)
                ]
            && empty = Ok []
            && Result.isError invalid
        @>

[<Fact>]
let ``Outbound meetupAttendees should serialize bound ids unbound usernames without duplicates and viewer state`` () =
    let alice =
        match NormalizedUsername.create "alice" with
        | Ok u -> u
        | Error _ -> failwith "unreachable"

    let dto =
        Contract.Outbound.meetupAttendees
            {
                Bound =
                    [
                        Sample.authorId
                        Sample.authorId
                        Sample.otherAuthorId
                    ]
                Unbound = [ alice; alice ]
                ViewerState = AttendanceViewerState.Declined
            }

    test
        <@
            List.ofSeq dto.IdentityIds = [ validUuid1; validUuid2 ]
            && List.ofSeq dto.NormalizedUsernames = [ "alice" ]
            && dto.ViewerState = Meetups.V1.MeetupAttendanceViewerState.Declined
        @>

[<Fact>]
let ``Outbound pendingClaim should serialize canonical meetup id and opaque token`` () =
    let token =
        match ClaimToken.create "claim-token-42" with
        | Ok t -> t
        | Error _ -> failwith "unreachable"

    let dto =
        Contract.Outbound.pendingClaim
            {
                MeetupId = Sample.meetupId
                ClaimToken = token
            }

    test
        <@
            dto.MeetupId = "0199c0de-0000-7000-8000-0000000000f1"
            && dto.ClaimToken = "claim-token-42"
        @>
