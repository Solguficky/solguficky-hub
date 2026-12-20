package server

import (
	"context"
	"database/sql"
	"errors"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const searchCommunityMembersSQL = `
SELECT p.id, p.username
FROM profiles p
JOIN identity_circles c
  ON c.identity_id = p.id AND c.revoked_at IS NULL
WHERE NOT p.blocked
  AND c.circle = 'member'
  AND p.username IS NOT NULL
  AND strpos(lower(p.username), $1) > 0
ORDER BY lower(p.username), p.id`

// SearchCommunityMembers ищет незаблокированных участников круга member по
// подстроке ника, а с exact = true разбирает введённый ник целиком для строки
// состава пришедших (ADR-088, п. 3; PER-961). Метод только читает: профиль не
// заводится, состояние и события не меняются. Гость или профиль без круга,
// заблокированный и посторонний получают один отказ по праву, не узнавая
// ничего о профилях.
func (s identityService) SearchCommunityMembers(ctx context.Context, req *identityv1.SearchCommunityMembersRequest) (*identityv1.SearchCommunityMembersResponse, error) {
	tx, err := s.db.BeginTx(ctx, &sql.TxOptions{Isolation: sql.LevelRepeatableRead, ReadOnly: true})
	if err != nil {
		return nil, internal("begin transaction", err)
	}
	defer func() { _ = tx.Rollback() }()

	if _, err := authorizeMeetupAttendanceEditor(ctx, tx, req.GetActor()); err != nil {
		if errors.Is(err, errNotMeetupAttendanceEditor) {
			return searchCommunityMembersRefused(&identityv1.SearchCommunityMembersRefusal{
				Reason: &identityv1.SearchCommunityMembersRefusal_NotMeetupAttendanceEditor{
					NotMeetupAttendanceEditor: &identityv1.NotMeetupAttendanceEditor{},
				},
			}), nil
		}
		return nil, err
	}
	query, err := normalizeUsername(req.GetQuery())
	if err != nil {
		return nil, status.Error(codes.InvalidArgument, "query is invalid")
	}
	if req.GetExact() {
		profiles, err := readMeetupAttendeeProfiles(ctx, tx, query)
		if err != nil {
			return nil, err
		}
		return exactCommunityMemberOutcome(profiles, query), nil
	}
	listed, err := listCommunityMemberMatches(ctx, tx, query)
	if err != nil {
		return nil, err
	}
	return &identityv1.SearchCommunityMembersResponse{
		Outcome: &identityv1.SearchCommunityMembersResponse_Listed{Listed: listed},
	}, nil
}

func listCommunityMemberMatches(ctx context.Context, tx *sql.Tx, query string) (*identityv1.CommunityMemberMatchList, error) {
	rows, err := tx.QueryContext(ctx, searchCommunityMembersSQL, query)
	if err != nil {
		return nil, internal("search community members", err)
	}
	defer func() { _ = rows.Close() }()
	listed := &identityv1.CommunityMemberMatchList{}
	for rows.Next() {
		var id, username string
		if err := rows.Scan(&id, &username); err != nil {
			return nil, internal("scan community member match", err)
		}
		listed.Matches = append(listed.Matches, &identityv1.CommunityMemberMatch{
			IdentityId:       id,
			TelegramUsername: username,
		})
	}
	if err := rows.Err(); err != nil {
		return nil, internal("iterate community member matches", err)
	}
	return listed, nil
}

func searchCommunityMembersRefused(refusal *identityv1.SearchCommunityMembersRefusal) *identityv1.SearchCommunityMembersResponse {
	return &identityv1.SearchCommunityMembersResponse{
		Outcome: &identityv1.SearchCommunityMembersResponse_Refused{Refused: refusal},
	}
}
