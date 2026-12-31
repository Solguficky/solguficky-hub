import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { generateBackfillSql, parseBackfillInput } from "./backfill.js";
import { parseCuratedConfig } from "./config.js";
import { buildMatrix, formatMatrixText } from "./matrix.js";
import { parseSnapshot } from "./snapshot.js";

type ParsedArgs = {
  flags: Map<string, string | true>;
  positionals: string[];
};

function parseArgs(argv: readonly string[]): ParsedArgs {
  const flags = new Map<string, string | true>();
  const positionals: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (!arg.startsWith("--")) {
      positionals.push(arg);
      continue;
    }
    const body = arg.slice(2);
    const eq = body.indexOf("=");
    if (eq >= 0) {
      flags.set(body.slice(0, eq), body.slice(eq + 1));
      continue;
    }
    if (
      body === "json" ||
      body === "help" ||
      body === "allow-non-readonly-role"
    ) {
      flags.set(body, true);
      continue;
    }
    const next = argv[index + 1];
    if (next === undefined || next.startsWith("--")) {
      flags.set(body, true);
      continue;
    }
    flags.set(body, next);
    index += 1;
  }
  return { flags, positionals };
}

function flagValue(parsed: ParsedArgs, name: string): string | undefined {
  const value = parsed.flags.get(name);
  return typeof value === "string" ? value : undefined;
}

function requiredFlag(parsed: ParsedArgs, name: string): string {
  const value = flagValue(parsed, name);
  if (value === undefined || value === "") {
    throw new Error(`не задан --${name}`);
  }
  return value;
}

function usage(): string {
  return [
    "tools/rewind — read-only генератор снимка Rewind 2026",
    "",
    "Команды:",
    "  generate --curated <file> [--out <file>] [--generated-at <ISO UTC>]",
    "           [--meetups-db <url>] [--auction-db <url>] [--identity-db <url>]",
    "           [--telegram-token <token>] [--expected-db-role <role>]",
    "           [--allow-non-readonly-role]",
    "      Читает PostgreSQL только на чтение (default_transaction_read_only=on),",
    "      собирает и валидирует JSON v1; --out не задан — пишет в stdout.",
    "      Роль соединения по умолчанию — ops_readonly; --expected-db-role",
    "      меняет её, --allow-non-readonly-role отключает проверку роли.",
    "      URL баз по умолчанию из REWIND_MEETUPS_DATABASE_URL,",
    "      REWIND_AUCTION_DATABASE_URL, REWIND_IDENTITY_DATABASE_URL;",
    "      токен Telegram — REWIND_TELEGRAM_BOT_TOKEN.",
    "  matrix --snapshot <file> [--json]   (алиас: diagnose)",
    "      Обезличенная локальная диагностика: распределение 0/1/2+ по сходкам и",
    "      аукциону, список веток и оценка длительности по профилям.",
    "  backfill-sql --input <file> [--out <file>] [--performed-by <uuid>]",
    "      Чистый генератор идемпотентного SQL тихой заливки meetup_attendees,",
    "      meetups.kind + meetup_events (dispatched_at = now()) и meetup_replica.",
    "      --performed-by задаёт UUID администратора для performed_by (приоритет",
    "      над полем JSON performed_by). Не подключается ни к какой БД.",
    "  help",
  ].join("\n");
}

export type CliIo = {
  stdout: (text: string) => void;
  stderr: (text: string) => void;
  env?: NodeJS.ProcessEnv;
};

export async function emitGeneratedJson(
  json: string,
  outPath: string | undefined,
  io: CliIo,
): Promise<void> {
  if (outPath === undefined) {
    io.stdout(json);
    return;
  }
  await writeFile(outPath, json, { encoding: "utf8", mode: 0o600 });
}

async function runGenerate(parsed: ParsedArgs, io: CliIo): Promise<void> {
  const env = io.env ?? process.env;
  const curatedPath = requiredFlag(parsed, "curated");
  const config = parseCuratedConfig(await readFile(curatedPath, "utf8"));
  const meetupsUrl =
    flagValue(parsed, "meetups-db") ?? env["REWIND_MEETUPS_DATABASE_URL"] ?? "";
  const auctionUrl =
    flagValue(parsed, "auction-db") ?? env["REWIND_AUCTION_DATABASE_URL"] ?? "";
  const identityUrl =
    flagValue(parsed, "identity-db") ??
    env["REWIND_IDENTITY_DATABASE_URL"] ??
    "";
  const missing: string[] = [];
  if (meetupsUrl === "") missing.push("REWIND_MEETUPS_DATABASE_URL");
  if (auctionUrl === "") missing.push("REWIND_AUCTION_DATABASE_URL");
  if (identityUrl === "") missing.push("REWIND_IDENTITY_DATABASE_URL");
  if (missing.length > 0) {
    throw new Error(`не заданы адреса БД: ${missing.join(", ")}`);
  }
  const token =
    flagValue(parsed, "telegram-token") ??
    env["REWIND_TELEGRAM_BOT_TOKEN"] ??
    "";
  const { loadRawRewindData, withReadOnlyPg } = await import("./reader.js");
  const { generateSnapshot } = await import("./generator.js");
  const { createTelegramBotApiFetcher } = await import("./telegram.js");
  const allowNonReadonlyRole =
    parsed.flags.get("allow-non-readonly-role") === true;
  if (parsed.flags.get("expected-db-role") === true) {
    throw new Error("не задано значение --expected-db-role");
  }
  const configuredRole = flagValue(parsed, "expected-db-role");
  const expectedRole = allowNonReadonlyRole ? null : configuredRole;
  const pgConfig = (connectionString: string) => ({
    connectionString,
    ...(expectedRole === undefined ? {} : { expectedRole }),
  });
  const raw = await withReadOnlyPg(pgConfig(meetupsUrl), (meetups) =>
    withReadOnlyPg(pgConfig(auctionUrl), (auction) =>
      withReadOnlyPg(pgConfig(identityUrl), (identity) =>
        loadRawRewindData(
          { meetups, auction, identity },
          { year: config.year, auctionId: config.auction_id },
        ),
      ),
    ),
  );
  const fetcher = token === "" ? undefined : createTelegramBotApiFetcher(token);
  const generatedAt = flagValue(parsed, "generated-at");
  const result = await generateSnapshot({
    raw,
    config,
    ...(generatedAt === undefined ? {} : { generated_at: generatedAt }),
    ...(fetcher === undefined ? {} : { fetcher }),
  });
  const outPath = flagValue(parsed, "out");
  await emitGeneratedJson(result.json, outPath, io);
  io.stderr(
    `rewind: снимок ${result.bytes} байт, профилей ${Object.keys(result.snapshot.personal_by_identity_id).length}, вытеснено аватаров ${result.evictedAvatars}\n`,
  );
}

async function runMatrix(parsed: ParsedArgs, io: CliIo): Promise<void> {
  const snapshotPath = flagValue(parsed, "snapshot") ?? parsed.positionals[1];
  if (snapshotPath === undefined || snapshotPath === "") {
    throw new Error("не задан --snapshot <file>");
  }
  const text = await readFile(snapshotPath, "utf8");
  const parsedSnapshot = parseSnapshot(text);
  if (!parsedSnapshot.ok) {
    throw new Error(`снимок отклонён: ${parsedSnapshot.error}`);
  }
  const report = buildMatrix(parsedSnapshot.snapshot);
  if (parsed.flags.get("json") === true) {
    io.stdout(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    io.stdout(formatMatrixText(report));
  }
}

async function runBackfillSql(parsed: ParsedArgs, io: CliIo): Promise<void> {
  const inputPath = flagValue(parsed, "input") ?? parsed.positionals[1];
  if (inputPath === undefined || inputPath === "") {
    throw new Error("не задан --input <file>");
  }
  if (parsed.flags.get("performed-by") === true) {
    throw new Error("не задано значение --performed-by");
  }
  const performedBy = flagValue(parsed, "performed-by");
  const input = parseBackfillInput(
    await readFile(inputPath, "utf8"),
    performedBy === undefined ? {} : { performedBy },
  );
  const sql = generateBackfillSql(input);
  const outPath = flagValue(parsed, "out");
  if (outPath === undefined) {
    io.stdout(sql);
  } else {
    await writeFile(outPath, sql, { encoding: "utf8", mode: 0o600 });
  }
}

export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
  },
): Promise<number> {
  const parsed = parseArgs(argv);
  const command = parsed.positionals[0];
  if (
    command === undefined ||
    command === "help" ||
    parsed.flags.get("help") === true
  ) {
    io.stdout(`${usage()}\n`);
    return 0;
  }
  try {
    if (command === "generate") {
      await runGenerate(parsed, io);
      return 0;
    }
    if (command === "matrix" || command === "diagnose") {
      await runMatrix(parsed, io);
      return 0;
    }
    if (command === "backfill-sql") {
      await runBackfillSql(parsed, io);
      return 0;
    }
    io.stderr(`rewind: неизвестная команда ${command}\n${usage()}\n`);
    return 2;
  } catch (cause) {
    io.stderr(
      `rewind: ${cause instanceof Error ? cause.message : String(cause)}\n`,
    );
    return 1;
  }
}

const entry = process.argv[1];
if (
  entry !== undefined &&
  import.meta.url === pathToFileURL(resolve(entry)).href
) {
  runCli(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
