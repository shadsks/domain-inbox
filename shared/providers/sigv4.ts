import { sha256Hex } from "../mail/hash";

export type AwsSignInput = {
  method: string;
  url: URL;
  region: string;
  service: string;
  headers?: Record<string, string>;
  body: string;
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
  now?: Date;
};

export type AwsSignedRequest = {
  headers: Record<string, string>;
  canonicalRequest: string;
  stringToSign: string;
  signature: string;
};

async function hmacRaw(key: BufferSource, message: string): Promise<Uint8Array<ArrayBuffer>> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    key,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signed = await crypto.subtle.sign("HMAC", cryptoKey, new TextEncoder().encode(message));
  return new Uint8Array(signed);
}

function amzTimestamp(now: Date): { amzDate: string; dateStamp: string } {
  const iso = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  return { amzDate: iso, dateStamp: iso.slice(0, 8) };
}

function encodeRfc3986(value: string): string {
  return encodeURIComponent(value).replace(/[!'()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
}

function canonicalQuery(url: URL): string {
  const pairs: Array<[string, string]> = [];
  url.searchParams.forEach((value, key) => {
    pairs.push([key, value]);
  });
  pairs.sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : a[1] > b[1] ? 1 : 0) : a[0] < b[0] ? -1 : 1));
  return pairs.map(([key, value]) => `${encodeRfc3986(key)}=${encodeRfc3986(value)}`).join("&");
}

function canonicalUri(url: URL): string {
  const path = url.pathname || "/";
  return path
    .split("/")
    .map((segment) => encodeRfc3986(segment).replace(/%2F/gi, "/"))
    .join("/");
}

/**
 * AWS Signature Version 4 for a single request.
 * `headers` are extra headers to sign (content-type, for example). Host and
 * x-amz-date are added here. The returned headers are ready to send.
 */
export async function signAwsRequest(input: AwsSignInput): Promise<AwsSignedRequest> {
  const { amzDate, dateStamp } = amzTimestamp(input.now ?? new Date());
  const payloadHash = await sha256Hex(new TextEncoder().encode(input.body));
  const headerMap = new Map<string, string>();
  for (const [name, value] of Object.entries(input.headers ?? {})) {
    headerMap.set(name.toLowerCase(), value.trim().replace(/\s+/g, " "));
  }
  headerMap.set("host", input.url.host);
  headerMap.set("x-amz-date", amzDate);
  if (input.sessionToken) headerMap.set("x-amz-security-token", input.sessionToken.trim());

  const names = [...headerMap.keys()].sort();
  const canonicalHeaders = names.map((name) => `${name}:${headerMap.get(name)}`).join("\n") + "\n";
  const signedHeaders = names.join(";");
  const canonicalRequest = [
    input.method.toUpperCase(),
    canonicalUri(input.url),
    canonicalQuery(input.url),
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join("\n");

  const scope = `${dateStamp}/${input.region}/${input.service}/aws4_request`;
  const canonicalHash = await sha256Hex(new TextEncoder().encode(canonicalRequest));
  const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, canonicalHash].join("\n");

  const kDate = await hmacRaw(new TextEncoder().encode(`AWS4${input.secretAccessKey}`), dateStamp);
  const kRegion = await hmacRaw(kDate, input.region);
  const kService = await hmacRaw(kRegion, input.service);
  const kSigning = await hmacRaw(kService, "aws4_request");
  const signatureBytes = await hmacRaw(kSigning, stringToSign);
  const signature = [...signatureBytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");

  const headers: Record<string, string> = {};
  for (const name of names) headers[name] = headerMap.get(name) ?? "";
  headers.Authorization = `AWS4-HMAC-SHA256 Credential=${input.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`;
  return { headers, canonicalRequest, stringToSign, signature };
}
