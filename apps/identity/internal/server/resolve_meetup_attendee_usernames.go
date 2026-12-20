package server

import (
	"context"
	"database/sql"
	"errors"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

const selectAttendeeUsernamesSQL = `
SELECT p.id, p.username
FROM profiles p
WHERE p.id = ANY($1)`

// ResolveMeetupAttendeeUsernames отдаёт текущие ники привязанных пришедших для
// карточки сходки (ADR-088, п. 4; PER-961). Смотреть карточку вправе держатель
// access_hub; состав подтверждает Meetups вызовом ConfirmMeetupAttendees
// (решение D-1 плана эпика PER-898): неподтверждённые identity_id
// отбрасываются, сходка, отсутствующая или скрытая от смотрящего, — NOT_FOUND,
// недоступный Meetups — UNAVAILABLE. Ники читаются только по подтверждённому
// подмножеству; метод ничего не пишет и не кэширует ответ.
func (s identityService) ResolveMeetupAttendeeUsernames(ctx context.Context, req *identityv1.ResolveMeetupAttendeeUsernamesRequest) (*identityv1.ResolveMeetupAttendeeUsernamesResponse, error) {
	if req.GetActor() != nil {
		if _, err := canonicalUUIDv7(req.GetActor().GetIdentityId(), "actor identity_id"); err != nil {
			return nil, err
		}
	}
	viewer, err := authorizeRight(ctx, s.db, req.GetActor(), rightAccessHub)
	if err != nil {
		return nil, err
	}
	meetupID, err := canonicalUUIDv7(req.GetMeetupId(), "meetup_id")
	if err != nil {
		return nil, err
	}
	requested, seen, err := requestedAttendeeIDs(req.GetIdentityIds())
	if err != nil {
		return nil, err
	}
	if s.contacts == nil {
		return nil, status.Error(codes.Unavailable, "meetups unavailable")
	}

	confirmedIDs, err := s.contacts.ConfirmAttendees(ctx, meetupID, viewer.UUID.String(), requested)
	switch {
	case errors.Is(err, ErrMeetupNotFound):
		return nil, status.Error(codes.NotFound, "meetup not found")
	case err != nil:
		return nil, status.Error(codes.Unavailable, "meetups unavailable")
	}

	confirmed := confirmedRequestedAttendeeIDs(confirmedIDs, seen)
	if len(confirmed) == 0 {
		return &identityv1.ResolveMeetupAttendeeUsernamesResponse{}, nil
	}
	usernames, err := s.readAttendeeUsernames(ctx, confirmed)
	if err != nil {
		return nil, err
	}
	return &identityv1.ResolveMeetupAttendeeUsernamesResponse{
		Attendees: attendeeUsernameEntries(confirmed, usernames),
	}, nil
}

// requestedAttendeeIDs проверяет канонические id и убирает дубли: Meetups
// получает каждого запрошенного один раз, а ответ фильтруется по этому же
// множеству.
func requestedAttendeeIDs(rawIDs []string) ([]string, map[string]struct{}, error) {
	requested := make([]string, 0, len(rawIDs))
	seen := make(map[string]struct{}, len(rawIDs))
	for _, raw := range rawIDs {
		id, err := canonicalUUIDv7(raw, "identity_ids")
		if err != nil {
			return nil, nil, err
		}
		if _, ok := seen[id]; ok {
			continue
		}
		seen[id] = struct{}{}
		requested = append(requested, id)
	}
	return requested, seen, nil
}

func confirmedRequestedAttendeeIDs(confirmedIDs []string, requested map[string]struct{}) []string {
	confirmed := make([]string, 0, len(confirmedIDs))
	confirmedSeen := make(map[string]struct{}, len(confirmedIDs))
	for _, id := range confirmedIDs {
		if _, ok := requested[id]; !ok {
			continue
		}
		if _, duplicate := confirmedSeen[id]; duplicate {
			continue
		}
		confirmedSeen[id] = struct{}{}
		confirmed = append(confirmed, id)
	}
	return confirmed
}

func (s identityService) readAttendeeUsernames(ctx context.Context, confirmed []string) (map[string]sql.NullString, error) {
	rows, err := s.db.QueryContext(ctx, selectAttendeeUsernamesSQL, confirmed)
	if err != nil {
		return nil, internal("select attendee usernames", err)
	}
	defer func() { _ = rows.Close() }()
	usernames := make(map[string]sql.NullString, len(confirmed))
	for rows.Next() {
		var (
			id       string
			username sql.NullString
		)
		if err := rows.Scan(&id, &username); err != nil {
			return nil, internal("scan attendee username", err)
		}
		usernames[id] = username
	}
	if err := rows.Err(); err != nil {
		return nil, internal("iterate attendee usernames", err)
	}
	return usernames, nil
}

func attendeeUsernameEntries(confirmed []string, usernames map[string]sql.NullString) []*identityv1.MeetupAttendeeUsername {
	attendees := make([]*identityv1.MeetupAttendeeUsername, 0, len(confirmed))
	for _, id := range confirmed {
		attendee := &identityv1.MeetupAttendeeUsername{IdentityId: id}
		if username := usernames[id]; username.Valid {
			attendee.TelegramUsername = &username.String
		}
		attendees = append(attendees, attendee)
	}
	return attendees
}
