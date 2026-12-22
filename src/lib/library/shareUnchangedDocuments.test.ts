import { describe, expect, it } from 'vitest';
import { shareUnchangedDocuments } from './shareUnchangedDocuments';
import type { LibraryDocumentRef } from './types';

const photo = (id: string, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef => ({
  id, title: `${id}.jpg`, width: 40, height: 30, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}` }, ...extra,
});
/** A stand-in for a browser file handle, which is not a plain object and answers a new instance from every read. */
class Handle { readonly kind = 'file'; constructor(readonly name: string) {} }
const linked = (id: string, name: string) =>
  photo(id, { source: { kind: 'handle', handle: new Handle(name) as unknown as FileSystemFileHandle } as LibraryDocumentRef['source'] });

describe('shareUnchangedDocuments', () => {
  it('keeps every record but the changed one', () => {
    const before = [photo('a'), photo('b', { rating: 2 }), photo('c')];
    const next = structuredClone(before);
    next[1]!.rating = 4;
    const shared = shareUnchangedDocuments(before, next, true);
    expect(shared[0]).toBe(before[0]);
    expect(shared[1]).toBe(next[1]);
    expect(shared[2]).toBe(before[2]);
  });

  it('answers with the earlier list when nothing differs, and a new one when only the order does', () => {
    const before = [photo('a'), photo('b')];
    expect(shareUnchangedDocuments(before, structuredClone(before), true)).toBe(before);
    const turned = shareUnchangedDocuments(before, structuredClone([before[1]!, before[0]!]), true);
    expect(turned).toEqual([before[1], before[0]]);
    expect(turned).not.toBe(before);
    expect(shareUnchangedDocuments(before, structuredClone([before[0]!]), true)).toEqual([before[0]]);
  });

  it('notices a field that was removed and one stored as undefined', () => {
    const before = [photo('a', { flag: 'pick' })];
    const next = [photo('a')];
    expect(shareUnchangedDocuments(before, next, true)[0]).toBe(next[0]);
    const undefinedField = [photo('a', { flag: undefined, rating: 1 })];
    expect(shareUnchangedDocuments([photo('a', { flag: 'pick', rating: 1 })], undefinedField, true)[0]).toBe(undefinedField[0]);
  });

  it('keeps a linked photo only through a write that cannot link it to another file', () => {
    const before = [linked('a', 'a.jpg')];
    const next = [linked('a', 'a.jpg')];
    expect(shareUnchangedDocuments(before, next, true)[0]).toBe(before[0]);
    expect(shareUnchangedDocuments(before, next, false)[0]).toBe(next[0]);
    const other = [linked('a', 'other.jpg')];
    expect(shareUnchangedDocuments(before, other, true)[0]).toBe(other[0]);
  });
});
