// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { NO_PHOTO_DECISIONS, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import { captureDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { recordProjectExportReceipt, type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { useCatalogueDelivery } from './ProjectStatusBand';

const project = { id: 'library-project-cat', createdAt: 7 };
const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

function deliver(documents: readonly LibraryDocumentRef[], receipt: Partial<ProjectExportReceipt>, delivered = documents.map(ref => ref.id)) {
  const full: ProjectExportReceipt = { id: 'receipt-1', projectId: project.id, projectCreatedAt: project.createdAt, at: Date.now() - 2 * 3_600_000,
    delivery: 'folder', total: documents.length, requested: documents.length, failed: 0, unrequested: 0, outcome: 'completed', ...receipt };
  expect(recordProjectExportReceipt(full)).toBe(true);
  if (delivered.length) {
    recordProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt, receiptId: full.id, at: full.at,
      heads: captureDeliveryHeads(documents), delivered });
  }
}

const changedIds = (documents: readonly LibraryDocumentRef[], lookStates: PhotoDecisions['lookStates'] = NO_PHOTO_DECISIONS.lookStates) =>
  renderHook(() => useCatalogueDelivery(project, documents, { ...NO_PHOTO_DECISIONS, lookStates })).result.current?.changed?.map(ref => ref.id);

beforeEach(() => localStorage.clear());
afterEach(cleanup);

it('is null for a project never exported on this device, or exported as an earlier project with the same id', () => {
  expect(renderHook(() => useCatalogueDelivery(project, refs(3), NO_PHOTO_DECISIONS)).result.current).toBeNull();
  deliver(refs(2), { projectCreatedAt: 1 } as Partial<ProjectExportReceipt>, []);
  expect(renderHook(() => useCatalogueDelivery(project, refs(2), NO_PHOTO_DECISIONS)).result.current).toBeNull();
});

it('counts edited and new photos as changed since a complete export', () => {
  const documents = refs(300);
  deliver(documents, {});
  const later = documents.map((ref, index) => [3, 40, 77, 150].includes(index) ? { ...ref, revisionAtAdd: 9 } : ref);
  later.push(...refs(301).slice(300));
  expect(changedIds(later)).toEqual(['photo-3', 'photo-40', 'photo-77', 'photo-150', 'photo-300']);
});

it('names a stopped export as stopped and counts its unsaved photos as changed', () => {
  const documents = refs(300);
  deliver(documents, { delivery: 'zip', requested: 41, unrequested: 259, outcome: 'stopped' }, documents.slice(0, 41).map(ref => ref.id));
  const { result } = renderHook(() => useCatalogueDelivery(project, documents, NO_PHOTO_DECISIONS));
  expect(result.current?.status).toBe('stopped');
  expect(result.current?.changed).toHaveLength(259);
});

it('never counts held or need-a-check photos as changed after a complete export', () => {
  const documents = refs(33);
  const lookStates = new Map<string, ProjectPhotoLookState>();
  documents.forEach((ref, index) => lookStates.set(ref.id, index < 20 ? 'kept' : index < 23 ? 'ready' : 'needs-check'));
  deliver(documents, {}, documents.slice(0, 20).map(ref => ref.id));
  expect(changedIds(documents, lookStates)).toEqual([]);
  const edited = documents.map((ref, index) => index === 4 ? { ...ref, revisionAtAdd: 9 } : ref);
  expect(changedIds(edited, lookStates)).toEqual(['photo-4']);
});

it('updates when a later export lands', () => {
  const documents = refs(2);
  const { result } = renderHook(() => useCatalogueDelivery(project, documents, NO_PHOTO_DECISIONS));
  expect(result.current).toBeNull();
  act(() => deliver(documents, {}));
  expect(result.current?.changed).toEqual([]);
});

it('does not count rejects the one-click export left out on purpose as changed', () => {
  const documents = refs(4).map((ref, index) => index % 2 ? { ...ref, flag: 'reject' as const } : ref);
  const exported = documents.filter(ref => ref.flag !== 'reject');
  deliver(exported, { total: 2, requested: 2 });
  expect(changedIds(documents)).toEqual([]);
  // A left-out photo that is no longer a reject is new again, so Export changed offers it.
  const unRejected = documents.map((ref, index) => index === 1 ? refs(4)[1]! : ref);
  expect(changedIds(unRejected)).toEqual(['photo-1']);
});

it('counts the originals the person chose since the last export as changed, and never a photo they left out', () => {
  const documents = refs(4);
  deliver(documents, {}, ['photo-0']);
  const decisions: PhotoDecisions = {
    lookStates: new Map([['photo-0', 'kept'], ['photo-1', 'needs-check'], ['photo-2', 'needs-check'], ['photo-3', 'needs-check']]),
    fixKinds: new Map([['photo-1', 'original'], ['photo-2', 'left-out']]),
  };
  const { result } = renderHook(() => useCatalogueDelivery(project, documents, decisions));
  expect(result.current?.changed?.map(ref => ref.id)).toEqual(['photo-1']);
  expect(result.current?.originalsToSend).toBe(1);
});
