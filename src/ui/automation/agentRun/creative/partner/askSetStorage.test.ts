import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { MAX_DOCUMENT_VERSIONS } from '@/lib/library/libraryDb';
import { askSetStorageFit } from './askSetStorage';

const ref: LibraryDocumentRef = { id: 'photo', title: 'Photo', width: 4000, height: 3000, layerCount: 1,
  thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 'head' } };
const target = { ref, backgroundFill: true, hasOperations: false };

describe('set storage preflight', () => {
  it('counts full-size results before Keep All without evicting versions or assuming compression', () => {
    const before = structuredClone(ref);
    const bytes = 4000 * 3000 * 4 + 65_536;
    expect(askSetStorageFit(Array.from({ length: 15 }, () => target), 'flattened', bytes * 5)).toBe(5);
    expect(askSetStorageFit(Array.from({ length: 15 }, () => target), 'flattened', bytes * 15)).toBe(15);
    expect(ref).toEqual(before);
  });
  it('reserves both changed resources for editable results and preserves full version slots', () => {
    const bytes = 4000 * 3000 * 4;
    expect(askSetStorageFit([{ ...target, hasOperations: true }], 'editable', bytes + 65_536)).toBe(0);
    const full = { ...ref, versions: Array.from({ length: MAX_DOCUMENT_VERSIONS }, (_, i) => ({ id: `${i}`, tileDocumentId: `version-${i}`, savedAt: i, revisionAtSave: 1, estimatedBytes: 1 })) };
    expect(askSetStorageFit([{ ...target, ref: full }], 'flattened', Infinity)).toBe(0);
    expect(full.versions).toHaveLength(MAX_DOCUMENT_VERSIONS);
    const pinnedRoom = { ...ref, versions: full.versions.map((version, i) => (i < 5 ? { ...version, pinned: true } : version)) };
    expect(askSetStorageFit([{ ...target, ref: pinnedRoom }], 'flattened', Infinity)).toBe(1);
  });
  it('does not charge open-tab-only Keeps to project storage', () => {
    expect(askSetStorageFit([{ ref: null, backgroundFill: false, hasOperations: true }], 'editable', 0)).toBe(1);
  });
});
