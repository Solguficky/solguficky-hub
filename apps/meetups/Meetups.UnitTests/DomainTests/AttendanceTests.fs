module Meetups.DomainTests.AttendanceTests

open Meetups.Domain
open Meetups.TestData
open Swensen.Unquote
open Xunit

let private username (raw: string) =
    match NormalizedUsername.create raw with
    | Ok value -> value
    | Error _ -> failwithf "expected valid test username: %s" raw

let private boundTarget = AddAttendeeTarget.Bound(Sample.otherAuthorId, None)
let private unboundTarget = AddAttendeeTarget.Unbound(username "alice_42")
let private planned = Some(Meetup.toSnapshot Sample.titled)
let private held = Some(Meetup.toSnapshot Sample.held)
let private cancelled = Some(Meetup.toSnapshot Sample.cancelled)

[<Theory>]
[<InlineData("a")>]
[<InlineData("alice_42")>]
[<InlineData("0123456789abcdef0123456789abcdef")>]
let ``NormalizedUsername should accept valid lowercase usernames`` (raw: string) =
    let result = NormalizedUsername.create raw

    test <@ result |> Result.map NormalizedUsername.value = Ok raw @>

[<Theory>]
[<InlineData(null)>]
[<InlineData("")>]
[<InlineData("@alice")>]
[<InlineData("Alice")>]
[<InlineData("alice-bob")>]
[<InlineData("alice bob")>]
[<InlineData("alice\n")>]
[<InlineData("0123456789abcdef0123456789abcdef0")>]
let ``NormalizedUsername should reject malformed usernames`` (raw: string) =
    test <@ NormalizedUsername.create raw = Error NormalizedUsernameError.InvalidFormat @>

[<Fact>]
let ``ClaimToken should reject empty and whitespace values and accept opaque strings`` () =
    test
        <@
            ClaimToken.create null = Error ClaimTokenError.Empty
            && ClaimToken.create "" = Error ClaimTokenError.Empty
            && ClaimToken.create "   " = Error ClaimTokenError.Empty
            && (ClaimToken.create "tok-1"
                |> Result.map ClaimToken.value) = Ok "tok-1"
        @>

[<Fact>]
let ``Attendance viewerState should distinguish attending declined and none`` () =
    test
        <@
            Attendance.viewerState Sample.authorId (Set.singleton Sample.authorId) false = AttendanceViewerState.Attending
            && Attendance.viewerState Sample.authorId Set.empty true = AttendanceViewerState.Declined
            && Attendance.viewerState Sample.authorId Set.empty false = AttendanceViewerState.None
        @>

[<Fact>]
let ``Attendance decideAdd should allow planned and held meetups and reject missing cancelled and declined`` () =
    test
        <@
            Attendance.decideAdd planned boundTarget false = Ok()
            && Attendance.decideAdd held unboundTarget false = Ok()
            && Attendance.decideAdd None boundTarget false = Error AddAttendeeDomainError.MeetupNotFound
            && Attendance.decideAdd cancelled boundTarget true = Error AddAttendeeDomainError.CancelledMeetup
            && Attendance.decideAdd cancelled unboundTarget false = Error AddAttendeeDomainError.CancelledMeetup
            && Attendance.decideAdd planned boundTarget true = Error AddAttendeeDomainError.AttendeeDeclined
            && Attendance.decideAdd held boundTarget true = Error AddAttendeeDomainError.AttendeeDeclined
        @>

[<Fact>]
let ``Attendance decideRemove should allow existing meetups including cancelled and reject missing`` () =
    test
        <@
            Attendance.decideRemove planned = Ok()
            && Attendance.decideRemove held = Ok()
            && Attendance.decideRemove cancelled = Ok()
            && Attendance.decideRemove None = Error RemoveAttendeeDomainError.MeetupNotFound
        @>

[<Fact>]
let ``Attendance decideDecline should record from attending keep declined idempotent and reject none`` () =
    test
        <@
            Attendance.decideDecline AttendanceViewerState.Attending = Ok DeclineDecision.RecordDecline
            && Attendance.decideDecline AttendanceViewerState.Declined = Ok DeclineDecision.AlreadyDeclined
            && Attendance.decideDecline AttendanceViewerState.None = Error DeclineDomainError.NotInAttendance
        @>

[<Fact>]
let ``Attendance decideReturn should restore only from declined on non-cancelled meetups and keep attending idempotent``
    ()
    =
    test
        <@
            Attendance.decideReturn Planned AttendanceViewerState.Declined = Ok ReturnDecision.RestoreAttendance
            && Attendance.decideReturn Held AttendanceViewerState.Declined = Ok ReturnDecision.RestoreAttendance
            && Attendance.decideReturn Cancelled AttendanceViewerState.Declined = Error
                ReturnDomainError.CancelledMeetup
            && Attendance.decideReturn Planned AttendanceViewerState.Attending = Ok ReturnDecision.AlreadyAttending
            && Attendance.decideReturn Cancelled AttendanceViewerState.Attending = Ok ReturnDecision.AlreadyAttending
            && Attendance.decideReturn Planned AttendanceViewerState.None = Error ReturnDomainError.NotDeclined
            && Attendance.decideReturn Cancelled AttendanceViewerState.None = Error ReturnDomainError.NotDeclined
        @>
