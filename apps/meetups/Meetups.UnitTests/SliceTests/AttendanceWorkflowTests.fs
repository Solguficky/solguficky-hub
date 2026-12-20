module Meetups.SliceTests.AttendanceWorkflowTests

open System
open System.Threading.Tasks
open Grpc.Core
open Meetups.Domain
open Meetups.Infrastructure
open Meetups.Slices
open Meetups.Slices.CheckMeetupAuthority
open Meetups.TestData
open Meetups.TestRpc
open Swensen.Unquote
open Xunit

let private notExpected name = fun _ -> failwithf "%s is not expected in this test" name

let private meetupUuid = "0199c0de-0000-7000-8000-0000000000f1"
let private authorUuid = "0199c0de-0000-7000-8000-000000000001"
let private otherUuid = "0199c0de-0000-7000-8000-000000000002"
let private unrelatedUuid = "0199c0de-0000-7000-8000-000000000004"
let private unrelatedId = PersonId(Guid.Parse unrelatedUuid)
let private rowGuid = Guid.Parse "0199c0de-0000-7000-8000-0000000000b1"

let private username (raw: string) =
    match NormalizedUsername.create raw with
    | Ok value -> value
    | Error _ -> failwithf "expected valid username: %s" raw

let private token (raw: string) =
    match ClaimToken.create raw with
    | Ok value -> value
    | Error _ -> failwithf "expected valid token: %s" raw

let private viewerProto (id: string) (rights: Identity.V1.AccessRight list) =
    let value = Meetups.V1.Viewer(IdentityId = id)

    for right in rights do
        value.Rights.Add right

    value

let private sampleAttendance state =
    {
        Bound = [ Sample.authorId ]
        Unbound = [ username "guest_nick" ]
        ViewerState = state
    }

let private rpcExceptionOf (action: unit -> Task<'T>) : RpcException option =
    try
        action().GetAwaiter().GetResult() |> ignore
        None
    with :? RpcException as ex ->
        Some ex

let private denialReasonOf (action: unit -> Task<'T>) =
    rpcExceptionOf action
    |> Option.map (fun ex -> ex.StatusCode, ex.Data["meetups.denial_reason"] :?> string)

// --- GetMeetupAttendees ---

[<Fact>]
let ``When GetMeetupAttendees reads a visible meetup expect attendance without error`` () =
    let deps: GetMeetupAttendees.Deps =
        {
            Read =
                fun _ _ ->
                    sampleAttendance AttendanceViewerState.Attending
                    |> Ok
                    |> Task.FromResult
        }

    let response =
        GetMeetupAttendees.Api.handle
            deps
            (Meetups.V1.GetMeetupAttendeesRequest(Viewer = viewerProto authorUuid [], MeetupId = meetupUuid))
        |> Async.AwaitTask
        |> Async.RunSynchronously

    test
        <@
            List.ofSeq response.IdentityIds = [ authorUuid ]
            && List.ofSeq response.NormalizedUsernames = [ "guest_nick" ]
            && response.ViewerState = Meetups.V1.MeetupAttendanceViewerState.Attending
        @>

[<Fact>]
let ``When GetMeetupAttendees hits hidden or missing meetup expect NOT_FOUND with denial_reason`` () =
    let hiddenDeps: GetMeetupAttendees.Deps =
        {
            Read =
                fun _ _ ->
                    Error AttendanceStore.VisibilityLookupError.NotVisible
                    |> Task.FromResult
        }

    let missingDeps: GetMeetupAttendees.Deps =
        {
            Read =
                fun _ _ ->
                    Error AttendanceStore.VisibilityLookupError.Missing
                    |> Task.FromResult
        }

    let request =
        Meetups.V1.GetMeetupAttendeesRequest(Viewer = viewerProto unrelatedUuid [], MeetupId = meetupUuid)

    test
        <@
            denialReasonOf (fun () -> GetMeetupAttendees.Api.handle hiddenDeps request) = Some(
                StatusCode.NotFound,
                "not_visible"
            )
            && denialReasonOf (fun () -> GetMeetupAttendees.Api.handle missingDeps request) = Some(
                StatusCode.NotFound,
                "missing"
            )
        @>

[<Fact>]
let ``When GetMeetupAttendees receives malformed request expect INVALID_ARGUMENT before any I/O`` () =
    let deps: GetMeetupAttendees.Deps =
        {
            Read = fun _ _ -> failwith "Read is not expected"
        }

    let missingViewer =
        codeOf (fun () ->
            GetMeetupAttendees.Api.handle deps (Meetups.V1.GetMeetupAttendeesRequest(MeetupId = meetupUuid))
        )

    let badMeetup =
        codeOf (fun () ->
            GetMeetupAttendees.Api.handle
                deps
                (Meetups.V1.GetMeetupAttendeesRequest(Viewer = viewerProto authorUuid [], MeetupId = "bad"))
        )

    test
        <@
            missingViewer = Some StatusCode.InvalidArgument
            && badMeetup = Some StatusCode.InvalidArgument
        @>

// --- AddMeetupAttendee ---

let private fakeAddDeps (stored: MeetupSnapshot option) (isDeclined: bool) : AddMeetupAttendee.Deps =
    {
        RunTransaction =
            fun _ _ _ _ _ decideMeetup decideDecline ->
                match decideMeetup stored with
                | Error error -> Error error |> Task.FromResult
                | Ok() ->
                    match decideDecline isDeclined with
                    | Error error -> Error error |> Task.FromResult
                    | Ok() ->
                        sampleAttendance AttendanceViewerState.None
                        |> Ok
                        |> Task.FromResult
        NewRowId = fun () -> rowGuid
        Now = fun () -> Sample.fixedNow
    }

[<Fact>]
let ``When AddMeetupAttendee receives malformed target combinations expect INVALID_ARGUMENT before store`` () =
    let deps: AddMeetupAttendee.Deps =
        {
            RunTransaction = fun _ _ _ _ _ _ _ -> failwith "RunTransaction is not expected"
            NewRowId = fun () -> rowGuid
            Now = fun () -> Sample.fixedNow
        }

    let admin =
        viewerProto
            authorUuid
            [
                Identity.V1.AccessRight.ManageMeetups
            ]

    let cases =
        [
            Meetups.V1.AddMeetupAttendeeRequest(Viewer = admin, MeetupId = meetupUuid)
            Meetups.V1.AddMeetupAttendeeRequest(
                Viewer = admin,
                MeetupId = meetupUuid,
                IdentityId = otherUuid,
                NormalizedUsername = "alice"
            )
            Meetups.V1.AddMeetupAttendeeRequest(
                Viewer = admin,
                MeetupId = meetupUuid,
                NormalizedUsername = "alice",
                CurrentNormalizedUsername = "alice"
            )
            Meetups.V1.AddMeetupAttendeeRequest(
                Viewer = admin,
                MeetupId = meetupUuid,
                IdentityId = otherUuid,
                CurrentNormalizedUsername = "@Alice"
            )
            Meetups.V1.AddMeetupAttendeeRequest(Viewer = admin, MeetupId = meetupUuid, NormalizedUsername = "Bad-Nick")
            Meetups.V1.AddMeetupAttendeeRequest(Viewer = admin, MeetupId = meetupUuid, IdentityId = "not-a-uuid")
        ]

    let codes =
        cases
        |> List.map (fun req -> codeOf (fun () -> AddMeetupAttendee.Api.handle deps req))

    test <@ codes = List.replicate cases.Length (Some StatusCode.InvalidArgument) @>

[<Fact>]
let ``When AddMeetupAttendee executes workflow decisions expect exact gRPC status codes`` () =
    let admin =
        viewerProto
            authorUuid
            [
                Identity.V1.AccessRight.ManageMeetups
            ]

    let stranger =
        viewerProto
            unrelatedUuid
            [
                Identity.V1.AccessRight.OrganizeMeetups
            ]

    let planned = Some(Meetup.toSnapshot Sample.titled)
    let cancelled = Some(Meetup.toSnapshot Sample.cancelled)

    let boundReq who =
        Meetups.V1.AddMeetupAttendeeRequest(
            Viewer = who,
            MeetupId = meetupUuid,
            IdentityId = otherUuid,
            CurrentNormalizedUsername = "old_nick"
        )

    test
        <@
            codeOf (fun () -> AddMeetupAttendee.Api.handle (fakeAddDeps planned false) (boundReq admin)) = None
            && codeOf (fun () -> AddMeetupAttendee.Api.handle (fakeAddDeps planned false) (boundReq stranger)) = Some
                StatusCode.PermissionDenied
            && codeOf (fun () -> AddMeetupAttendee.Api.handle (fakeAddDeps None false) (boundReq stranger)) = Some
                StatusCode.PermissionDenied
            && codeOf (fun () -> AddMeetupAttendee.Api.handle (fakeAddDeps None false) (boundReq admin)) = Some
                StatusCode.NotFound
            && codeOf (fun () -> AddMeetupAttendee.Api.handle (fakeAddDeps cancelled true) (boundReq admin)) = Some
                StatusCode.FailedPrecondition
            && codeOf (fun () -> AddMeetupAttendee.Api.handle (fakeAddDeps planned true) (boundReq admin)) = Some
                StatusCode.FailedPrecondition
        @>

// --- RemoveMeetupAttendee ---

let private fakeRemoveDeps (stored: MeetupSnapshot option) : RemoveMeetupAttendee.Deps =
    {
        RunTransaction =
            fun _ _ _ decideMeetup ->
                match decideMeetup stored with
                | Error error -> Error error |> Task.FromResult
                | Ok() ->
                    sampleAttendance AttendanceViewerState.None
                    |> Ok
                    |> Task.FromResult
    }

[<Fact>]
let ``When RemoveMeetupAttendee receives invalid target or workflow refusals expect exact status codes`` () =
    let failingDeps: RemoveMeetupAttendee.Deps =
        {
            RunTransaction = fun _ _ _ _ -> failwith "RunTransaction is not expected"
        }

    let admin =
        viewerProto
            authorUuid
            [
                Identity.V1.AccessRight.ManageMeetups
            ]

    let stranger =
        viewerProto
            unrelatedUuid
            [
                Identity.V1.AccessRight.OrganizeMeetups
            ]

    let cancelled = Some(Meetup.toSnapshot Sample.cancelled)

    let bothEmpty =
        codeOf (fun () ->
            RemoveMeetupAttendee.Api.handle
                failingDeps
                (Meetups.V1.RemoveMeetupAttendeeRequest(Viewer = admin, MeetupId = meetupUuid))
        )

    let bothSet =
        codeOf (fun () ->
            RemoveMeetupAttendee.Api.handle
                failingDeps
                (Meetups.V1.RemoveMeetupAttendeeRequest(
                    Viewer = admin,
                    MeetupId = meetupUuid,
                    IdentityId = otherUuid,
                    NormalizedUsername = "alice"
                ))
        )

    let req who =
        Meetups.V1.RemoveMeetupAttendeeRequest(Viewer = who, MeetupId = meetupUuid, NormalizedUsername = "alice")

    test
        <@
            bothEmpty = Some StatusCode.InvalidArgument
            && bothSet = Some StatusCode.InvalidArgument
            && codeOf (fun () -> RemoveMeetupAttendee.Api.handle (fakeRemoveDeps cancelled) (req admin)) = None
            && codeOf (fun () -> RemoveMeetupAttendee.Api.handle (fakeRemoveDeps cancelled) (req stranger)) = Some
                StatusCode.PermissionDenied
            && codeOf (fun () -> RemoveMeetupAttendee.Api.handle (fakeRemoveDeps None) (req stranger)) = Some
                StatusCode.PermissionDenied
            && codeOf (fun () -> RemoveMeetupAttendee.Api.handle (fakeRemoveDeps None) (req admin)) = Some
                StatusCode.NotFound
        @>

// --- DeclineOwnAttendance ---

[<Fact>]
let ``When DeclineOwnAttendance executes workflow decisions expect exact status codes and denial_reason`` () =
    let req =
        Meetups.V1.DeclineOwnAttendanceRequest(Viewer = viewerProto authorUuid [], MeetupId = meetupUuid)

    let callWith (lookup: Result<AttendanceViewerState, AttendanceStore.VisibilityLookupError>) =
        let deps: DeclineOwnAttendance.Deps =
            {
                RunTransaction =
                    fun _ _ _ onNotFound decide ->
                        match lookup with
                        | Error missing -> Error(onNotFound missing) |> Task.FromResult
                        | Ok state ->
                            match decide state with
                            | Error error -> Error error |> Task.FromResult
                            | Ok _ ->
                                sampleAttendance AttendanceViewerState.Declined
                                |> Ok
                                |> Task.FromResult
                Now = fun () -> Sample.fixedNow
            }

        denialReasonOf (fun () -> DeclineOwnAttendance.Api.handle deps req)

    test
        <@
            callWith (Ok AttendanceViewerState.Attending) = None
            && callWith (Ok AttendanceViewerState.Declined) = None
            && callWith (Error AttendanceStore.VisibilityLookupError.Missing) = Some(StatusCode.NotFound, "missing")
            && callWith (Error AttendanceStore.VisibilityLookupError.NotVisible) = Some(
                StatusCode.NotFound,
                "not_visible"
            )
            && callWith (Ok AttendanceViewerState.None) = Some(StatusCode.FailedPrecondition, null)
        @>

// --- ReturnOwnAttendance ---

[<Fact>]
let ``When ReturnOwnAttendance executes workflow decisions expect exact status codes and denial_reason`` () =
    let req =
        Meetups.V1.ReturnOwnAttendanceRequest(Viewer = viewerProto authorUuid [], MeetupId = meetupUuid)

    let callWith (lookup: Result<MeetupLifecycle * AttendanceViewerState, AttendanceStore.VisibilityLookupError>) =
        let deps: ReturnOwnAttendance.Deps =
            {
                RunTransaction =
                    fun _ _ _ _ onNotFound decide ->
                        match lookup with
                        | Error missing -> Error(onNotFound missing) |> Task.FromResult
                        | Ok(lifecycle, state) ->
                            match decide lifecycle state with
                            | Error error -> Error error |> Task.FromResult
                            | Ok _ ->
                                sampleAttendance AttendanceViewerState.Attending
                                |> Ok
                                |> Task.FromResult
                NewRowId = fun () -> rowGuid
                Now = fun () -> Sample.fixedNow
            }

        denialReasonOf (fun () -> ReturnOwnAttendance.Api.handle deps req)

    test
        <@
            callWith (Ok(Planned, AttendanceViewerState.Declined)) = None
            && callWith (Ok(Cancelled, AttendanceViewerState.Attending)) = None
            && callWith (Error AttendanceStore.VisibilityLookupError.Missing) = Some(StatusCode.NotFound, "missing")
            && callWith (Error AttendanceStore.VisibilityLookupError.NotVisible) = Some(
                StatusCode.NotFound,
                "not_visible"
            )
            && callWith (Ok(Cancelled, AttendanceViewerState.Declined)) = Some(StatusCode.FailedPrecondition, null)
            && callWith (Ok(Planned, AttendanceViewerState.None)) = Some(StatusCode.FailedPrecondition, null)
        @>

// --- ClaimPendingAttendance ---

[<Fact>]
let ``When ClaimPendingAttendance caller lacks ACCESS_HUB expect PERMISSION_DENIED without touching store`` () =
    let deps: ClaimPendingAttendance.Deps =
        {
            Claim = fun _ _ _ _ -> failwith "Claim is not expected without ACCESS_HUB"
            NewClaimToken = fun () -> token "tok-1"
            Now = fun () -> Sample.fixedNow
        }

    let code =
        codeOf (fun () ->
            ClaimPendingAttendance.Api.handle
                deps
                (Meetups.V1.ClaimPendingAttendanceRequest(
                    Viewer =
                        viewerProto
                            authorUuid
                            [
                                Identity.V1.AccessRight.ManageMeetups
                            ],
                    NormalizedUsername = "alice"
                ))
        )

    test <@ code = Some StatusCode.PermissionDenied @>

[<Fact>]
let ``When ClaimPendingAttendance receives valid request with empty or normalized username expect claims`` () =
    let captured = ResizeArray<NormalizedUsername option>()

    let claim: PendingClaim =
        {
            MeetupId = Sample.meetupId
            ClaimToken = token "tok-1"
        }

    let deps: ClaimPendingAttendance.Deps =
        {
            Claim =
                fun _ name _ _ ->
                    captured.Add name
                    [ claim ] |> Task.FromResult
            NewClaimToken = fun () -> token "tok-1"
            Now = fun () -> Sample.fixedNow
        }

    let hubViewer = viewerProto authorUuid [ Identity.V1.AccessRight.AccessHub ]

    let withEmpty =
        ClaimPendingAttendance.Api.handle
            deps
            (Meetups.V1.ClaimPendingAttendanceRequest(Viewer = hubViewer, NormalizedUsername = ""))
        |> Async.AwaitTask
        |> Async.RunSynchronously

    let withName =
        ClaimPendingAttendance.Api.handle
            deps
            (Meetups.V1.ClaimPendingAttendanceRequest(Viewer = hubViewer, NormalizedUsername = "alice_42"))
        |> Async.AwaitTask
        |> Async.RunSynchronously

    let malformed =
        codeOf (fun () ->
            ClaimPendingAttendance.Api.handle
                deps
                (Meetups.V1.ClaimPendingAttendanceRequest(Viewer = hubViewer, NormalizedUsername = "@alice"))
        )

    test
        <@
            List.ofSeq captured = [ None; Some(username "alice_42") ]
            && withEmpty.Claims.Count = 1
            && withName.Claims[0].MeetupId = meetupUuid
            && withName.Claims[0].ClaimToken = "tok-1"
            && malformed = Some StatusCode.InvalidArgument
        @>

// --- AcknowledgeClaimedAttendance ---

[<Fact>]
let ``When AcknowledgeClaimedAttendance receives empty claims expect OK without touching store`` () =
    let deps: AcknowledgeClaimedAttendance.Deps =
        {
            Acknowledge = fun _ _ _ -> failwith "Acknowledge is not expected for empty claims"
            Now = fun () -> Sample.fixedNow
        }

    let code =
        codeOf (fun () ->
            AcknowledgeClaimedAttendance.Api.handle
                deps
                (Meetups.V1.AcknowledgeClaimedAttendanceRequest(Viewer = viewerProto authorUuid []))
        )

    test <@ code = None @>

[<Fact>]
let ``When AcknowledgeClaimedAttendance receives malformed claim expect INVALID_ARGUMENT before store`` () =
    let deps: AcknowledgeClaimedAttendance.Deps =
        {
            Acknowledge = fun _ _ _ -> failwith "Acknowledge is not expected for malformed request"
            Now = fun () -> Sample.fixedNow
        }

    let badTokenReq =
        Meetups.V1.AcknowledgeClaimedAttendanceRequest(Viewer = viewerProto authorUuid [])

    badTokenReq.Claims.Add(Meetups.V1.PendingAttendanceClaim(MeetupId = meetupUuid, ClaimToken = ""))

    let badMeetupReq =
        Meetups.V1.AcknowledgeClaimedAttendanceRequest(Viewer = viewerProto authorUuid [])

    badMeetupReq.Claims.Add(Meetups.V1.PendingAttendanceClaim(MeetupId = "bad", ClaimToken = "tok-1"))

    test
        <@
            codeOf (fun () -> AcknowledgeClaimedAttendance.Api.handle deps badTokenReq) = Some
                StatusCode.InvalidArgument
            && codeOf (fun () -> AcknowledgeClaimedAttendance.Api.handle deps badMeetupReq) = Some
                StatusCode.InvalidArgument
        @>

// --- ConfirmMeetupAttendees ---

type private FakeIdentity(answer: AccessRight -> Result<bool, IdentityFailure>) =
    let asked = ResizeArray<PersonId * AccessRight>()
    member _.Asked = List.ofSeq asked

    member _.Ask: AskRight =
        fun person right ->
            asked.Add(person, right)
            Task.FromResult(answer right)

[<Fact>]
let ``When ConfirmMeetupAttendees checks hidden and missing meetups for stranger expect identical NOT_FOUND and queries``
    ()
    =
    let foreignIdentity = FakeIdentity(fun _ -> Ok false)
    let missingIdentity = FakeIdentity(fun _ -> Ok false)

    let run visibilityError (identity: FakeIdentity) =
        let calls = ResizeArray<Viewer * MeetupId>()

        let deps: ConfirmMeetupAttendees.Deps =
            {
                AskRight = Some identity.Ask
                ConfirmForVisibleMeetup =
                    fun viewer id _ ->
                        calls.Add(viewer, id)
                        Error visibilityError |> Task.FromResult
            }

        let query: ConfirmMeetupAttendees.Query =
            {
                MeetupId = Sample.meetupId
                Viewer = unrelatedId
                People = [ Sample.authorId ]
            }

        let result =
            ConfirmMeetupAttendees.execute deps query
            |> Async.AwaitTask
            |> Async.RunSynchronously

        result, List.ofSeq calls

    let foreignResult, foreignCalls =
        run AttendanceStore.VisibilityLookupError.NotVisible foreignIdentity

    let missingResult, missingCalls =
        run AttendanceStore.VisibilityLookupError.Missing missingIdentity

    test
        <@
            foreignResult = Error ConfirmMeetupAttendees.ConfirmMeetupAttendeesError.NotFound
            && foreignResult = missingResult
            && foreignIdentity.Asked = [ unrelatedId, ManageMeetups ]
            && foreignIdentity.Asked = missingIdentity.Asked
            && foreignCalls = missingCalls
        @>

[<Fact>]
let ``When ConfirmMeetupAttendees runs on visible meetup expect confirmed subset without asking Identity`` () =
    let identity =
        FakeIdentity(fun _ -> failwith "Identity should not be asked for visible meetup")

    let deps: ConfirmMeetupAttendees.Deps =
        {
            AskRight = Some identity.Ask
            ConfirmForVisibleMeetup = fun _ _ _ -> Ok [ Sample.authorId ] |> Task.FromResult
        }

    let request =
        Meetups.V1.ConfirmMeetupAttendeesRequest(MeetupId = meetupUuid, ViewerIdentityId = unrelatedUuid)

    request.IdentityIds.Add authorUuid
    request.IdentityIds.Add otherUuid
    request.IdentityIds.Add authorUuid

    let response =
        ConfirmMeetupAttendees.Api.handle deps request
        |> Async.AwaitTask
        |> Async.RunSynchronously

    test
        <@
            List.ofSeq response.IdentityIds = [ authorUuid ]
            && identity.Asked = []
        @>

[<Fact>]
let ``When ConfirmMeetupAttendees receives empty identity list on visible meetup expect empty OK in one snapshot`` () =
    let mutable requestedPeople: PersonId list option = None

    let deps: ConfirmMeetupAttendees.Deps =
        {
            AskRight = None
            ConfirmForVisibleMeetup =
                fun _ _ people ->
                    requestedPeople <- Some people
                    Ok [] |> Task.FromResult
        }

    let request =
        Meetups.V1.ConfirmMeetupAttendeesRequest(MeetupId = meetupUuid, ViewerIdentityId = unrelatedUuid)

    let response =
        ConfirmMeetupAttendees.Api.handle deps request
        |> Async.AwaitTask
        |> Async.RunSynchronously

    test
        <@
            response.IdentityIds.Count = 0
            && requestedPeople = Some []
        @>

[<Fact>]
let ``When ConfirmMeetupAttendees hits Identity errors or malformed input expect exact gRPC status codes`` () =
    let req =
        Meetups.V1.ConfirmMeetupAttendeesRequest(MeetupId = meetupUuid, ViewerIdentityId = unrelatedUuid)

    req.IdentityIds.Add authorUuid

    let unconfigured =
        codeOf (fun () ->
            ConfirmMeetupAttendees.Api.handle
                {
                    AskRight = None
                    ConfirmForVisibleMeetup =
                        fun _ _ _ ->
                            Error AttendanceStore.VisibilityLookupError.NotVisible
                            |> Task.FromResult
                }
                req
        )

    let unavailable =
        codeOf (fun () ->
            ConfirmMeetupAttendees.Api.handle
                {
                    AskRight = Some (FakeIdentity(fun _ -> Error(IdentityFailure.Unavailable "down"))).Ask
                    ConfirmForVisibleMeetup =
                        fun _ _ _ ->
                            Error AttendanceStore.VisibilityLookupError.NotVisible
                            |> Task.FromResult
                }
                req
        )

    let failed =
        codeOf (fun () ->
            ConfirmMeetupAttendees.Api.handle
                {
                    AskRight = Some (FakeIdentity(fun _ -> Error(IdentityFailure.Failed "broken"))).Ask
                    ConfirmForVisibleMeetup =
                        fun _ _ _ ->
                            Error AttendanceStore.VisibilityLookupError.Missing
                            |> Task.FromResult
                }
                req
        )

    let managerRetry =
        let calls = ResizeArray<Set<AccessRight>>()

        let deps: ConfirmMeetupAttendees.Deps =
            {
                AskRight = Some (FakeIdentity(fun _ -> Ok true)).Ask
                ConfirmForVisibleMeetup =
                    fun viewer _ _ ->
                        calls.Add viewer.Rights

                        if Set.contains ManageMeetups viewer.Rights then
                            Ok [ Sample.authorId ] |> Task.FromResult
                        else
                            Error AttendanceStore.VisibilityLookupError.NotVisible
                            |> Task.FromResult
            }

        let response =
            ConfirmMeetupAttendees.Api.handle deps req
            |> Async.AwaitTask
            |> Async.RunSynchronously

        List.ofSeq response.IdentityIds, List.ofSeq calls

    let badReq =
        Meetups.V1.ConfirmMeetupAttendeesRequest(MeetupId = meetupUuid, ViewerIdentityId = unrelatedUuid)

    badReq.IdentityIds.Add "not-a-uuid"

    let malformed =
        codeOf (fun () ->
            ConfirmMeetupAttendees.Api.handle
                {
                    AskRight = Some (FakeIdentity(fun _ -> failwith "must not ask")).Ask
                    ConfirmForVisibleMeetup = fun _ _ _ -> failwith "must not query"
                }
                badReq
        )

    test
        <@
            unconfigured = Some StatusCode.Unavailable
            && unavailable = Some StatusCode.Unavailable
            && failed = Some StatusCode.Internal
            && managerRetry = ([ authorUuid ],
                               [
                                   Set.empty
                                   Set.singleton ManageMeetups
                               ])
            && malformed = Some StatusCode.InvalidArgument
        @>

// --- EraseSubjectAttendance ---

[<Fact>]
let ``When EraseSubjectAttendance runs expect deduplicated usernames forwarded to store`` () =
    let mutable forwarded: (PersonId * NormalizedUsername list) option = None

    let expectedSummary: EraseSubjectAttendance.ResultSummary =
        {
            BoundRowsDeleted = 2
            UnboundRowsDeleted = 1
            DeclinesDeleted = 1
            AddedByCleared = 3
        }

    let deps: EraseSubjectAttendance.Deps =
        {
            Erase =
                fun subject names ->
                    forwarded <- Some(subject, names)
                    Task.FromResult expectedSummary
        }

    let command: EraseSubjectAttendance.Command =
        {
            Subject = Sample.authorId
            Usernames =
                [
                    username "old_nick"
                    username "new_nick"
                    username "old_nick"
                ]
        }

    let summary =
        EraseSubjectAttendance.execute deps command
        |> Async.AwaitTask
        |> Async.RunSynchronously

    test
        <@
            forwarded = Some(
                Sample.authorId,
                [
                    username "old_nick"
                    username "new_nick"
                ]
            )
            && summary = expectedSummary
        @>
