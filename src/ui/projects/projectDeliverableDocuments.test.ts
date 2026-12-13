import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectDeliveryDiffDocuments, quickExportScopeKind, withoutCulledRejects } from './projectDeliverableDocuments';

const photo = (id: string, flag?: 'pick' | 'reject') => ({ id, title: id, width: 10, height: 10, layerCount: 1, thumbnail: null,
  addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id }, ...(flag ? { flag } : {}) }) as LibraryDocumentRef;

describe('one-click export leaves culled rejects out', () => {
  it('drops rejects when the photos hold rejects and others', () => {
    const docs = [photo('a'), photo('b', 'reject'), photo('c', 'pick'), photo('d', 'reject')];
    const result = withoutCulledRejects(docs);
    expect(result.documents.map(ref => ref.id)).toEqual(['a', 'c']);
    expect(result.rejectsLeftOut).toBe(2);
    expect(quickExportScopeKind(result.documents.length, docs.length, result.rejectsLeftOut)).toBe('except-rejects');
  });

  it('exports every photo when none is a reject', () => {
    const docs = [photo('a'), photo('b', 'pick')];
    const result = withoutCulledRejects(docs);
    expect(result).toEqual({ documents: docs, rejectsLeftOut: 0 });
    expect(quickExportScopeKind(2, 2, 0)).toBe('all');
  });

  it('exports the rejects when every photo is one, rather than nothing', () => {
    const docs = [photo('a', 'reject'), photo('b', 'reject')];
    expect(withoutCulledRejects(docs)).toEqual({ documents: docs, rejectsLeftOut: 0 });
  });

  it('names the scope Finished photos when held photos stayed out as well', () => {
    // 5 exportable: 1 reject left out, 1 held look left out earlier, 3 exported.
    expect(quickExportScopeKind(3, 5, 1)).toBe('finished');
    expect(quickExportScopeKind(3, 5, 0)).toBe('finished');
  });

  it('the delivery diff skips rejects never exported but keeps rejects that were', () => {
    const docs = [photo('a'), photo('b', 'reject'), photo('c'), photo('d', 'reject')];
    const heads = { heads: { a: 'x', c: 'x', d: 'x' } };
    expect(projectDeliveryDiffDocuments(docs, undefined, heads).map(ref => ref.id)).toEqual(['a', 'c', 'd']);
  });
  it('the delivery diff offers never-exported rejects when every photo is a reject, as one-click Export delivers them', () => {
    const docs = [photo('r1', 'reject'), photo('r2', 'reject'), photo('r3', 'reject'), photo('r4', 'reject')];
    const heads = { heads: { r1: 'x', r2: 'x', r3: 'x' } };
    expect(withoutCulledRejects(docs).documents.map(ref => ref.id)).toContain('r4');
    expect(projectDeliveryDiffDocuments(docs, undefined, heads).map(ref => ref.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });
});
