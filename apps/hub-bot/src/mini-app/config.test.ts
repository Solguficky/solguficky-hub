import { describe, expect, it } from "vitest";
import { devProfilesAllowed, readMiniAppConfig } from "./config.js";

const key = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const baseEnv = {
  REWIND_SNAPSHOT_PATH: "/etc/mini-app/rewind/snapshot.json",
  REWIND_INIT_DATA_KEY: key,
  MINI_APP_SERVICE_TOKEN: "service-token",
  IDENTITY_GRPC_URL: "http://identity:50051",
};

describe("readMiniAppConfig", () => {
  it("reads the Mini App process configuration without BOT_TOKEN", () => {
    const result = readMiniAppConfig({
      ...baseEnv,
      MINI_APP_PORT: "8080",
      MINI_APP_LOG_LEVEL: "debug",
      REWIND_SNAPSHOT_REVISION: "rev",
    });

    expect(result).toEqual({
      ok: true,
      config: {
        port: 8080,
        snapshotPath: "/etc/mini-app/rewind/snapshot.json",
        initDataKey: Buffer.from(key, "hex"),
        initDataTtlSeconds: 3600,
        identityUrl: "http://identity:50051",
        serviceToken: "service-token",
        snapshotRevision: "rev",
        logLevel: "debug",
      },
    });
  });

  it.each([
    ["REWIND_SNAPSHOT_PATH"],
    ["REWIND_INIT_DATA_KEY"],
    ["MINI_APP_SERVICE_TOKEN"],
  ])("refuses missing %s and names only the variable", (name) => {
    const env: Record<string, string> = { ...baseEnv };
    delete env[name];

    const result = readMiniAppConfig(env);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain(name);
      expect(result.error).not.toContain(key);
    }
  });

  it("refuses a malformed derived key without echoing it", () => {
    const result = readMiniAppConfig({
      ...baseEnv,
      REWIND_INIT_DATA_KEY: "not-a-key",
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toBe(
        "REWIND_INIT_DATA_KEY must be 64 hexadecimal characters",
      );
    }
  });

  it.each(["0", "65536", "port"])("refuses a bad MINI_APP_PORT %j", (port) => {
    const result = readMiniAppConfig({
      ...baseEnv,
      MINI_APP_PORT: port,
    });

    expect(result.ok).toBe(false);
  });
});

describe("devProfilesAllowed", () => {
  const synthetic =
    "/repo/apps/hub-bot/fixtures/rewind/snapshot.synthetic.json";
  const realSnapshot = "/etc/mini-app/rewind/snapshot.json";

  it("enables dev profiles only for the synthetic fixture with explicit flag outside production", () => {
    expect(
      devProfilesAllowed({ MINI_APP_DEV_PROFILES: "1" }, synthetic, synthetic),
    ).toBe(true);
  });

  it.each([
    [
      "production even with flag on synthetic",
      { NODE_ENV: "production", MINI_APP_DEV_PROFILES: "1" },
      synthetic,
    ],
    ["missing flag on synthetic", {}, synthetic],
    ["flag off on synthetic", { MINI_APP_DEV_PROFILES: "0" }, synthetic],
    ["real snapshot with flag", { MINI_APP_DEV_PROFILES: "1" }, realSnapshot],
  ])("keeps dev profiles closed: %s", (_name, env, snapshotPath) => {
    expect(devProfilesAllowed(env, snapshotPath, synthetic)).toBe(false);
  });
});
