import { HMAC_WINDOW_SEC } from "./limits";
import { hmacSha256Hex, sha256Hex, constantTimeEqual } from "./hash";

export type HmacVerdict = { ok: true } | { ok: false; reason: string };

/**
 * Signature payload is `${unixSeconds}.${sha256Hex(raw)}`.
 * The worker and the Convex HTTP action must use this exact string.
 */
export async function signInbound(
  secret: string,
  timestampSec: string,
  raw: Uint8Array,
): Promise<string> {
  const bodyHash = await sha256Hex(raw);
  return hmacSha256Hex(secret, `${timestampSec}.${bodyHash}`);
}

export async function verifyInbound(
  secret: string,
  timestampSec: string,
  raw: Uint8Array,
  signature: string,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<HmacVerdict> {
  if (!/^\d{1,12}$/.test(timestampSec)) return { ok: false, reason: "bad timestamp" };
  const stamped = Number(timestampSec);
  if (Math.abs(nowSec - stamped) > HMAC_WINDOW_SEC) {
    return { ok: false, reason: "timestamp outside window" };
  }
  const expected = await signInbound(secret, timestampSec, raw);
  const presented = signature.trim().toLowerCase();
  if (!constantTimeEqual(expected, presented)) return { ok: false, reason: "bad signature" };
  return { ok: true };
}
