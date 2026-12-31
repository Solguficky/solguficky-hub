import { isPlainObject } from "./snapshot.js";

// Генератор идемпотентного SQL тихой заливки БД meetups (и выравнивания
// реплики в БД notifications) по разделу 2.5 сводки К-4. Команда
// `backfill-sql` — чистая: она только пишет SQL в stdout/файл и никогда не
// открывает соединение с БД.

export type BackfillAttendee = {
  identity_id?: string;
  normalized_username?: string;
  clear_normalized_username?: string;
};

export type BackfillMeetup = {
  meetup_id: string;
  version: number;
  kind?: string;
  attendees?: BackfillAttendee[];
};

export type BackfillInput = {
  meetups: BackfillMeetup[];
};

export class BackfillInputError extends Error {
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(
      `вход backfill-sql не принят:\n${problems.map((problem) => `- ${problem}`).join("\n")}`,
    );
    this.name = "BackfillInputError";
    this.problems = problems;
  }
}

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const usernamePattern = /^[a-z0-9_]{1,32}$/;

function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

function sqlUuid(value: string): string {
  return `${sqlString(value)}::uuid`;
}

export function parseBackfillInput(text: string): BackfillInput {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (cause) {
    throw new BackfillInputError([
      `файл не JSON: ${cause instanceof Error ? cause.message : String(cause)}`,
    ]);
  }
  if (!isPlainObject(raw)) {
    throw new BackfillInputError(["корень — не объект"]);
  }
  const rawMeetups = raw["meetups"];
  if (!Array.isArray(rawMeetups)) {
    throw new BackfillInputError(["meetups: нужен массив"]);
  }
  const problems: string[] = [];
  const meetups: BackfillMeetup[] = [];
  const seenMeetups = new Set<string>();
  for (const [index, item] of rawMeetups.entries()) {
    const path = `meetups[${index}]`;
    if (!isPlainObject(item)) {
      problems.push(`${path}: не объект`);
      continue;
    }
    const meetupId = item["meetup_id"];
    if (typeof meetupId !== "string" || !uuidPattern.test(meetupId)) {
      problems.push(`${path}.meetup_id: нужен UUID`);
      continue;
    }
    if (seenMeetups.has(meetupId.toLowerCase())) {
      problems.push(`${path}.meetup_id: повтор ${meetupId}`);
      continue;
    }
    seenMeetups.add(meetupId.toLowerCase());
    const version = item["version"];
    if (
      typeof version !== "number" ||
      !Number.isInteger(version) ||
      version < 1
    ) {
      problems.push(`${path}.version: нужно целое >= 1`);
      continue;
    }
    const kind = item["kind"];
    if (
      kind !== undefined &&
      (typeof kind !== "string" ||
        kind.includes("\u0000") ||
        kind !== kind.trim())
    ) {
      problems.push(`${path}.kind: нужна строка без NUL и крайних пробелов`);
      continue;
    }
    const attendeesRaw = item["attendees"];
    const attendees: BackfillAttendee[] = [];
    if (attendeesRaw !== undefined) {
      if (!Array.isArray(attendeesRaw)) {
        problems.push(`${path}.attendees: нужен массив`);
      } else {
        for (const [attendeeIndex, attendee] of attendeesRaw.entries()) {
          const attendeePath = `${path}.attendees[${attendeeIndex}]`;
          if (!isPlainObject(attendee)) {
            problems.push(`${attendeePath}: не объект`);
            continue;
          }
          const identityId = attendee["identity_id"];
          const username = attendee["normalized_username"];
          const clear = attendee["clear_normalized_username"];
          if (identityId !== undefined) {
            if (
              typeof identityId !== "string" ||
              !uuidPattern.test(identityId)
            ) {
              problems.push(`${attendeePath}.identity_id: нужен UUID`);
              continue;
            }
            if (
              username !== undefined &&
              (typeof username !== "string" || !usernamePattern.test(username))
            ) {
              problems.push(
                `${attendeePath}.normalized_username: нужен ник ^[a-z0-9_]{1,32}$`,
              );
              continue;
            }
            if (
              clear !== undefined &&
              (typeof clear !== "string" || !usernamePattern.test(clear))
            ) {
              problems.push(
                `${attendeePath}.clear_normalized_username: нужен ник ^[a-z0-9_]{1,32}$`,
              );
              continue;
            }
            const parsed: BackfillAttendee = { identity_id: identityId };
            const clearNick =
              typeof clear === "string"
                ? clear
                : typeof username === "string"
                  ? username
                  : undefined;
            if (clearNick !== undefined) {
              parsed.clear_normalized_username = clearNick;
            }
            attendees.push(parsed);
          } else {
            if (
              typeof username !== "string" ||
              !usernamePattern.test(username)
            ) {
              problems.push(
                `${attendeePath}.normalized_username: нужен ник ^[a-z0-9_]{1,32}$`,
              );
              continue;
            }
            if (clear !== undefined) {
              problems.push(
                `${attendeePath}.clear_normalized_username: допустим только с identity_id`,
              );
              continue;
            }
            attendees.push({ normalized_username: username });
          }
        }
      }
    }
    const parsedMeetup: BackfillMeetup = {
      meetup_id: meetupId,
      version,
    };
    if (typeof kind === "string") parsedMeetup.kind = kind;
    if (attendees.length > 0) parsedMeetup.attendees = attendees;
    meetups.push(parsedMeetup);
  }
  if (problems.length > 0) throw new BackfillInputError(problems);
  meetups.sort((a, b) =>
    a.meetup_id.toLowerCase() < b.meetup_id.toLowerCase() ? -1 : 1,
  );
  for (const meetup of meetups) {
    meetup.attendees?.sort((a, b) => {
      const keyA = a.identity_id ?? a.normalized_username ?? "";
      const keyB = b.identity_id ?? b.normalized_username ?? "";
      return keyA < keyB ? -1 : keyA > keyB ? 1 : 0;
    });
  }
  return { meetups };
}

function attendeeStatements(
  meetup: BackfillMeetup,
  attendee: BackfillAttendee,
): string[] {
  const meetupId = sqlUuid(meetup.meetup_id);
  const statements: string[] = [];
  if (attendee.identity_id !== undefined) {
    const identityId = sqlUuid(attendee.identity_id);
    if (attendee.clear_normalized_username !== undefined) {
      statements.push(
        `-- Очистка дубля непривязанного ника перед привязкой\n` +
          `DELETE FROM meetup_attendees AS a\n` +
          `USING meetups AS m\n` +
          `WHERE m.id = ${meetupId}\n` +
          `  AND a.meetup_id = m.id\n` +
          `  AND a.identity_id IS DISTINCT FROM ${identityId}\n` +
          `  AND a.normalized_username = ${sqlString(attendee.clear_normalized_username)}\n` +
          `  AND m.lifecycle <> 'cancelled'\n` +
          `  AND NOT EXISTS (\n` +
          `    SELECT 1 FROM meetup_attendance_declines AS d\n` +
          `    WHERE d.meetup_id = m.id AND d.identity_id = ${identityId}\n` +
          `  );`,
      );
    }
    statements.push(
      `INSERT INTO meetup_attendees (id, meetup_id, identity_id, normalized_username, added_by, added_at)\n` +
        `SELECT gen_random_uuid(), m.id, ${identityId}, NULL, NULL, now()\n` +
        `FROM meetups AS m\n` +
        `WHERE m.id = ${meetupId}\n` +
        `  AND m.lifecycle <> 'cancelled'\n` +
        `  AND NOT EXISTS (\n` +
        `    SELECT 1 FROM meetup_attendance_declines AS d\n` +
        `    WHERE d.meetup_id = m.id AND d.identity_id = ${identityId}\n` +
        `  )\n` +
        `ON CONFLICT DO NOTHING;`,
    );
  } else if (attendee.normalized_username !== undefined) {
    statements.push(
      `INSERT INTO meetup_attendees (id, meetup_id, identity_id, normalized_username, added_by, added_at)\n` +
        `SELECT gen_random_uuid(), m.id, NULL, ${sqlString(attendee.normalized_username)}, NULL, now()\n` +
        `FROM meetups AS m\n` +
        `WHERE m.id = ${meetupId}\n` +
        `  AND m.lifecycle <> 'cancelled'\n` +
        `ON CONFLICT DO NOTHING;`,
    );
  }
  return statements;
}

function kindStatements(meetup: BackfillMeetup): {
  meetups: string[];
  notifications: string[];
} {
  if (meetup.kind === undefined) return { meetups: [], notifications: [] };
  const meetupId = sqlUuid(meetup.meetup_id);
  const kind = sqlString(meetup.kind);
  const newVersion = meetup.version + 1;
  const update =
    `-- Тихая заливка kind сходки ${meetup.meetup_id} (версия ${meetup.version} -> ${newVersion})\n` +
    `WITH updated AS (\n` +
    `  UPDATE meetups AS m\n` +
    `  SET kind = ${kind}, version = version + 1\n` +
    `  WHERE m.id = ${meetupId}\n` +
    `    AND m.version = ${meetup.version}\n` +
    `    AND m.lifecycle <> 'cancelled'\n` +
    `    AND m.kind IS DISTINCT FROM ${kind}\n` +
    `  RETURNING m.id, m.author, m.title, m.title_entities, m.description,\n` +
    `    m.description_entities, m.venue, m.kind, m.calendar_link,\n` +
    `    m.schedule_form, m.schedule_precision, m.schedule_start_date,\n` +
    `    m.schedule_start_time, m.schedule_end_date, m.schedule_end_time,\n` +
    `    m.materials, m.lifecycle, m.visibility, m.first_published_at,\n` +
    `    m.scheduled_publish_at, m.organizers, m.version\n` +
    `)\n` +
    `INSERT INTO meetup_events (\n` +
    `  event_id, meetup_id, version, event_type, payload, performed_by,\n` +
    `  occurred_at, dispatched_at, request_id, material_id, person_id\n` +
    `)\n` +
    `SELECT\n` +
    `  gen_random_uuid(), u.id, u.version, 'meetup_changed',\n` +
    `  jsonb_build_object(\n` +
    `    'id', u.id,\n` +
    `    'author', u.author,\n` +
    `    'title', u.title,\n` +
    `    'title_entities', u.title_entities,\n` +
    `    'description', u.description,\n` +
    `    'description_entities', u.description_entities,\n` +
    `    'venue', u.venue,\n` +
    `    'kind', u.kind,\n` +
    `    'calendar_link', u.calendar_link,\n` +
    `    'schedule', jsonb_strip_nulls(jsonb_build_object(\n` +
    `      'form', u.schedule_form,\n` +
    `      'precision', u.schedule_precision,\n` +
    `      'start_date', CASE WHEN u.schedule_start_date IS NULL THEN NULL ELSE to_char(u.schedule_start_date, 'YYYY-MM-DD') END,\n` +
    `      'start_time', CASE WHEN u.schedule_start_time IS NULL THEN NULL ELSE to_char(u.schedule_start_time, 'HH24:MI') END,\n` +
    `      'end_date', CASE WHEN u.schedule_end_date IS NULL THEN NULL ELSE to_char(u.schedule_end_date, 'YYYY-MM-DD') END,\n` +
    `      'end_time', CASE WHEN u.schedule_end_time IS NULL THEN NULL ELSE to_char(u.schedule_end_time, 'HH24:MI') END\n` +
    `    )),\n` +
    `    'materials', u.materials,\n` +
    `    'lifecycle', u.lifecycle,\n` +
    `    'visibility', u.visibility,\n` +
    `    'organizers', to_jsonb(u.organizers),\n` +
    `    'version', u.version\n` +
    `  )\n` +
    `  || CASE WHEN u.first_published_at IS NULL THEN '{}'::jsonb\n` +
    `    ELSE jsonb_build_object('first_published_at', to_char(u.first_published_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) END\n` +
    `  || CASE WHEN u.scheduled_publish_at IS NULL THEN '{}'::jsonb\n` +
    `    ELSE jsonb_build_object('scheduled_publish_at', to_char(u.scheduled_publish_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')) END,\n` +
    `  u.author, now(), now(), NULL, NULL, NULL\n` +
    `FROM updated AS u;`;
  const notification =
    `-- Выравнивание реплики в БД notifications для ${meetup.meetup_id}\n` +
    `UPDATE meetup_replica\n` +
    `SET kind = ${kind}, version = ${newVersion}, applied_at = now()\n` +
    `WHERE meetup_id = ${meetupId} AND version < ${newVersion};`;
  return { meetups: [update], notifications: [notification] };
}

export function generateBackfillSql(input: BackfillInput): string {
  const meetupStatements: string[] = [];
  const notificationStatements: string[] = [];
  for (const meetup of input.meetups) {
    for (const attendee of meetup.attendees ?? []) {
      meetupStatements.push(...attendeeStatements(meetup, attendee));
    }
    const kind = kindStatements(meetup);
    meetupStatements.push(...kind.meetups);
    notificationStatements.push(...kind.notifications);
  }
  const lines: string[] = [];
  lines.push(
    "-- Rewind 2026: тихая заливка БД meetups (сгенерировано tools/rewind backfill-sql)",
  );
  lines.push(
    "-- Meetup_events получают dispatched_at = now(), поэтому в NATS ничего не уходит.",
  );
  lines.push("-- Выполнять секции раздельно в своих базах.");
  lines.push("");
  lines.push("-- === БД meetups ===");
  lines.push("BEGIN;");
  lines.push("");
  if (meetupStatements.length === 0) {
    lines.push("-- Нет операций для БД meetups.");
  } else {
    for (const statement of meetupStatements) {
      lines.push(statement);
      lines.push("");
    }
  }
  lines.push("COMMIT;");
  lines.push("");
  lines.push("-- === БД notifications ===");
  lines.push("BEGIN;");
  lines.push("");
  if (notificationStatements.length === 0) {
    lines.push("-- Нет операций для БД notifications.");
  } else {
    for (const statement of notificationStatements) {
      lines.push(statement);
      lines.push("");
    }
  }
  lines.push("COMMIT;");
  lines.push("");
  return lines.join("\n");
}
