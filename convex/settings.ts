import { v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalQuery, mutation, query } from "./_generated/server";
import { normalizeAddress } from "../shared/mail/address";
import { ensureAlias } from "./model";
import { requireSession } from "./session";

const provider = v.union(v.literal("resend"), v.literal("ses"));

export const read = internalQuery({
  args: {},
  handler: async (ctx) => {
    const row = await ctx.db.query("providerSettings").first();
    return {
      provider: row?.provider ?? "resend",
      sesRegion: row?.sesRegion || process.env.AWS_REGION || "us-east-1",
    };
  },
});

export const get = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const row = await ctx.db.query("providerSettings").first();
    return {
      provider: row?.provider ?? ("resend" as const),
      sesRegion: row?.sesRegion || "us-east-1",
    };
  },
});

export const setProvider = mutation({
  args: {
    sessionToken: v.string(),
    provider,
    sesRegion: v.string(),
  },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const sesRegion = args.sesRegion.trim().toLowerCase();
    if (!/^[a-z0-9-]{1,32}$/.test(sesRegion)) throw new Error("Enter a region such as us-east-1");
    const existing = await ctx.db.query("providerSettings").first();
    if (existing) {
      await ctx.db.patch(existing._id, { provider: args.provider, sesRegion, updatedAt: Date.now() });
      return;
    }
    await ctx.db.insert("providerSettings", {
      provider: args.provider,
      sesRegion,
      updatedAt: Date.now(),
    });
  },
});

export const addAlias = mutation({
  args: { sessionToken: v.string(), address: v.string() },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const parsed = normalizeAddress(args.address);
    if (!parsed) throw new Error("Enter an address like hello@example.com");
    await ensureAlias(ctx, parsed.address);
  },
});

export const removeAlias = mutation({
  args: { sessionToken: v.string(), aliasId: v.id("aliases") },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    const alias = await ctx.db.get(args.aliasId);
    if (!alias) return;
    const threads = await ctx.db
      .query("threads")
      .withIndex("by_alias_last", (q) => q.eq("aliasId", alias._id))
      .take(1);
    if (threads.length > 0) throw new Error("This alias already has mail, so it stays in the list");
    await ctx.db.delete(alias._id);
    const siblings = await ctx.db
      .query("aliases")
      .withIndex("by_domain", (q) => q.eq("domainId", alias.domainId))
      .take(1);
    if (siblings.length === 0) await ctx.db.delete(alias.domainId);
  },
});

export const providerStatus = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, args): Promise<{
    activeProvider: "resend" | "ses";
    sesRegion: string;
    resendConfigured: boolean;
    sesConfigured: boolean;
    hmacConfigured: boolean;
    passwordConfigured: boolean;
    inboundUrl: string;
  }> => {
    await ctx.runQuery(internal.auth.assertSession, { sessionToken: args.sessionToken });
    const settings = await ctx.runQuery(internal.settings.read, {});
    return {
      activeProvider: settings.provider,
      sesRegion: settings.sesRegion,
      resendConfigured: Boolean(process.env.RESEND_API_KEY),
      sesConfigured: Boolean(process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY),
      hmacConfigured: Boolean(process.env.INBOUND_HMAC_SECRET),
      passwordConfigured: Boolean(process.env.OWNER_PASSWORD),
      inboundUrl: process.env.CONVEX_SITE_URL ? `${process.env.CONVEX_SITE_URL}/inbound` : "",
    };
  },
});
