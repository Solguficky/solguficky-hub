package server

import (
	"context"
	"database/sql"
	"errors"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// Одна выборка читает профиль, отметку блокировки и право access_hub тем же
// выводом, что ответы и снимок outbox (identity_access_rights, миграция 017).
// Запрос только читает: профиль не создаётся, событие не пишется, белый список
// не гасится (ADR-090, п. 3).
const checkHubAccessSQL = `
SELECT p.id, NOT p.blocked AND $2 = ANY (identity_access_rights(p.id))
FROM profiles p
WHERE p.telegram_user_id = $1`

// CheckHubAccess отвечает серверу Mini App, держит ли человек право access_hub
// сейчас, по Telegram id из проверенного initData (ADR-090, п. 3). Неизвестный,
// гость, профиль без круга и заблокированный получают один ответ granted=false
// с пустым identity_id: причина не раскрывается, профиль не заводится.
// Ответ читается из текущего состояния, кэша нет; неположительный Telegram id —
// INVALID_ARGUMENT, как у ResolveIdentity.
func (s identityService) CheckHubAccess(ctx context.Context, req *identityv1.CheckHubAccessRequest) (*identityv1.CheckHubAccessResponse, error) {
	if req.GetTelegramUserId() <= 0 {
		return nil, status.Error(codes.InvalidArgument, "telegram_user_id must be positive")
	}

	var (
		identityID string
		granted    bool
	)
	err := s.db.QueryRowContext(ctx, checkHubAccessSQL, req.GetTelegramUserId(), rightAccessHub).Scan(&identityID, &granted)
	switch {
	case errors.Is(err, sql.ErrNoRows):
		return &identityv1.CheckHubAccessResponse{}, nil
	case err != nil:
		return nil, internal("check hub access", err)
	case !granted:
		return &identityv1.CheckHubAccessResponse{}, nil
	}
	return &identityv1.CheckHubAccessResponse{Granted: true, IdentityId: identityID}, nil
}
