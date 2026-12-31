import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  BackfillInputError,
  generateBackfillSql,
  parseBackfillInput,
} from "../src/backfill.js";
import { runCli } from "../src/cli.js";

const meetupA = "01940000-0000-7000-8000-000000000001";
const meetupB = "01940000-0000-7000-8000-000000000002";
const identityA = "0190c0de-0000-7000-8000-000000000001";
const identityB = "0190c0de-0000-7000-8000-000000000002";
const identityC = "0190c0de-0000-7000-8000-000000000003";
const identityD = "0190c0de-0000-7000-8000-000000000004";
const adminId = "0190c0de-0000-7000-8000-0000000000aa";

describe("backfill-sql: тихая заливка meetups и meetup_replica (К-4)", () => {
  it("генерирует идемпотентный транзакционный SQL по разделу 2.5", () => {
    const input = parseBackfillInput(
      JSON.stringify({
        performed_by: adminId,
        meetups: [
          {
            meetup_id: meetupA,
            version: 3,
            kind: "Книжный клуб",
            attendees: [
              { identity_id: identityA, clear_normalized_username: "old_nick" },
              { normalized_username: "new_guest" },
            ],
          },
          {
            meetup_id: meetupB,
            version: 1,
            kind: "",
          },
        ],
      }),
    );
    const sql = generateBackfillSql(input);
    expect(sql).toContain("-- === БД meetups ===");
    expect(sql).toContain("-- === БД notifications ===");
    expect(sql).toContain(
      "-- Выполнять UPDATE meetup_replica только для meetup_id, вернувшихся",
    );
    expect(sql).toContain("-- из RETURNING шага meetups");
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("COMMIT;");

    // Блокировки AttendanceStore в точном порядке до DELETE/INSERT.
    const lockSubject = `SELECT pg_advisory_xact_lock_shared(hashtextextended('meetup_attendance_subject:' || '${identityA}'::uuid::text, 0));`;
    const lockMeetup = `SELECT 1 FROM meetups WHERE id = '${meetupA}'::uuid FOR SHARE;`;
    const lockUsername = `SELECT pg_advisory_xact_lock(hashtextextended('meetup_attendance_username:' || '${meetupA}'::uuid::text || ':' || 'old_nick', 0));`;
    const lockAttendance = `SELECT pg_advisory_xact_lock(hashtextextended('meetup_attendance:' || '${meetupA}'::uuid::text || ':' || '${identityA}'::uuid::text, 0));`;
    expect(sql).toContain(lockSubject);
    expect(sql).toContain(lockMeetup);
    expect(sql).toContain(lockUsername);
    expect(sql).toContain(lockAttendance);
    expect(sql).toContain(
      `SELECT pg_advisory_xact_lock(hashtextextended('meetup_attendance_username:' || '${meetupA}'::uuid::text || ':' || 'new_guest', 0));`,
    );
    const order = [
      sql.indexOf(lockSubject),
      sql.indexOf(lockMeetup),
      sql.indexOf(lockUsername),
      sql.indexOf(lockAttendance),
      sql.indexOf("DELETE FROM meetup_attendees AS a"),
    ];
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);

    // Посещения: пропуск cancelled, отказ «Я не был», дубль ника, идемпотентность.
    expect(sql).toContain("DELETE FROM meetup_attendees AS a");
    expect(sql).toContain("a.normalized_username = 'old_nick'");
    expect(sql).toContain(
      "a.identity_id IS DISTINCT FROM '0190c0de-0000-7000-8000-000000000001'::uuid",
    );
    expect(sql).toContain("m.lifecycle <> 'cancelled'");
    expect(sql).toContain("FROM meetup_attendance_declines AS d");
    expect(sql).toContain(
      "d.identity_id = '0190c0de-0000-7000-8000-000000000001'::uuid",
    );
    expect(sql).toContain(
      "SELECT gen_random_uuid(), m.id, '0190c0de-0000-7000-8000-000000000001'::uuid, NULL, NULL, now()",
    );
    expect(sql).toContain(
      "SELECT gen_random_uuid(), m.id, NULL, 'new_guest', NULL, now()",
    );
    expect(sql).toContain("ON CONFLICT DO NOTHING;");

    // kind + событие: полный канонический MeetupSnapshot, dispatched_at = now(), без silent,
    // performed_by — администратор, RETURNING для отбора уведомлений.
    expect(sql).toContain("SET kind = 'Книжный клуб', version = version + 1");
    expect(sql).toContain("m.kind IS DISTINCT FROM 'Книжный клуб'");
    expect(sql).toContain("m.version = 3");
    expect(sql).toContain("'meetup_changed'");
    expect(sql).toContain("'id', u.id");
    expect(sql).toContain("'author', u.author");
    expect(sql).toContain("'title_entities', u.title_entities");
    expect(sql).toContain("'description_entities', u.description_entities");
    expect(sql).toContain("'calendar_link', u.calendar_link");
    expect(sql).toContain("'form', u.schedule_form");
    expect(sql).toContain("'materials', u.materials");
    expect(sql).toContain("'organizers', to_jsonb(u.organizers)");
    expect(sql).toContain("'version', u.version");
    expect(sql).toContain("'first_published_at'");
    expect(sql).toContain("'scheduled_publish_at'");
    expect(sql).not.toContain("silent");
    expect(sql).toContain(
      `FROM updated AS u\nRETURNING meetup_id, version, payload->>'kind' AS kind;`,
    );
    expect(sql).toContain(`'${adminId}'::uuid, now(), now(), NULL, NULL, NULL`);
    expect(sql).not.toContain("u.author, now(), now()");
    expect(sql).toContain("SET kind = '', version = version + 1");

    // Реплика notifications: строгий предикат по старой версии/kind/lifecycle.
    expect(sql).toContain("UPDATE meetup_replica");
    expect(sql).toContain(
      "SET kind = 'Книжный клуб', version = 4, applied_at = now()",
    );
    expect(sql).toContain(
      `WHERE meetup_id = '${meetupA}'::uuid\n  AND version = 3\n  AND lifecycle <> 'cancelled'\n  AND kind IS DISTINCT FROM 'Книжный клуб';`,
    );
    expect(sql).toContain(
      `WHERE meetup_id = '${meetupB}'::uuid\n  AND version = 1\n  AND lifecycle <> 'cancelled'\n  AND kind IS DISTINCT FROM '';`,
    );
    expect(sql).not.toContain("version < 4");
  });

  it("экранирует одинарные кавычки в kind и не допускает NUL/крайние пробелы", () => {
    const input = parseBackfillInput(
      JSON.stringify({
        performed_by: adminId,
        meetups: [{ meetup_id: meetupA, version: 1, kind: "Книга 'X'" }],
      }),
    );
    const sql = generateBackfillSql(input);
    expect(sql).toContain("SET kind = 'Книга ''X''', version = version + 1");
    expect(sql).toContain("m.kind IS DISTINCT FROM 'Книга ''X'''");
    expect(() =>
      parseBackfillInput(
        JSON.stringify({
          performed_by: adminId,
          meetups: [{ meetup_id: meetupA, version: 1, kind: " x" }],
        }),
      ),
    ).toThrow(BackfillInputError);
    expect(() =>
      parseBackfillInput(
        JSON.stringify({
          performed_by: adminId,
          meetups: [{ meetup_id: meetupA, version: 1, kind: "a\u0000b" }],
        }),
      ),
    ).toThrow(BackfillInputError);
  });

  it("требует performed_by при kind и принимает CLI-переопределение с приоритетом", () => {
    const withoutPerformed = JSON.stringify({
      meetups: [{ meetup_id: meetupA, version: 1, kind: "Квизы" }],
    });
    expect(() => parseBackfillInput(withoutPerformed)).toThrow(
      BackfillInputError,
    );
    expect(() => parseBackfillInput(withoutPerformed)).toThrow(/performed_by/);
    expect(() =>
      parseBackfillInput(
        JSON.stringify({
          performed_by: "not-a-uuid",
          meetups: [{ meetup_id: meetupA, version: 1, kind: "Квизы" }],
        }),
      ),
    ).toThrow(BackfillInputError);

    const viaOption = parseBackfillInput(withoutPerformed, {
      performedBy: adminId,
    });
    expect(viaOption.performed_by).toBe(adminId);
    expect(generateBackfillSql(viaOption)).toContain(`'${adminId}'::uuid`);

    const overrideJson = JSON.stringify({
      performed_by: identityA,
      meetups: [{ meetup_id: meetupA, version: 1, kind: "Квизы" }],
    });
    const overridden = parseBackfillInput(overrideJson, {
      performedBy: adminId,
    });
    expect(overridden.performed_by).toBe(adminId);
    expect(generateBackfillSql(overridden)).toContain(`'${adminId}'::uuid`);
    expect(generateBackfillSql(overridden)).not.toContain(
      `'${identityA}'::uuid`,
    );
  });

  it("отклоняет дубликаты и пересечения identity/username/clear в одной сходке", () => {
    const payload = JSON.stringify({
      meetups: [
        {
          meetup_id: meetupA,
          version: 1,
          attendees: [
            { identity_id: identityA },
            { identity_id: identityA },
            { normalized_username: "guest" },
            { normalized_username: "guest" },
            { identity_id: identityB, clear_normalized_username: "dup_nick" },
            { identity_id: identityC, clear_normalized_username: "dup_nick" },
            { identity_id: identityD, clear_normalized_username: "clash_nick" },
            { normalized_username: "clash_nick" },
          ],
        },
        {
          meetup_id: meetupB,
          version: 1,
          attendees: [
            { normalized_username: "reverse_nick" },
            {
              identity_id: identityA,
              clear_normalized_username: "reverse_nick",
            },
          ],
        },
      ],
    });
    let caught: BackfillInputError | undefined;
    try {
      parseBackfillInput(payload);
    } catch (cause) {
      caught = cause as BackfillInputError;
    }
    expect(caught).toBeInstanceOf(BackfillInputError);
    const problems = caught?.problems.join("\n") ?? "";
    expect(problems).toContain("повтор 0190c0de-0000-7000-8000-000000000001");
    expect(problems).toContain("повтор guest");
    expect(problems).toContain("повтор очистки ника dup_nick");
    expect(problems).toContain("clash_nick одновременно");
    expect(problems).toContain("reverse_nick одновременно");
  });

  it("отвергает невалидный вход и перечисляет все ошибки", () => {
    const invalid = [
      "no json",
      JSON.stringify({ meetups: "x" }),
      JSON.stringify({
        meetups: [
          { meetup_id: "bad", version: 1 },
          { meetup_id: meetupA, version: 0 },
          {
            meetup_id: meetupB,
            version: 1,
            attendees: [
              { identity_id: "bad" },
              { normalized_username: "Bad Nick" },
              { normalized_username: "ok", clear_normalized_username: "x" },
            ],
          },
          { meetup_id: meetupB, version: 1 },
        ],
      }),
    ];
    let caught: BackfillInputError | undefined;
    try {
      parseBackfillInput(invalid[2]!);
    } catch (cause) {
      caught = cause as BackfillInputError;
    }
    expect(caught?.problems.length).toBeGreaterThanOrEqual(4);
    expect(caught?.problems.join("\n")).toContain("meetup_id: нужен UUID");
    expect(caught?.problems.join("\n")).toContain("version: нужно целое >= 1");
    expect(caught?.problems.join("\n")).toContain("normalized_username");
    for (const text of [invalid[0]!, invalid[1]!]) {
      expect(() => parseBackfillInput(text)).toThrow(BackfillInputError);
    }
  });

  it("CLI backfill-sql чистая: работает без БД-переменных и пишет SQL в stdout/файл", async () => {
    const dir = await mkdtemp(join(tmpdir(), "rewind-backfill-"));
    try {
      const inputPath = join(dir, "backfill.json");
      const outPath = join(dir, "backfill.sql");
      await writeFile(
        inputPath,
        JSON.stringify({
          meetups: [
            {
              meetup_id: meetupA,
              version: 2,
              kind: "Квизы",
              attendees: [{ identity_id: identityB }],
            },
          ],
        }),
        "utf8",
      );
      const stdout: string[] = [];
      const stderr: string[] = [];
      const code = await runCli(
        ["backfill-sql", "--input", inputPath, "--performed-by", adminId],
        {
          stdout: (text) => stdout.push(text),
          stderr: (text) => stderr.push(text),
          env: {},
        },
      );
      expect(code).toBe(0);
      expect(stderr).toEqual([]);
      expect(stdout.join("")).toContain("SET kind = 'Квизы'");
      expect(stdout.join("")).toContain(`'${adminId}'::uuid`);

      const outCode = await runCli(
        [
          "backfill-sql",
          "--input",
          inputPath,
          "--out",
          outPath,
          "--performed-by",
          adminId,
        ],
        {
          stdout: (text) => stdout.push(text),
          stderr: (text) => stderr.push(text),
          env: {},
        },
      );
      expect(outCode).toBe(0);
      const written = await readFile(outPath, "utf8");
      expect(written).toContain("UPDATE meetup_replica");
      expect(written).toContain(
        "RETURNING meetup_id, version, payload->>'kind' AS kind;",
      );
      expect(written).toContain("AND version = 2");
      expect(written).not.toContain("version < 3");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
