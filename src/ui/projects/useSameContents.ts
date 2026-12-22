import { useRef } from 'react';

type Contents = ReadonlySet<string> | ReadonlyMap<string, unknown>;

function sameContents(a: Contents, b: Contents): boolean {
  if (a === b) return true;
  if (a.size !== b.size) return false;
  if (a instanceof Map && b instanceof Map) {
    for (const [key, value] of b) if (!a.has(key) || a.get(key) !== value) return false;
    return true;
  }
  if (a instanceof Map || b instanceof Map) return false;
  for (const key of b.keys()) if (!a.has(key)) return false;
  return true;
}

/**
 * The earlier set or map while the new one holds the same entries. A run re-reads its ledgers about once a second; a
 * new object with the old contents would filter, sort and order every photo of the project again for nothing.
 */
export function useSameContents<T extends Contents>(next: T): T {
  const kept = useRef(next);
  if (!sameContents(kept.current, next)) kept.current = next;
  return kept.current;
}
