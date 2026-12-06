import { describe, expect, test } from "vitest";
import { chooseRecipient, makeSnippet, normalizeAddress } from "./address";
import { parseMessage } from "./parse";

describe("parseMessage", () => {
  test("reads a plain message with folded headers", () => {
    const raw = [
      "From: Ada Lovelace <ada@example.com>",
      "To: hello@project.test",
      "Subject: Hello",
      " folded",
      "Date: Tue, 01 Dec 2026 12:00:00 +0000",
      "Message-ID: <root@example.com>",
      "MIME-Version: 1.0",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Line one",
      "Line two",
      "",
    ].join("\r\n");
    const parsed = parseMessage(raw);
    expect(parsed.subject).toBe("Hello folded");
    expect(parsed.from).toEqual({ name: "Ada Lovelace", address: "ada@example.com" });
    expect(parsed.to[0]?.address).toBe("hello@project.test");
    expect(parsed.messageId).toBe("root@example.com");
    expect(parsed.text).toBe("Line one\r\nLine two\r\n");
    expect(parsed.date).toBe(Date.parse("Tue, 01 Dec 2026 12:00:00 +0000"));
  });

  test("decodes RFC 2047 subjects and address names", () => {
    const raw = [
      "From: =?utf-8?Q?Ada_Lovelace?= <ada@example.com>",
      "To: hello@project.test",
      "Subject: =?utf-8?B?SGVsbG8=?= =?utf-8?Q?world?=",
      "Message-ID: <enc@example.com>",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "ok",
      "",
    ].join("\r\n");
    const parsed = parseMessage(raw);
    expect(parsed.subject).toBe("Helloworld");
    expect(parsed.from?.name).toBe("Ada Lovelace");
  });

  test("decodes quoted-printable utf-8 and iso-8859-1 bodies", () => {
    const utf8 = [
      "From: a@example.com",
      "To: b@example.com",
      "Subject: cafe",
      "Message-ID: <qp@example.com>",
      "Content-Type: text/plain; charset=utf-8",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "caf=C3=A9=\r\n!",
      "",
    ].join("\r\n");
    expect(parseMessage(utf8).text.startsWith("café!")).toBe(true);

    const latin = [
      "From: a@example.com",
      "To: b@example.com",
      "Subject: cafe",
      "Message-ID: <latin@example.com>",
      "Content-Type: text/plain; charset=iso-8859-1",
      "Content-Transfer-Encoding: quoted-printable",
      "",
      "caf=E9",
      "",
    ].join("\r\n");
    expect(parseMessage(latin).text.startsWith("café")).toBe(true);
  });

  test("keeps both alternatives and a base64 attachment", () => {
    const raw = [
      "From: Pat <pat@example.com>",
      "To: hello@project.test, other@project.test",
      "Cc: cc@project.test",
      "Reply-To: replies@example.com",
      "Subject: Files",
      "Message-ID: <files@example.com>",
      "In-Reply-To: <root@example.com>",
      "References: <root@example.com>",
      'Content-Type: multipart/mixed; boundary="mix"',
      "",
      "--mix",
      'Content-Type: multipart/alternative; boundary="alt"',
      "",
      "--alt",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "Plain body",
      "--alt",
      "Content-Type: text/html; charset=utf-8",
      "",
      "<p>HTML body</p>",
      "--alt--",
      "--mix",
      "Content-Type: text/plain; name=\"note.txt\"",
      "Content-Disposition: attachment; filename=\"note.txt\"",
      "Content-Transfer-Encoding: base64",
      "",
      "aGk=",
      "--mix--",
      "",
    ].join("\r\n");
    const parsed = parseMessage(raw);
    expect(parsed.text.trim()).toBe("Plain body");
    expect(parsed.html).toContain("<p>HTML body</p>");
    expect(parsed.attachments).toHaveLength(1);
    expect(parsed.attachments[0]?.filename).toBe("note.txt");
    expect(new TextDecoder().decode(parsed.attachments[0]?.bytes)).toBe("hi");
    expect(parsed.inReplyTo).toBe("root@example.com");
    expect(parsed.references).toEqual(["root@example.com"]);
    expect(parsed.replyTo?.address).toBe("replies@example.com");
    expect(parsed.cc.map((item) => item.address)).toEqual(["cc@project.test"]);
  });

  test("uses a filename* parameter", () => {
    const raw = [
      "From: a@example.com",
      "To: b@example.com",
      "Subject: named",
      "Message-ID: <named@example.com>",
      'Content-Type: multipart/mixed; boundary="b"',
      "",
      "--b",
      "Content-Type: text/plain; charset=utf-8",
      "",
      "body",
      "--b",
      "Content-Type: application/pdf",
      "Content-Disposition: attachment; filename*=utf-8''report%20q1.pdf",
      "Content-Transfer-Encoding: base64",
      "",
      "YQ==",
      "--b--",
      "",
    ].join("\r\n");
    expect(parseMessage(raw).attachments[0]?.filename).toBe("report q1.pdf");
  });
});

describe("address helpers", () => {
  test("normalizes and chooses the envelope recipient", () => {
    expect(normalizeAddress(" Hello@Project.TEST ")?.address).toBe("hello@project.test");
    expect(normalizeAddress("not-an-email")).toBeNull();
    expect(chooseRecipient("Catch@Project.test", ["other@project.test"], [])).toBe("catch@project.test");
    expect(chooseRecipient("", ["second@project.test"], ["third@project.test"])).toBe("second@project.test");
    expect(chooseRecipient("nope", [], [])).toBeNull();
  });

  test("builds a short snippet", () => {
    expect(makeSnippet("  hello   there  ")).toBe("hello there");
    expect(makeSnippet("x".repeat(200)).endsWith("...")).toBe(true);
  });
});
