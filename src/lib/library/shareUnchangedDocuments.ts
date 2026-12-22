/**
 * Every project write answers with a fresh copy of the whole project from IndexedDB, so after one rating all of its
 * photo records are new objects. Tiles are memoized on the record, so that would re-render every photo on screen and
 * sort and filter the project again. This keeps the earlier record wherever the new one says the same thing.
 */

import type { LibraryDocumentRef } from './types';

function sameValue(a: unknown, b: unknown, sameNamedHandles: boolean): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const kind = Object.getPrototypeOf(a) as unknown;
  if (kind !== Object.getPrototypeOf(b)) return false;
  if (Array.isArray(a)) {
    const other = b as readonly unknown[];
    return a.length === other.length && a.every((entry, index) => sameValue(entry, other[index], sameNamedHandles));
  }
  if (kind !== Object.prototype) {
    // A file handle: its identity cannot be read synchronously.
    const [left, right] = [a, b] as { name?: unknown; kind?: unknown }[];
    return sameNamedHandles && typeof left!.name === 'string' && left!.name === right!.name && left!.kind === right!.kind;
  }
  const left = a as Record<string, unknown>;
  const right = b as Record<string, unknown>;
  const keys = Object.keys(left);
  return keys.length === Object.keys(right).length
    && keys.every(key => Object.hasOwn(right, key) && sameValue(left[key], right[key], sameNamedHandles));
}

/**
 * `next` with each record that equals its `previous` one replaced by it, and `previous` itself when nothing differs.
 * A linked photo's file handle is a new object in every copy: pass `handlesKept` only for a write that cannot link a
 * photo to another file, otherwise linked photos always take the new record.
 */
export function shareUnchangedDocuments(
  previous: readonly LibraryDocumentRef[],
  next: LibraryDocumentRef[],
  handlesKept: boolean,
): LibraryDocumentRef[] {
  const before = new Map(previous.map(ref => [ref.id, ref]));
  const shared = next.map((ref) => {
    const earlier = before.get(ref.id);
    return earlier && sameValue(earlier, ref, handlesKept) ? earlier : ref;
  });
  return shared.length === previous.length && shared.every((ref, index) => ref === previous[index])
    ? previous as LibraryDocumentRef[]
    : shared;
}
