package server

import (
	"context"
	"database/sql"
	"errors"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"github.com/google/uuid"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// errNotMeetupAttendanceEditor — актор не ведёт сходки: у него нет ни
// organize_meetups, ни manage_meetups, профиль заблокирован, неизвестен или не
// назван. Причины не различаются: не-редактор о профилях ничего не узнаёт.
var errNotMeetupAttendanceEditor = errors.New("meetup attendance editor right required")

const holdsAttendanceEditorSQL = `
SELECT COALESCE(NOT p.blocked AND (
  'organize_meetups' = ANY (identity_access_rights(p.id)) OR
  'manage_meetups' = ANY (identity_access_rights(p.id))), false)
FROM profiles p
WHERE p.id = $1`

// authorizeMeetupAttendanceEditor пускает держателя organize_meetups или
// manage_meetups: право читается из текущего состояния Identity, а не из
// запроса. Актор в неканонической форме — INVALID_ARGUMENT, отсутствующий,
// неизвестный, заблокированный или без права — один errNotMeetupAttendanceEditor.
func authorizeMeetupAttendanceEditor(ctx context.Context, q queryRower, actor *identityv1.IdentityActor) (uuid.NullUUID, error) {
	if actor == nil {
		return uuid.NullUUID{}, errNotMeetupAttendanceEditor
	}
	id, err := canonicalUUIDv7(actor.GetIdentityId(), "actor identity_id")
	if err != nil {
		return uuid.NullUUID{}, err
	}
	var held bool
	err = q.QueryRowContext(ctx, holdsAttendanceEditorSQL, id).Scan(&held)
	if errors.Is(err, sql.ErrNoRows) {
		return uuid.NullUUID{}, errNotMeetupAttendanceEditor
	}
	if err != nil {
		return uuid.NullUUID{}, internal("check meetup attendance editor rights", err)
	}
	if !held {
		return uuid.NullUUID{}, errNotMeetupAttendanceEditor
	}
	return uuid.NullUUID{UUID: uuid.MustParse(id), Valid: true}, nil
}

// canonicalUUIDv7 принимает только каноническую UUIDv7-строку: версия 7 и
// вариант RFC 4122 проверяются до обращения к другому сервису, иначе его
// INVALID_ARGUMENT превратился бы в UNAVAILABLE.
func canonicalUUIDv7(raw, field string) (string, error) {
	id, err := uuid.Parse(raw)
	if err != nil || id.String() != raw || id.Version() != 7 || id.Variant() != uuid.RFC4122 {
		return "", status.Error(codes.InvalidArgument, field+" must be a canonical UUIDv7")
	}
	return raw, nil
}
