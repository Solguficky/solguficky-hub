//go:build integration

package server_test

import (
	"database/sql"
	"testing"

	identityv1 "github.com/Solguficky/solguficky-hub/apps/identity/gen/identity/v1"
	"github.com/Solguficky/solguficky-hub/apps/identity/internal/outbox"
	"github.com/Solguficky/solguficky-hub/apps/identity/internal/testdb"
	"google.golang.org/grpc/codes"
	"google.golang.org/grpc/status"
)

// hubAccessBlocked — имя случая «заблокирован» в тесте: строка повторяется в
// ярлыках, а goconst просит назвать её один раз.
const hubAccessBlocked = "blocked"

// hubAccessState — счётчики таблиц, которые read-only вызов не имеет права
// менять: профили, outbox и белый список.
type hubAccessState struct {
	profiles       int
	outbox         int
	allowedTotal   int
	allowedUsed    int
	allowedRemoved int
}

func readHubAccessState(t *testing.T, db *sql.DB) hubAccessState {
	t.Helper()
	var state hubAccessState
	if err := db.QueryRowContext(t.Context(), `
		SELECT (SELECT count(*) FROM profiles),
		       (SELECT count(*) FROM identity_outbox),
		       (SELECT count(*) FROM allowed_usernames),
		       (SELECT count(*) FROM allowed_usernames WHERE used_at IS NOT NULL),
		       (SELECT count(*) FROM allowed_usernames WHERE removed_at IS NOT NULL)`).
		Scan(&state.profiles, &state.outbox, &state.allowedTotal, &state.allowedUsed, &state.allowedRemoved); err != nil {
		t.Fatal(err)
	}
	return state
}

// CheckHubAccess отдаёт активному участнику granted=true и свой identity_id, а
// гостю, профилю без круга, заблокированному и неизвестному Telegram id — один
// и тот же granted=false с пустым identity_id. Вызов строго read-only: профиль
// не заводится, событие outbox не пишется, разрешение белого списка не гасится
// (ADR-090, п. 3; PER-975).
func TestCheckHubAccessReportsAccessWithoutSideEffects(t *testing.T) {
	t.Parallel()

	db := migratedDB(t)
	client := resolveClient(t, db)

	const (
		memberTelegramID  int64 = 20751
		guestTelegramID   int64 = 20752
		plainTelegramID   int64 = 20753
		blockedTelegramID int64 = 20754
		unknownTelegramID int64 = 20755
		adminTelegramID   int64 = 20756
	)

	memberID := resolve(t, client, memberTelegramID, new("member")).GetIdentityId()
	insertCircle(t, db, memberID, "member")

	guestID := resolve(t, client, guestTelegramID, new(searchGuestCircle)).GetIdentityId()
	insertCircle(t, db, guestID, searchGuestCircle)

	resolve(t, client, plainTelegramID, new("plain"))
	// Ник уже заведённого профиля ждёт в белом списке: read-only проверка не
	// должна гасить его, даже когда право ещё не выдано. Запись заводит сам
	// сервис, тем же путём, каким её заводит администратор хаба.
	adminID := resolve(t, client, adminTelegramID, new("admin")).GetIdentityId()
	insertPreset(t, db, adminID, "admin")
	if _, err := client.AddAllowedUsername(t.Context(), &identityv1.ChangeAllowedUsernameRequest{
		Actor:    &identityv1.IdentityActor{IdentityId: adminID},
		Username: "plain",
	}); err != nil {
		t.Fatalf("add allowed username: %v", err)
	}

	blockedID := resolve(t, client, blockedTelegramID, new(hubAccessBlocked)).GetIdentityId()
	insertCircle(t, db, blockedID, "member")
	testdb.ExecAnnounced(t, db, blockedID, outbox.Event{Occasion: outbox.ProfileBlocked},
		`UPDATE profiles SET blocked = true WHERE id = $1`, blockedID)

	before := readHubAccessState(t, db)

	check := func(name string, telegramUserID int64) *identityv1.CheckHubAccessResponse {
		t.Helper()
		resp, err := client.CheckHubAccess(t.Context(), &identityv1.CheckHubAccessRequest{TelegramUserId: telegramUserID})
		if err != nil {
			t.Fatalf("%s: check hub access: %v", name, err)
		}
		return resp
	}
	assertDenied := func(name string, resp *identityv1.CheckHubAccessResponse) {
		t.Helper()
		if resp.GetGranted() || resp.GetIdentityId() != "" {
			t.Fatalf("%s: got %v want granted=false with empty identity_id", name, resp)
		}
	}

	member := check("member", memberTelegramID)
	if !member.GetGranted() {
		t.Fatalf("member: granted=false, want true")
	}
	if member.GetIdentityId() != memberID {
		t.Fatalf("member identity_id: got %q want %q", member.GetIdentityId(), memberID)
	}
	assertUUIDv7(t, member.GetIdentityId())

	assertDenied(searchGuestCircle, check(searchGuestCircle, guestTelegramID))
	assertDenied("no circle", check("no circle", plainTelegramID))
	assertDenied(hubAccessBlocked, check(hubAccessBlocked, blockedTelegramID))
	assertDenied("unknown", check("unknown", unknownTelegramID))

	for _, telegramUserID := range []int64{0, -1} {
		_, err := client.CheckHubAccess(t.Context(), &identityv1.CheckHubAccessRequest{TelegramUserId: telegramUserID})
		if status.Code(err) != codes.InvalidArgument {
			t.Fatalf("telegram_user_id %d: got %v want %s", telegramUserID, err, codes.InvalidArgument)
		}
	}

	after := readHubAccessState(t, db)
	if after != before {
		t.Fatalf("check hub access wrote state: before=%+v after=%+v", before, after)
	}
	assertProfileCount(t, db, unknownTelegramID, 0)
}

// Ответ на отказ по Telegram id — единый внешний ответ: у гостя,
// заблокированного и неизвестного профиля совпадают оба поля.
func TestCheckHubAccessDenialsAreIndistinguishable(t *testing.T) {
	t.Parallel()

	db := migratedDB(t)
	client := resolveClient(t, db)

	guestID := resolve(t, client, 20801, new(searchGuestCircle)).GetIdentityId()
	insertCircle(t, db, guestID, searchGuestCircle)
	blockedID := resolve(t, client, 20802, new(hubAccessBlocked)).GetIdentityId()
	insertCircle(t, db, blockedID, "member")
	testdb.ExecAnnounced(t, db, blockedID, outbox.Event{Occasion: outbox.ProfileBlocked},
		`UPDATE profiles SET blocked = true WHERE id = $1`, blockedID)

	var want *identityv1.CheckHubAccessResponse
	for name, telegramUserID := range map[string]int64{
		searchGuestCircle: 20801,
		hubAccessBlocked:  20802,
		"unknown":         20803,
	} {
		resp, err := client.CheckHubAccess(t.Context(), &identityv1.CheckHubAccessRequest{TelegramUserId: telegramUserID})
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		if want == nil {
			want = resp
		}
		if resp.GetGranted() != want.GetGranted() || resp.GetIdentityId() != want.GetIdentityId() {
			t.Fatalf("%s response differs: got %v want %v", name, resp, want)
		}
	}
	if want.GetGranted() || want.GetIdentityId() != "" {
		t.Fatalf("denial response: got %v want granted=false with empty identity_id", want)
	}
}
