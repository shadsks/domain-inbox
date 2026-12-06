import { describe, expect, test } from "vitest";
import { verifyInbound } from "../../shared/mail/hmac";
import worker, { MAX_RAW_BYTES, buildInboundRequest } from "./index.js";

describe("email worker", () => {
  test("signs a body the Convex verifier accepts", async () => {
    const raw = new TextEncoder().encode("From: a@b.c\r\n\r\nHello");
    const request = await buildInboundRequest({
      secret: "shared-secret",
      raw,
      from: "a@b.c",
      to: "hello@project.test",
      url: "https://example.convex.site/inbound",
      nowSec: 1_700_000_000,
    });
    const verdict = await verifyInbound(
      "shared-secret",
      request.headers["X-Domain-Inbox-Timestamp"],
      new Uint8Array(request.body),
      request.headers["X-Domain-Inbox-Signature"],
      1_700_000_000,
    );
    expect(verdict).toEqual({ ok: true });
    expect(request.headers["X-Envelope-To"]).toBe("hello@project.test");
  });

  test("rejects when secrets are missing or the message is too large", async () => {
    const reasons: string[] = [];
    const message = {
      from: "a@b.c",
      to: "d@e.f",
      rawSize: 12,
      raw: new Blob(["hello"]).stream(),
      setReject(reason: string) {
        reasons.push(reason);
      },
    };
    await worker.email(message, {});
    message.rawSize = MAX_RAW_BYTES + 1;
    await worker.email(message, { INBOUND_URL: "https://example.convex.site/inbound", INBOUND_HMAC_SECRET: "s" });
    expect(reasons[0]).toMatch(/INBOUND_URL/);
    expect(reasons[1]).toMatch(/too large/);
  });

  test("posts the raw message and does not reject a 202", async () => {
    const calls: Array<{ url: string; body: ArrayBuffer }> = [];
    const original = globalThis.fetch;
    globalThis.fetch = async (input, init) => {
      const body = init?.body;
      const buffer = body instanceof ArrayBuffer ? body : await new Response(body as BodyInit).arrayBuffer();
      calls.push({ url: String(input), body: buffer });
      return new Response("accepted", { status: 202 });
    };
    try {
      const rawText = "Subject: Hi\r\n\r\nBody";
      await worker.email(
        {
          from: "pat@example.com",
          to: "hello@project.test",
          rawSize: rawText.length,
          raw: new Blob([rawText]).stream(),
          setReject() {
            throw new Error("should not reject");
          },
        },
        { INBOUND_URL: "https://example.convex.site/inbound", INBOUND_HMAC_SECRET: "sek" },
      );
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("https://example.convex.site/inbound");
    expect(new TextDecoder().decode(calls[0]?.body)).toBe("Subject: Hi\r\n\r\nBody");
  });
});
