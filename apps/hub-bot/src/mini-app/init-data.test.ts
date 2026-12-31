import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { verifyInitData } from "./init-data.js";

const key = Buffer.from(
  "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff",
  "hex",
);
const nowMs = 1_800_000_000_000;
const nowSeconds = Math.floor(nowMs / 1000);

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

function freshFields(overrides: Record<string, string> = {}) {
  return {
    query_id: "AAHdF6IQAAAAAN0XohDhrOrc",
    user: JSON.stringify({ id: 279058397, first_name: "Vladislav" }),
    auth_date: String(nowSeconds),
    ...overrides,
  };
}

describe("verifyInitData", () => {
  it("accepts valid signed initData and returns the positive Telegram id", () => {
    const raw = signInitData(freshFields());

    expect(verifyInitData(raw, key, { nowMs })).toEqual({
      ok: true,
      telegramUserId: 279058397n,
      authDate: nowSeconds,
    });
  });

  it("includes every field except hash in the data-check-string", () => {
    const raw = signInitData(
      freshFields({ signature: "signed-by-telegram", start_param: "rewind" }),
    );

    expect(verifyInitData(raw, key, { nowMs }).ok).toBe(true);
  });

  it.each([
    ["another key", signInitData(freshFields(), Buffer.alloc(32, 9))],
    [
      "a modified field",
      signInitData(freshFields()).replace("279058397", "279058398"),
    ],
    ["a missing hash", new URLSearchParams(freshFields()).toString()],
    [
      "a broken hash",
      `${new URLSearchParams(freshFields()).toString()}&hash=1234`,
    ],
  ])("rejects forged initData with %s", (_name, raw) => {
    expect(verifyInitData(raw, key, { nowMs })).toEqual({
      ok: false,
      reason: "signature",
    });
  });

  it("rejects expired auth_date", () => {
    const raw = signInitData(
      freshFields({ auth_date: String(nowSeconds - 3601) }),
    );

    expect(verifyInitData(raw, key, { nowMs })).toEqual({
      ok: false,
      reason: "expired",
    });
  });

  it("rejects auth_date in the future", () => {
    const raw = signInitData(
      freshFields({ auth_date: String(nowSeconds + 1) }),
    );

    expect(verifyInitData(raw, key, { nowMs })).toEqual({
      ok: false,
      reason: "future",
    });
  });

  it("accepts auth_date at the TTL boundary", () => {
    const raw = signInitData(
      freshFields({ auth_date: String(nowSeconds - 3600) }),
    );

    expect(verifyInitData(raw, key, { nowMs }).ok).toBe(true);
  });

  it.each([
    ["missing auth_date", { auth_date: "" }],
    ["broken auth_date", { auth_date: "yesterday" }],
    ["missing user", { user: "" }],
    ["broken user", { user: "{" }],
    ["user without id", { user: JSON.stringify({ first_name: "A" }) }],
    ["non-positive user id", { user: JSON.stringify({ id: 0 }) }],
    ["fractional user id", { user: JSON.stringify({ id: 1.5 }) }],
    ["string user id", { user: JSON.stringify({ id: "42" }) }],
  ])("rejects %s", (_name, overrides) => {
    const raw = signInitData(freshFields(overrides));

    expect(verifyInitData(raw, key, { nowMs }).ok).toBe(false);
  });

  it("rejects duplicate fields and overlong input", () => {
    expect(
      verifyInitData(`auth_date=1&auth_date=2&hash=${"0".repeat(64)}`, key, {
        nowMs,
      }),
    ).toEqual({ ok: false, reason: "malformed" });
    expect(verifyInitData("a".repeat(9000), key, { nowMs })).toEqual({
      ok: false,
      reason: "malformed",
    });
  });
});
