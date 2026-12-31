import path from "node:path";
import { buildVersion, localBuild, readBuildInfo } from "../core/build-info.js";
import { createLogger } from "../core/logging.js";
import { packageEntry } from "../core/package-root.js";
import { devProfilesAllowed, readMiniAppConfig } from "./config.js";
import { createIdentityClient } from "./identity.js";
import { createMiniAppServer } from "./server.js";
import { loadSnapshot } from "./snapshot.js";

// Отдельный процесс Mini App (ADR-090, A1-А): без long polling, grammY и
// NATS. Запускается из того же образа `apps/hub-bot` отдельной командой
// `node dist/src/mini-app/main.js`; сырого BOT_TOKEN не получает.
async function main(): Promise<number> {
  const service = "mini-app";
  const readBuild = readBuildInfo();
  const build = readBuild.ok ? readBuild.config : localBuild;
  const version = buildVersion(build);

  const loaded = readMiniAppConfig(process.env);
  if (!loaded.ok) {
    process.stderr.write(
      `${JSON.stringify({ service, level: "error", msg: loaded.error })}\n`,
    );
    return 1;
  }
  const config = loaded.config;
  const logger = createLogger(config.logLevel, { service });

  const snapshot = await loadSnapshot(config.snapshotPath);
  if (!snapshot.ok) {
    logger.error("mini-app snapshot is unavailable", { error: snapshot.error });
    return 1;
  }

  const identity = createIdentityClient({
    identityUrl: config.identityUrl,
    serviceToken: config.serviceToken,
  });
  const server = createMiniAppServer({
    snapshot: snapshot.config,
    initDataKey: config.initDataKey,
    identity,
    logger,
    ttlSeconds: config.initDataTtlSeconds,
    assetsDir:
      process.env["REWIND_ASSETS_DIR"] ??
      packageEntry(path.join("src", "mini-app", "assets")),
    // Предпросмотр синтетических профилей — только локально, явным флагом и
    // только на синтетической фикстуре: в production-образе и на любом
    // другом снимке маршрут и переключатель выключены, имперсонации нет.
    devProfiles: devProfilesAllowed(
      process.env,
      config.snapshotPath,
      packageEntry(path.join("fixtures", "rewind", "snapshot.synthetic.json")),
    ),
  });

  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, "0.0.0.0", () => resolve());
    });
  } catch (cause) {
    identity.close();
    logger.error("mini-app failed to listen", {
      error: cause instanceof Error ? cause.message : String(cause),
    });
    return 1;
  }

  logger.info("mini-app starting", {
    version,
    ...(config.snapshotRevision === undefined
      ? {}
      : { operation: `snapshot:${config.snapshotRevision}` }),
  });

  let stopping = false;
  const stop = (signal: string): void => {
    if (stopping) return;
    stopping = true;
    logger.info("shutdown signal received", { signal });
    const force = setTimeout(() => {
      logger.error("graceful shutdown timed out, exiting");
      process.exit(1);
    }, 10_000);
    force.unref();
    server.close(() => {
      clearTimeout(force);
      identity.close();
      logger.info("graceful shutdown complete");
    });
    server.closeIdleConnections();
  };
  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));
  return 0;
}

main()
  .then((code) => {
    if (code !== 0) {
      process.exit(code);
    }
  })
  .catch((cause: unknown) => {
    process.stderr.write(
      `${JSON.stringify({
        service: "mini-app",
        level: "error",
        msg: "process failed",
        error: cause instanceof Error ? cause.message : String(cause),
      })}\n`,
    );
    process.exit(1);
  });
