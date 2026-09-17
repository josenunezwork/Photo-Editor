/**
 * FNV-1a, 64-bit, over UTF-16 code units, as sixteen lower-case hex digits.
 *
 * The one hash every automation identity derives from a string — plan ids,
 * target-criteria digests, operation-policy keys, delegation profiles — so
 * the seven callers agree byte for byte. The arithmetic is the contract:
 * persisted ids and pinned test digests depend on it, so a change here is a
 * format change, not a refactor.
 */
export function fnv1a64(source: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < source.length; index += 1) {
    hash ^= BigInt(source.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}
