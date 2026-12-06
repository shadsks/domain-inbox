import { describe, expect, test } from "vitest";
import { sendWithResend } from "./resend";
import { sendWithSes } from "./ses";
import { signAwsRequest } from "./sigv4";
import type { OutboundMail } from "./types";

const mail: OutboundMail = {
  from: "hello@project.test",
  to: ["pat@example.com"],
  cc: ["side@example.com"],
  subject: "Re: Hello",
  text: "Thanks",
  messageId: "reply@project.test",
  inReplyTo: "root@example.com",
  references: ["root@example.com", "reply@project.test"],
};

describe("signAwsRequest", () => {
  test("matches the published AWS Signature Version 4 example", async () => {
    const signed = await signAwsRequest({
      method: "GET",
      url: new URL("https://iam.amazonaws.com/?Action=ListUsers&Version=2010-05-08"),
      region: "us-east-1",
      service: "iam",
      headers: { "content-type": "application/x-www-form-urlencoded; charset=utf-8" },
      body: "",
      accessKeyId: "AKIDEXAMPLE",
      secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
      now: new Date("2015-08-30T12:36:00Z"),
    });
    expect(signed.signature).toBe("5d672d79c15b13162d9279b0855cfba6789a8edb4c82c400e06b5924a6f2b5d7");
    expect(signed.headers.Authorization).toContain("Credential=AKIDEXAMPLE/20150830/us-east-1/iam/aws4_request");
  });
});

describe("providers", () => {
  test("Resend posts reply headers and keeps a returned Message-ID", async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, init: init ?? {} });
      if (url.endsWith("/emails") && init?.method === "POST") {
        return new Response(JSON.stringify({ id: "email_1" }), { status: 200 });
      }
      return new Response(JSON.stringify({ id: "email_1", message_id: "<provider@resend.dev>" }), { status: 200 });
    };
    const result = await sendWithResend(mail, "re_test_key", fetchImpl);
    expect(result).toEqual({ providerMessageId: "email_1", rfcMessageId: "<provider@resend.dev>" });
    const body = JSON.parse(String(calls[0]?.init.body)) as {
      from: string;
      headers: Record<string, string>;
      cc: string[];
    };
    expect(body.from).toBe("hello@project.test");
    expect(body.headers["In-Reply-To"]).toBe("<root@example.com>");
    expect(body.headers.References).toBe("<root@example.com> <reply@project.test>");
    expect(body.headers["Message-ID"]).toBe("<reply@project.test>");
    expect(body.cc).toEqual(["side@example.com"]);
    expect(calls[0]?.init.headers).toMatchObject({ Authorization: "Bearer re_test_key" });
  });

  test("SES signs a simple message to the regional endpoint", async () => {
    let captured: { url: string; init: RequestInit } | undefined;
    const fetchImpl: typeof fetch = async (input, init) => {
      captured = { url: String(input), init: init ?? {} };
      return new Response(JSON.stringify({ MessageId: "ses-123" }), { status: 200 });
    };
    const result = await sendWithSes(
      mail,
      {
        accessKeyId: "AKIDEXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
        region: "us-east-1",
      },
      fetchImpl,
    );
    expect(result.providerMessageId).toBe("ses-123");
    expect(captured?.url).toBe("https://email.us-east-1.amazonaws.com/v2/email/outbound-emails");
    const headers = captured?.init.headers as Record<string, string>;
    expect(headers.Authorization).toContain("us-east-1/ses/aws4_request");
    const body = JSON.parse(String(captured?.init.body)) as {
      FromEmailAddress: string;
      Content: { Simple: { Headers: Array<{ Name: string; Value: string }> } };
    };
    expect(body.FromEmailAddress).toBe("hello@project.test");
    const names = body.Content.Simple.Headers.map((header) => header.Name);
    expect(names).toEqual(["Message-ID", "In-Reply-To", "References"]);
  });

  test("provider errors do not echo the API key", async () => {
    const fetchImpl: typeof fetch = async () => new Response("nope re_supersecret AKIAIOSFODNN7EXAMPLE", { status: 422 });
    await expect(sendWithResend(mail, "re_supersecret", fetchImpl)).rejects.toThrow(/re_\[redacted\]/);
    await expect(sendWithResend(mail, "re_supersecret", fetchImpl)).rejects.toThrow(/AKIA\[redacted\]/);
  });
});
