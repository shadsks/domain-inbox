export type Threadable = {
  messageId: string;
  inReplyTo?: string;
  references: string[];
};

export function normalizeMessageId(raw: string): string {
  return raw.trim().replace(/^<|>$/g, "").trim();
}

export function formatMessageId(id: string): string {
  const bare = normalizeMessageId(id);
  return `<${bare}>`;
}

export function messageIdsFromHeader(value: string | undefined): string[] {
  if (!value) return [];
  const bracketed = [...value.matchAll(/<([^<>\s]+)>/g)].map((match) => match[1].trim());
  if (bracketed.length > 0) return bracketed.filter(Boolean);
  const bare = value.trim();
  if (bare && !/\s/.test(bare)) return [bare];
  return [];
}

/** Parent ids to try, most specific first: In-Reply-To, then References from the end. */
export function parentCandidates(message: Threadable): string[] {
  const out: string[] = [];
  const push = (id: string | undefined) => {
    if (!id) return;
    const normalized = normalizeMessageId(id);
    if (!normalized || normalized === message.messageId || out.includes(normalized)) return;
    out.push(normalized);
  };
  push(message.inReplyTo);
  for (let i = message.references.length - 1; i >= 0; i--) push(message.references[i]);
  return out;
}

/**
 * Batch threading for a set of messages that are all visible at once.
 * The root is the ancestor reached by In-Reply-To, else the last References id.
 * The live inbox links one message at a time and does not merge threads when a
 * reply is stored before the message it references.
 */
export function assignThreadRoots(messages: Threadable[]): Map<string, string> {
  const byId = new Map<string, Threadable>();
  for (const message of messages) byId.set(message.messageId, message);
  const assigned = new Map<string, string>();

  const rootOf = (id: string, stack: string[]): string => {
    const cached = assigned.get(id);
    if (cached) return cached;
    const cycleAt = stack.indexOf(id);
    if (cycleAt !== -1) {
      const cycle = stack.slice(cycleAt).sort();
      return cycle[0] ?? id;
    }
    const message = byId.get(id);
    const parent = message ? parentCandidates(message)[0] : undefined;
    if (!parent) {
      assigned.set(id, id);
      return id;
    }
    const root = rootOf(parent, [...stack, id]);
    assigned.set(id, root);
    return root;
  };

  for (const message of messages) assigned.set(message.messageId, rootOf(message.messageId, []));
  return assigned;
}

export function normalizeSubject(subject: string): string {
  return subject.replace(/^(\s*(re|fw|fwd)\s*:\s*)+/i, "").trim();
}

export function replySubject(subject: string): string {
  const base = normalizeSubject(subject);
  return `Re: ${base || "(no subject)"}`;
}

export function replyAnchor(source: Threadable): { inReplyTo: string; references: string[] } {
  const references: string[] = [];
  for (const id of source.references) {
    const normalized = normalizeMessageId(id);
    if (normalized && normalized !== source.messageId && !references.includes(normalized)) {
      references.push(normalized);
    }
  }
  if (!references.includes(source.messageId)) references.push(source.messageId);
  return { inReplyTo: source.messageId, references };
}

export function uniqueAddresses(values: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    const key = value.trim().toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value.trim());
  }
  return out;
}

/**
 * Fills a reply. Reply-all keeps the sender (or Reply-To) in To and moves
 * everyone else, except our own aliases, to Cc.
 */
export function replyRecipients(input: {
  fromAddress: string;
  replyToAddress?: string;
  to: string[];
  cc: string[];
  ourAddresses: string[];
  replyAll: boolean;
}): { to: string[]; cc: string[] } {
  const primary = (input.replyToAddress || input.fromAddress).trim();
  if (!input.replyAll) return { to: primary ? [primary] : [], cc: [] };
  const ours = new Set(input.ourAddresses.map((address) => address.toLowerCase()));
  const primaryKey = primary.toLowerCase();
  const cc = uniqueAddresses([...input.to, ...input.cc, input.fromAddress]).filter((address) => {
    const key = address.toLowerCase();
    return key !== primaryKey && !ours.has(key);
  });
  return { to: primary ? [primary] : [], cc };
}

/** Space-separated bracketed ids, keeping the newest ids when the header would be too long. */
export function referenceHeader(ids: string[], max = 900): string {
  const formatted = ids.map((id) => formatMessageId(id));
  const kept: string[] = [];
  let length = 0;
  for (let i = formatted.length - 1; i >= 0; i--) {
    const next = formatted[i];
    const extra = next.length + (kept.length > 0 ? 1 : 0);
    if (length + extra > max) break;
    kept.unshift(next);
    length += extra;
  }
  return kept.join(" ");
}

export function generateMessageId(domain: string): string {
  const host = domain.replace(/[^a-z0-9.-]/gi, "") || "domain-inbox.local";
  return `${crypto.randomUUID()}@${host}`;
}

export function generatedFallbackId(rawSha256: string): string {
  return `generated.${rawSha256.slice(0, 40)}@domain-inbox.local`;
}
