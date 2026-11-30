/** Binary helpers: base64 (chunk transport) and hex (hashes). */

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

/** WhatsApp exposes msg.filehash as base64(SHA-256(plaintext)). Convert it to hex. */
export function base64HashToHex(b64?: string | null): string | undefined {
  if (!b64 || typeof b64 !== 'string') return undefined;
  try {
    const bytes = base64ToBytes(b64.replace(/-/g, '+').replace(/_/g, '/'));
    return bytes.length === 32 ? bytesToHex(bytes) : undefined;
  } catch {
    return undefined;
  }
}

/** SHA-256 using the Web Crypto API. */
export async function sha256Hex(data: Uint8Array | ArrayBuffer): Promise<string> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data);
  const digest = await crypto.subtle.digest('SHA-256', buf as Uint8Array<ArrayBuffer>);
  return bytesToHex(new Uint8Array(digest));
}
