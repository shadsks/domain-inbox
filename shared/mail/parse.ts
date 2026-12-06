import { bytesToLatin1, latin1ToBytes } from "./bytes";
import { MAX_RAW_BYTES } from "./limits";
import type { MailAddress } from "./address";
import { parseAddressList } from "./address";
import { messageIdsFromHeader } from "./threading";

export type ParsedAttachment = {
  filename: string;
  contentType: string;
  contentId?: string;
  bytes: Uint8Array;
};

export type ParsedMessage = {
  messageId?: string;
  inReplyTo?: string;
  references: string[];
  from?: MailAddress;
  replyTo?: MailAddress;
  to: MailAddress[];
  cc: MailAddress[];
  subject: string;
  date?: number;
  text: string;
  html?: string;
  attachments: ParsedAttachment[];
};

const MAX_DEPTH = 8;
const MAX_PARTS = 40;

export function parseMessage(input: Uint8Array | string): ParsedMessage {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  if (bytes.byteLength > MAX_RAW_BYTES) {
    throw new Error(`message exceeds ${MAX_RAW_BYTES} bytes`);
  }
  const collected: ParsedMessage = {
    references: [],
    to: [],
    cc: [],
    subject: "(no subject)",
    text: "",
    attachments: [],
  };
  walk(bytesToLatin1(bytes), 0, { count: 0 }, true, collected);
  if (!collected.text && collected.html) collected.text = htmlToText(collected.html);
  return collected;
}

function walk(
  latin1: string,
  depth: number,
  counter: { count: number },
  top: boolean,
  into: ParsedMessage,
): void {
  if (depth > MAX_DEPTH) throw new Error("MIME nesting limit exceeded");
  counter.count += 1;
  if (counter.count > MAX_PARTS) throw new Error("MIME part limit exceeded");

  const { head, body } = splitHeadBody(latin1);
  const headers = parseHeaderBlock(head);
  if (top) applyTopHeaders(headers, into);

  const contentType = parseContentType(headerFirst(headers, "content-type") ?? "text/plain");
  const disposition = parseContentType(headerFirst(headers, "content-disposition") ?? "");
  const encoding = (headerFirst(headers, "content-transfer-encoding") ?? "7bit").toLowerCase();

  if (contentType.type.startsWith("multipart/")) {
    const boundary = contentType.params.boundary;
    if (!boundary) return;
    for (const part of splitMultipart(body, boundary)) {
      walk(part, depth + 1, counter, false, into);
    }
    return;
  }

  const filename = filenameFrom(disposition.params, contentType.params);
  const isAttachment =
    disposition.type === "attachment" ||
    (filename !== undefined && contentType.type !== "text/plain" && contentType.type !== "text/html");
  const decoded = decodeTransfer(body, encoding);

  if (isAttachment || (contentType.type !== "text/plain" && contentType.type !== "text/html")) {
    if (contentType.type === "text/plain" && !isAttachment) {
      if (!into.text) into.text = decodeCharset(decoded, contentType.params.charset);
      return;
    }
    if (contentType.type === "text/html" && !isAttachment) {
      if (!into.html) into.html = decodeCharset(decoded, contentType.params.charset);
      return;
    }
    into.attachments.push({
      filename: filename || "attachment.bin",
      contentType: contentType.type || "application/octet-stream",
      contentId: contentId(headerFirst(headers, "content-id")),
      bytes: decoded,
    });
    return;
  }

  const text = decodeCharset(decoded, contentType.params.charset);
  if (contentType.type === "text/html") {
    if (!into.html) into.html = text;
    return;
  }
  if (!into.text) into.text = text;
}

function applyTopHeaders(headers: Map<string, string>, into: ParsedMessage): void {
  const subject = decodeEncodedWords(headerFirst(headers, "subject") ?? "").trim();
  into.subject = subject || "(no subject)";
  const from = parseAddressList(decodeEncodedWords(headerFirst(headers, "from") ?? ""));
  into.from = from[0];
  const replyTo = parseAddressList(decodeEncodedWords(headerFirst(headers, "reply-to") ?? ""));
  into.replyTo = replyTo[0];
  into.to = parseAddressList(decodeEncodedWords(headerFirst(headers, "to") ?? ""));
  into.cc = parseAddressList(decodeEncodedWords(headerFirst(headers, "cc") ?? ""));
  const ids = messageIdsFromHeader(headerFirst(headers, "message-id"));
  into.messageId = ids[0];
  const inReply = messageIdsFromHeader(headerFirst(headers, "in-reply-to"));
  into.inReplyTo = inReply[0];
  into.references = messageIdsFromHeader(headerFirst(headers, "references"));
  into.date = parseDate(headerFirst(headers, "date"));
}

function splitHeadBody(value: string): { head: string; body: string } {
  const crlf = value.indexOf("\r\n\r\n");
  const lf = value.indexOf("\n\n");
  if (crlf === -1 && lf === -1) return { head: value, body: "" };
  if (crlf === -1) return { head: value.slice(0, lf), body: value.slice(lf + 2) };
  if (lf === -1) return { head: value.slice(0, crlf), body: value.slice(crlf + 4) };
  if (crlf <= lf) return { head: value.slice(0, crlf), body: value.slice(crlf + 4) };
  return { head: value.slice(0, lf), body: value.slice(lf + 2) };
}

function parseHeaderBlock(block: string): Map<string, string> {
  const unfolded = block.replace(/\r?\n[ \t]+/g, " ");
  const map = new Map<string, string[]>();
  for (const line of unfolded.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    const value = line.slice(colon + 1).trim();
    const existing = map.get(name);
    if (existing) existing.push(value);
    else map.set(name, [value]);
  }
  const joined = new Map<string, string>();
  for (const [name, values] of map) {
    joined.set(name, name === "references" ? values.join(" ") : values.join(", "));
  }
  return joined;
}

function headerFirst(headers: Map<string, string>, name: string): string | undefined {
  return headers.get(name);
}

type ContentType = { type: string; params: Record<string, string> };

function parseContentType(value: string): ContentType {
  const parts = splitParams(value);
  const type = (parts[0] ?? "").trim().toLowerCase();
  const params: Record<string, string> = {};
  for (const part of parts.slice(1)) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim().toLowerCase();
    let param = part.slice(eq + 1).trim();
    if (param.startsWith('"') && param.endsWith('"') && param.length >= 2) param = param.slice(1, -1);
    params[key] = param;
  }
  return { type, params };
}

function splitParams(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let inQuotes = false;
  for (const char of value) {
    if (char === '"') inQuotes = !inQuotes;
    if (char === ";" && !inQuotes) {
      parts.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

function splitMultipart(body: string, boundary: string): string[] {
  const delimiter = `--${boundary}`;
  const parts: string[] = [];
  let start = indexOfDelimiter(body, delimiter, 0);
  if (start === -1) return [];
  let pos = start + delimiter.length;
  if (body.startsWith("--", pos)) return [];
  pos = skipEol(body, pos);
  while (pos < body.length) {
    const next = indexOfDelimiter(body, delimiter, pos);
    if (next === -1) break;
    let part = body.slice(pos, next);
    part = part.replace(/\r?\n$/, "");
    if (part.trim()) parts.push(part);
    pos = next + delimiter.length;
    if (body.startsWith("--", pos)) break;
    pos = skipEol(body, pos);
  }
  return parts;
}

function indexOfDelimiter(body: string, delimiter: string, from: number): number {
  let index = from;
  while (index < body.length) {
    const found = body.indexOf(delimiter, index);
    if (found === -1) return -1;
    if (found === 0 || body[found - 1] === "\n") return found;
    index = found + 1;
  }
  return -1;
}

function skipEol(value: string, pos: number): number {
  if (value.startsWith("\r\n", pos)) return pos + 2;
  if (value.startsWith("\n", pos)) return pos + 1;
  return pos;
}

function filenameFrom(
  disposition: Record<string, string>,
  contentType: Record<string, string>,
): string | undefined {
  const extended = disposition["filename*"] || contentType["name*"];
  if (extended) {
    const decoded = decodeRfc5987(extended);
    if (decoded) return decoded;
  }
  return disposition.filename || contentType.name;
}

function decodeRfc5987(value: string): string | undefined {
  const match = value.match(/^([^']*)''(.+)$/);
  if (!match) return undefined;
  try {
    return decodeURIComponent(match[2]);
  } catch {
    return match[2];
  }
}

function contentId(value: string | undefined): string | undefined {
  if (!value) return undefined;
  return value.trim().replace(/^<|>$/g, "") || undefined;
}

function decodeTransfer(body: string, encoding: string): Uint8Array {
  if (encoding === "base64") {
    try {
      return decodeBase64(body);
    } catch {
      return latin1ToBytes(body);
    }
  }
  if (encoding === "quoted-printable") return decodeQuotedPrintable(body);
  return latin1ToBytes(body);
}

function decodeBase64(input: string): Uint8Array {
  const clean = input.replace(/[^A-Za-z0-9+/=]/g, "");
  if (!clean) return new Uint8Array();
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

function decodeQuotedPrintable(input: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    if (char === "=") {
      if (input[i + 1] === "\r" && input[i + 2] === "\n") {
        i += 2;
        continue;
      }
      if (input[i + 1] === "\n") {
        i += 1;
        continue;
      }
      const hex = input.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(input.charCodeAt(i) & 0xff);
  }
  return Uint8Array.from(bytes);
}

function decodeCharset(bytes: Uint8Array, charset: string | undefined): string {
  const name = (charset || "utf-8").toLowerCase().replace(/['"]/g, "");
  const label =
    name === "us-ascii" || name === "ascii" || name === "utf8"
      ? "utf-8"
      : name === "latin1" || name === "iso-8859-1"
        ? "iso-8859-1"
        : name === "cp1252"
          ? "windows-1252"
          : name;
  try {
    return new TextDecoder(label, { fatal: false }).decode(bytes).replace(/\u0000/g, "");
  } catch {
    return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  }
}

function decodeEncodedWords(input: string): string {
  // Whitespace between adjacent encoded-words is removed (RFC 2047). The optional
  // group consumes that separator only when another encoded-word follows.
  return input.replace(
    /=\?([^?]+)\?([BbQq])\?([^?]*)\?=(?:[ \t]+(?==\?))?/g,
    (_match, charset: string, encoding: string, data: string) => decodeOneWord(charset, encoding, data),
  );
}

function decodeOneWord(charset: string, encoding: string, data: string): string {
  if (encoding.toLowerCase() === "q") return decodeCharset(decodeQ(data), charset);
  return decodeCharset(decodeBase64(data), charset);
}

function decodeQ(data: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < data.length; i++) {
    const char = data[i];
    if (char === "_") {
      bytes.push(0x20);
      continue;
    }
    if (char === "=") {
      const hex = data.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(char.charCodeAt(0) & 0xff);
  }
  return Uint8Array.from(bytes);
}

function parseDate(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) return undefined;
  return ms;
}

function htmlToText(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .trim();
}
