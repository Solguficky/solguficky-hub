import { createHash } from "node:crypto";
import { Client } from "pg";
import { isPlainObject } from "./snapshot.js";
import type {
  RawAttendance,
  RawAuctionData,
  RawBid,
  RawDecline,
  RawIdentity,
  RawInvoice,
  RawLot,
  RawLotSet,
  RawMeetup,
  RawPredictionEntry,
  RawPredictionResult,
  RawRewindData,
  RawSettledNomination,
} from "./types.js";

// Read-only чтение трёх БД сервисов для генератора Rewind 2026 (К-4).
// Ни один запрос здесь не меняет данные: все они SELECT (WITH ... SELECT),
// исполнитель обёрнут в assertReadOnlySql, а соединение pg открывается с
// default_transaction_read_only=on и работает в BEGIN TRANSACTION READ ONLY.

export type QueryResultRow = Record<string, unknown>;

export type QueryExecutor = {
  query<T extends QueryResultRow = QueryResultRow>(
    sql: string,
    params?: readonly unknown[],
  ): Promise<{ rows: T[] }>;
};

export class ReadOnlyViolationError extends Error {
  constructor(sql: string, message?: string) {
    super(
      message ?? `запрос не является read-only SELECT: ${sql.slice(0, 120)}`,
    );
    this.name = "ReadOnlyViolationError";
  }
}

const MUTATING_KEYWORDS =
  /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|ALTER|CREATE|GRANT|REVOKE|COPY|MERGE|CALL|DO|LOCK|VACUUM|ANALYZE|NOTIFY|LISTEN|UNLISTEN)\b/i;

export function assertReadOnlySql(sql: string): void {
  const trimmed = sql.trim();
  if (!/^(SELECT|WITH)\b/i.test(trimmed)) {
    throw new ReadOnlyViolationError(sql);
  }
  if (MUTATING_KEYWORDS.test(trimmed) || trimmed.includes(";")) {
    throw new ReadOnlyViolationError(sql);
  }
}

export function guardReadOnlyExecutor(executor: QueryExecutor): QueryExecutor {
  return {
    async query<T extends QueryResultRow = QueryResultRow>(
      sql: string,
      params?: readonly unknown[],
    ): Promise<{ rows: T[] }> {
      assertReadOnlySql(sql);
      return executor.query<T>(sql, params);
    },
  };
}

export type ReadOnlyPgConfig = {
  connectionString: string;
  applicationName?: string;
  statementTimeoutMs?: number;
  expectedRole?: string | null;
};

export const defaultReadOnlyRole = "ops_readonly";

export function verifyReadOnlyRole(
  actualRole: string,
  expectedRole: string | null | undefined = defaultReadOnlyRole,
): void {
  if (expectedRole !== null && actualRole !== expectedRole) {
    throw new ReadOnlyViolationError(
      "SELECT current_user AS role",
      `роль ${actualRole || "unknown"} не совпадает с ожидаемой read-only ролью ${expectedRole}`,
    );
  }
}

// Соединение pg только на чтение: опция options задаёт
// default_transaction_read_only=on ещё до первого запроса, SET повторяет это
// для сервера без опции, а транзакция явно READ ONLY. Сразу после BEGIN
// проверяется current_user (по умолчанию ops_readonly). Любой мутирующий запрос
// отклонит и сервер, и assertReadOnlySql до отправки.
export async function withReadOnlyPg<T>(
  config: ReadOnlyPgConfig,
  work: (executor: QueryExecutor) => Promise<T>,
): Promise<T> {
  const client = new Client({
    connectionString: config.connectionString,
    application_name: config.applicationName ?? "rewind-generator",
    options: "-c default_transaction_read_only=on",
    statement_timeout: config.statementTimeoutMs ?? 30_000,
  });
  await client.connect();
  try {
    await client.query("SET default_transaction_read_only = on");
    await client.query("BEGIN TRANSACTION READ ONLY");
    const roleResult = await client.query<{ role: string }>(
      "SELECT current_user AS role",
    );
    verifyReadOnlyRole(
      roleResult.rows[0]?.role ?? "",
      config.expectedRole === undefined
        ? defaultReadOnlyRole
        : config.expectedRole,
    );
    const executor = guardReadOnlyExecutor({
      async query<T extends QueryResultRow = QueryResultRow>(
        sql: string,
        params?: readonly unknown[],
      ): Promise<{ rows: T[] }> {
        const result = await client.query(
          sql,
          params ? [...params] : undefined,
        );
        return { rows: result.rows as T[] };
      },
    });
    const result = await work(executor);
    await client.query("COMMIT");
    return result;
  } catch (cause) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // Соединение уже могло разорваться — исходная ошибка важнее.
    }
    throw cause;
  } finally {
    await client.end();
  }
}

export type RewindSources = {
  meetups: QueryExecutor;
  auction: QueryExecutor;
  identity: QueryExecutor;
};

export type LoadOptions = {
  year: number;
  auctionId: string;
};

function asString(value: unknown): string {
  return typeof value === "string" ? value : String(value ?? "");
}

function asNullableString(value: unknown): string | null {
  return value === null || value === undefined ? null : String(value);
}

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value !== "") return Number(value);
  return 0;
}

function asNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function parseJsonPayload(value: unknown): unknown {
  if (typeof value === "string") {
    try {
      return JSON.parse(value);
    } catch {
      return null;
    }
  }
  return value;
}

export type ParsedRaffle = {
  tickets: string[];
  winnerTicket: number | null;
  seed: string | null;
  randomness: string | null;
};

export function raffleWinnerTicket(
  seed: string,
  ticketCount: number,
  randomness: string,
): number {
  if (ticketCount <= 0) return 0;
  const value = createHash("sha256")
    .update(`${seed}:${ticketCount}:${randomness}`)
    .digest("hex");
  return Number(BigInt(`0x${value}`) % BigInt(ticketCount)) + 1;
}

export function parseRaffleJournal(
  snapshotRow: { payload: unknown } | undefined,
  eventRows: readonly { sequence_number?: unknown; payload: unknown }[],
): ParsedRaffle {
  let seed: string | null = null;
  let randomness: string | null = null;
  let tickets: string[] = [];
  let assignedTicket: number | null = null;
  let snapshotSequence: number | null = null;

  if (snapshotRow !== undefined) {
    const snapshot = parseJsonPayload(snapshotRow.payload);
    if (isPlainObject(snapshot)) {
      snapshotSequence = asNullableNumber(snapshot["sequence"]);
      const terms = snapshot["terms"];
      if (isPlainObject(terms) && typeof terms["seed"] === "string") {
        seed = terms["seed"];
      }
      const state = snapshot["state"];
      const participants = snapshot["participants"];
      if (
        typeof state === "string" &&
        ["Fixed", "AwaitingWinner", "Drawn", "Assigned"].includes(state) &&
        Array.isArray(participants)
      ) {
        tickets = participants.filter(
          (item): item is string => typeof item === "string",
        );
      }
      const assigned = snapshot["assigned"];
      if (isPlainObject(assigned) && typeof assigned["ticket"] === "number") {
        assignedTicket = assigned["ticket"];
      }
      const drawn = snapshot["drawn"];
      if (isPlainObject(drawn) && typeof drawn["randomness"] === "string") {
        randomness = drawn["randomness"];
      }
    }
  }

  const sortedEvents = [...eventRows].sort(
    (a, b) => asNumber(a.sequence_number) - asNumber(b.sequence_number),
  );
  for (const row of sortedEvents) {
    const sequence = asNumber(row.sequence_number);
    if (snapshotSequence !== null && sequence <= snapshotSequence) continue;
    const payload = parseJsonPayload(row.payload);
    if (!isPlainObject(payload)) continue;
    const body = payload["event"];
    if (!isPlainObject(body)) continue;
    const opened = body["raffleOpened"];
    if (isPlainObject(opened) && typeof opened["seed"] === "string") {
      seed = opened["seed"];
    }
    const poolFixed = body["poolFixed"];
    if (isPlainObject(poolFixed) && Array.isArray(poolFixed["tickets"])) {
      tickets = poolFixed["tickets"].filter(
        (item: unknown): item is string => typeof item === "string",
      );
    }
    const drawn = body["raffleDrawn"];
    if (isPlainObject(drawn) && typeof drawn["randomness"] === "string") {
      randomness = drawn["randomness"];
    }
    const assigned = body["winnerAssigned"];
    if (isPlainObject(assigned) && typeof assigned["ticket"] === "number") {
      assignedTicket = assigned["ticket"];
    }
  }

  let winnerTicket: number | null = assignedTicket;
  if (
    winnerTicket === null &&
    seed !== null &&
    randomness !== null &&
    tickets.length > 0
  ) {
    winnerTicket = raffleWinnerTicket(seed, tickets.length, randomness);
  }
  return { tickets, winnerTicket, seed, randomness };
}

export function parseResultsJournal(
  eventRows: readonly { sequence_number?: unknown; payload: unknown }[],
): RawSettledNomination[] {
  const sorted = [...eventRows].sort(
    (a, b) => asNumber(a.sequence_number) - asNumber(b.sequence_number),
  );
  let outcomes: RawSettledNomination[] = [];
  for (const row of sorted) {
    const payload = parseJsonPayload(row.payload);
    if (!isPlainObject(payload)) continue;
    const body = payload["event"];
    if (!isPlainObject(body)) continue;
    const settled = body["resultsSettled"];
    if (!isPlainObject(settled) || !Array.isArray(settled["outcomes"]))
      continue;
    const next: RawSettledNomination[] = [];
    for (const outcome of settled["outcomes"]) {
      if (!isPlainObject(outcome)) continue;
      if (typeof outcome["nomination"] !== "string") continue;
      next.push({
        nomination: outcome["nomination"],
        winners: asNumber(outcome["winners"]),
      });
    }
    outcomes = next;
  }
  return outcomes;
}

// Запросы вынесены в константы: тест читает их и проверяет, что ни один не
// мутирует данные и что personal_by_username нигде не читается.
export const readerQueries = {
  meetups: `
SELECT id::text AS id, title, lifecycle, visibility,
       schedule_start_date::text AS date
FROM meetups
WHERE visibility = 'visible' AND lifecycle = 'held'
  AND schedule_start_date >= $1::date AND schedule_start_date < $2::date
ORDER BY schedule_start_date, id`,
  attendees: `
SELECT meetup_id::text AS meetup_id, identity_id::text AS identity_id, normalized_username
FROM meetup_attendees
WHERE meetup_id = ANY($1::uuid[])
ORDER BY meetup_id, id`,
  declines: `
SELECT meetup_id::text AS meetup_id, identity_id::text AS identity_id
FROM meetup_attendance_declines
WHERE meetup_id = ANY($1::uuid[])
ORDER BY meetup_id, identity_id`,
  activeHubIdentities: `
SELECT p.id::text AS identity_id,
       p.telegram_user_id::text AS telegram_user_id,
       p.username
FROM profiles AS p
WHERE NOT p.blocked AND 'access_hub' = ANY (identity_access_rights(p.id))
ORDER BY p.id`,
  auctionView: `
SELECT auction_id::text AS auction_id, meetup_id::text AS meetup_id, status
FROM auction_view
WHERE auction_id = $1::uuid`,
  auctionLots: `
SELECT al.lot_id::text AS lot_id,
       COALESCE(lc.title, '') AS title,
       COALESCE((lv.state -> 'state' ->> 'kind') = 'Sold', false) AS sold,
       lv.state -> 'state' -> 'sold' ->> 'winner' AS winner_id,
       lv.state -> 'state' -> 'sold' -> 'price' ->> 'minorUnits' AS final_price_minor
FROM auction_lot AS al
LEFT JOIN lot_view AS lv ON lv.lot_id = al.lot_id
LEFT JOIN lot_catalog AS lc ON lc.lot_id = al.lot_id
WHERE al.auction_id = $1::uuid
ORDER BY al.lot_id`,
  lotBids: `
SELECT b.lot_id::text AS lot_id,
       b.participant_id::text AS participant_id,
       b.origin,
       b.source,
       b.removed
FROM lot_bid AS b
JOIN lot_view AS lv ON lv.lot_id = b.lot_id
WHERE lv.auction_id = $1::uuid AND NOT b.removed
ORDER BY b.lot_id, b.sequence`,
  invoices: `
SELECT lot_id::text AS lot_id,
       winner_id::text AS winner_id,
       amount_minor::text AS amount_minor,
       currency,
       status
FROM auction_invoice
WHERE auction_id = $1::uuid AND status <> 'Unredeemed'
ORDER BY invoice_id`,
  predictionEntries: `
SELECT participant_id::text AS participant_id, round, nomination
FROM auction_prediction
WHERE auction_id = $1::uuid
ORDER BY participant_id, round, nomination`,
  predictions: `
SELECT participant_id::text AS participant_id, nomination, guessed
FROM auction_result
WHERE auction_id = $1::uuid
ORDER BY participant_id, nomination`,
  lotSets: `
SELECT name, collector_id::text AS collector_id
FROM auction_lot_set
WHERE auction_id = $1::uuid AND settled = true AND collector_id IS NOT NULL
ORDER BY name`,
  raffleEvents: `
SELECT sequence_number::text AS sequence_number,
       convert_from(event_payload, 'UTF8')::jsonb AS payload
FROM event_journal
WHERE persistence_id = $1
ORDER BY sequence_number`,
  raffleSnapshot: `
SELECT sequence_number::text AS sequence_number,
       convert_from(snapshot_payload, 'UTF8')::jsonb AS payload
FROM snapshot
WHERE persistence_id = $1
ORDER BY sequence_number DESC
LIMIT 1`,
  resultsEvents: `
SELECT sequence_number::text AS sequence_number,
       convert_from(event_payload, 'UTF8')::jsonb AS payload
FROM event_journal
WHERE persistence_id = $1
ORDER BY sequence_number`,
} as const;

export async function loadRawRewindData(
  sources: RewindSources,
  options: LoadOptions,
): Promise<RawRewindData> {
  const meetupsExecutor = guardReadOnlyExecutor(sources.meetups);
  const auctionExecutor = guardReadOnlyExecutor(sources.auction);
  const identityExecutor = guardReadOnlyExecutor(sources.identity);

  const startDate = `${options.year}-01-01`;
  const endDate = `${options.year + 1}-01-01`;
  const meetupRows = await meetupsExecutor.query(readerQueries.meetups, [
    startDate,
    endDate,
  ]);
  const meetups: RawMeetup[] = meetupRows.rows.map((row) => ({
    id: asString(row["id"]),
    title: asString(row["title"]),
    date: asString(row["date"]).slice(0, 10),
    lifecycle: asString(row["lifecycle"]),
    visibility: asString(row["visibility"]),
  }));

  const meetupIds = meetups.map((meetup) => meetup.id);
  let attendances: RawAttendance[] = [];
  let declines: RawDecline[] = [];
  if (meetupIds.length > 0) {
    const attendeeRows = await meetupsExecutor.query(readerQueries.attendees, [
      meetupIds,
    ]);
    attendances = attendeeRows.rows.map((row) => ({
      meetup_id: asString(row["meetup_id"]),
      identity_id: asNullableString(row["identity_id"]),
      normalized_username: asNullableString(row["normalized_username"]),
    }));
    const declineRows = await meetupsExecutor.query(readerQueries.declines, [
      meetupIds,
    ]);
    declines = declineRows.rows.map((row) => ({
      meetup_id: asString(row["meetup_id"]),
      identity_id: asString(row["identity_id"]),
    }));
  }

  const identityRows = await identityExecutor.query(
    readerQueries.activeHubIdentities,
  );
  const identities: RawIdentity[] = identityRows.rows.map((row) => ({
    identity_id: asString(row["identity_id"]),
    telegram_user_id: asString(row["telegram_user_id"]),
    username: asNullableString(row["username"]),
  }));

  const auctionId = options.auctionId;
  const auctionViewRows = await auctionExecutor.query(
    readerQueries.auctionView,
    [auctionId],
  );
  const auctionView = auctionViewRows.rows[0];
  if (auctionView === undefined) {
    throw new Error(`аукцион ${auctionId} не найден в auction_view`);
  }
  const lotRows = await auctionExecutor.query(readerQueries.auctionLots, [
    auctionId,
  ]);
  const lots: RawLot[] = lotRows.rows.map((row) => ({
    lot_id: asString(row["lot_id"]),
    title: asString(row["title"]),
    sold: row["sold"] === true,
    winner_id: asNullableString(row["winner_id"]),
    final_price_minor: asNullableNumber(row["final_price_minor"]),
  }));

  const bidRows = await auctionExecutor.query(readerQueries.lotBids, [
    auctionId,
  ]);
  const bids: RawBid[] = bidRows.rows.map((row) => ({
    lot_id: asString(row["lot_id"]),
    participant_id: asString(row["participant_id"]),
    origin: row["origin"] === "Proxy" ? "Proxy" : "Manual",
    source: asNullableString(row["source"]),
    removed: row["removed"] === true,
  }));

  const invoiceRows = await auctionExecutor.query(readerQueries.invoices, [
    auctionId,
  ]);
  const invoices: RawInvoice[] = invoiceRows.rows.map((row) => ({
    lot_id: asString(row["lot_id"]),
    winner_id: asString(row["winner_id"]),
    amount_minor: asNumber(row["amount_minor"]),
    currency: asString(row["currency"]),
    status: asString(row["status"]),
  }));

  const predictionEntryRows = await auctionExecutor.query(
    readerQueries.predictionEntries,
    [auctionId],
  );
  const predictionEntries: RawPredictionEntry[] = predictionEntryRows.rows.map(
    (row) => ({
      participant_id: asString(row["participant_id"]),
      round: asString(row["round"]),
      nomination: asString(row["nomination"]),
    }),
  );
  const predictionRows = await auctionExecutor.query(
    readerQueries.predictions,
    [auctionId],
  );
  const predictions: RawPredictionResult[] = predictionRows.rows.map((row) => ({
    participant_id: asString(row["participant_id"]),
    nomination: asString(row["nomination"]),
    guessed: row["guessed"] === true,
  }));

  const setRows = await auctionExecutor.query(readerQueries.lotSets, [
    auctionId,
  ]);
  const lotSets: RawLotSet[] = setRows.rows.map((row) => ({
    name: asString(row["name"]),
    collector_id: asString(row["collector_id"]),
  }));

  const rafflePersistenceId = `raffle|${auctionId}`;
  type JournalRow = { sequence_number?: unknown; payload: unknown };
  const raffleEventRows = await auctionExecutor.query<JournalRow>(
    readerQueries.raffleEvents,
    [rafflePersistenceId],
  );
  const raffleSnapshotRows = await auctionExecutor.query<{
    sequence_number?: unknown;
    payload: unknown;
  }>(readerQueries.raffleSnapshot, [rafflePersistenceId]);
  const raffle = parseRaffleJournal(
    raffleSnapshotRows.rows[0],
    raffleEventRows.rows,
  );

  const resultsRows = await auctionExecutor.query<JournalRow>(
    readerQueries.resultsEvents,
    [`results|${auctionId}`],
  );
  const settledNominations = parseResultsJournal(resultsRows.rows);

  const auction: RawAuctionData = {
    auction_id: auctionId,
    auction_status: asNullableString(auctionView["status"]),
    lots,
    bids,
    invoices,
    predictions,
    prediction_entries: predictionEntries,
    raffle_tickets: raffle.tickets,
    raffle_winner_ticket: raffle.winnerTicket,
    lot_sets: lotSets,
    settled_nominations: settledNominations,
  };

  return {
    year: options.year,
    meetups,
    attendances,
    declines,
    identities,
    auction,
  };
}
