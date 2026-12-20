-- Состав пришедших на сходку и отметки «Я не был» (ADR-088, п. 1): две
-- изменяемые таблицы рядом с `meetups`, вне неизменяемого журнала `meetup_events`.
-- Такое расположение позволяет ретро-заполнение, «Я не был», автопривязку по нику
-- и стирание субъекта по RFC-009 без переписывания журнала.

CREATE TABLE IF NOT EXISTS meetup_attendees (
    id UUID PRIMARY KEY,
    meetup_id UUID NOT NULL REFERENCES meetups (id),
    identity_id UUID,
    normalized_username TEXT,
    added_by UUID,
    added_at TIMESTAMPTZ NOT NULL,
    claimed_at TIMESTAMPTZ,
    claim_token TEXT,
    claim_acknowledged_at TIMESTAMPTZ,
    -- Строка состава называет либо привязанного участника по `identity_id`, либо
    -- непривязанного человека по нормализованному Telegram-нику, но не обоих сразу.
    CONSTRAINT meetup_attendees_target_exclusive
        CHECK ((identity_id IS NOT NULL) <> (normalized_username IS NOT NULL)),
    CONSTRAINT meetup_attendees_username_format
        CHECK (normalized_username IS NULL OR normalized_username ~ '^[a-z0-9_]{1,32}$'),
    -- Отметки автопривязки существуют только у привязанной строки: `claim_token`
    -- появляется вместе с `claimed_at`, а `claim_acknowledged_at` — только после него.
    CONSTRAINT meetup_attendees_claim_consistency
        CHECK (
            (claimed_at IS NULL) = (claim_token IS NULL)
            AND (claimed_at IS NULL OR identity_id IS NOT NULL)
            AND (claim_acknowledged_at IS NULL OR claimed_at IS NOT NULL)
        ),
    CONSTRAINT meetup_attendees_claim_token_non_empty
        CHECK (claim_token IS NULL OR btrim(claim_token) <> '')
);

CREATE INDEX IF NOT EXISTS meetup_attendees_meetup_id
    ON meetup_attendees (meetup_id);

CREATE UNIQUE INDEX IF NOT EXISTS meetup_attendees_meetup_identity_key
    ON meetup_attendees (meetup_id, identity_id)
    WHERE identity_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS meetup_attendees_meetup_username_key
    ON meetup_attendees (meetup_id, normalized_username)
    WHERE normalized_username IS NOT NULL;

CREATE INDEX IF NOT EXISTS meetup_attendees_unbound_username
    ON meetup_attendees (normalized_username)
    WHERE normalized_username IS NOT NULL;

CREATE INDEX IF NOT EXISTS meetup_attendees_unacknowledged_claims
    ON meetup_attendees (identity_id)
    WHERE identity_id IS NOT NULL AND claimed_at IS NOT NULL AND claim_acknowledged_at IS NULL;

CREATE INDEX IF NOT EXISTS meetup_attendees_identity
    ON meetup_attendees (identity_id)
    WHERE identity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS meetup_attendees_added_by
    ON meetup_attendees (added_by)
    WHERE added_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS meetup_attendance_declines (
    meetup_id UUID NOT NULL REFERENCES meetups (id),
    identity_id UUID NOT NULL,
    declined_at TIMESTAMPTZ NOT NULL,
    PRIMARY KEY (meetup_id, identity_id)
);

CREATE INDEX IF NOT EXISTS meetup_attendance_declines_identity
    ON meetup_attendance_declines (identity_id);
