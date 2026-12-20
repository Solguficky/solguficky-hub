#!/usr/bin/env sh
# Maintainer RFC-009 subject erasure for Meetups attendance tables (ADR-088, p. 7;
# PER-960, decision D-3).
#
# Usage:
#   MEETUPS_DATABASE_URL=... sh tools/meetups/erase-subject-attendance.sh \
#     --subject-id <canonical-uuidv7> [--username <normalized>]... [--dry-run]
#
# Removes in one transaction:
#   - all unbound rows in meetup_attendees for the explicitly listed usernames
#   - all bound rows in meetup_attendees for subject_id
#   - all decline marks in meetup_attendance_declines for subject_id
#   - added_by references on remaining meetup_attendees rows (set to NULL)
# Leaves meetup_events untouched.

set -eu

usage() {
    cat <<'EOF'
Usage:
  MEETUPS_DATABASE_URL=... sh tools/meetups/erase-subject-attendance.sh \
    --subject-id <canonical-uuidv7> [--username <normalized>]... [--dry-run]

Options:
  --subject-id <uuidv7>    Canonical lowercase UUIDv7 of the subject (required)
  --username <username>    Normalized Telegram username (^[a-z0-9_]{1,32}$, repeatable)
  --dry-run                Validate arguments and print the psql invocation without executing
  -h, --help               Show this help
EOF
}

script_dir=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
sql_file="$script_dir/erase-subject-attendance.sql"
nl='
'

has_newline() {
    case "$1" in
        *"$nl"*) return 0 ;;
        *) return 1 ;;
    esac
}

subject_id=""
usernames_csv=""
dry_run=0

while [ $# -gt 0 ]; do
    case "$1" in
        --subject-id)
            [ $# -ge 2 ] || { echo "erase-subject-attendance: --subject-id requires a value" >&2; exit 2; }
            subject_id=$2
            shift 2
            ;;
        --username)
            [ $# -ge 2 ] || { echo "erase-subject-attendance: --username requires a value" >&2; exit 2; }
            username=$2
            if has_newline "$username" || ! printf '%s\n' "$username" | LC_ALL=C grep -Eq '^[a-z0-9_]{1,32}$'; then
                echo "erase-subject-attendance: invalid normalized username '$username' (expected ^[a-z0-9_]{1,32}\$)" >&2
                exit 2
            fi
            usernames_csv="${usernames_csv:+$usernames_csv,}$username"
            shift 2
            ;;
        --dry-run)
            dry_run=1
            shift
            ;;
        -h | --help)
            usage
            exit 0
            ;;
        *)
            echo "erase-subject-attendance: unknown argument '$1'" >&2
            usage >&2
            exit 2
            ;;
    esac
done

[ -n "$subject_id" ] || { echo "erase-subject-attendance: --subject-id is required" >&2; exit 2; }

if has_newline "$subject_id" || ! printf '%s\n' "$subject_id" | LC_ALL=C grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'; then
    echo "erase-subject-attendance: --subject-id must be a canonical lowercase UUIDv7 with hyphens" >&2
    exit 2
fi

[ -f "$sql_file" ] || { echo "erase-subject-attendance: SQL file not found at $sql_file" >&2; exit 1; }

if [ "$dry_run" -eq 1 ]; then
    printf 'dry-run: subject_id=%s usernames_csv=%s sql=%s\n' "$subject_id" "$usernames_csv" "$sql_file"
    exit 0
fi

[ -n "${MEETUPS_DATABASE_URL:-}" ] || {
    echo "erase-subject-attendance: MEETUPS_DATABASE_URL is not set" >&2
    exit 1
}

command -v psql >/dev/null 2>&1 || {
    echo "erase-subject-attendance: psql is not in PATH" >&2
    exit 1
}

exec psql "$MEETUPS_DATABASE_URL" \
    -v ON_ERROR_STOP=1 \
    -v "subject_id=$subject_id" \
    -v "usernames_csv=$usernames_csv" \
    -f "$sql_file"
