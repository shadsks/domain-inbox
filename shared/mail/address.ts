export type MailAddress = {
  name?: string;
  address: string;
};

export type NormalizedAddress = {
  local: string;
  domain: string;
  address: string;
};

/** Lowercases the local part and the domain. Documented identity rule for v0.1. */
export function normalizeAddress(raw: string): NormalizedAddress | null {
  const trimmed = raw.trim().replace(/^<|>$/g, "").trim();
  const at = trimmed.lastIndexOf("@");
  if (at <= 0 || at === trimmed.length - 1) return null;
  const local = trimmed.slice(0, at).trim().toLowerCase();
  const domain = trimmed
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, "");
  if (!local || !domain) return null;
  if (/[\s,<>]/.test(local) || /[\s,<>]/.test(domain)) return null;
  if (!domain.includes(".")) return null;
  return { local, domain, address: `${local}@${domain}` };
}

export function splitAddressList(input: string): string[] {
  const out: string[] = [];
  let current = "";
  let inQuotes = false;
  let angles = 0;
  for (const char of input) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes && char === "<") angles++;
    else if (!inQuotes && char === ">" && angles > 0) angles--;
    if (char === "," && !inQuotes && angles === 0) {
      if (current.trim()) out.push(current.trim());
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

export function parseAddress(raw: string): MailAddress | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const angle = trimmed.match(/^(.*)<([^<>]+)>\s*$/);
  if (angle) {
    let name = angle[1].trim();
    if (name.startsWith('"') && name.endsWith('"') && name.length >= 2) {
      name = name.slice(1, -1).replace(/\\"/g, '"').trim();
    }
    const address = angle[2].trim();
    if (!address.includes("@")) return null;
    return name ? { name, address } : { address };
  }
  if (trimmed.includes("@") && !/\s/.test(trimmed)) return { address: trimmed };
  return null;
}

export function parseAddressList(input: string): MailAddress[] {
  const out: MailAddress[] = [];
  for (const part of splitAddressList(input)) {
    const parsed = parseAddress(part);
    if (parsed) out.push(parsed);
  }
  return out;
}

export function chooseRecipient(envelopeTo: string, to: string[], cc: string[]): string | null {
  const fromEnvelope = normalizeAddress(envelopeTo);
  if (fromEnvelope) return fromEnvelope.address;
  for (const candidate of [...to, ...cc]) {
    const parsed = normalizeAddress(candidate);
    if (parsed) return parsed.address;
  }
  return null;
}

export function safeFilename(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "attachment.bin";
  const cleaned = base.replace(/[^\w.\- ()[\]]+/g, "_").slice(0, 120);
  return cleaned || "attachment.bin";
}

export function makeSnippet(text: string): string {
  const collapsed = text.replace(/\s+/g, " ").trim();
  if (collapsed.length <= 160) return collapsed;
  return `${collapsed.slice(0, 157)}...`;
}

export function truncateBody(text: string, max: number): { text: string; truncated: boolean } {
  if (text.length <= max) return { text, truncated: false };
  return { text: `${text.slice(0, max)}\n\n[truncated]`, truncated: true };
}
