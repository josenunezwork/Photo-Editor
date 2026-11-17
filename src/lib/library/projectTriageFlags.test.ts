import { describe, expect, it } from 'vitest';
import { applyTriageFlagChange, captureTriageFlagChange } from './projectTriageFlags';
import type { LibraryProject, LibraryDocumentRef } from './types';

function project(): LibraryProject {
  const photo = (id: string, flag?: LibraryDocumentRef['flag']): LibraryDocumentRef => ({ id, title: id, width: 6000, height: 4000, layerCount: 1,
    thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id }, ...(flag ? { flag } : {}) });
  return { id: 'project', name: 'Project', createdAt: 1, updatedAt: 1, notes: '', documents: [photo('a', 'pick'), photo('b'), photo('c', 'reject')] };
}

describe('one undoable project triage flag action', () => {
  it('changes the whole set and restores the exact prior flags without changing pixels or other photos', () => {
    const before = project(), change = captureTriageFlagChange(before, ['a', 'b'], 'reject')!;
    const after = applyTriageFlagChange(before, change)!;
    expect(after.documents.map(photo => photo.flag)).toEqual(['reject', 'reject', 'reject']);
    expect(before.documents.map(photo => photo.flag)).toEqual(['pick', undefined, 'reject']);
    expect(after.documents[2]).toBe(before.documents[2]);
    expect(after.documents.map(photo => photo.source)).toEqual(before.documents.map(photo => photo.source));
    const undone = applyTriageFlagChange(after, change, true)!;
    expect(undone.documents).toEqual(before.documents);
    expect(Object.hasOwn(undone.documents[1], 'flag')).toBe(false);
  });
  it('refuses the whole set if one source, membership, project or previous flag changed', () => {
    const before = project(), change = captureTriageFlagChange(before, ['a', 'b'], 'reject')!;
    for (const stale of [
      { ...before, createdAt: 2 },
      { ...before, documents: before.documents.filter(photo => photo.id !== 'b') },
      { ...before, documents: before.documents.map(photo => photo.id === 'b' ? { ...photo, source: { kind: 'snapshot' as const, tileDocumentId: 'replaced' } } : photo) },
      { ...before, documents: before.documents.map(photo => photo.id === 'b' ? { ...photo, flag: 'pick' as const } : photo) },
    ]) expect(applyTriageFlagChange(stale, change)).toBeNull();
  });
  it('does not erase a later manual flag during Undo', () => {
    const before = project(), change = captureTriageFlagChange(before, ['a', 'b'], 'reject')!;
    const after = applyTriageFlagChange(before, change)!;
    const manual = { ...after, documents: after.documents.map(photo => photo.id === 'b' ? { ...photo, flag: 'pick' as const } : photo) };
    expect(applyTriageFlagChange(manual, change, true)).toBeNull();
    expect(captureTriageFlagChange(before, ['missing'], 'pick')).toBeNull();
  });
  it('captures and applies a 5,000-photo triage flag set in linear time', () => {
    const documents: LibraryDocumentRef[] = Array.from({ length: 5000 }, (_, index) => ({
      id: `p-${index.toString()}`, title: `Photo ${index.toString()}`, width: 4000, height: 3000, layerCount: 1,
      thumbnail: null, addedAt: index, source: { kind: 'snapshot', tileDocumentId: `t-${index.toString()}` },
    }));
    const large: LibraryProject = { id: 'large', name: 'Large', createdAt: 1, updatedAt: 1, notes: '', documents };
    const ids = documents.map(photo => photo.id).reverse();
    const started = performance.now();
    const change = captureTriageFlagChange(large, ids, 'pick')!;
    const updated = applyTriageFlagChange(large, change)!;
    const undone = applyTriageFlagChange(updated, change, true)!;
    expect(performance.now() - started).toBeLessThan(500);
    expect(updated.documents.every(photo => photo.flag === 'pick')).toBe(true);
    expect(undone.documents.every(photo => photo.flag === undefined)).toBe(true);
  });
});
