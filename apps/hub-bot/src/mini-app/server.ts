import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Code, ConnectError } from "@connectrpc/connect";
import type { LogFields, Logger } from "../core/logging.js";
import {
  assetPathPrefix,
  readAssetFile,
  resolveAssetRequest,
} from "./assets.js";
import type { HubAccessPort } from "./identity.js";
import { initDataTtlSeconds, verifyInitData } from "./init-data.js";
import { shellCsp, shellCss, shellHtmlFor, shellJs } from "./shell.js";
import {
  type Snapshot,
  snapshotDocument,
  snapshotResponseFor,
} from "./snapshot.js";

export type MiniAppOptions = {
  snapshot: Snapshot;
  initDataKey: Buffer;
  identity: HubAccessPort;
  logger: Logger;
  now?: () => number;
  ttlSeconds?: number;
  assetsDir?: string;
  clientDir?: string;
  devProfiles?: boolean;
};

const apiPath = "/app/api/rewind/2026";
const devSnapshotPath = "/app/rewind/dev/snapshot";
const shellPaths = new Set(["/app/rewind/", "/app/rewind/index.html"]);
const clientModulePattern = /^\/app\/rewind\/client\/([a-z0-9][a-z0-9-]*)\.js$/;
const knownPaths = new Set([
  "/health",
  "/app/rewind",
  "/app/rewind/",
  "/app/rewind/index.html",
  "/app/rewind/app.js",
  "/app/rewind/style.css",
  apiPath,
]);
const maxAuthorizationLength = 8192 + 4;

type ResponseBody = {
  status: number;
  body: string | Buffer;
  contentType?: string;
  headers?: Record<string, string>;
  result: string;
  identityId?: string;
  error?: string;
  grpcCode?: string;
  level?: "info" | "warn" | "error";
};

function parsePath(url: string | undefined): string | undefined {
  if (url === undefined || url === "") {
    return undefined;
  }
  // Не нормализуем путь через URL: иначе закодированный traversal вида
  // /app/%2e%2e/health превращается в /health и обходит границу маршрутов.
  const query = url.indexOf("?");
  const path = query === -1 ? url : url.slice(0, query);
  return path.startsWith("/") ? path : undefined;
}

function initDataFromAuthorization(
  header: string | string[] | undefined,
): string | undefined {
  if (typeof header !== "string" || header.length > maxAuthorizationLength) {
    return undefined;
  }
  const match = /^tma ([^\s]+)$/i.exec(header);
  return match?.[1];
}

function commonHeaders(contentType?: string): Record<string, string> {
  return {
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy": shellCsp,
    ...(contentType === undefined ? {} : { "Content-Type": contentType }),
  };
}

function logResponse(
  logger: Logger,
  response: ResponseBody,
  fields: LogFields,
) {
  const record: LogFields = {
    ...fields,
    result: response.result,
    ...(response.identityId === undefined
      ? {}
      : { identity_id: response.identityId }),
    ...(response.error === undefined ? {} : { error: response.error }),
    ...(response.grpcCode === undefined
      ? {}
      : { grpc_code: response.grpcCode }),
  };
  if (response.level === "error") {
    logger.error("mini-app request failed", record);
  } else if (response.level === "warn") {
    logger.warn("mini-app request rejected", record);
  } else {
    logger.info("mini-app request", record);
  }
}

async function readClientModule(
  clientDir: string,
  name: string,
): Promise<string | null> {
  try {
    return await readFile(path.join(clientDir, `${name}.js`), "utf8");
  } catch {
    return null;
  }
}

function loggedRoute(
  method: string,
  requestPath: string | undefined,
  status: number,
  devProfiles: boolean,
): string {
  if (requestPath === undefined) return `${method} unknown`;
  if (devProfiles && requestPath === devSnapshotPath) {
    return `${method} ${devSnapshotPath}`;
  }
  if (knownPaths.has(requestPath)) {
    return `${method} ${requestPath}`;
  }
  if (
    status === 200 &&
    requestPath.startsWith(assetPathPrefix) &&
    resolveAssetRequest(requestPath) !== null
  ) {
    return `${method} /app/rewind/assets`;
  }
  if (status === 200 && clientModulePattern.test(requestPath)) {
    return `${method} /app/rewind/client`;
  }
  return `${method} unknown`;
}

export function createMiniAppServer(options: MiniAppOptions): Server {
  const now = options.now ?? (() => Date.now());
  const ttlSeconds = options.ttlSeconds ?? initDataTtlSeconds;
  const clientDir =
    options.clientDir ?? fileURLToPath(new URL("./client/", import.meta.url));
  // Предпросмотр синтетических профилей — только вне production: даже
  // ошибочно включённая опция в production-образе не открывает маршрут.
  const devProfiles =
    options.devProfiles === true && process.env["NODE_ENV"] !== "production";

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const startedAt = process.hrtime.bigint();
    const requestPath = parsePath(req.url);
    const method = req.method ?? "GET";
    const requestId = randomUUID();

    const send = (response: ResponseBody): void => {
      if (res.writableEnded || res.headersSent) {
        return;
      }
      res.writeHead(response.status, {
        ...commonHeaders(response.contentType),
        ...(response.headers ?? {}),
        "Content-Length": Buffer.byteLength(response.body).toString(),
      });
      res.end(response.body);
      const durationUs = Number((process.hrtime.bigint() - startedAt) / 1000n);
      logResponse(options.logger, response, {
        operation: loggedRoute(
          method,
          requestPath,
          response.status,
          devProfiles,
        ),
        request_id: requestId,
        duration_us: Math.round(durationUs),
      });
    };

    const methodNotAllowed = (allow = "GET"): ResponseBody => ({
      status: 405,
      body: "",
      headers: { Allow: allow },
      result: "method_not_allowed",
      level: "warn",
    });

    const notFound = (): ResponseBody => ({
      status: 404,
      body: "",
      result: "not_found",
      level: "warn",
    });

    if (requestPath === "/health") {
      send(
        method === "GET"
          ? {
              status: 200,
              body: "ok\n",
              contentType: "text/plain; charset=utf-8",
              result: "ok",
            }
          : methodNotAllowed(),
      );
      return;
    }

    if (requestPath === "/app/rewind" && method === "GET") {
      send({
        status: 308,
        body: "",
        headers: { Location: "/app/rewind/" },
        result: "redirect",
      });
      return;
    }

    if (requestPath !== undefined && shellPaths.has(requestPath)) {
      send(
        method === "GET"
          ? {
              status: 200,
              body: shellHtmlFor({ devProfiles }),
              contentType: "text/html; charset=utf-8",
              result: "ok",
            }
          : methodNotAllowed(),
      );
      return;
    }

    if (requestPath === "/app/rewind/app.js") {
      send(
        method === "GET"
          ? {
              status: 200,
              body: shellJs,
              contentType: "text/javascript; charset=utf-8",
              result: "ok",
            }
          : methodNotAllowed(),
      );
      return;
    }

    if (requestPath === "/app/rewind/style.css") {
      send(
        method === "GET"
          ? {
              status: 200,
              body: shellCss,
              contentType: "text/css; charset=utf-8",
              result: "ok",
            }
          : methodNotAllowed(),
      );
      return;
    }

    if (requestPath?.startsWith(assetPathPrefix) === true) {
      if (method !== "GET") {
        send(methodNotAllowed());
        return;
      }
      const asset = resolveAssetRequest(requestPath);
      if (asset === null || options.assetsDir === undefined) {
        send(notFound());
        return;
      }
      const file = await readAssetFile(options.assetsDir, asset);
      if (file === null) {
        send(notFound());
        return;
      }
      send({
        status: 200,
        body: file.body,
        contentType: file.contentType,
        result: "ok",
      });
      return;
    }

    const clientMatch =
      requestPath === undefined ? null : clientModulePattern.exec(requestPath);
    if (clientMatch !== null) {
      if (method !== "GET") {
        send(methodNotAllowed());
        return;
      }
      const name = clientMatch[1];
      const source =
        name === undefined ? null : await readClientModule(clientDir, name);
      send(
        source === null
          ? notFound()
          : {
              status: 200,
              body: source,
              contentType: "text/javascript; charset=utf-8",
              result: "ok",
            },
      );
      return;
    }

    if (requestPath === devSnapshotPath && devProfiles) {
      send(
        method === "GET"
          ? {
              status: 200,
              body: JSON.stringify(snapshotDocument(options.snapshot)),
              contentType: "application/json; charset=utf-8",
              result: "ok",
            }
          : methodNotAllowed(),
      );
      return;
    }

    if (requestPath !== apiPath) {
      send(notFound());
      return;
    }

    if (method !== "GET") {
      send(methodNotAllowed());
      return;
    }

    const initData = initDataFromAuthorization(req.headers.authorization);
    if (initData === undefined) {
      send({
        status: 401,
        body: "",
        result: "unauthorized",
        error: "missing_init_data",
        level: "warn",
      });
      return;
    }

    const verified = verifyInitData(initData, options.initDataKey, {
      nowMs: now(),
      ttlSeconds,
    });
    if (!verified.ok) {
      send({
        status: 401,
        body: "",
        result: "unauthorized",
        error: verified.reason,
        level: "warn",
      });
      return;
    }

    let access: { granted: boolean; identityId: string };
    try {
      access = await options.identity.check(verified.telegramUserId, requestId);
    } catch (cause) {
      const code = cause instanceof ConnectError ? cause.code : undefined;
      send({
        status: 503,
        body: "",
        result: "unavailable",
        error: "identity_unavailable",
        ...(code === undefined
          ? {}
          : { grpcCode: Code[code] ?? `code_${code}` }),
        level: "error",
      });
      return;
    }

    if (!access.granted) {
      send({
        status: 403,
        body: "",
        result: "forbidden",
        error: "access_denied",
        level: "warn",
      });
      return;
    }
    if (access.identityId === "") {
      send({
        status: 503,
        body: "",
        result: "unavailable",
        error: "identity_invalid_response",
        level: "error",
      });
      return;
    }

    const envelope = snapshotResponseFor(options.snapshot, access.identityId);
    send({
      status: 200,
      body: JSON.stringify(envelope),
      contentType: "application/json; charset=utf-8",
      result: "ok",
      identityId: access.identityId,
    });
  }

  return createServer((req, res) => {
    void handle(req, res).catch((cause: unknown) => {
      options.logger.error("mini-app request failed", {
        operation: "http_request",
        result: "unexpected_error",
        error: cause instanceof Error ? cause.name : "unknown",
      });
      if (!res.headersSent) {
        res.writeHead(503, commonHeaders("text/plain; charset=utf-8"));
      }
      if (!res.writableEnded) {
        res.end("");
      }
    });
  });
}
