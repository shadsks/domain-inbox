import type { MutationCtx, QueryCtx } from "./_generated/server";
import { sha256Hex } from "../shared/mail/hash";

export async function requireSession(ctx: QueryCtx | MutationCtx, token: string) {
  if (!token || token.length > 256) throw new Error("Not signed in");
  const tokenHash = await sha256Hex(new TextEncoder().encode(token));
  const session = await ctx.db
    .query("sessions")
    .withIndex("by_tokenHash", (q) => q.eq("tokenHash", tokenHash))
    .unique();
  if (!session || session.expiresAt < Date.now()) throw new Error("Session expired");
  return session;
}
