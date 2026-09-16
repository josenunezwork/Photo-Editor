/**
 * Shared byte-buffer helpers.
 */

/**
 * Joins byte runs into one new `Uint8Array`.
 *
 * Sizes the destination from the parts' `byteLength`, so a part that is a view
 * into a larger buffer contributes only its own window — copying the whole
 * backing store instead is the mistake this prevents.
 */
export function concatenateBytes(parts: readonly Uint8Array[]): Uint8Array {
  const byteLength = parts.reduce((total, part) => total + part.byteLength, 0);
  const bytes = new Uint8Array(byteLength);
  let offset = 0;

  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }

  return bytes;
}
