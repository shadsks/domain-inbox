import { createHash, createHmac } from "node:crypto";
import { describe, expect, test } from "vitest";
import { constantTimeEqual, digestEqual } from "./hash";
import { signInbound, verifyInbound } from "./hmac";

describe("inbound hmac", () => {
  test("matches node crypto for the timestamp.body-hash payload", async () => {
    const secret = "test-secret";
    const timestamp = "1700000000";
    const raw = new TextEncoder().encode("From: a@b.c\r\n\r\nHello");
    const bodyHash = createHash("sha256").update(raw).digest("hex");
    const expected = createHmac("sha256", secret).update(`${timestamp}.${bodyHash}`).digest("hex");
    await expect(signInbound(secret, timestamp, raw)).resolves.toBe(expected);
    await expect(verifyInbound(secret, timestamp, raw, expected.toUpperCase(), 1_700_000_100)).resolves.toEqual({
      ok: true,
    });
  });

  test("rejects a stale timestamp and a wrong signature", async () => {
    const raw = new TextEncoder().encode("body");
    const signature = await signInbound("secret", "1700000000", raw);
    await expect(verifyInbound("secret", "1700000000", raw, signature, 1_700_000_000 + 301)).resolves.toEqual({
      ok: false,
      reason: "timestamp outside window",
    });
    await expect(verifyInbound("secret", "1700000000", raw, `${signature.slice(0, -1)}0`, 1_700_000_000)).resolves.toEqual({
      ok: false,
      reason: "bad signature",
    });
    await expect(verifyInbound("secret", "nope", raw, signature, 1_700_000_000)).resolves.toEqual({
      ok: false,
      reason: "bad timestamp",
    });
  });

  test("compares digests without matching the raw strings first", async () => {
    expect(constantTimeEqual("abc", "abc")).toBe(true);
    expect(constantTimeEqual("abc", "abd")).toBe(false);
    expect(constantTimeEqual("abc", "abcd")).toBe(false);
    await expect(digestEqual("hunter2", "hunter2")).resolves.toBe(true);
    await expect(digestEqual("hunter2", "hunter3")).resolves.toBe(false);
  });
});
