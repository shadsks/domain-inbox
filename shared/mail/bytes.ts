export function bytesToLatin1(bytes: Uint8Array): string {
  let out = "";
  const size = 8192;
  for (let i = 0; i < bytes.length; i += size) {
    const slice = bytes.subarray(i, Math.min(i + size, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
}

export function latin1ToBytes(value: string): Uint8Array {
  const out = new Uint8Array(value.length);
  for (let i = 0; i < value.length; i++) out[i] = value.charCodeAt(i) & 0xff;
  return out;
}

export function toHex(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let out = "";
  for (const byte of bytes) out += byte.toString(16).padStart(2, "0");
  return out;
}
