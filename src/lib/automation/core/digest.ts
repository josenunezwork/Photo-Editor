import { canonicalStableJson, type CanonicalJsonBudget } from './canonicalJson';

export type Sha256Hex = string;

export interface Sha256DigestOptions {
  readonly subtle?: SubtleCrypto;
  readonly domain?: string;
}

function inputWithDomain(bytes: Uint8Array, domain: string | undefined): Uint8Array<ArrayBuffer> {
  // `subtle.digest` copies its input before it returns, so bytes over a plain ArrayBuffer are hashed
  // in place: a copy here would only double the memory of a photo-sized buffer. WebCrypto refuses a
  // view over a SharedArrayBuffer, so that one is still copied.
  if (domain === undefined && bytes.buffer instanceof ArrayBuffer) return bytes as Uint8Array<ArrayBuffer>;
  if (domain === undefined) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy;
  }
  // A NUL-delimited prefix is only unambiguous if domains cannot contain the
  // delimiter. Existing consumers use fixed ASCII domains, so rejecting NUL
  // is version-safe and keeps their persisted digests stable.
  if (domain.includes('\u0000')) throw new TypeError('SHA-256 digest domains cannot contain NUL.');
  const prefix = new TextEncoder().encode(`${domain}\u0000`);
  const output = new Uint8Array(prefix.length + bytes.length);
  output.set(prefix); output.set(bytes, prefix.length);
  return output;
}

function hex(bytes: Uint8Array): Sha256Hex {
  let result = '';
  for (let index = 0; index < bytes.length; index += 1) result += bytes[index]!.toString(16).padStart(2, '0');
  return result;
}

/** Hashes a byte sequence as it is when called; an optional domain is separated with a NUL byte. */
export async function sha256Bytes(bytes: Uint8Array, options?: Sha256DigestOptions): Promise<Sha256Hex> {
  const subtle = options?.subtle ?? globalThis.crypto?.subtle;
  if (!subtle) throw new Error('WebCrypto SHA-256 is unavailable.');
  const result = await subtle.digest('SHA-256', inputWithDomain(bytes, options?.domain));
  return hex(new Uint8Array(result));
}

export function sha256Text(text: string, options?: Sha256DigestOptions): Promise<Sha256Hex> {
  return sha256Bytes(new TextEncoder().encode(text), options);
}

export async function sha256Blob(blob: Blob, options?: Sha256DigestOptions): Promise<Sha256Hex> {
  return sha256Bytes(new Uint8Array(await blob.arrayBuffer()), options);
}

export async function digestCanonicalJson(
  value: unknown,
  budget: CanonicalJsonBudget,
  options?: Sha256DigestOptions,
): Promise<Sha256Hex> {
  const canonical = canonicalStableJson(value, budget);
  return sha256Text(canonical, options);
}
