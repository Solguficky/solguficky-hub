import { createHmac } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, describe, expect, it } from "vitest";
import { createLogger } from "../core/logging.js";
import type { HubAccess, HubAccessPort } from "./identity.js";
import { createMiniAppServer } from "./server.js";
import { parseSnapshot, type Snapshot } from "./snapshot.js";

const key = Buffer.from(
  "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
  "hex",
);
const nowMs = 1_800_000_000_000;
const nowSeconds = Math.floor(nowMs / 1000);
const identityA = "0190c0de-0000-7000-8000-0000000000a1";
const identityB = "0190c0de-0000-7000-8000-0000000000b2";
const missingIdentity = "0190c0de-0000-7000-8000-0000000000c3";

const snapshot: Snapshot = (() => {
  const loaded = parseSnapshot(
    JSON.stringify({
      schema_version: 1,
      year: 2026,
      generated_at: "2026-01-01T00:00:00Z",
      community: { summary: "COMMUNITY-SENTINEL" },
      personal_by_identity_id: {
        [identityA]: { summary: "PERSONAL-A-SENTINEL" },
        [identityB]: { summary: "PERSONAL-B-SENTINEL" },
      },
    }),
  );
  if (!loaded.ok) throw new Error(loaded.error);
  return loaded.config;
})();

function signInitData(
  fields: Record<string, string>,
  secret: Buffer = key,
): string {
  const sorted = Object.entries(fields).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  const dataCheck = sorted
    .map(([name, value]) => `${name}=${value}`)
    .join("\n");
  const hash = createHmac("sha256", secret).update(dataCheck).digest("hex");
  return new URLSearchParams({ ...fields, hash }).toString();
}

function validInitData(userId: number, authDate = nowSeconds): string {
  return signInitData({
    query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
    user: JSON.stringify({ id: userId, first_name: "SecretUserMarker" }),
    auth_date: String(authDate),
  });
}

type FakeIdentity = HubAccessPort & {
  calls: bigint[];
};

function fakeIdentity(
  result: (userId: bigint) => Promise<HubAccess>,
): FakeIdentity {
  const calls: bigint[] = [];
  return {
    calls,
    async check(telegramUserId) {
      calls.push(telegramUserId);
      return result(telegramUserId);
    },
    close() {},
  };
}

function captureLogger() {
  const lines: string[] = [];
  const logger = createLogger("debug", {
    service: "mini-app",
    out: (line) => {
      lines.push(line);
    },
  });
  return { logger, lines };
}

const servers: Array<() => Promise<void>> = [];
afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.();
  }
});

async function startCaptured(
  identity: HubAccessPort,
): Promise<{ base: string; lines: string[] }> {
  const captured = captureLogger();
  const server = createMiniAppServer({
    snapshot,
    initDataKey: key,
    identity,
    logger: captured.logger,
    now: () => nowMs,
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  servers.push(
    () =>
      new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  );
  return { base: `http://127.0.0.1:${address.port}`, lines: captured.lines };
}

function expectNoStoreAndNoCookies(response: Response) {
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("set-cookie")).toBeNull();
  expect(response.headers.get("access-control-allow-origin")).toBeNull();
}

describe("mini-app HTTP boundary", () => {
  it("serves the static shell without snapshot data and with a Telegram CSP", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({ granted: false, identityId: "" })),
    );

    for (const path of [
      "/app/rewind/",
      "/app/rewind/index.html",
      "/app/rewind/app.js",
      "/app/rewind/style.css",
    ]) {
      const response = await fetch(`${base}${path}`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expectNoStoreAndNoCookies(response);
      expect(response.headers.get("content-security-policy")).toContain(
        "https://telegram.org",
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(body).not.toContain("COMMUNITY-SENTINEL");
      expect(body).not.toContain("PERSONAL-A-SENTINEL");
      expect(body).not.toContain("PERSONAL-B-SENTINEL");
    }
  });

  it("redirects /app/rewind to its trailing-slash shell", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({ granted: false, identityId: "" })),
    );

    const response = await fetch(`${base}/app/rewind`, { redirect: "manual" });

    expect(response.status).toBe(308);
    expect(response.headers.get("location")).toBe("/app/rewind/");
    expectNoStoreAndNoCookies(response);
  });

  it("returns only { community, personal } of the caller's identity_id", async () => {
    const identity = fakeIdentity(async () => ({
      granted: true,
      identityId: identityA,
    }));
    const { base, lines } = await startCaptured(identity);
    const initData = validInitData(279058397);

    const response = await fetch(`${base}/app/api/rewind/2026`, {
      headers: { Authorization: `tma ${initData}` },
    });
    const payload = (await response.json()) as Record<string, unknown>;

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toContain("application/json");
    expectNoStoreAndNoCookies(response);
    expect(response.headers.get("content-security-policy")).toContain(
      "https://telegram.org",
    );
    expect(payload).toEqual({
      schema_version: 1,
      year: 2026,
      generated_at: "2026-01-01T00:00:00Z",
      community: { summary: "COMMUNITY-SENTINEL" },
      personal: { summary: "PERSONAL-A-SENTINEL" },
    });
    expect(JSON.stringify(payload)).not.toContain("PERSONAL-B-SENTINEL");
    expect(identity.calls).toEqual([279058397n]);
    expect(lines.join("")).not.toContain(initData);
    expect(lines.join("")).not.toContain("SecretUserMarker");
  });

  it("returns personal null for an active member without a record", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({
        granted: true,
        identityId: missingIdentity,
      })),
    );

    const response = await fetch(`${base}/app/api/rewind/2026`, {
      headers: { Authorization: `tma ${validInitData(279058397)}` },
    });
    const payload = (await response.json()) as { personal: unknown };

    expect(response.status).toBe(200);
    expect(payload.personal).toBeNull();
  });

  it.each([
    ["missing header", () => ({})],
    [
      "query initData only",
      () => ({
        url: `/app/api/rewind/2026?initData=${encodeURIComponent(validInitData(1))}`,
      }),
    ],
    [
      "wrong scheme",
      () => ({
        headers: { Authorization: `Bearer ${validInitData(1)}` },
      }),
    ],
    [
      "forged initData",
      () => ({
        headers: {
          Authorization: `tma ${validInitData(1).replace("SecretUserMarker", "Tampered")}`,
        },
      }),
    ],
    [
      "expired initData",
      () => ({
        headers: {
          Authorization: `tma ${validInitData(1, nowSeconds - 3601)}`,
        },
      }),
    ],
    [
      "future initData",
      () => ({
        headers: { Authorization: `tma ${validInitData(1, nowSeconds + 1)}` },
      }),
    ],
  ])("rejects %s with 401 before Identity", async (_name, buildRequest) => {
    const identity = fakeIdentity(async () => ({
      granted: true,
      identityId: identityA,
    }));
    const { base, lines } = await startCaptured(identity);
    const request = buildRequest() as {
      url?: string;
      headers?: Record<string, string>;
    };
    const raw = request.url?.includes("initData=")
      ? decodeURIComponent(request.url.split("initData=")[1] ?? "")
      : validInitData(1);

    const response = await fetch(
      `${base}${request.url ?? "/app/api/rewind/2026"}`,
      request.headers === undefined ? {} : { headers: request.headers },
    );

    expect(response.status).toBe(401);
    expect(await response.text()).toBe("");
    expectNoStoreAndNoCookies(response);
    expect(identity.calls).toEqual([]);
    expect(lines.join("")).not.toContain("COMMUNITY-SENTINEL");
    expect(lines.join("")).not.toContain("SecretUserMarker");
    expect(lines.join("")).not.toContain(raw);
  });

  it("returns the same 403 without data for guest, blocked and unknown access", async () => {
    const identity = fakeIdentity(async () => ({
      granted: false,
      identityId: "",
    }));
    const { base, lines } = await startCaptured(identity);

    const responses = await Promise.all(
      [1001, 1002, 1003].map(async (userId) => {
        const initData = validInitData(userId);
        const response = await fetch(`${base}/app/api/rewind/2026`, {
          headers: { Authorization: `tma ${initData}` },
        });
        return { response, body: await response.text(), initData };
      }),
    );

    for (const { response, body, initData } of responses) {
      expect(response.status).toBe(403);
      expect(body).toBe("");
      expectNoStoreAndNoCookies(response);
      expect(lines.join("")).not.toContain(initData);
    }
    expect(lines.join("")).not.toContain("COMMUNITY-SENTINEL");
    expect(lines.join("")).not.toContain("PERSONAL-A-SENTINEL");
  });

  it("returns 503 without data when Identity fails", async () => {
    const identity = fakeIdentity(async () => {
      throw new ConnectError("storage is down", Code.Unavailable);
    });
    const { base, lines } = await startCaptured(identity);
    const initData = validInitData(279058397);

    const response = await fetch(`${base}/app/api/rewind/2026`, {
      headers: { Authorization: `tma ${initData}` },
    });

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
    expectNoStoreAndNoCookies(response);
    expect(lines.join("")).not.toContain(initData);
    expect(lines.join("")).not.toContain("COMMUNITY-SENTINEL");
    expect(lines.join("")).toContain("Unavailable");
  });

  it("treats granted access without identity_id as a failed response", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({ granted: true, identityId: "" })),
    );

    const response = await fetch(`${base}/app/api/rewind/2026`, {
      headers: { Authorization: `tma ${validInitData(279058397)}` },
    });

    expect(response.status).toBe(503);
    expect(await response.text()).toBe("");
  });

  it("does not accept a non-GET method on the API", async () => {
    const identity = fakeIdentity(async () => ({
      granted: true,
      identityId: identityA,
    }));
    const { base } = await startCaptured(identity);

    const response = await fetch(`${base}/app/api/rewind/2026`, {
      method: "POST",
    });

    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("GET");
    expect(identity.calls).toEqual([]);
  });

  it("serves an internal health endpoint without snapshot data", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({ granted: false, identityId: "" })),
    );

    const response = await fetch(`${base}/health`);
    const body = await response.text();

    expect(response.status).toBe(200);
    expect(body).toBe("ok\n");
    expect(body).not.toContain("COMMUNITY-SENTINEL");
    expectNoStoreAndNoCookies(response);
  });

  it("does not normalize encoded traversal paths into other routes", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({ granted: true, identityId: identityA })),
    );
    const status = await new Promise<number>((resolve, reject) => {
      const target = new URL(base);
      const request = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: "/app/%2e%2e/health",
          method: "GET",
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", reject);
      request.end();
    });

    expect(status).toBe(404);
  });

  it("logs unknown routes as unknown without the raw path marker", async () => {
    const { base, lines } = await startCaptured(
      fakeIdentity(async () => ({ granted: true, identityId: identityA })),
    );
    const marker = "UNKNOWN-ROUTE-MARKER-976";
    const status = await new Promise<number>((resolve, reject) => {
      const target = new URL(base);
      const request = http.request(
        {
          hostname: target.hostname,
          port: target.port,
          path: `/app/rewind/${marker}`,
          method: "GET",
        },
        (response) => {
          response.resume();
          resolve(response.statusCode ?? 0);
        },
      );
      request.on("error", reject);
      request.end();
    });

    expect(status).toBe(404);
    const log = lines.join("");
    expect(log).toContain('"operation":"GET unknown"');
    expect(log).not.toContain(marker);
  });
});
