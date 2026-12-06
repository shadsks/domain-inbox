import { describe, expect, test } from "vitest";
import {
  assignThreadRoots,
  formatMessageId,
  normalizeSubject,
  parentCandidates,
  referenceHeader,
  replyAnchor,
  replyRecipients,
  replySubject,
} from "./threading";

describe("threading", () => {
  test("links a reply chain and leaves an unrelated message alone", () => {
    const messages = [
      { messageId: "a@x", references: [] },
      { messageId: "b@x", inReplyTo: "a@x", references: ["a@x"] },
      { messageId: "c@x", inReplyTo: "b@x", references: ["a@x", "b@x"] },
      { messageId: "d@x", references: ["missing@x"] },
    ];
    const roots = assignThreadRoots(messages);
    expect(roots.get("a@x")).toBe("a@x");
    expect(roots.get("b@x")).toBe("a@x");
    expect(roots.get("c@x")).toBe("a@x");
    expect(roots.get("d@x")).toBe("missing@x");
  });

  test("prefers In-Reply-To, then the newest reference, and ignores self", () => {
    expect(
      parentCandidates({
        messageId: "self@x",
        inReplyTo: "self@x",
        references: ["older@x", "newer@x", "self@x"],
      }),
    ).toEqual(["newer@x", "older@x"]);
  });

  test("uses References when In-Reply-To is absent", () => {
    const roots = assignThreadRoots([
      { messageId: "a@x", references: [] },
      { messageId: "b@x", references: ["a@x"] },
    ]);
    expect(roots.get("b@x")).toBe("a@x");
  });

  test("stops on a reference cycle", () => {
    const roots = assignThreadRoots([
      { messageId: "a@x", inReplyTo: "b@x", references: [] },
      { messageId: "b@x", inReplyTo: "a@x", references: [] },
    ]);
    expect(roots.get("a@x")).toBe(roots.get("b@x"));
  });

  test("builds reply subjects and reference chains", () => {
    expect(normalizeSubject("  Re: re: Fwd: Hello ")).toBe("Hello");
    expect(replySubject("Re: Hello")).toBe("Re: Hello");
    expect(replySubject("")).toBe("Re: (no subject)");
    expect(replyAnchor({ messageId: "b@x", references: ["a@x", "b@x"] })).toEqual({
      inReplyTo: "b@x",
      references: ["a@x", "b@x"],
    });
    expect(formatMessageId("abc@x")).toBe("<abc@x>");
    expect(formatMessageId("<abc@x>")).toBe("<abc@x>");
    const long = Array.from({ length: 40 }, (_, index) => `id-${index}@example.com`);
    expect(referenceHeader(long).length).toBeLessThanOrEqual(900);
    expect(referenceHeader(long)).toContain("id-39@example.com");
  });

  test("reply-all keeps our aliases out of the recipient lists", () => {
    expect(
      replyRecipients({
        fromAddress: "pat@example.com",
        replyToAddress: "replies@example.com",
        to: ["hello@project.test", "pat@example.com"],
        cc: ["side@example.com"],
        ourAddresses: ["hello@project.test"],
        replyAll: false,
      }),
    ).toEqual({ to: ["replies@example.com"], cc: [] });

    expect(
      replyRecipients({
        fromAddress: "pat@example.com",
        to: ["hello@project.test"],
        cc: ["side@example.com", "hello@project.test"],
        ourAddresses: ["hello@project.test"],
        replyAll: true,
      }),
    ).toEqual({ to: ["pat@example.com"], cc: ["side@example.com"] });
  });
});
