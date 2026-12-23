import { describe, expect, it } from 'vitest';
import { DESTINATION_STARTERS } from '@/lib/library/deliverables/destination';
import { destinationDelivery } from '@/lib/library/deliverables/deliveryState';
import { NO_PHOTO_DECISIONS, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import { captureDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { projectIsExported } from '@/ui/hub/hubProjectStatus';
import { projectDeliverableDocuments, projectDeliveryDiffDocuments, quickExportScopeKind, withoutCulledRejects } from './projectDeliverableDocuments';
import { exportSplit, finishedPhotos, withoutLeftOut } from './projectExportPlan';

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

  it('the delivery diff skips rejects never exported but keeps rejects that were', () => {
    const docs = [photo('a'), photo('b', 'reject'), photo('c'), photo('d', 'reject')];
    const heads = { heads: { a: 'x', c: 'x', d: 'x' } };
    expect(projectDeliveryDiffDocuments(docs, NO_PHOTO_DECISIONS, heads).map(ref => ref.id)).toEqual(['a', 'c', 'd']);
  });
  it('the delivery diff offers never-exported rejects when every photo is a reject, as one-click Export delivers them', () => {
    const docs = [photo('r1', 'reject'), photo('r2', 'reject'), photo('r3', 'reject'), photo('r4', 'reject')];
    const heads = { heads: { r1: 'x', r2: 'x', r3: 'x' } };
    expect(withoutCulledRejects(docs).documents.map(ref => ref.id)).toContain('r4');
    expect(projectDeliveryDiffDocuments(docs, NO_PHOTO_DECISIONS, heads).map(ref => ref.id)).toEqual(['r1', 'r2', 'r3', 'r4']);
  });
});

describe('a settled project goes out whole: 30 kept, 6 originals, 4 left out', () => {
  const docs = Array.from({ length: 40 }, (_, index) => photo(`p${index.toString()}`));
  const decisions: PhotoDecisions = {
    lookStates: new Map(docs.map((ref, index) => [ref.id, index < 30 ? 'kept' : 'needs-check'] as const)),
    fixKinds: new Map(docs.slice(30).map((ref, index) => [ref.id, index < 6 ? 'original' : 'left-out'] as const)),
  };
  const going = docs.slice(0, 36).map(ref => ref.id);
  const project = { id: 'p', createdAt: 1 };

  it('is the same 36 photos in one click, in the sheet, for a destination and on the hub', () => {
    expect(projectDeliverableDocuments(docs, decisions).map(ref => ref.id)).toEqual(going);
    expect(exportSplit(projectDeliverableDocuments(docs, decisions), decisions)).toEqual({ results: 30, originals: 6, withoutLook: 0 });
    const sheet = withoutLeftOut({ documents: docs, scope: 'All photos', ...decisions, scopeOptions: [{ id: 'all', documents: docs }] });
    expect([sheet.documents, sheet.scopeOptions![0]!.documents, finishedPhotos(docs, decisions)].map(refs => refs.map(ref => ref.id))).toEqual([going, going, going]);
    const { counts } = destinationDelivery({ v: 1, projectId: 'p', projectCreatedAt: 1, id: 'd', name: 'Shop', recipe: DESTINATION_STARTERS.shop, createdAt: 1, updatedAt: 1 },
      docs, new Map(), new Map(), decisions);
    expect(counts).toEqual({ current: 0, changed: 0, never: 36, held: 0, 'left-out': 4 });
    const exported = (delivered: readonly LibraryDocumentRef[]) => projectIsExported({
      project, documents: docs, decisions,
      receipts: [{ id: 'r', projectId: 'p', projectCreatedAt: 1, at: 9, delivery: 'zip', total: delivered.length, requested: delivered.length, failed: 0, unrequested: 0, outcome: 'completed' }],
      heads: { projectId: 'p', projectCreatedAt: 1, receiptId: 'r', at: 9, heads: Object.fromEntries(captureDeliveryHeads(delivered)) },
    });
    expect([exported(docs.slice(0, 30)), exported(docs.slice(0, 36))]).toEqual([false, true]);
  });

  it('holds back a kept photo the person left out after keeping it', () => {
    const after = { ...decisions, fixKinds: new Map([...decisions.fixKinds, ['p0', 'left-out'] as const]) };
    expect(projectDeliverableDocuments(docs, after).map(ref => ref.id)).toEqual(going.slice(1));
  });
});
