import { v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { THREAD_LIST_LIMIT } from "../shared/mail/limits";
import { requireSession } from "./session";

export const listAliases = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const aliases = await ctx.db.query("aliases").collect();
    aliases.sort((a, b) => a.address.localeCompare(b.address));
    const rows = [];
    for (const alias of aliases) {
      const domain = await ctx.db.get(alias.domainId);
      const threads = await ctx.db
        .query("threads")
        .withIndex("by_alias_last", (q) => q.eq("aliasId", alias._id))
        .take(201);
      rows.push({
        _id: alias._id,
        address: alias.address,
        domain: domain?.name ?? "",
        localPart: alias.localPart,
        unread: alias.unread,
        threadCount: Math.min(threads.length, 200),
        threadCountCapped: threads.length > 200,
      });
    }
    return rows;
  },
});

export const listThreads = query({
  args: {
    sessionToken: v.string(),
    aliasId: v.optional(v.id("aliases")),
    search: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const threads = args.aliasId
      ? await ctx.db
          .query("threads")
          .withIndex("by_alias_last", (q) => q.eq("aliasId", args.aliasId!))
          .order("desc")
          .take(THREAD_LIST_LIMIT)
      : await ctx.db.query("threads").withIndex("by_last").order("desc").take(THREAD_LIST_LIMIT);
    const needle = args.search?.trim().toLowerCase() ?? "";
    const filtered = needle
      ? threads.filter((thread) => {
          const haystack = `${thread.subject}\n${thread.snippet}\n${thread.searchText}`.toLowerCase();
          return haystack.includes(needle);
        })
      : threads;
    const aliases = new Map<string, string>();
    const rows = [];
    for (const thread of filtered) {
      let address = aliases.get(thread.aliasId);
      if (!address) {
        const alias = await ctx.db.get(thread.aliasId);
        address = alias?.address ?? "";
        aliases.set(thread.aliasId, address);
      }
      rows.push({
        _id: thread._id,
        aliasId: thread.aliasId,
        aliasAddress: address,
        subject: thread.subject,
        snippet: thread.snippet,
        lastMessageAt: thread.lastMessageAt,
        unread: thread.unread,
        messageCount: thread.messageCount,
      });
    }
    return rows;
  },
});

export const getThread = query({
  args: { sessionToken: v.string(), threadId: v.id("threads") },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const thread = await ctx.db.get(args.threadId);
    if (!thread) return null;
    const alias = await ctx.db.get(thread.aliasId);
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    messages.sort((a, b) => a.date - b.date || a._creationTime - b._creationTime);
    const visible = messages.slice(-500);
    const rows = [];
    for (const message of visible) {
      const attachments = await ctx.db
        .query("attachments")
        .withIndex("by_message", (q) => q.eq("messageId", message._id))
        .collect();
      rows.push({
        _id: message._id,
        direction: message.direction,
        messageId: message.messageId,
        fromAddress: message.fromAddress,
        fromName: message.fromName ?? "",
        replyToAddress: message.replyToAddress ?? "",
        to: message.to,
        cc: message.cc,
        subject: message.subject,
        date: message.date,
        textBody: message.textBody,
        htmlBody: message.htmlBody ?? "",
        unread: message.unread,
        hasRaw: Boolean(message.rawStorageId),
        sendStatus: message.sendStatus ?? "",
        sendError: message.sendError ?? "",
        provider: message.provider ?? "",
        attachments: attachments.map((attachment) => ({
          _id: attachment._id,
          filename: attachment.filename,
          contentType: attachment.contentType,
          size: attachment.size,
        })),
      });
    }
    return {
      thread: {
        _id: thread._id,
        aliasId: thread.aliasId,
        aliasAddress: alias?.address ?? "",
        subject: thread.subject,
        snippet: thread.snippet,
        lastMessageAt: thread.lastMessageAt,
        unread: thread.unread,
        messageCount: thread.messageCount,
      },
      messages: rows,
    };
  },
});

export const markThreadRead = mutation({
  args: { sessionToken: v.string(), threadId: v.id("threads") },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const thread = await ctx.db.get(args.threadId);
    if (!thread) return;
    const messages = await ctx.db
      .query("messages")
      .withIndex("by_thread", (q) => q.eq("threadId", args.threadId))
      .collect();
    for (const message of messages) {
      if (message.unread) await ctx.db.patch(message._id, { unread: false });
    }
    if (thread.unread) await ctx.db.patch(thread._id, { unread: false });
    const siblings = await ctx.db
      .query("threads")
      .withIndex("by_alias_last", (q) => q.eq("aliasId", thread.aliasId))
      .take(THREAD_LIST_LIMIT);
    const stillUnread = siblings.some((item) => item._id !== thread._id && item.unread);
    await ctx.db.patch(thread.aliasId, { unread: stillUnread });
  },
});

export const attachmentUrl = query({
  args: { sessionToken: v.string(), attachmentId: v.id("attachments") },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const attachment = await ctx.db.get(args.attachmentId);
    if (!attachment) return null;
    return await ctx.storage.getUrl(attachment.storageId);
  },
});

export const rawUrl = query({
  args: { sessionToken: v.string(), messageId: v.id("messages") },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const message = await ctx.db.get(args.messageId);
    if (!message?.rawStorageId) return null;
    return await ctx.storage.getUrl(message.rawStorageId);
  },
});

export const listFailures = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const jobs = await ctx.db.query("inboundJobs").withIndex("by_received").order("desc").take(40);
    return jobs
      .filter((job) => job.status === "failed")
      .slice(0, 20)
      .map((job) => ({
        _id: job._id,
        receivedAt: job.receivedAt,
        envelopeFrom: job.envelopeFrom,
        envelopeTo: job.envelopeTo,
        error: job.error ?? "unknown error",
      }));
  },
});
