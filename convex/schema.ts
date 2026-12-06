import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  sessions: defineTable({
    tokenHash: v.string(),
    createdAt: v.number(),
    expiresAt: v.number(),
  }).index("by_tokenHash", ["tokenHash"]),

  domains: defineTable({
    name: v.string(),
    createdAt: v.number(),
  }).index("by_name", ["name"]),

  aliases: defineTable({
    domainId: v.id("domains"),
    address: v.string(),
    localPart: v.string(),
    unread: v.boolean(),
    createdAt: v.number(),
  })
    .index("by_address", ["address"])
    .index("by_domain", ["domainId"]),

  threads: defineTable({
    aliasId: v.id("aliases"),
    subject: v.string(),
    normalizedSubject: v.string(),
    snippet: v.string(),
    searchText: v.string(),
    lastMessageAt: v.number(),
    unread: v.boolean(),
    messageCount: v.number(),
  })
    .index("by_last", ["lastMessageAt"])
    .index("by_alias_last", ["aliasId", "lastMessageAt"]),

  messages: defineTable({
    threadId: v.id("threads"),
    aliasId: v.id("aliases"),
    direction: v.union(v.literal("in"), v.literal("out")),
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
    unread: v.boolean(),
    rawStorageId: v.optional(v.id("_storage")),
    envelopeFrom: v.optional(v.string()),
    envelopeTo: v.optional(v.string()),
    sendStatus: v.optional(v.union(v.literal("sent"), v.literal("failed"))),
    sendError: v.optional(v.string()),
    provider: v.optional(v.string()),
    providerMessageId: v.optional(v.string()),
  })
    .index("by_thread", ["threadId"])
    .index("by_messageId", ["messageId"]),

  messageKeys: defineTable({
    key: v.string(),
    messageDocId: v.id("messages"),
    threadId: v.id("threads"),
  }).index("by_key", ["key"]),

  attachments: defineTable({
    messageId: v.id("messages"),
    filename: v.string(),
    contentType: v.string(),
    size: v.number(),
    storageId: v.id("_storage"),
  }).index("by_message", ["messageId"]),

  inboundJobs: defineTable({
    rawSha256: v.string(),
    rawStorageId: v.id("_storage"),
    envelopeFrom: v.string(),
    envelopeTo: v.string(),
    status: v.union(v.literal("pending"), v.literal("done"), v.literal("failed")),
    error: v.optional(v.string()),
    receivedAt: v.number(),
  })
    .index("by_hash", ["rawSha256"])
    .index("by_received", ["receivedAt"]),

  providerSettings: defineTable({
    provider: v.union(v.literal("resend"), v.literal("ses")),
    sesRegion: v.string(),
    updatedAt: v.number(),
  }),
});
