// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { ProjectPhotoLookState } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { NO_PHOTO_DECISIONS, type PhotoDecisions } from '@/lib/library/deliverables/photoStanding';
import { captureDeliveryHeads, loadProjectDeliveryHeads, recordProjectDeliveryHeads } from '@/lib/library/projectDeliveryLedger';
import { recordProjectExportReceipt } from '@/lib/library/lastProjectExports';
import { type ProjectExportReceipt } from '@/lib/library/projectExportActivity';
import { forgetProjectRowsForTests } from '@/lib/library/projectRows';
import type { LibraryDocumentRef } from '@/lib/library/types';

import { useCatalogueDelivery } from './ProjectStatusBand';

const project = { id: 'library-project-cat', createdAt: 7 };
const refs = (count: number): LibraryDocumentRef[] => Array.from({ length: count }, (_, index) => ({
  id: `photo-${index}`, title: `Photo ${index}`, addedAt: 1, width: 100, height: 100, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: `snap-${index}`, fidelity: 'editable' },
}));

async function deliver(documents: readonly LibraryDocumentRef[], receipt: Partial<ProjectExportReceipt>, delivered = documents.map(ref => ref.id)) {
  const full: ProjectExportReceipt = { id: 'receipt-1', projectId: project.id, projectCreatedAt: project.createdAt, at: Date.now() - 2 * 3_600_000,
    delivery: 'folder', total: documents.length, requested: documents.length, failed: 0, unrequested: 0, outcome: 'completed', ...receipt };
  expect(recordProjectExportReceipt(full)).toBe(true);
  if (delivered.length) {
    await recordProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt, receiptId: full.id, at: full.at,
      heads: captureDeliveryHeads(documents), delivered });
  }
}

/** The hook once the marks are read. */
async function catalogueDelivery(...input: Parameters<typeof useCatalogueDelivery>) {
  const { result } = renderHook(() => useCatalogueDelivery(...input));
  await act(async () => { await loadProjectDeliveryHeads({ projectId: input[0].id, projectCreatedAt: input[0].createdAt }); });
  return result;
}
const changedIds = async (documents: readonly LibraryDocumentRef[], lookStates: PhotoDecisions['lookStates'] = NO_PHOTO_DECISIONS.lookStates) =>
  (await catalogueDelivery(project, documents, { ...NO_PHOTO_DECISIONS, lookStates })).current?.changed?.map(ref => ref.id);

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  forgetProjectRowsForTests();
});
afterEach(() => vi.unstubAllGlobals());
afterEach(cleanup);

it('is null for a project never exported on this device, or exported as an earlier project with the same id', async () => {
  expect((await catalogueDelivery(project, refs(3), NO_PHOTO_DECISIONS)).current).toBeNull();
  await deliver(refs(2), { projectCreatedAt: 1 } as Partial<ProjectExportReceipt>, []);
  expect((await catalogueDelivery(project, refs(2), NO_PHOTO_DECISIONS)).current).toBeNull();
});

it('counts edited and new photos as changed since a complete export', async () => {
  const documents = refs(300);
  await deliver(documents, {});
  const later = documents.map((ref, index) => [3, 40, 77, 150].includes(index) ? { ...ref, revisionAtAdd: 9 } : ref);
  later.push(...refs(301).slice(300));
  expect(await changedIds(later)).toEqual(['photo-3', 'photo-40', 'photo-77', 'photo-150', 'photo-300']);
});

it('names a stopped export as stopped and counts its unsaved photos as changed', async () => {
  const documents = refs(300);
  await deliver(documents, { delivery: 'zip', requested: 41, unrequested: 259, outcome: 'stopped' }, documents.slice(0, 41).map(ref => ref.id));
  const result = await catalogueDelivery(project, documents, NO_PHOTO_DECISIONS);
  expect(result.current?.status).toBe('stopped');
  expect(result.current?.changed).toHaveLength(259);
});

it('never counts held or need-a-check photos as changed after a complete export', async () => {
  const documents = refs(33);
  const lookStates = new Map<string, ProjectPhotoLookState>();
  documents.forEach((ref, index) => lookStates.set(ref.id, index < 20 ? 'kept' : index < 23 ? 'ready' : 'needs-check'));
  await deliver(documents, {}, documents.slice(0, 20).map(ref => ref.id));
  expect(await changedIds(documents, lookStates)).toEqual([]);
  const edited = documents.map((ref, index) => index === 4 ? { ...ref, revisionAtAdd: 9 } : ref);
  expect(await changedIds(edited, lookStates)).toEqual(['photo-4']);
});

it('updates when a later export lands', async () => {
  const documents = refs(2);
  const result = await catalogueDelivery(project, documents, NO_PHOTO_DECISIONS);
  expect(result.current).toBeNull();
  await act(() => deliver(documents, {}));
  expect(result.current?.changed).toEqual([]);
});

it('does not count rejects the one-click export left out on purpose as changed', async () => {
  const documents = refs(4).map((ref, index) => index % 2 ? { ...ref, flag: 'reject' as const } : ref);
  const exported = documents.filter(ref => ref.flag !== 'reject');
  await deliver(exported, { total: 2, requested: 2 });
  expect(await changedIds(documents)).toEqual([]);
  // A left-out photo that is no longer a reject is new again, so Export changed offers it.
  const unRejected = documents.map((ref, index) => index === 1 ? refs(4)[1]! : ref);
  expect(await changedIds(unRejected)).toEqual(['photo-1']);
});

it('counts the originals the person chose since the last export as changed, and never a photo they left out', async () => {
  const documents = refs(4);
  await deliver(documents, {}, ['photo-0']);
  const decisions: PhotoDecisions = {
    lookStates: new Map([['photo-0', 'kept'], ['photo-1', 'needs-check'], ['photo-2', 'needs-check'], ['photo-3', 'needs-check']]),
    fixKinds: new Map([['photo-1', 'original'], ['photo-2', 'left-out']]),
  };
  const result = await catalogueDelivery(project, documents, decisions);
  expect(result.current?.changed?.map(ref => ref.id)).toEqual(['photo-1']);
  expect(result.current?.originalsToSend).toBe(1);
});
