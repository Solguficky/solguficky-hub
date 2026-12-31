import { describe, expect, it } from "vitest";
import {
  assertReadOnlySql,
  defaultReadOnlyRole,
  guardReadOnlyExecutor,
  loadRawRewindData,
  parseRaffleJournal,
  parseResultsJournal,
  type QueryExecutor,
  type QueryResultRow,
  ReadOnlyViolationError,
  type RewindSources,
  raffleWinnerTicket,
  readerQueries,
  verifyReadOnlyRole,
} from "../src/reader.js";

describe("read-only guard чтения PostgreSQL", () => {
  it("пропускает только SELECT/WITH без мутирующих ключевых слов и точек с запятой", () => {
    expect(() => assertReadOnlySql("SELECT 1")).not.toThrow();
    expect(() =>
      assertReadOnlySql("  WITH x AS (SELECT 1) SELECT * FROM x"),
    ).not.toThrow();
    for (const sql of [
      "INSERT INTO meetups VALUES (1)",
      "UPDATE meetups SET kind = 'x'",
      "DELETE FROM meetup_attendees",
      "TRUNCATE meetup_events",
      "ALTER TABLE meetups ADD COLUMN x int",
      "DROP TABLE meetups",
      "CREATE TABLE x (id int)",
      "GRANT ALL ON meetups TO public",
      "COPY meetups TO STDOUT",
      "SELECT 1; DELETE FROM meetups",
      "SET default_transaction_read_only = off",
      "BEGIN",
      "CALL something()",
      "DO $$ BEGIN END $$",
      "WITH x AS (UPDATE meetups SET kind = 'x' RETURNING id) SELECT * FROM x",
    ]) {
      expect(() => assertReadOnlySql(sql)).toThrow(ReadOnlyViolationError);
    }
  });

  it("guardReadOnlyExecutor не доходит до исполнителя на мутирующем запросе", async () => {
    const calls: string[] = [];
    const executor: QueryExecutor = {
      async query(sql) {
        calls.push(sql);
        return { rows: [] };
      },
    };
    const guarded = guardReadOnlyExecutor(executor);
    await guarded.query("SELECT 1");
    expect(calls).toEqual(["SELECT 1"]);
    await expect(guarded.query("DELETE FROM meetups")).rejects.toThrow(
      ReadOnlyViolationError,
    );
    expect(calls).toEqual(["SELECT 1"]);
  });

  it("все запросы reader-кода — SELECT, без personal_by_username и allowed_usernames", () => {
    for (const [name, sql] of Object.entries(readerQueries)) {
      expect(() => assertReadOnlySql(sql), name).not.toThrow();
      expect(sql).not.toContain("personal_by_username");
      expect(sql).not.toContain("allowed_usernames");
    }
    expect(readerQueries.activeHubIdentities).toContain("NOT p.blocked");
    expect(readerQueries.activeHubIdentities).toContain(
      "'access_hub' = ANY (identity_access_rights(p.id))",
    );
    expect(readerQueries.meetups).toContain("visibility = 'visible'");
    expect(readerQueries.meetups).toContain("lifecycle = 'held'");
    expect(readerQueries.attendees).toContain("meetup_attendees");
    expect(readerQueries.declines).toContain("meetup_attendance_declines");
    expect(readerQueries.auctionView).toContain("FROM auction_view");
    expect(readerQueries.predictionEntries).toContain(
      "FROM auction_prediction",
    );
    expect(readerQueries.lotBids).toContain("NOT b.removed");
    expect(readerQueries.invoices).toContain("status <> 'Unredeemed'");
    expect(readerQueries.raffleEvents).toContain(
      "convert_from(event_payload, 'UTF8')::jsonb",
    );
    expect(readerQueries.raffleSnapshot).toContain(
      "convert_from(snapshot_payload, 'UTF8')::jsonb",
    );
    expect(readerQueries.resultsEvents).toContain("persistence_id = $1");
  });

  it("загрузчик читает три источника только SELECT-ами и собирает сырой срез", async () => {
    const calls: Array<{
      sql: string;
      params: readonly unknown[] | undefined;
    }> = [];
    const makeSource = (
      handler: (
        sql: string,
        params: readonly unknown[] | undefined,
      ) => Record<string, unknown>[],
    ): QueryExecutor => ({
      async query<T extends QueryResultRow = QueryResultRow>(
        sql: string,
        params?: readonly unknown[],
      ): Promise<{ rows: T[] }> {
        assertReadOnlySql(sql);
        calls.push({ sql, params });
        return { rows: handler(sql, params) as T[] };
      },
    });
    const meetupId = "01940000-0000-7000-8000-000000000001";
    const meetups = makeSource((sql) => {
      if (sql === readerQueries.meetups) {
        return [
          {
            id: meetupId,
            title: "Квиз",
            lifecycle: "held",
            visibility: "visible",
            date: "2026-01-14",
          },
        ];
      }
      if (sql === readerQueries.attendees) {
        return [
          {
            meetup_id: meetupId,
            identity_id: "0190c0de-0000-7000-8000-000000000001",
            normalized_username: null,
          },
          {
            meetup_id: meetupId,
            identity_id: null,
            normalized_username: "guest",
          },
        ];
      }
      if (sql === readerQueries.declines) {
        return [
          {
            meetup_id: meetupId,
            identity_id: "0190c0de-0000-7000-8000-000000000002",
          },
        ];
      }
      return [];
    });
    const identity = makeSource((sql) =>
      sql === readerQueries.activeHubIdentities
        ? [
            {
              identity_id: "0190c0de-0000-7000-8000-000000000001",
              telegram_user_id: "1001",
              username: "nick",
            },
          ]
        : [],
    );
    const auction = makeSource((sql, params) => {
      if (sql === readerQueries.auctionView) {
        return [
          {
            auction_id: "01940000-0000-5000-8000-000000000099",
            meetup_id: meetupId,
            status: "Finished",
          },
        ];
      }
      if (sql === readerQueries.auctionLots) {
        return [
          {
            lot_id: "01940000-0000-7000-8000-000000000101",
            title: "Лот",
            sold: true,
            winner_id: "0190c0de-0000-7000-8000-000000000001",
            final_price_minor: "150000",
          },
        ];
      }
      if (sql === readerQueries.lotBids) {
        return [
          {
            lot_id: "01940000-0000-7000-8000-000000000101",
            participant_id: "0190c0de-0000-7000-8000-000000000001",
            origin: "Manual",
            source: "Floor",
            removed: false,
          },
        ];
      }
      if (sql === readerQueries.invoices) {
        return [
          {
            lot_id: "01940000-0000-7000-8000-000000000101",
            winner_id: "0190c0de-0000-7000-8000-000000000001",
            amount_minor: "150000",
            currency: "RUB",
            status: "Paid",
          },
        ];
      }
      if (sql === readerQueries.predictionEntries) {
        return [
          {
            participant_id: "0190c0de-0000-7000-8000-000000000001",
            round: "catalog",
            nomination: "total_bids",
          },
        ];
      }
      if (sql === readerQueries.predictions) {
        return [
          {
            participant_id: "0190c0de-0000-7000-8000-000000000001",
            nomination: "total_bids",
            guessed: true,
          },
        ];
      }
      if (sql === readerQueries.lotSets) {
        return [
          {
            name: "Сет",
            collector_id: "0190c0de-0000-7000-8000-000000000001",
          },
        ];
      }
      if (
        sql === readerQueries.raffleEvents &&
        params?.[0] === "raffle|01940000-0000-5000-8000-000000000099"
      ) {
        return [
          {
            sequence_number: "1",
            payload: {
              event: {
                kind: "RaffleOpened",
                raffleOpened: { seed: "aa", round: 1, closesAt: "" },
              },
            },
          },
          {
            sequence_number: "2",
            payload: {
              event: {
                kind: "PoolFixed",
                poolFixed: { tickets: ["a", "b", "c"] },
              },
            },
          },
          {
            sequence_number: "3",
            payload: {
              event: {
                kind: "RaffleDrawn",
                raffleDrawn: { randomness: "bb", at: "" },
              },
            },
          },
        ];
      }
      if (sql === readerQueries.raffleSnapshot) {
        return [];
      }
      if (
        sql === readerQueries.resultsEvents &&
        params?.[0] === "results|01940000-0000-5000-8000-000000000099"
      ) {
        return [
          {
            sequence_number: "1",
            payload: {
              event: {
                kind: "ResultsSettled",
                resultsSettled: {
                  outcomes: [{ nomination: "total_bids", winners: 2 }],
                },
              },
            },
          },
        ];
      }
      return [];
    });
    const sources: RewindSources = { meetups, auction, identity };
    const raw = await loadRawRewindData(sources, {
      year: 2026,
      auctionId: "01940000-0000-5000-8000-000000000099",
    });
    expect(raw.meetups).toHaveLength(1);
    expect(raw.attendances).toHaveLength(2);
    expect(raw.declines).toHaveLength(1);
    expect(raw.identities[0]?.username).toBe("nick");
    expect(raw.auction.lots[0]).toMatchObject({
      sold: true,
      final_price_minor: 150000,
    });
    expect(raw.auction.bids[0]?.source).toBe("Floor");
    expect(raw.auction.invoices[0]?.amount_minor).toBe(150000);
    expect(raw.auction.raffle_tickets).toEqual(["a", "b", "c"]);
    expect(raw.auction.raffle_winner_ticket).toBe(
      raffleWinnerTicket("aa", 3, "bb"),
    );
    expect(raw.auction.settled_nominations).toEqual([
      { nomination: "total_bids", winners: 2 },
    ]);
    expect(raw.auction.auction_status).toBe("Finished");
    expect(raw.auction.prediction_entries).toEqual([
      {
        participant_id: "0190c0de-0000-7000-8000-000000000001",
        round: "catalog",
        nomination: "total_bids",
      },
    ]);
    expect(
      calls.every((call) => /^(SELECT|WITH)\b/i.test(call.sql.trim())),
    ).toBe(true);
  });

  it("проверяет роль соединения: по умолчанию ops_readonly, null отключает проверку", () => {
    expect(defaultReadOnlyRole).toBe("ops_readonly");
    expect(() => verifyReadOnlyRole("ops_readonly")).not.toThrow();
    expect(() => verifyReadOnlyRole("ops_readonly", undefined)).not.toThrow();
    expect(() =>
      verifyReadOnlyRole("custom_role", "custom_role"),
    ).not.toThrow();
    expect(() => verifyReadOnlyRole("postgres", null)).not.toThrow();
    expect(() => verifyReadOnlyRole("postgres")).toThrow(
      ReadOnlyViolationError,
    );
    expect(() => verifyReadOnlyRole("postgres", "custom_role")).toThrow(
      ReadOnlyViolationError,
    );
    expect(() => verifyReadOnlyRole("")).toThrow(ReadOnlyViolationError);
  });
});

describe("журналы розыгрыша и итогов прогнозов в JSONB", () => {
  it("считает победителя по формуле Draw.winner = (SHA256(seed:N:randomness) mod N) + 1", () => {
    const winner = raffleWinnerTicket("ab".repeat(32), 5, "cd".repeat(32));
    expect(winner).toBeGreaterThanOrEqual(1);
    expect(winner).toBeLessThanOrEqual(5);
    expect(raffleWinnerTicket("ab".repeat(32), 5, "cd".repeat(32))).toBe(
      winner,
    );
  });

  it("читает ручной итог WinnerAssigned и snapshot Assigned", () => {
    const events = [
      {
        sequence_number: "1",
        payload: {
          event: {
            kind: "PoolFixed",
            poolFixed: { tickets: ["p1", "p2", "p3"] },
          },
        },
      },
      {
        sequence_number: "2",
        payload: {
          event: {
            kind: "WinnerAssigned",
            winnerAssigned: { ticket: 2, at: "2026-10-31T00:00:00Z" },
          },
        },
      },
    ];
    expect(parseRaffleJournal(undefined, events)).toMatchObject({
      tickets: ["p1", "p2", "p3"],
      winnerTicket: 2,
    });
    const snapshot = {
      payload: {
        sequence: 2,
        state: "Assigned",
        terms: { seed: "aa" },
        participants: ["p1", "p2"],
        assigned: { ticket: 1 },
      },
    };
    expect(parseRaffleJournal(snapshot, [])).toMatchObject({
      tickets: ["p1", "p2"],
      winnerTicket: 1,
    });
  });

  it("берёт последний ResultsSettled из журнала results|<auction_id>", () => {
    const rows = [
      {
        sequence_number: "1",
        payload: {
          event: {
            kind: "ResultsSettled",
            resultsSettled: {
              outcomes: [{ nomination: "old", winners: 1 }],
            },
          },
        },
      },
      {
        sequence_number: "2",
        payload: {
          event: {
            kind: "ResultsSettled",
            resultsSettled: {
              outcomes: [
                { nomination: "total_bids", winners: 3 },
                { nomination: "most_expensive_lot", winners: 2 },
              ],
            },
          },
        },
      },
    ];
    expect(parseResultsJournal(rows)).toEqual([
      { nomination: "total_bids", winners: 3 },
      { nomination: "most_expensive_lot", winners: 2 },
    ]);
  });
});
