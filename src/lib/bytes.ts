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

/** The eight-byte PNG file signature every PNG stream opens with. */
export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
