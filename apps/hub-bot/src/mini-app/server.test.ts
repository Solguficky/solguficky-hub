import { createHmac } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Code, ConnectError } from "@connectrpc/connect";
import { afterEach, describe, expect, it } from "vitest";
import { createLogger } from "../core/logging.js";
import type { HubAccess, HubAccessPort } from "./identity.js";
import { createMiniAppServer, type MiniAppOptions } from "./server.js";
import { parseSnapshot, type Snapshot } from "./snapshot.js";

const key = Buffer.from(
  "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
  "hex",
);
const nowMs = 1_800_000_000_000;
const nowSeconds = Math.floor(nowMs / 1000);
const identityA = "0190c0de-0000-7000-8000-000000000001";
const identityB = "0190c0de-0000-7000-8000-000000000002";
const missingIdentity = "0190c0de-0000-7000-8000-0000000000c3";
const fixturePath = fileURLToPath(
  new URL("../../fixtures/rewind/snapshot.synthetic.json", import.meta.url),
);

const snapshot: Snapshot = await (async () => {
  const loaded = parseSnapshot(await readFile(fixturePath, "utf8"));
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
const tempDirs: string[] = [];
afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.();
  }
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) await rm(dir, { recursive: true, force: true });
  }
});

async function startCaptured(
  identity: HubAccessPort,
  overrides: Partial<MiniAppOptions> = {},
): Promise<{ base: string; lines: string[] }> {
  const captured = captureLogger();
  const server = createMiniAppServer({
    snapshot,
    initDataKey: key,
    identity,
    logger: captured.logger,
    now: () => nowMs,
    ...overrides,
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

const grantedIdentity = () =>
  fakeIdentity(async () => ({
    granted: true,
    identityId: identityA,
  }));

describe("mini-app HTTP boundary", () => {
  it("serves the static shell without snapshot data and with a Telegram CSP", async () => {
    const { base } = await startCaptured(
      fakeIdentity(async () => ({ granted: false, identityId: "" })),
    );

    for (const requestPath of [
      "/app/rewind/",
      "/app/rewind/index.html",
      "/app/rewind/app.js",
      "/app/rewind/style.css",
    ]) {
      const response = await fetch(`${base}${requestPath}`);
      const body = await response.text();

      expect(response.status).toBe(200);
      expectNoStoreAndNoCookies(response);
      expect(response.headers.get("content-security-policy")).toContain(
        "style-src 'self'",
      );
      expect(response.headers.get("content-security-policy")).toContain(
        "img-src 'self' data:",
      );
      expect(response.headers.get("content-security-policy")).not.toContain(
        "blob:",
      );
      expect(response.headers.get("x-content-type-options")).toBe("nosniff");
      expect(body).not.toContain("Алиса");
      expect(body).not.toContain("Дарья");
      expect(body).not.toContain("personal_by_identity_id");
      if (
        requestPath === "/app/rewind/" ||
        requestPath === "/app/rewind/index.html"
      ) {
        expect(body).toContain("<title>Солегуфики: Распаковка 2026</title>");
        expect(body).toContain(
          '<script async src="https://telegram.org/js/telegram-web-app.js"></script>',
        );
        const externalUrls = Array.from(
          body.matchAll(/https?:\/\/[^"'\s<>]+/g),
        ).map((match) => match[0]);
        expect(externalUrls).toEqual([
          "https://telegram.org/js/telegram-web-app.js",
        ]);
      }
    }
  });

  it("serves built client modules from the client directory without snapshot data", async () => {
    const clientDir = await makeTempDir("rewind-client-");
    await writeFile(
      path.join(clientDir, "main.js"),
      "export const ready = true;\n",
    );
    await writeFile(
      path.join(clientDir, "portrait-catalog.js"),
      "export const portraits = true;\n",
    );
    await writeFile(
      path.join(clientDir, "svg-art.js"),
      "export const svg = true;\n",
    );
    await writeFile(
      path.join(clientDir, "legacy.ts"),
      "const x: number = 1;\n",
    );
    const { base, lines } = await startCaptured(grantedIdentity(), {
      clientDir,
    });
    for (const [moduleName, expectedBody] of [
      ["main.js", "export const ready = true;\n"],
      ["portrait-catalog.js", "export const portraits = true;\n"],
      ["svg-art.js", "export const svg = true;\n"],
    ] as const) {
      const response = await fetch(`${base}/app/rewind/client/${moduleName}`);
      const body = await response.text();

      expect(response.status, moduleName).toBe(200);
      expect(response.headers.get("content-type")).toContain("text/javascript");
      expectNoStoreAndNoCookies(response);
      expect(body).toBe(expectedBody);
      expect(body).not.toContain("Алиса");
      expect(body).not.toContain("Солегуфики");
    }
    expect((await fetch(`${base}/app/rewind/client/..%2fmain.js`)).status).toBe(
      404,
    );
    expect((await fetch(`${base}/app/rewind/client/nope.js`)).status).toBe(404);
    expect((await fetch(`${base}/app/rewind/client/legacy.js`)).status).toBe(
      404,
    );
    expect(lines.join("")).toContain('"operation":"GET /app/rewind/client"');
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
    const identity = grantedIdentity();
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
      generated_at: "2026-12-30T21:00:00Z",
      community: snapshot.community,
      personal: snapshot.personalByIdentityId.get(identityA),
    });
    expect(JSON.stringify(payload)).not.toContain("Дарья");
    expect(JSON.stringify(payload)).not.toContain("Григорий");
    expect(identity.calls).toEqual([279058397n]);
    expect(lines.join("")).not.toContain(initData);
    expect(lines.join("")).not.toContain("SecretUserMarker");
    expect(lines.join("")).not.toContain("Алиса");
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
    const identity = grantedIdentity();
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
    expect(lines.join("")).not.toContain("Солегуфики");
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
    expect(lines.join("")).not.toContain("Солегуфики");
    expect(lines.join("")).not.toContain("Алиса");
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
    expect(lines.join("")).not.toContain("Солегуфики");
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
    const identity = grantedIdentity();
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
    expect(body).not.toContain("Солегуфики");
    expectNoStoreAndNoCookies(response);
  });

  it("does not normalize encoded traversal paths into other routes", async () => {
    const { base } = await startCaptured(grantedIdentity());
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
    const { base, lines } = await startCaptured(grantedIdentity());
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

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function makeAssetsDir(): Promise<string> {
  const dir = await makeTempDir("rewind-assets-");
  await writeFile(path.join(dir, "secret.txt"), "TOP-SECRET");
  await mkdir(path.join(dir, "lots"), { recursive: true });
  await writeFile(
    path.join(dir, "lots", "lot-01.webp"),
    Buffer.from([0x52, 0x49, 0x46, 0x46]),
  );
  await writeFile(path.join(dir, "lots", "lot-02.png"), Buffer.from([1, 2, 3]));
  await writeFile(path.join(dir, "root.svg"), "<svg></svg>");
  return dir;
}

function rawGet(
  base: string,
  rawPath: string,
): Promise<{
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}> {
  return new Promise((resolve, reject) => {
    const target = new URL(base);
    const request = http.request(
      {
        hostname: target.hostname,
        port: target.port,
        path: rawPath,
        method: "GET",
      },
      (response) => {
        const chunks: Buffer[] = [];
        response.on("data", (chunk: Buffer) => chunks.push(chunk));
        response.on("end", () =>
          resolve({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    request.on("error", reject);
    request.end();
  });
}

describe("mini-app assets boundary", () => {
  it("serves whitelisted local images under /app/rewind/assets with safe headers", async () => {
    const assetsDir = await makeAssetsDir();
    const { base } = await startCaptured(grantedIdentity(), { assetsDir });

    const webp = await fetch(`${base}/app/rewind/assets/lots/lot-01.webp`);
    expect(webp.status).toBe(200);
    expect(webp.headers.get("content-type")).toBe("image/webp");
    expect(webp.headers.get("content-security-policy")).toContain(
      "img-src 'self' data:",
    );
    expect(webp.headers.get("x-content-type-options")).toBe("nosniff");
    expectNoStoreAndNoCookies(webp);
    expect(new Uint8Array(await webp.arrayBuffer())).toEqual(
      new Uint8Array([0x52, 0x49, 0x46, 0x46]),
    );

    const png = await fetch(`${base}/app/rewind/assets/lots/lot-02.png`);
    expect(png.status).toBe(200);
    expect(png.headers.get("content-type")).toBe("image/png");

    const svg = await fetch(`${base}/app/rewind/assets/root.svg`);
    expect(svg.status).toBe(200);
    expect(svg.headers.get("content-type")).toBe("image/svg+xml");

    const withQuery = await fetch(
      `${base}/app/rewind/assets/lots/lot-01.webp?v=2`,
    );
    expect(withQuery.status).toBe(200);

    const post = await fetch(`${base}/app/rewind/assets/lots/lot-01.webp`, {
      method: "POST",
    });
    expect(post.status).toBe(405);
    expect(post.headers.get("allow")).toBe("GET");
  });

  it("returns 404 GET unknown for missing and unsafe asset paths", async () => {
    const assetsDir = await makeAssetsDir();
    const { base, lines } = await startCaptured(grantedIdentity(), {
      assetsDir,
    });
    const marker = "ASSET-MARKER-981";

    for (const rawPath of [
      "/app/rewind/assets/lots/missing.png",
      "/app/rewind/assets/../secret.txt",
      "/app/rewind/assets/lots/../../secret.txt",
      "/app/rewind/assets/%2e%2e/secret.txt",
      "/app/rewind/assets/.hidden.png",
      "/app/rewind/assets/LOT.webp",
      "/app/rewind/assets/lot.gif",
      "/app/rewind/assets/lots//lot-01.webp",
      `/app/rewind/assets/${marker}.png`,
      "/app/rewind/assets/secret.txt",
    ]) {
      const response = await rawGet(base, rawPath);
      expect(response.status, rawPath).toBe(404);
      expect(response.body.length, rawPath).toBe(0);
      expect(response.headers["cache-control"]).toBe("no-store");
    }
    const log = lines.join("");
    expect(log).toContain('"operation":"GET unknown"');
    expect(log).not.toContain(marker);
    expect(log).not.toContain("TOP-SECRET");
  });

  it("returns 404 for assets when no assets directory is configured", async () => {
    const { base } = await startCaptured(grantedIdentity());
    const response = await fetch(`${base}/app/rewind/assets/lot-01.webp`);
    expect(response.status).toBe(404);
  });

  it("logs served assets by route template without the raw path", async () => {
    const assetsDir = await makeAssetsDir();
    const { base, lines } = await startCaptured(grantedIdentity(), {
      assetsDir,
    });
    const response = await fetch(`${base}/app/rewind/assets/lots/lot-01.webp`);
    expect(response.status).toBe(200);
    const log = lines.join("");
    expect(log).toContain('"operation":"GET /app/rewind/assets"');
    expect(log).not.toContain("lot-01.webp");
  });
});

describe("mini-app dev profiles boundary", () => {
  it("keeps dev profile marker and snapshot route disabled by default", async () => {
    const { base } = await startCaptured(grantedIdentity());
    const shell = await fetch(`${base}/app/rewind/`);
    expect(await shell.text()).not.toContain("rewind-dev-profiles");

    const dev = await fetch(`${base}/app/rewind/dev/snapshot`);
    expect(dev.status).toBe(404);
    expect(await dev.text()).toBe("");
  });

  it("serves the synthetic snapshot list only in explicit dev mode", async () => {
    const { base } = await startCaptured(grantedIdentity(), {
      devProfiles: true,
    });
    const shell = await fetch(`${base}/app/rewind/`);
    expect(await shell.text()).toContain(
      'name="rewind-dev-profiles" content="1"',
    );

    const dev = await fetch(`${base}/app/rewind/dev/snapshot`);
    expect(dev.status).toBe(200);
    expect(dev.headers.get("content-type")).toContain("application/json");
    expectNoStoreAndNoCookies(dev);
    const payload = (await dev.json()) as {
      personal_by_identity_id: Record<string, unknown>;
    };
    expect(Object.keys(payload.personal_by_identity_id).length).toBe(6);

    const post = await fetch(`${base}/app/rewind/dev/snapshot`, {
      method: "POST",
    });
    expect(post.status).toBe(405);
  });

  it("never opens dev profiles in production even if the option is passed", async () => {
    const previousNodeEnv = process.env["NODE_ENV"];
    process.env["NODE_ENV"] = "production";
    try {
      const { base } = await startCaptured(grantedIdentity(), {
        devProfiles: true,
      });
      expect(await (await fetch(`${base}/app/rewind/`)).text()).not.toContain(
        "rewind-dev-profiles",
      );
      expect((await fetch(`${base}/app/rewind/dev/snapshot`)).status).toBe(404);
    } finally {
      if (previousNodeEnv === undefined) {
        delete process.env["NODE_ENV"];
      } else {
        process.env["NODE_ENV"] = previousNodeEnv;
      }
    }
  });
});
