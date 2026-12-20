-- Стирание субъекта из состава пришедших на сходку по RFC-009 (ADR-088, п. 7;
-- решение D-3 плана эпика PER-898).
--
-- Одной транзакцией:
--   0. берёт эксклюзивную субъектную advisory-блокировку по `subject_id` — ту же,
--      что и `Meetups.Infrastructure.AttendanceStore.eraseSubject`, чтобы
--      сериализовать стирание с параллельными `ReturnOwnAttendance`,
--      `DeclineOwnAttendance`, `ClaimPendingAttendance` и `AddMeetupAttendee`;
--   1. удаляет все непривязанные строки `meetup_attendees` по явно указанным в
--      запросе субъекта нормализованным никам (`:usernames_csv`, через запятую;
--      пустая строка ничего не удаляет);
--   2. удаляет все привязанные строки `meetup_attendees` субъекта;
--   3. удаляет все отметки «Я не был» субъекта в `meetup_attendance_declines`;
--   4. обнуляет `added_by` в чужих строках `meetup_attendees`, где субъект был
--      указан в `added_by`.
--
-- Неизменяемый журнал `meetup_events` не затрагивается.
-- Рекомендуемый вход: `tools/meetups/erase-subject-attendance.sh`.

BEGIN;

SELECT pg_advisory_xact_lock(
    hashtextextended('meetup_attendance_subject:' || (CAST(:'subject_id' AS UUID))::text, 0)
);

DELETE FROM meetup_attendees
WHERE normalized_username = ANY (
    COALESCE(
        ARRAY(
            SELECT DISTINCT btrim(u, E' \t\r\n')
            FROM unnest(string_to_array(COALESCE(NULLIF(:'usernames_csv', ''), ''), ',')) AS u
            WHERE btrim(u, E' \t\r\n') <> ''
        ),
        ARRAY[]::TEXT[]
    )
);

DELETE FROM meetup_attendees
WHERE identity_id = CAST(:'subject_id' AS UUID);

DELETE FROM meetup_attendance_declines
WHERE identity_id = CAST(:'subject_id' AS UUID);

UPDATE meetup_attendees
SET added_by = NULL
WHERE added_by = CAST(:'subject_id' AS UUID);

COMMIT;
