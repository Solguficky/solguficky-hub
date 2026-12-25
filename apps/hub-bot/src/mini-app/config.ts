import { type Env, type Loaded, reader } from "../core/config.js";

// Конфигурация процесса Mini App (ADR-090): сырого BOT_TOKEN здесь нет,
// только производный ключ проверки initData, путь к снимку и токен
// вызывающего Identity.
export type MiniAppConfig = {
  port: number;
  snapshotPath: string;
  initDataKey: Buffer;
  initDataTtlSeconds: number;
  identityUrl: string;
  serviceToken: string;
  snapshotRevision?: string;
  logLevel: string;
};

export const defaultInitDataTtlSeconds = 3600;
const defaultPort = 8080;
const defaultIdentityUrl = "http://127.0.0.1:50051";
const hexKey = /^[0-9a-fA-F]{64}$/;

function readPort(raw: string | undefined): Loaded<number> {
  if (raw === undefined) {
    return { ok: true, config: defaultPort };
  }
  const port = Number(raw);
  if (
    !/^\d+$/.test(raw) ||
    !Number.isSafeInteger(port) ||
    port < 1 ||
    port > 65535
  ) {
    return { ok: false, error: "MINI_APP_PORT must be a TCP port number" };
  }
  return { ok: true, config: port };
}

export function readMiniAppConfig(env: Env): Loaded<MiniAppConfig> {
  const read = reader(env);
  const snapshotPath = read("REWIND_SNAPSHOT_PATH");
  if (snapshotPath === undefined) {
    return { ok: false, error: "REWIND_SNAPSHOT_PATH is not set" };
  }
  const initDataKey = read("REWIND_INIT_DATA_KEY");
  if (initDataKey === undefined) {
    return { ok: false, error: "REWIND_INIT_DATA_KEY is not set" };
  }
  if (!hexKey.test(initDataKey)) {
    return {
      ok: false,
      error: "REWIND_INIT_DATA_KEY must be 64 hexadecimal characters",
    };
  }
  const serviceToken = read("MINI_APP_SERVICE_TOKEN");
  if (serviceToken === undefined || serviceToken.trim() === "") {
    return { ok: false, error: "MINI_APP_SERVICE_TOKEN is not set" };
  }
  if (serviceToken !== serviceToken.trim()) {
    return {
      ok: false,
      error: "MINI_APP_SERVICE_TOKEN has surrounding whitespace",
    };
  }
  const port = readPort(read("MINI_APP_PORT"));
  if (!port.ok) {
    return port;
  }
  const snapshotRevision = read("REWIND_SNAPSHOT_REVISION");
  const logLevel = read("MINI_APP_LOG_LEVEL") ?? "info";
  return {
    ok: true,
    config: {
      port: port.config,
      snapshotPath,
      initDataKey: Buffer.from(initDataKey, "hex"),
      initDataTtlSeconds: defaultInitDataTtlSeconds,
      identityUrl: read("IDENTITY_GRPC_URL") ?? defaultIdentityUrl,
      serviceToken,
      ...(snapshotRevision === undefined ? {} : { snapshotRevision }),
      logLevel,
    },
  };
}
