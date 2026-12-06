import { ConvexError, v } from "convex/values";
import { internal } from "./_generated/api";
import { action, internalMutation, internalQuery, mutation, query } from "./_generated/server";
import { digestEqual, sha256Hex } from "../shared/mail/hash";
import { toHex } from "../shared/mail/bytes";
import { SESSION_TTL_MS } from "../shared/mail/limits";
import { requireSession } from "./session";

export const sessionValid = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    try {
      await requireSession(ctx, args.sessionToken);
      return true;
    } catch {
      return false;
    }
  },
});

export const assertSession = internalQuery({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireSession(ctx, args.sessionToken);
    return true;
  },
});

export const insertSession = internalMutation({
  args: { tokenHash: v.string(), expiresAt: v.number() },
  handler: async (ctx, args) => {
    const existing = await ctx.db.query("sessions").collect();
    const now = Date.now();
    for (const session of existing) {
      if (session.expiresAt < now) await ctx.db.delete(session._id);
    }
    await ctx.db.insert("sessions", {
      tokenHash: args.tokenHash,
      createdAt: now,
      expiresAt: args.expiresAt,
    });
  },
});

export const logout = mutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const tokenHash = await sha256Hex(new TextEncoder().encode(args.sessionToken));
    const session = await ctx.db
      .query("sessions")
      .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
      .unique();
    if (session) await ctx.db.delete(session._id);
  },
});

export const login = action({
  args: { password: v.string() },
  handler: async (ctx, args): Promise<{ token: string; expiresAt: number }> => {
    const expected = process.env.OWNER_PASSWORD;
    if (!expected) {
      throw new ConvexError("OWNER_PASSWORD is not set on the Convex deployment");
    }
    if (args.password.length === 0 || args.password.length > 1024) {
      throw new ConvexError("Wrong password");
    }
    const matches = await digestEqual(args.password, expected);
    if (!matches) throw new ConvexError("Wrong password");

    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    const token = toHex(bytes.buffer);
    const tokenHash = await sha256Hex(new TextEncoder().encode(token));
    const expiresAt = Date.now() + SESSION_TTL_MS;
    await ctx.runMutation(internal.auth.insertSession, { tokenHash, expiresAt });
    return { token, expiresAt };
  },
});
