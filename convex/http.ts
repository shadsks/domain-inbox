import { httpRouter } from "convex/server";
import { internal } from "./_generated/api";
import { httpAction } from "./_generated/server";
import { sha256Hex } from "../shared/mail/hash";
import { verifyInbound } from "../shared/mail/hmac";
import { MAX_RAW_BYTES } from "../shared/mail/limits";

function cleanEnvelope(value: string | null): string | null {
  const trimmed = (value ?? "").trim();
  if (trimmed.length > 320) return null;
  if (/[\r\n]/.test(trimmed)) return null;
  return trimmed;
}

const http = httpRouter();

http.route({
  path: "/health",
  method: "GET",
  handler: httpAction(async () => {
    return new Response(JSON.stringify({ ok: true, service: "domain-inbox" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }),
});

http.route({
  path: "/inbound",
  method: "POST",
  handler: httpAction(async (ctx, request) => {
    const secret = process.env.INBOUND_HMAC_SECRET;
    if (!secret) return new Response("inbound secret is not configured", { status: 500 });

    const rawBuf = await request.arrayBuffer();
    if (rawBuf.byteLength > MAX_RAW_BYTES) return new Response("message too large", { status: 413 });
    const raw = new Uint8Array(rawBuf);
    const verdict = await verifyInbound(
      secret,
      request.headers.get("X-Domain-Inbox-Timestamp") ?? "",
      raw,
      request.headers.get("X-Domain-Inbox-Signature") ?? "",
    );
    if (!verdict.ok) return new Response(verdict.reason, { status: 401 });

    const envelopeFrom = cleanEnvelope(request.headers.get("X-Envelope-From"));
    const envelopeTo = cleanEnvelope(request.headers.get("X-Envelope-To"));
    if (envelopeFrom === null || envelopeTo === null) return new Response("bad envelope header", { status: 400 });

    const rawSha256 = await sha256Hex(raw);
    const stored = new Uint8Array(raw);
    const storageId = await ctx.storage.store(new Blob([stored], { type: "message/rfc822" }));
    const reserved = await ctx.runMutation(internal.inbound.reserve, {
      rawSha256,
      rawStorageId: storageId,
      envelopeFrom,
      envelopeTo,
    });
    if (reserved.duplicate) {
      await ctx.storage.delete(storageId);
      return new Response("duplicate", { status: 200 });
    }
    await ctx.scheduler.runAfter(0, internal.inbound.processInbound, { jobId: reserved.jobId });
    return new Response("accepted", { status: 202 });
  }),
});

export default http;
