//go:build integration

package server_test

import (
	"context"
	"testing"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"github.com/Solguficky/solguficky-hub/apps/identity/internal/server"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/metadata"
	"google.golang.org/grpc/status"
)

type attendanceGRPCFakeMeetups struct {
	confirmed []string
	calls     int
}

func (f *attendanceGRPCFakeMeetups) ConfirmContact(context.Context, string, string, string) (bool, error) {
	return false, nil
}

func (f *attendanceGRPCFakeMeetups) ConfirmAttendees(context.Context, string, string, []string) ([]string, error) {
	f.calls++
	return f.confirmed, nil
}

func attendanceGRPCUUIDv7(t *testing.T) string {
	t.Helper()
	id, err := uuid.NewV7()
	if err != nil {
		t.Fatal(err)
	}
	return id.String()
}

func assertAttendanceSearchMatches(t *testing.T, search *identityv1.SearchCommunityMembersResponse, alice string) {
	t.Helper()
	matches := search.GetListed().GetMatches()
	if len(matches) != 1 || matches[0].GetIdentityId() != alice || matches[0].GetTelegramUsername() != "Alice_Smith" {
		t.Fatalf("substring search: got %v want alice", search)
	}
}

func assertAttendanceExactBound(t *testing.T, exact *identityv1.SearchCommunityMembersResponse, alice string) {
	t.Helper()
	bound := exact.GetResolved().GetBound()
	if bound.GetIdentityId() != alice || bound.GetNormalizedUsername() != "alice_smith" {
		t.Fatalf("exact search: got %v want bound alice", exact)
	}
}

func assertAttendanceUsernames(t *testing.T, usernames *identityv1.ResolveMeetupAttendeeUsernamesResponse, alice string) {
	t.Helper()
	attendees := usernames.GetAttendees()
	if len(attendees) != 1 || attendees[0].GetIdentityId() != alice ||
		attendees[0].TelegramUsername == nil || attendees[0].GetTelegramUsername() != "Alice_Smith" {
		t.Fatalf("attendee usernames: got %v want alice", usernames)
	}
}

func TestMeetupAttendanceReadsReachHandlersThroughGRPC(t *testing.T) {
	t.Parallel()
	db := migratedDB(t)
	meetups := &attendanceGRPCFakeMeetups{}
	client := identityv1.NewIdentityServiceClient(newConnWithOptions(t, db, "", server.WithContactConfirmer(meetups)))
	organizer := resolve(t, client, 97001, new("host_actor")).GetIdentityId()
	insertCircle(t, db, organizer, "member")
	alice := resolve(t, client, 97002, new("Alice_Smith")).GetIdentityId()
	insertCircle(t, db, alice, "member")
	actor := &identityv1.IdentityActor{IdentityId: organizer}

	search, err := client.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: actor, Query: "alice",
	})
	if err != nil {
		t.Fatal(err)
	}
	assertAttendanceSearchMatches(t, search, alice)

	exact, err := client.SearchCommunityMembers(t.Context(), &identityv1.SearchCommunityMembersRequest{
		Actor: actor, Query: " @ALICE_SMITH ", Exact: true,
	})
	if err != nil {
		t.Fatal(err)
	}
	assertAttendanceExactBound(t, exact, alice)

	meetups.confirmed = []string{alice}
	usernames, err := client.ResolveMeetupAttendeeUsernames(t.Context(), &identityv1.ResolveMeetupAttendeeUsernamesRequest{
		Actor: actor, MeetupId: attendanceGRPCUUIDv7(t), IdentityIds: []string{alice},
	})
	if err != nil {
		t.Fatal(err)
	}
	assertAttendanceUsernames(t, usernames, alice)
	if meetups.calls != 1 {
		t.Fatalf("Meetups calls: got %d want 1", meetups.calls)
	}
}

func TestMeetupAttendanceReadsRefuseUndeclaredGRPCCallers(t *testing.T) {
	t.Parallel()
	client := identityv1.NewIdentityServiceClient(newConnWithOptions(t, migratedDB(t), ""))
	actorID := "0192f8a0-0000-7000-8000-000000000001"
	calls := map[string]func(context.Context) error{
		"search": func(ctx context.Context) error {
			_, err := client.SearchCommunityMembers(ctx, &identityv1.SearchCommunityMembersRequest{
				Actor: &identityv1.IdentityActor{IdentityId: actorID}, Query: "al",
			})
			return err
		},
		"exact search": func(ctx context.Context) error {
			_, err := client.SearchCommunityMembers(ctx, &identityv1.SearchCommunityMembersRequest{
				Actor: &identityv1.IdentityActor{IdentityId: actorID}, Query: "al", Exact: true,
			})
			return err
		},
		"attendee usernames": func(ctx context.Context) error {
			_, err := client.ResolveMeetupAttendeeUsernames(ctx, &identityv1.ResolveMeetupAttendeeUsernamesRequest{
				Actor: &identityv1.IdentityActor{IdentityId: actorID}, MeetupId: actorID, IdentityIds: []string{actorID},
			})
			return err
		},
	}
	for _, caller := range []server.Caller{
		server.CallerAuctionBot, server.CallerMeetups, server.CallerNotifications, server.CallerAuction, server.CallerSupportBot,
	} {
		ctx := metadata.AppendToOutgoingContext(t.Context(), "authorization", "Bearer "+server.CallerTokens[caller])
		for name, call := range calls {
			if err := call(ctx); status.Code(err) != codes.Unauthenticated {
				t.Fatalf("%s as %s: got %v want %s", name, caller, err, codes.Unauthenticated)
			}
		}
	}
}
