import { randomUUID } from "node:crypto";
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import { Code, ConnectError } from "@connectrpc/connect";
import type { LogFields, Logger } from "../core/logging.js";
import type { HubAccessPort } from "./identity.js";
import { initDataTtlSeconds, verifyInitData } from "./init-data.js";
import { shellCsp, shellCss, shellHtml, shellJs } from "./shell.js";
import { type Snapshot, snapshotResponseFor } from "./snapshot.js";

export type MiniAppOptions = {
  snapshot: Snapshot;
  initDataKey: Buffer;
  identity: HubAccessPort;
  logger: Logger;
  now?: () => number;
  ttlSeconds?: number;
};

const apiPath = "/app/api/rewind/2026";
const shellPaths = new Set(["/app/rewind/", "/app/rewind/index.html"]);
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
  body: string;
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

export function createMiniAppServer(options: MiniAppOptions): Server {
  const now = options.now ?? (() => Date.now());
  const ttlSeconds = options.ttlSeconds ?? initDataTtlSeconds;

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    const startedAt = process.hrtime.bigint();
    const path = parsePath(req.url);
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
        operation: `${method} ${
          path !== undefined && knownPaths.has(path) ? path : "unknown"
        }`,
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

    if (path === "/health") {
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

    if (path === "/app/rewind" && method === "GET") {
      send({
        status: 308,
        body: "",
        headers: { Location: "/app/rewind/" },
        result: "redirect",
      });
      return;
    }

    if (path !== undefined && shellPaths.has(path)) {
      send(
        method === "GET"
          ? {
              status: 200,
              body: shellHtml,
              contentType: "text/html; charset=utf-8",
              result: "ok",
            }
          : methodNotAllowed(),
      );
      return;
    }

    if (path === "/app/rewind/app.js") {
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

    if (path === "/app/rewind/style.css") {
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

    if (path !== apiPath) {
      send({
        status: 404,
        body: "",
        result: "not_found",
        level: "warn",
      });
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
