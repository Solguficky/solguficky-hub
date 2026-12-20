//go:build integration

package server

import (
	"context"
	"database/sql"
	"errors"
	"slices"
	"testing"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const attendanceBadUsername = "not a nick"

// fakeAttendanceMeetups — двойник Meetups для ConfirmMeetupAttendees: отвечает
// заданным подмножеством и запоминает вопросы Identity.
type fakeAttendanceMeetups struct {
	answer func(meetupID, viewerID string, identityIDs []string) ([]string, error)
	calls  []attendanceConfirmationCall
}

type attendanceConfirmationCall struct {
	meetupID, viewerID string
	identityIDs        []string
}

func (f *fakeAttendanceMeetups) ConfirmContact(context.Context, string, string, string) (bool, error) {
	return false, nil
}

func (f *fakeAttendanceMeetups) ConfirmAttendees(_ context.Context, meetupID, viewerID string, identityIDs []string) ([]string, error) {
	f.calls = append(f.calls, attendanceConfirmationCall{
		meetupID: meetupID, viewerID: viewerID, identityIDs: append([]string(nil), identityIDs...),
	})
	if f.answer == nil {
		return nil, nil
	}
	return f.answer(meetupID, viewerID, identityIDs)
}

type attendanceState struct{ profiles, outbox, circles, rights int }

func readAttendanceState(t *testing.T, db *sql.DB) attendanceState {
	t.Helper()
	var state attendanceState
	if err := db.QueryRowContext(t.Context(), `SELECT
		(SELECT count(*) FROM profiles),
		(SELECT count(*) FROM identity_outbox),
		(SELECT count(*) FROM identity_circles),
		(SELECT count(*) FROM identity_rights)`).Scan(&state.profiles, &state.outbox, &state.circles, &state.rights); err != nil {
		t.Fatal(err)
	}
	return state
}

func attendanceMember(t *testing.T, svc identityService, db *sql.DB, telegramUserID int64, username string) string {
	t.Helper()
	id := resolveDirect(t, svc, telegramUserID, username).GetIdentityId()
	mustChange(t)(svc.grantCircle(t.Context(), id, circleMember, uuid.NullUUID{}))
	return id
}

func attendanceGuest(t *testing.T, svc identityService, telegramUserID int64, username string) string {
	t.Helper()
	id := resolveDirect(t, svc, telegramUserID, username).GetIdentityId()
	mustChange(t)(svc.grantCircle(t.Context(), id, circleGuest, uuid.NullUUID{}))
	return id
}

func attendanceAdmin(t *testing.T, svc identityService, telegramUserID int64, username string) string {
	t.Helper()
	id := resolveDirect(t, svc, telegramUserID, username).GetIdentityId()
	mustChange(t)(svc.grantPreset(t.Context(), id, presetAdmin, uuid.NullUUID{}))
	return id
}

func attendanceUUIDv7(t *testing.T) string {
	t.Helper()
	id, err := uuid.NewV7()
	if err != nil {
		t.Fatal(err)
	}
	return id.String()
}

func attendanceActor(identityID string) *identityv1.IdentityActor {
	return &identityv1.IdentityActor{IdentityId: identityID}
}

func attendanceMalformedActors() map[string]string {
	return map[string]string{
		"uppercase actor":  "0192F8A0-0000-7000-8000-000000000001",
		"dashless actor":   "0192f8a0000070008000000000000001",
		"non-v7 actor":     "0192f8a0-0000-4000-8000-000000000001",
		"wrong variant id": "0192f8a0-0000-7000-0000-000000000001",
	}
}

func TestSearchCommunityMembersFindsUnblockedMembersBySubstring(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	organizer := attendanceMember(t, svc, db, 96101, "host_actor")
	admin := attendanceAdmin(t, svc, 96102, "admin_actor")
	alice := attendanceMember(t, svc, db, 96103, "Alice_Smith")
	malik := attendanceMember(t, svc, db, 96104, "malik")
	attendanceGuest(t, svc, 96105, "alina_guest")
	resolveDirect(t, svc, 96106, "alonso_nocircle")
	blocked := attendanceMember(t, svc, db, 96107, "albert_blocked")
	mustChange(t)(svc.block(t.Context(), blocked, uuid.NullUUID{}))

	before := readAttendanceState(t, db)
	for name, actorID := range map[string]string{"organizer actor": organizer, "administrator actor": admin} {
		response, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: attendanceActor(actorID), Query: " @AL ",
		})
		if err != nil {
			t.Fatalf("%s search: %v", name, err)
		}
		got := map[string]string{}
		for _, match := range response.GetListed().GetMatches() {
			got[match.GetIdentityId()] = match.GetTelegramUsername()
		}
		if len(got) != 2 || got[alice] != "Alice_Smith" || got[malik] != "malik" {
			t.Fatalf("%s search: got %v want alice and malik only", name, got)
		}
	}
	exact, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: attendanceActor(organizer), Query: "ALICE_SMITH",
	})
	if err != nil {
		t.Fatal(err)
	}
	if matches := exact.GetListed().GetMatches(); len(matches) != 1 || matches[0].GetIdentityId() != alice {
		t.Fatalf("exact query: got %v want only alice", matches)
	}
	if after := readAttendanceState(t, db); after != before {
		t.Fatalf("search wrote state: before=%+v after=%+v", before, after)
	}
}

func TestSearchCommunityMembersRefusesNonEditorsAndChecksQuery(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	organizer := attendanceMember(t, svc, db, 96201, "host_actor")
	guest := attendanceGuest(t, svc, 96202, "gwen_guest")
	noCircle := resolveDirect(t, svc, 96203, "stranger_nocircle").GetIdentityId()
	blocked := attendanceMember(t, svc, db, 96204, "blocked_member")
	mustChange(t)(svc.block(t.Context(), blocked, uuid.NullUUID{}))

	for name, actor := range map[string]*identityv1.IdentityActor{
		"guest actor":           attendanceActor(guest),
		"circleless actor":      attendanceActor(noCircle),
		"blocked member actor":  attendanceActor(blocked),
		"unknown profile actor": attendanceActor(attendanceUUIDv7(t)),
		"unnamed actor":         nil,
	} {
		response, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: actor, Query: attendanceBadUsername,
		})
		if err != nil || response.GetRefused().GetNotMeetupAttendanceEditor() == nil {
			t.Fatalf("%s: response=%v error=%v, want NotMeetupAttendanceEditor refusal", name, response, err)
		}
	}

	for name, query := range map[string]string{
		"empty query":    "  ",
		"invalid query":  attendanceBadUsername,
		"too long query": "abcdefghijklmnopqrstuvwxyz1234567",
		"only at sign":   "@",
	} {
		_, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: attendanceActor(organizer), Query: query,
		})
		assertCode(t, err, codes.InvalidArgument)
		if err == nil {
			t.Fatalf("%s: accepted", name)
		}
	}
	_, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: attendanceActor("0192F8A0-0000-7000-8000-000000000001"), Query: "al",
	})
	assertCode(t, err, codes.InvalidArgument)
}

func TestSearchCommunityMembersExactResolvesBoundMemberOrUnbound(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	organizer := attendanceMember(t, svc, db, 96301, "host_actor")
	admin := attendanceAdmin(t, svc, 96302, "admin_actor")
	alice := attendanceMember(t, svc, db, 96303, "Alice_Smith")
	stale := attendanceMember(t, svc, db, 96307, "Ivan")
	mustChange(t)(svc.block(t.Context(), stale, uuid.NullUUID{}))
	fresh := attendanceMember(t, svc, db, 96308, "ivan")

	afterSetup := readAttendanceState(t, db)
	for name, actorID := range map[string]string{"organizer actor": organizer, "administrator actor": admin} {
		response, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: attendanceActor(actorID), Query: " @ALICE_SMITH ", Exact: true,
		})
		if err != nil {
			t.Fatalf("%s resolve alice: %v", name, err)
		}
		bound := response.GetResolved().GetBound()
		if bound.GetIdentityId() != alice || bound.GetNormalizedUsername() != "alice_smith" {
			t.Fatalf("%s resolve alice: got %v want bound alice", name, response)
		}
	}
	blockedNamesake, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: attendanceActor(organizer), Query: "IVAN", Exact: true,
	})
	if err != nil || blockedNamesake.GetResolved().GetBound().GetIdentityId() != fresh || blockedNamesake.GetResolved().GetBound().GetNormalizedUsername() != "ivan" {
		t.Fatalf("blocked namesake: response=%v error=%v, want bound fresh", blockedNamesake, err)
	}
	unbound, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: attendanceActor(organizer), Query: "new_nick", Exact: true,
	})
	if err != nil || unbound.GetResolved().GetUnbound().GetNormalizedUsername() != "new_nick" {
		t.Fatalf("unbound: response=%v error=%v, want unbound new_nick", unbound, err)
	}
	if after := readAttendanceState(t, db); after != afterSetup {
		t.Fatalf("resolve wrote state: before=%+v after=%+v", afterSetup, after)
	}
}

func TestSearchCommunityMembersExactRefusesByCause(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	organizer := attendanceMember(t, svc, db, 96311, "host_actor")
	attendanceGuest(t, svc, 96312, "gwen_guest")
	resolveDirect(t, svc, 96313, "stranger_nocircle")
	blockedOnly := attendanceMember(t, svc, db, 96314, "judy_blocked")
	mustChange(t)(svc.block(t.Context(), blockedOnly, uuid.NullUUID{}))
	attendanceMember(t, svc, db, 96315, "Tom")
	attendanceMember(t, svc, db, 96316, "tom")

	for name, tc := range map[string]struct {
		username string
		refused  func(*identityv1.SearchCommunityMembersRefusal) bool
	}{
		"ambiguous live members": {username: "tom", refused: func(r *identityv1.SearchCommunityMembersRefusal) bool {
			return r.GetUsernameUnresolved() != nil
		}},
		"guest profile": {username: "gwen_guest", refused: func(r *identityv1.SearchCommunityMembersRefusal) bool {
			return r.GetIdentityNotMember() != nil
		}},
		"profile without circle": {username: "stranger_nocircle", refused: func(r *identityv1.SearchCommunityMembersRefusal) bool {
			return r.GetIdentityNotMember() != nil
		}},
		"blocked only profile": {username: "judy_blocked", refused: func(r *identityv1.SearchCommunityMembersRefusal) bool {
			return r.GetIdentityBlocked() != nil
		}},
	} {
		response, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: attendanceActor(organizer), Query: tc.username, Exact: true,
		})
		if err != nil || !tc.refused(response.GetRefused()) {
			t.Fatalf("%s: response=%v error=%v", name, response, err)
		}
	}
}

func TestSearchCommunityMembersExactRequiresEditorAndRejectsMalformedRequest(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	organizer := attendanceMember(t, svc, db, 96321, "host_actor")
	guest := attendanceGuest(t, svc, 96322, "gwen_guest")
	noCircle := resolveDirect(t, svc, 96323, "stranger_nocircle").GetIdentityId()
	blocked := attendanceMember(t, svc, db, 96324, "blocked_actor")
	mustChange(t)(svc.block(t.Context(), blocked, uuid.NullUUID{}))

	before := readAttendanceState(t, db)
	for name, actor := range map[string]*identityv1.IdentityActor{
		"guest actor":           attendanceActor(guest),
		"circleless actor":      attendanceActor(noCircle),
		"blocked member actor":  attendanceActor(blocked),
		"unknown profile actor": attendanceActor(attendanceUUIDv7(t)),
		"unnamed actor":         nil,
	} {
		response, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: actor, Query: attendanceBadUsername, Exact: true,
		})
		if err != nil || response.GetRefused().GetNotMeetupAttendanceEditor() == nil {
			t.Fatalf("%s: response=%v error=%v, want NotMeetupAttendanceEditor refusal", name, response, err)
		}
	}
	_, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: attendanceActor(organizer), Query: attendanceBadUsername, Exact: true,
	})
	assertCode(t, err, codes.InvalidArgument)
	for name, rawActor := range attendanceMalformedActors() {
		_, err := svc.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
			Actor: attendanceActor(rawActor), Query: "alice_smith", Exact: true,
		})
		assertCode(t, err, codes.InvalidArgument)
		if err == nil {
			t.Fatalf("%s: accepted", name)
		}
	}
	if after := readAttendanceState(t, db); after != before {
		t.Fatalf("resolve wrote state: before=%+v after=%+v", before, after)
	}
}

func attendeeUsernamesByID(t *testing.T, response *identityv1.ResolveMeetupAttendeeUsernamesResponse) map[string]*identityv1.MeetupAttendeeUsername {
	t.Helper()
	got := make(map[string]*identityv1.MeetupAttendeeUsername, len(response.GetAttendees()))
	for _, attendee := range response.GetAttendees() {
		if _, duplicate := got[attendee.GetIdentityId()]; duplicate {
			t.Fatalf("duplicate attendee %s in response", attendee.GetIdentityId())
		}
		got[attendee.GetIdentityId()] = attendee
	}
	return got
}

func assertAttendeeUsername(t *testing.T, attendee *identityv1.MeetupAttendeeUsername, want string) {
	t.Helper()
	if attendee == nil || attendee.TelegramUsername == nil || attendee.GetTelegramUsername() != want {
		t.Fatalf("attendee: got %v want username %q", attendee, want)
	}
}

func assertAttendeeWithoutUsername(t *testing.T, attendee *identityv1.MeetupAttendeeUsername) {
	t.Helper()
	if attendee == nil || attendee.TelegramUsername != nil {
		t.Fatalf("attendee: got %v want entry without username", attendee)
	}
}

func TestResolveMeetupAttendeeUsernamesReturnsCurrentNicknamesOfConfirmedSubset(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	viewer := attendanceMember(t, svc, db, 96401, "viewer_member")
	alice := attendanceMember(t, svc, db, 96402, "alice_old")
	resolveDirect(t, svc, 96402, "alice_current")
	noNick := seedProfile(t, db, 96403)
	unconfirmed := attendanceMember(t, svc, db, 96404, "unconfirmed_person")
	extra := attendanceMember(t, svc, db, 96405, "extra_person")
	meetupID := attendanceUUIDv7(t)
	meetups := &fakeAttendanceMeetups{answer: func(_, _ string, _ []string) ([]string, error) {
		// Подтверждённое подмножество и лишний id, которого не спрашивали:
		// лишний не должен раскрыться.
		return []string{alice, noNick, extra}, nil
	}}
	svc.contacts = meetups

	before := readAttendanceState(t, db)
	response, err := svc.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
		Actor:       attendanceActor(viewer),
		MeetupId:    meetupID,
		IdentityIds: []string{alice, unconfirmed, noNick, alice},
	})
	if err != nil {
		t.Fatal(err)
	}
	got := attendeeUsernamesByID(t, response)
	if len(got) != 2 {
		t.Fatalf("attendees: got %v want only alice and noNick", response.GetAttendees())
	}
	assertAttendeeUsername(t, got[alice], "alice_current")
	assertAttendeeWithoutUsername(t, got[noNick])
	if _, ok := got[unconfirmed]; ok {
		t.Fatal("unconfirmed identity id was returned")
	}
	if _, ok := got[extra]; ok {
		t.Fatal("unrequested identity id was returned")
	}
	if after := readAttendanceState(t, db); after != before {
		t.Fatalf("batch usernames wrote state: before=%+v after=%+v", before, after)
	}
}

func TestResolveMeetupAttendeeUsernamesSendsDedupedRequestedIDs(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	viewer := attendanceMember(t, svc, db, 96411, "viewer_member")
	alice := attendanceMember(t, svc, db, 96412, "alice_person")
	unconfirmed := attendanceMember(t, svc, db, 96413, "unconfirmed_person")
	noNick := seedProfile(t, db, 96414)
	meetupID := attendanceUUIDv7(t)
	meetups := &fakeAttendanceMeetups{answer: func(_, _ string, _ []string) ([]string, error) {
		return []string{alice}, nil
	}}
	svc.contacts = meetups

	_, err := svc.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
		Actor:       attendanceActor(viewer),
		MeetupId:    meetupID,
		IdentityIds: []string{alice, unconfirmed, noNick, alice},
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(meetups.calls) != 1 {
		t.Fatalf("Meetups calls: got %d want 1", len(meetups.calls))
	}
	call := meetups.calls[0]
	if call.meetupID != meetupID || call.viewerID != viewer {
		t.Fatalf("Meetups call: got %+v", call)
	}
	want := []string{alice, unconfirmed, noNick}
	if !slices.Equal(call.identityIDs, want) {
		t.Fatalf("requested ids: got %v want %v", call.identityIDs, want)
	}
}

func TestResolveMeetupAttendeeUsernamesRefusesNonViewerAndMalformedRequest(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	viewer := attendanceMember(t, svc, db, 96501, "viewer_member")
	guest := attendanceGuest(t, svc, 96502, "gwen_guest")
	noCircle := resolveDirect(t, svc, 96503, "stranger_nocircle").GetIdentityId()
	blocked := attendanceMember(t, svc, db, 96504, "blocked_member")
	mustChange(t)(svc.block(t.Context(), blocked, uuid.NullUUID{}))
	meetups := &fakeAttendanceMeetups{}
	svc.contacts = meetups
	meetupID := attendanceUUIDv7(t)
	person := attendanceUUIDv7(t)

	for name, actor := range map[string]*identityv1.IdentityActor{
		"guest actor":           attendanceActor(guest),
		"circleless actor":      attendanceActor(noCircle),
		"blocked member actor":  attendanceActor(blocked),
		"unknown profile actor": attendanceActor(attendanceUUIDv7(t)),
		"unnamed actor":         nil,
	} {
		_, err := svc.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
			Actor: actor, MeetupId: meetupID, IdentityIds: []string{person},
		})
		assertCode(t, err, codes.PermissionDenied)
		if err == nil {
			t.Fatalf("%s: admitted", name)
		}
	}
	_, err := svc.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
		Actor: attendanceActor("not-a-uuid"), MeetupId: meetupID, IdentityIds: []string{person},
	})
	assertCode(t, err, codes.InvalidArgument)
	for name, rawActor := range attendanceMalformedActors() {
		_, err := svc.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
			Actor: attendanceActor(rawActor), MeetupId: meetupID, IdentityIds: []string{person},
		})
		assertCode(t, err, codes.InvalidArgument)
		if err == nil {
			t.Fatalf("%s: accepted", name)
		}
	}

	for name, request := range map[string]*identityv1.ResolveMeetupAttendeeUsernamesRequest{
		"empty meetup id":         {Actor: attendanceActor(viewer), MeetupId: "", IdentityIds: []string{person}},
		"invalid meetup id":       {Actor: attendanceActor(viewer), MeetupId: "not-a-uuid", IdentityIds: []string{person}},
		"uppercase meetup id":     {Actor: attendanceActor(viewer), MeetupId: "0192F8A0-0000-7000-8000-000000000001", IdentityIds: []string{person}},
		"non-v7 meetup id":        {Actor: attendanceActor(viewer), MeetupId: "0192f8a0-0000-4000-8000-000000000001", IdentityIds: []string{person}},
		"wrong-variant meetup id": {Actor: attendanceActor(viewer), MeetupId: "0192f8a0-0000-7000-0000-000000000002", IdentityIds: []string{person}},
		"invalid identity id":     {Actor: attendanceActor(viewer), MeetupId: meetupID, IdentityIds: []string{person, "not-a-uuid"}},
		"uppercase identity id":   {Actor: attendanceActor(viewer), MeetupId: meetupID, IdentityIds: []string{"0192F8A0-0000-7000-8000-000000000001"}},
		"non-v7 identity id":      {Actor: attendanceActor(viewer), MeetupId: meetupID, IdentityIds: []string{person, "0192f8a0-0000-4000-8000-000000000003"}},
		"wrong-variant identity":  {Actor: attendanceActor(viewer), MeetupId: meetupID, IdentityIds: []string{person, "0192f8a0-0000-7000-0000-000000000004"}},
	} {
		_, err := svc.ResolveMeetupAttendeeUsernames(t.Context(), request)
		assertCode(t, err, codes.InvalidArgument)
		if err == nil {
			t.Fatalf("%s: accepted", name)
		}
	}
	if len(meetups.calls) != 0 {
		t.Fatalf("Meetups was called for invalid requests: %+v", meetups.calls)
	}
}

func TestResolveMeetupAttendeeUsernamesMapsMeetupsFailures(t *testing.T) {
	t.Parallel()
	svc, db := newIdentityService(t)
	viewer := attendanceMember(t, svc, db, 96601, "viewer_member")
	person := attendanceMember(t, svc, db, 96602, "person_one")
	meetupID := attendanceUUIDv7(t)

	for name, tc := range map[string]struct {
		contacts     *fakeAttendanceMeetups
		code         codes.Code
		emptyRequest bool
	}{
		"hidden or missing meetup": {
			contacts: &fakeAttendanceMeetups{answer: func(string, string, []string) ([]string, error) {
				return nil, ErrMeetupNotFound
			}},
			code: codes.NotFound,
		},
		"meetups unavailable": {
			contacts: &fakeAttendanceMeetups{answer: func(string, string, []string) ([]string, error) {
				return nil, ErrContactUnavailable
			}},
			code: codes.Unavailable,
		},
		"meetups failed otherwise": {
			contacts: &fakeAttendanceMeetups{answer: func(string, string, []string) ([]string, error) {
				return nil, errors.New("boom")
			}},
			code: codes.Unavailable,
		},
		"meetups not configured": {contacts: nil, code: codes.Unavailable},
		"visible meetup with empty request": {
			contacts: &fakeAttendanceMeetups{answer: func(string, string, []string) ([]string, error) {
				return nil, nil
			}},
			code:         codes.OK,
			emptyRequest: true,
		},
	} {
		local := svc
		if tc.contacts != nil {
			local.contacts = tc.contacts
		} else {
			local.contacts = nil
		}
		ids := []string{person}
		if tc.emptyRequest {
			ids = nil
		}
		response, err := local.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
			Actor: attendanceActor(viewer), MeetupId: meetupID, IdentityIds: ids,
		})
		if tc.code != codes.OK {
			if status.Code(err) != tc.code {
				t.Fatalf("%s: status = %v, want %s", name, err, tc.code)
			}
			continue
		}
		if err != nil || len(response.GetAttendees()) != 0 {
			t.Fatalf("%s: response=%v error=%v", name, response, err)
		}
		if tc.contacts == nil || len(tc.contacts.calls) != 1 {
			t.Fatalf("%s: Meetups calls: %+v", name, tc.contacts)
		}
	}
}
