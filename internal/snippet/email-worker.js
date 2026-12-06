/**
 * domain-inbox inbound Email Worker.
 *
 * Forwards the raw MIME message to a Convex HTTP action.
 * Deploy with Wrangler, then bind the worker in Cloudflare Email Routing.
 *
 * Secrets (set with `npx wrangler secret put`, do not commit them):
 *   INBOUND_URL           https://<deployment>.convex.site/inbound
 *   INBOUND_HMAC_SECRET   the same value as on the Convex deployment
 *
 * Signature payload: `${unixSeconds}.${sha256Hex(rawBytes)}`.
 */

export const MAX_RAW_BYTES = 10 * 1024 * 1024;

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return toHex(digest);
}

export async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return toHex(signature);
}

function toHex(buffer) {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}

export async function buildInboundRequest({ secret, raw, from, to, url, nowSec }) {
  const timestamp = String(nowSec ?? Math.floor(Date.now() / 1000));
  const bodyHash = await sha256Hex(raw);
  const signature = await hmacHex(secret, `${timestamp}.${bodyHash}`);
  return {
    url,
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      "X-Domain-Inbox-Timestamp": timestamp,
      "X-Domain-Inbox-Signature": signature,
      "X-Envelope-From": from ?? "",
      "X-Envelope-To": to ?? "",
    },
    body: raw,
  };
}

export default {
  async email(message, env) {
    if (!env.INBOUND_URL || !env.INBOUND_HMAC_SECRET) {
      message.setReject("domain-inbox worker is missing INBOUND_URL or INBOUND_HMAC_SECRET");
      return;
    }
    if (message.rawSize > MAX_RAW_BYTES) {
      message.setReject("message too large for domain-inbox (max 10 MB)");
      return;
    }
    const raw = await new Response(message.raw).arrayBuffer();
    const request = await buildInboundRequest({
      secret: env.INBOUND_HMAC_SECRET,
      raw,
      from: message.from,
      to: message.to,
      url: env.INBOUND_URL,
    });
    let response;
    try {
      response = await fetch(request.url, {
        method: request.method,
        headers: request.headers,
        body: request.body,
      });
    } catch (error) {
      const detail = error instanceof Error ? error.message : "network error";
      throw new Error(`domain-inbox inbound request failed: ${detail}`);
    }
    if (response.ok) return;
    if (response.status >= 500 || response.status === 429) {
      throw new Error(`domain-inbox inbound temporary failure: ${response.status}`);
    }
    const detail = (await response.text()).slice(0, 200);
    message.setReject(`domain-inbox rejected the message (${response.status}) ${detail}`);
  },
};
