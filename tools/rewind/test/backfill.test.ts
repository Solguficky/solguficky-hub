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

describe("backfill-sql: тихая заливка meetups и meetup_replica (К-4)", () => {
  it("генерирует идемпотентный транзакционный SQL по разделу 2.5", () => {
    const input = parseBackfillInput(
      JSON.stringify({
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
    expect(sql).toContain("BEGIN;");
    expect(sql).toContain("COMMIT;");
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
    // kind + событие: полный канонический MeetupSnapshot, dispatched_at = now(), без silent.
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
    expect(sql).toContain("u.author, now(), now(), NULL, NULL, NULL");
    expect(sql).toContain("SET kind = '', version = version + 1");
    // Реплика notifications: WHERE version < new_version, applied_at = now().
    expect(sql).toContain("UPDATE meetup_replica");
    expect(sql).toContain(
      "SET kind = 'Книжный клуб', version = 4, applied_at = now()",
    );
    expect(sql).toContain(
      "WHERE meetup_id = '01940000-0000-7000-8000-000000000001'::uuid AND version < 4;",
    );
    expect(sql).toContain(
      "WHERE meetup_id = '01940000-0000-7000-8000-000000000002'::uuid AND version < 2;",
    );
  });

  it("экранирует одинарные кавычки в kind и не допускает NUL/крайние пробелы", () => {
    const input = parseBackfillInput(
      JSON.stringify({
        meetups: [{ meetup_id: meetupA, version: 1, kind: "Книга 'X'" }],
      }),
    );
    const sql = generateBackfillSql(input);
    expect(sql).toContain("SET kind = 'Книга ''X''', version = version + 1");
    expect(sql).toContain("m.kind IS DISTINCT FROM 'Книга ''X'''");
    expect(() =>
      parseBackfillInput(
        JSON.stringify({
          meetups: [{ meetup_id: meetupA, version: 1, kind: " x" }],
        }),
      ),
    ).toThrow(BackfillInputError);
    expect(() =>
      parseBackfillInput(
        JSON.stringify({
          meetups: [{ meetup_id: meetupA, version: 1, kind: "a\u0000b" }],
        }),
      ),
    ).toThrow(BackfillInputError);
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
      const code = await runCli(["backfill-sql", "--input", inputPath], {
        stdout: (text) => stdout.push(text),
        stderr: (text) => stderr.push(text),
        env: {},
      });
      expect(code).toBe(0);
      expect(stderr).toEqual([]);
      expect(stdout.join("")).toContain("SET kind = 'Квизы'");
      const outCode = await runCli(
        ["backfill-sql", "--input", inputPath, "--out", outPath],
        {
          stdout: (text) => stdout.push(text),
          stderr: (text) => stderr.push(text),
          env: {},
        },
      );
      expect(outCode).toBe(0);
      const written = await readFile(outPath, "utf8");
      expect(written).toContain("UPDATE meetup_replica");
      expect(written).toContain("version < 3;");
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
