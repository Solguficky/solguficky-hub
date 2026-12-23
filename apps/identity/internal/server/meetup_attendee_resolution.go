package server

import (
	"context"
	"database/sql"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
)

const meetupAttendeeProfilesSQL = `
SELECT p.id, p.blocked,
       COALESCE((SELECT c.circle FROM identity_circles c
                 WHERE c.identity_id = p.id AND c.revoked_at IS NULL), '')
FROM profiles p
WHERE lower(p.username) = $1
ORDER BY p.id`

type meetupAttendeeProfile struct {
	id      string
	blocked bool
	circle  string
}

type rowsQueryer interface {
	QueryContext(ctx context.Context, query string, args ...any) (*sql.Rows, error)
}

func readMeetupAttendeeProfiles(ctx context.Context, q rowsQueryer, username string) ([]meetupAttendeeProfile, error) {
	rows, err := q.QueryContext(ctx, meetupAttendeeProfilesSQL, username)
	if err != nil {
		return nil, internal("select profiles by username", err)
	}
	defer func() { _ = rows.Close() }()
	var profiles []meetupAttendeeProfile
	for rows.Next() {
		var (
			profile meetupAttendeeProfile
			circle  sql.NullString
		)
		if err := rows.Scan(&profile.id, &profile.blocked, &circle); err != nil {
			return nil, internal("scan profile by username", err)
		}
		profile.circle = circle.String
		profiles = append(profiles, profile)
	}
	if err := rows.Err(); err != nil {
		return nil, internal("iterate profiles by username", err)
	}
	return profiles, nil
}

// exactCommunityMemberOutcome разбирает профили с точным ником в порядке
// ADR-088, п. 3: два и более незаблокированных профиля — неоднозначность;
// ровно один живой профиль круга member — привязанная запись по identity_id;
// живой профиль вне member — не участник сообщества; живых нет, но есть
// заблокированный — профиль заблокирован; профилей нет — непривязанная строка
// по нормализованному нику. Заблокированный однофамилец не мешает единственному
// живому member.
func exactCommunityMemberOutcome(profiles []meetupAttendeeProfile, username string) *identityv1.SearchCommunityMembersResponse {
	live := 0
	var liveID, liveCircle string
	blockedSeen := false
	for _, profile := range profiles {
		if profile.blocked {
			blockedSeen = true
			continue
		}
		live++
		liveID = profile.id
		liveCircle = profile.circle
	}

	switch {
	case live > 1:
		return searchCommunityMembersRefused(&identityv1.SearchCommunityMembersRefusal{
			Reason: &identityv1.SearchCommunityMembersRefusal_UsernameUnresolved{
				UsernameUnresolved: &identityv1.UsernameUnresolved{},
			},
		})
	case live == 1 && liveCircle != circleMember:
		return searchCommunityMembersRefused(&identityv1.SearchCommunityMembersRefusal{
			Reason: &identityv1.SearchCommunityMembersRefusal_IdentityNotMember{
				IdentityNotMember: &identityv1.IdentityNotMember{},
			},
		})
	case live == 1:
		return &identityv1.SearchCommunityMembersResponse{
			Outcome: &identityv1.SearchCommunityMembersResponse_Resolved{
				Resolved: &identityv1.MeetupAttendeeResolution{
					Kind: &identityv1.MeetupAttendeeResolution_Bound{
						Bound: &identityv1.BoundMeetupAttendee{IdentityId: liveID, NormalizedUsername: username},
					},
				},
			},
		}
	case blockedSeen:
		return searchCommunityMembersRefused(&identityv1.SearchCommunityMembersRefusal{
			Reason: &identityv1.SearchCommunityMembersRefusal_IdentityBlocked{
				IdentityBlocked: &identityv1.IdentityBlocked{},
			},
		})
	default:
		return &identityv1.SearchCommunityMembersResponse{
			Outcome: &identityv1.SearchCommunityMembersResponse_Resolved{
				Resolved: &identityv1.MeetupAttendeeResolution{
					Kind: &identityv1.MeetupAttendeeResolution_Unbound{
						Unbound: &identityv1.UnboundMeetupAttendee{NormalizedUsername: username},
					},
				},
			},
		}
	}
}
