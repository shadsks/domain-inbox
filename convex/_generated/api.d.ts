/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type { ApiFromModules, FilterApi, FunctionReference } from "convex/server";
import type * as auth from "../auth.js";
import type * as inbound from "../inbound.js";
import type * as inbox from "../inbox.js";
import type * as send from "../send.js";
import type * as settings from "../settings.js";

declare const fullApi: ApiFromModules<{
  auth: typeof auth;
  inbound: typeof inbound;
  inbox: typeof inbox;
  send: typeof send;
  settings: typeof settings;
}>;

export declare const api: FilterApi<typeof fullApi, FunctionReference<any, "public">>;
export declare const internal: FilterApi<typeof fullApi, FunctionReference<any, "internal">>;
