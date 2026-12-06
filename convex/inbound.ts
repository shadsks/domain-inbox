import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery } from "./_generated/server";
import { chooseRecipient, makeSnippet, safeFilename, truncateBody } from "../shared/mail/address";
import { MAX_ATTACHMENT_BYTES, MAX_BODY_CHARS } from "../shared/mail/limits";
import { parseMessage } from "../shared/mail/parse";
import { sanitizeHtml } from "../shared/mail/sanitize";
import { generatedFallbackId, normalizeMessageId, normalizeSubject, parentCandidates } from "../shared/mail/threading";
import { addMessageKey, ensureAlias } from "./model";

export const getJob = internalQuery({
  args: { jobId: v.id("inboundJobs") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.jobId);
  },
});

export const reserve = internalMutation({
  args: {
    rawSha256: v.string(),
    rawStorageId: v.id("_storage"),
    envelopeFrom: v.string(),
    envelopeTo: v.string(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("inboundJobs")
      .withIndex("by_hash", (q) => q.eq("rawSha256", args.rawSha256))
      .unique();
    if (existing) return { duplicate: true, jobId: existing._id };
    const jobId = await ctx.db.insert("inboundJobs", {
      rawSha256: args.rawSha256,
      rawStorageId: args.rawStorageId,
      envelopeFrom: args.envelopeFrom,
      envelopeTo: args.envelopeTo,
      status: "pending",
      receivedAt: Date.now(),
    });
    return { duplicate: false, jobId };
  },
});

export const fail = internalMutation({
  args: { jobId: v.id("inboundJobs"), error: v.string() },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.status !== "pending") return;
    await ctx.db.patch(args.jobId, { status: "failed", error: args.error });
  },
});

const attachmentArg = v.object({
  storageId: v.id("_storage"),
  filename: v.string(),
  contentType: v.string(),
  size: v.number(),
});

export const commit = internalMutation({
  args: {
    jobId: v.id("inboundJobs"),
    messageId: v.string(),
    inReplyTo: v.optional(v.string()),
    references: v.array(v.string()),
    fromAddress: v.string(),
    fromName: v.optional(v.string()),
    replyToAddress: v.optional(v.string()),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    subject: v.string(),
    date: v.number(),
    textBody: v.string(),
    htmlBody: v.optional(v.string()),
    snippet: v.string(),
    attachments: v.array(attachmentArg),
  },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.status !== "pending") return;

    const recipient = chooseRecipient(job.envelopeTo, args.to, args.cc);
    if (!recipient) throw new Error("no recipient address on the envelope or headers");
    const { aliasId } = await ensureAlias(ctx, recipient);
    const alias = await ctx.db.get(aliasId);
    if (!alias) throw new Error("alias missing after insert");

    const messageId = normalizeMessageId(args.messageId);
    const inReplyTo = args.inReplyTo ? normalizeMessageId(args.inReplyTo) : undefined;
    const references = args.references.map((id) => normalizeMessageId(id)).filter(Boolean);

    const duplicate = await ctx.db
      .query("messageKeys")
      .withIndex("by_key", (q) => q.eq("key", messageId))
      .unique();
    if (duplicate) {
      await ctx.db.patch(job._id, { status: "done" });
      return;
    }

    let threadId: Id<"threads"> | undefined;
    for (const candidate of parentCandidates({ messageId, inReplyTo, references })) {
      const hit = await ctx.db
        .query("messageKeys")
        .withIndex("by_key", (q) => q.eq("key", candidate))
        .unique();
      if (hit) {
        threadId = hit.threadId;
        break;
      }
    }

    if (!threadId) {
      threadId = await ctx.db.insert("threads", {
        aliasId,
        subject: args.subject,
        normalizedSubject: normalizeSubject(args.subject).toLowerCase(),
        snippet: args.snippet,
        searchText: `${args.subject}\n${args.snippet}\n${alias.address}`,
        lastMessageAt: args.date,
        unread: true,
        messageCount: 1,
      });
    } else {
      const thread = await ctx.db.get(threadId);
      if (!thread) throw new Error("thread missing");
      await ctx.db.patch(threadId, {
        snippet: args.snippet,
        searchText: `${thread.subject}\n${args.snippet}\n${alias.address}`,
        lastMessageAt: Math.max(thread.lastMessageAt, args.date),
        unread: true,
        messageCount: thread.messageCount + 1,
      });
    }

    const messageDocId = await ctx.db.insert("messages", {
      threadId,
      aliasId,
      direction: "in",
      messageId,
      inReplyTo,
      references,
      fromAddress: args.fromAddress,
      fromName: args.fromName,
      replyToAddress: args.replyToAddress,
      to: args.to,
      cc: args.cc,
      subject: args.subject,
      date: args.date,
      textBody: args.textBody,
      htmlBody: args.htmlBody,
      snippet: args.snippet,
      unread: true,
      rawStorageId: job.rawStorageId,
      envelopeFrom: job.envelopeFrom,
      envelopeTo: job.envelopeTo,
    });
    await addMessageKey(ctx, messageId, messageDocId, threadId);
    for (const attachment of args.attachments) {
      await ctx.db.insert("attachments", {
        messageId: messageDocId,
        filename: attachment.filename,
        contentType: attachment.contentType,
        size: attachment.size,
        storageId: attachment.storageId,
      });
    }
    await ctx.db.patch(aliasId, { unread: true });
    await ctx.db.patch(job._id, { status: "done" });
  },
});

export const processInbound = internalAction({
  args: { jobId: v.id("inboundJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.runQuery(internal.inbound.getJob, { jobId: args.jobId });
    if (!job || job.status !== "pending") return;
    try {
      const blob = await ctx.storage.get(job.rawStorageId);
      if (!blob) throw new Error("raw message missing from file storage");
      const raw = new Uint8Array(await blob.arrayBuffer());
      const parsed = parseMessage(raw);
      const textCut = truncateBody(parsed.text, MAX_BODY_CHARS);
      const htmlCut = parsed.html ? truncateBody(sanitizeHtml(parsed.html), MAX_BODY_CHARS) : undefined;
      const attachments: Array<{
        storageId: Awaited<ReturnType<typeof ctx.storage.store>>;
        filename: string;
        contentType: string;
        size: number;
      }> = [];
      const omitted: string[] = [];
      for (const attachment of parsed.attachments) {
        const filename = safeFilename(attachment.filename);
        if (attachment.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
          omitted.push(`${filename} (${attachment.bytes.byteLength} bytes)`);
          continue;
        }
        const copy = new Uint8Array(attachment.bytes);
        const storageId = await ctx.storage.store(
          new Blob([copy], { type: attachment.contentType || "application/octet-stream" }),
        );
        attachments.push({
          storageId,
          filename,
          contentType: attachment.contentType || "application/octet-stream",
          size: attachment.bytes.byteLength,
        });
      }
      let textBody = textCut.text;
      if (omitted.length > 0) textBody += `\n\n[omitted large attachments: ${omitted.join(", ")}]`;
      await ctx.runMutation(internal.inbound.commit, {
        jobId: args.jobId,
        messageId: parsed.messageId ?? generatedFallbackId(job.rawSha256),
        inReplyTo: parsed.inReplyTo,
        references: parsed.references,
        fromAddress: parsed.from?.address ?? "",
        fromName: parsed.from?.name,
        replyToAddress: parsed.replyTo?.address,
        to: parsed.to.map((item) => item.address),
        cc: parsed.cc.map((item) => item.address),
        subject: parsed.subject,
        date: parsed.date ?? job.receivedAt,
        textBody,
        htmlBody: htmlCut?.text,
        snippet: makeSnippet(textBody),
        attachments,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : "parse failed";
      await ctx.runMutation(internal.inbound.fail, {
        jobId: args.jobId,
        error: message.slice(0, 500),
      });
    }
  },
});
