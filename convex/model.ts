import type { Id } from "./_generated/dataModel";
import type { MutationCtx } from "./_generated/server";
import { normalizeAddress } from "../shared/mail/address";
import { normalizeMessageId } from "../shared/mail/threading";

export async function ensureAlias(ctx: MutationCtx, address: string): Promise<{ aliasId: Id<"aliases"> }> {
  const parsed = normalizeAddress(address);
  if (!parsed) throw new Error(`not an email address: ${address}`);
  const existing = await ctx.db
    .query("aliases")
    .withIndex("by_address", (q) => q.eq("address", parsed.address))
    .unique();
  if (existing) return { aliasId: existing._id };

  const now = Date.now();
  let domain = await ctx.db
    .query("domains")
    .withIndex("by_name", (q) => q.eq("name", parsed.domain))
    .unique();
  if (!domain) {
    const domainId = await ctx.db.insert("domains", { name: parsed.domain, createdAt: now });
    domain = await ctx.db.get(domainId);
  }
  if (!domain) throw new Error("could not store domain");
  const aliasId = await ctx.db.insert("aliases", {
    domainId: domain._id,
    address: parsed.address,
    localPart: parsed.local,
    unread: false,
    createdAt: now,
  });
  return { aliasId };
}

export async function addMessageKey(
  ctx: MutationCtx,
  key: string,
  messageDocId: Id<"messages">,
  threadId: Id<"threads">,
): Promise<void> {
  const normalized = normalizeMessageId(key);
  if (!normalized) return;
  const existing = await ctx.db
    .query("messageKeys")
    .withIndex("by_key", (q) => q.eq("key", normalized))
    .unique();
  if (existing) return;
  await ctx.db.insert("messageKeys", { key: normalized, messageDocId, threadId });
}
