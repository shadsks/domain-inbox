import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, internalMutation, internalQuery } from "./_generated/server";
import { makeSnippet, normalizeAddress } from "../shared/mail/address";
import { MAX_BODY_CHARS } from "../shared/mail/limits";
import { generateMessageId, normalizeMessageId, normalizeSubject } from "../shared/mail/threading";
import { deliverMail, ProviderError } from "../shared/providers/index";
import { addMessageKey } from "./model";
import { requireSession } from "./session";

function requireNormalized(address: string): string {
  const parsed = normalizeAddress(address);
  if (!parsed) throw new Error(`not an email address: ${address}`);
  return parsed.address;
}

export const prepare = internalQuery({
  args: {
    sessionToken: v.string(),
    aliasId: v.id("aliases"),
    threadId: v.optional(v.id("threads")),
    replyToMessageId: v.optional(v.id("messages")),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    if (args.subject.length > 998) throw new Error("Subject is too long");
    if (args.text.length > MAX_BODY_CHARS) throw new Error("Message is too long");
    if (args.to.length < 1 || args.to.length + args.cc.length > 50) {
      throw new Error("Use between 1 and 50 recipients");
    }
    const to = args.to.map(requireNormalized);
    const cc = args.cc.map(requireNormalized).filter((address) => !to.includes(address));
    const alias = await ctx.db.get(args.aliasId);
    if (!alias) throw new Error("Unknown alias");

    let threadId = args.threadId;
    let inReplyTo: string | undefined;
    let references: string[] = [];
    if (args.replyToMessageId) {
      const source = await ctx.db.get(args.replyToMessageId);
      if (!source) throw new Error("The message you are replying to is gone");
      if (threadId && source.threadId !== threadId) throw new Error("Reply does not match the thread");
      threadId = source.threadId;
      const chain = source.references.filter((id) => id !== source.messageId);
      if (!chain.includes(source.messageId)) chain.push(source.messageId);
      inReplyTo = source.messageId;
      references = chain;
    }
    if (threadId) {
      const thread = await ctx.db.get(threadId);
      if (!thread) throw new Error("Unknown thread");
    }
    const settings = await ctx.db.query("providerSettings").first();
    const domain = alias.address.split("@")[1] || "domain-inbox.local";
    return {
      from: alias.address,
      domain,
      to,
      cc,
      subject: args.subject.trim() || "(no subject)",
      text: args.text,
      threadId: threadId ?? null,
      aliasId: alias._id,
      inReplyTo: inReplyTo ?? null,
      references,
      provider: settings?.provider ?? ("resend" as const),
      sesRegion: settings?.sesRegion || process.env.AWS_REGION || "us-east-1",
    };
  },
});

export const commitSent = internalMutation({
  args: {
    aliasId: v.id("aliases"),
    threadId: v.union(v.id("threads"), v.null()),
    messageId: v.string(),
    inReplyTo: v.union(v.string(), v.null()),
    references: v.array(v.string()),
    from: v.string(),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    subject: v.string(),
    text: v.string(),
    date: v.number(),
    sendStatus: v.union(v.literal("sent"), v.literal("failed")),
    sendError: v.optional(v.string()),
    provider: v.string(),
    providerMessageId: v.optional(v.string()),
    rfcMessageId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const snippet = makeSnippet(args.text);
    let threadId: Id<"threads"> | null = args.threadId;
    if (!threadId) {
      threadId = await ctx.db.insert("threads", {
        aliasId: args.aliasId,
        subject: args.subject,
        normalizedSubject: normalizeSubject(args.subject).toLowerCase(),
        snippet,
        searchText: `${args.subject}\n${snippet}\n${args.from}`,
        lastMessageAt: args.date,
        unread: false,
        messageCount: 1,
      });
    } else {
      const thread = await ctx.db.get(threadId);
      if (!thread) throw new Error("thread missing");
      await ctx.db.patch(threadId, {
        snippet,
        searchText: `${thread.subject}\n${snippet}\n${args.from}`,
        lastMessageAt: Math.max(thread.lastMessageAt, args.date),
        messageCount: thread.messageCount + 1,
      });
    }
    const messageDocId = await ctx.db.insert("messages", {
      threadId,
      aliasId: args.aliasId,
      direction: "out",
      messageId: normalizeMessageId(args.messageId),
      inReplyTo: args.inReplyTo ? normalizeMessageId(args.inReplyTo) : undefined,
      references: args.references.map((id) => normalizeMessageId(id)).filter(Boolean),
      fromAddress: args.from,
      to: args.to,
      cc: args.cc,
      subject: args.subject,
      date: args.date,
      textBody: args.text,
      snippet,
      unread: false,
      sendStatus: args.sendStatus,
      sendError: args.sendError,
      provider: args.provider,
      providerMessageId: args.providerMessageId,
    });
    await addMessageKey(ctx, args.messageId, messageDocId, threadId);
    if (args.rfcMessageId) await addMessageKey(ctx, args.rfcMessageId, messageDocId, threadId);
    if (args.providerMessageId) await addMessageKey(ctx, args.providerMessageId, messageDocId, threadId);
    return threadId;
  },
});

export const send = action({
  args: {
    sessionToken: v.string(),
    aliasId: v.id("aliases"),
    threadId: v.optional(v.id("threads")),
    replyToMessageId: v.optional(v.id("messages")),
    to: v.array(v.string()),
    cc: v.array(v.string()),
    subject: v.string(),
    text: v.string(),
  },
  handler: async (ctx, args): Promise<{ providerMessageId: string; threadId: Id<"threads"> }> => {
    const prepared = await ctx.runQuery(internal.send.prepare, {
      sessionToken: args.sessionToken,
      aliasId: args.aliasId,
      threadId: args.threadId,
      replyToMessageId: args.replyToMessageId,
      to: args.to,
      cc: args.cc,
      subject: args.subject,
      text: args.text,
    });
    const messageId = generateMessageId(prepared.domain);
    const date = Date.now();
    const base = {
      aliasId: prepared.aliasId,
      threadId: prepared.threadId,
      messageId,
      inReplyTo: prepared.inReplyTo,
      references: prepared.references,
      from: prepared.from,
      to: prepared.to,
      cc: prepared.cc,
      subject: prepared.subject,
      text: prepared.text,
      date,
      provider: prepared.provider,
    };
    try {
      const result = await deliverMail(prepared.provider, {
        from: prepared.from,
        to: prepared.to,
        cc: prepared.cc,
        subject: prepared.subject,
        text: prepared.text,
        messageId,
        inReplyTo: prepared.inReplyTo ?? undefined,
        references: prepared.references,
      }, {
        resendApiKey: process.env.RESEND_API_KEY,
        ses: {
          accessKeyId: process.env.AWS_ACCESS_KEY_ID ?? "",
          secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY ?? "",
          region: prepared.sesRegion,
          sessionToken: process.env.AWS_SESSION_TOKEN,
        },
      });
      const savedThreadId: Id<"threads"> = await ctx.runMutation(internal.send.commitSent, {
        ...base,
        sendStatus: "sent",
        providerMessageId: result.providerMessageId,
        rfcMessageId: result.rfcMessageId,
      });
      return { providerMessageId: result.providerMessageId, threadId: savedThreadId };
    } catch (error) {
      const message = error instanceof ProviderError || error instanceof Error ? error.message : "send failed";
      await ctx.runMutation(internal.send.commitSent, {
        ...base,
        sendStatus: "failed",
        sendError: message.slice(0, 500),
      });
      throw new ConvexError(message.slice(0, 500));
    }
  },
});
