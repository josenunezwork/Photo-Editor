// @vitest-environment jsdom
import { IDBFactory, IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deleteProjectRows } from './projectRows';
import {
  PROJECT_DELIVERY_LEDGER_KEY,
  captureDeliveryHeads,
  deliveredPhotoIds,
  diffProjectDeliveryState,
  isAsDelivered,
  leaveProjectDeliveryHeads,
  loadProjectDeliveryHeads,
  photoDeliveredWitness,
  photoDeliveryHeadWitness,
  readProjectDeliveryHeads,
  recordProjectDeliveryHeads,
  recordWatchedFolderDelivery,
  subscribeProjectDeliveryLedger,
  WATCHED_FOLDER_DELIVERY_ID,
} from './projectDeliveryLedger';
import type { LibraryDocumentRef } from './types';

function photo(index: number, overrides: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id: `photo-${index}`, title: `Photo ${index}.jpg`, width: 1000, height: 1000, layerCount: 1, thumbnail: null,
    source: { kind: 'snapshot', tileDocumentId: `tile-${index}`, fidelity: 'editable' },
    addedAt: 1_700_000_000_000 + index, revisionAtAdd: 3,
    ...overrides,
  };
}
const project = { projectId: 'project-1', projectCreatedAt: 1_700_000_000_000 };

function record(refs: readonly LibraryDocumentRef[], receiptId = 'receipt-1', at = 1_800_000_000_000, target = project) {
  return recordProjectDeliveryHeads({ ...target, receiptId, at, heads: captureDeliveryHeads(refs), delivered: refs.map(ref => ref.id) });
}

/** A window of its own: nothing read before is remembered. */
const openWindow = async () => { vi.resetModules(); return import('./projectDeliveryLedger'); };

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  localStorage.clear();
  await deleteProjectRows(project);
  await loadProjectDeliveryHeads(project);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe('photoDeliveryHeadWitness', () => {
  it('changes when the head changes and stays put for editorial metadata', async () => {
    const base = photo(1);
    const witness = photoDeliveryHeadWitness(base);
    expect(photoDeliveryHeadWitness({ ...base, rating: 5, flag: 'pick', lastOpenedAt: 9, thumbnail: 'data:x' })).toBe(witness);
    expect(photoDeliveryHeadWitness({ ...base, source: { kind: 'snapshot', tileDocumentId: 'tile-new', fidelity: 'editable' } })).not.toBe(witness);
    expect(photoDeliveryHeadWitness({ ...base, revisionAtAdd: 4 })).not.toBe(witness);
    expect(photoDeliveryHeadWitness({ ...base, versions: [{ id: 'v1' } as never] })).not.toBe(witness);
    expect(photoDeliveryHeadWitness({ ...base, width: 999 })).not.toBe(witness);
    // Safety copies and paid sets ask only for the picture: a rename is not a new one.
    expect(photoDeliveryHeadWitness({ ...base, title: '4821-1.jpg', product: { sku: '4821' } })).toBe(witness);
    const delivered = photoDeliveredWitness(base);
    expect(isAsDelivered(base, delivered)).toBe(true);
    expect(isAsDelivered({ ...base, title: '4821-1.jpg' }, delivered)).toBe(false);
    expect(isAsDelivered({ ...base, product: { sku: '4821' } }, delivered)).toBe(false);
    // An entry stored before names counted still says "not changed".
    expect(isAsDelivered(base, witness)).toBe(true);
    expect(isAsDelivered({ ...base, width: 999 }, witness)).toBe(false);
    expect(isAsDelivered(base, undefined)).toBe(false);
    expect(witness).toMatch(/^[0-9a-z]{1,16}$/);
  });

  it('marks photos changed after renaming or renumbering, without storing names or codes', async () => {
    const refs = [photo(1, { title: '4702-1', product: { sku: '4702' } }), photo(2, { title: '4900-1', product: { sku: '4900' } })];
    expect(await record(refs)).toBe(true);
    const renamed = [photo(1, { title: '4821-1', product: { sku: '4821' } }), refs[1]!];
    const state = diffProjectDeliveryState(renamed, (await loadProjectDeliveryHeads(project))!);
    expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-1']);
    expect(state.unchangedExportedCount).toBe(1);
    const raw = JSON.stringify(await loadProjectDeliveryHeads(project));
    expect(raw).not.toContain('4702');
    expect(raw).not.toContain('4821');
  });
});

describe('project delivery ledger', () => {
  it('finds exactly the changed or new photos after a 300-photo delivery', async () => {
    const refs = Array.from({ length: 300 }, (_, index) => photo(index));
    expect(await record(refs)).toBe(true);
    const next = refs.slice();
    next[3] = { ...next[3]!, source: { kind: 'snapshot', tileDocumentId: 'tile-kept-look', fidelity: 'editable' } };
    next[40] = { ...next[40]!, versions: [{ id: 'v1' } as never] };
    next[77] = { ...next[77]!, revisionAtAdd: 9 };
    next[150] = { ...next[150]!, rating: 4 };
    next.splice(200, 1, { ...next[200]!, width: 2000, height: 2000 });
    next.push(photo(300));
    const state = diffProjectDeliveryState(next, readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)!);
    expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-3', 'photo-40', 'photo-77', 'photo-200', 'photo-300']);
    expect(state.unchangedExportedCount).toBe(296);
    expect(state.neverExportedCount).toBe(1);
    expect(state.lastReceiptId).toBe('receipt-1');
  });

  it('merges a later partial delivery onto earlier heads and only counts delivered photos', async () => {
    const refs = [photo(1), photo(2), photo(3)];
    await record(refs);
    const edited = [photo(1, { revisionAtAdd: 8 }), photo(2, { revisionAtAdd: 8 }), photo(3)];
    await recordProjectDeliveryHeads({ ...project, receiptId: 'receipt-2', at: 1_800_000_000_500,
      heads: captureDeliveryHeads(edited), delivered: ['photo-1'] });
    const state = diffProjectDeliveryState(edited, readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)!);
    expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-2']);
    expect(state.lastReceiptId).toBe('receipt-2');
  });

  it('ignores a project incarnation with the same id and a different creation time', async () => {
    await record([photo(1)]);
    expect(await loadProjectDeliveryHeads({ ...project, projectCreatedAt: project.projectCreatedAt + 1 })).toBeNull();
    const state = diffProjectDeliveryState([photo(1)], null);
    expect(state.changedOrNew).toHaveLength(1);
    expect(state.neverExportedCount).toBe(1);
  });

  it('drops no project and no photo, however many were delivered after it', async () => {
    const many = Array.from({ length: 5_200 }, (_, index) => photo(index));
    for (let index = 0; index < 60; index += 1) {
      await record(index === 0 ? many : [photo(1)], `receipt-${index}`, 1_800_000_000_000 + index, { projectId: `project-${index}`, projectCreatedAt: 1 });
    }
    const next = await openWindow();
    const first = await next.loadProjectDeliveryHeads({ projectId: 'project-0', projectCreatedAt: 1 });
    expect(diffProjectDeliveryState(many, first!).unchangedExportedCount).toBe(5_200);
    expect(await Promise.all(Array.from({ length: 60 }, (_, index) => next.loadProjectDeliveryHeads({ projectId: `project-${index}`, projectCreatedAt: 1 })))).not.toContain(null);
  });

  it('says unknown, not "never delivered", until the marks are read and when they cannot be', async () => {
    await record([photo(1)]);
    const next = await openWindow();
    expect(next.readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)).toBeUndefined();
    await vi.waitFor(() => expect(next.readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)?.receiptId).toBe('receipt-1'));
    vi.stubGlobal('indexedDB', undefined);
    expect(await (await openWindow()).loadProjectDeliveryHeads(project)).toBeUndefined();
  });

  it('takes over the list all projects shared, once, with nothing lost to a kill or an older window beside it', async () => {
    const heads = (projectId: string, at: number, ...refs: LibraryDocumentRef[]) => ({ projectId, projectCreatedAt: 1, receiptId: `r-${at}`, at, heads: Object.fromEntries(captureDeliveryHeads(refs)) });
    const list = (...projects: unknown[]) => localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: 1, projects }));
    list(heads('a', 5, photo(1)), heads('b', 4, photo(2)));
    const removal = vi.spyOn(localStorage, 'removeItem').mockImplementation(() => { throw new Error('The tab closed here.'); });
    expect((await (await openWindow()).loadProjectDeliveryHeads({ projectId: 'b', projectCreatedAt: 1 }))?.receiptId).toBe('r-4');
    expect(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)).not.toBeNull();
    removal.mockRestore();
    const next = await openWindow();
    expect((await next.loadProjectDeliveryHeads({ projectId: 'a', projectCreatedAt: 1 }))?.receiptId).toBe('r-5');
    expect(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)).toBeNull();
    // The older build starts its list again, knowing nothing of the rows.
    const off = next.subscribeProjectDeliveryLedger(() => undefined);
    list(heads('a', 9, photo(3)));
    window.dispatchEvent(new StorageEvent('storage', { key: PROJECT_DELIVERY_LEDGER_KEY, newValue: 'x' }));
    await vi.waitFor(() => expect(Object.keys(next.readProjectDeliveryHeads('a', 1)!.heads).sort()).toEqual(['photo-1', 'photo-3']));
    off();
  });

  it('keeps the marks a closing page leaves, beside those before and those only a newer version can read', async () => {
    const newer = { projectId: 'newer', parts: ['Kept'] };
    localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: 1, projects: [newer] }));
    expect(await record([photo(1)])).toBe(true);
    const leave = (index: number, at: number) => leaveProjectDeliveryHeads({ ...project, receiptId: 'receipt-2', at, heads: captureDeliveryHeads([photo(index)]), delivered: [`photo-${index}`] });
    expect([leave(2, 1_800_000_000_001), leave(3, 1_800_000_000_002)]).toEqual([true, true]);
    const later = await openWindow();
    const heads = await later.loadProjectDeliveryHeads(project);
    expect([Object.keys(heads!.heads).sort(), heads!.receiptId]).toEqual([['photo-1', 'photo-2', 'photo-3'], 'receipt-2']);
    expect(JSON.parse(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)!)).toEqual({ version: 1, projects: [newer] });
  });

  it('leaves a list it cannot read alone, and says so when a mark could not be stored', async () => {
    localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: 2, projects: [] }));
    expect(await loadProjectDeliveryHeads(project)).toBeNull();
    expect(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)).not.toBeNull();
    const put = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(await record([photo(1)])).toBe(false);
    expect(Object.keys(readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)!.heads)).toEqual(['photo-1']);
    put.mockRestore();
    // The next delivery stores both.
    expect(await record([photo(2)], 'receipt-2')).toBe(true);
    expect(Object.keys((await (await openWindow()).loadProjectDeliveryHeads(project))!.heads).sort()).toEqual(['photo-1', 'photo-2']);
  });

  it('refuses records carrying paths, handles or fields outside the schema, on write and on read', async () => {
    const heads = captureDeliveryHeads([photo(1)]);
    expect(await recordProjectDeliveryHeads({ ...project, receiptId: 'r', at: 1, heads, delivered: ['photo-1'], path: '/Users/person' } as never)).toBe(false);
    expect(await recordProjectDeliveryHeads({ ...project, projectId: 'a/b', receiptId: 'r', at: 1, heads, delivered: ['photo-1'] })).toBe(false);
    expect(await recordProjectDeliveryHeads({ ...project, receiptId: 'r', at: 1,
      heads: new Map([['C:\\photos\\one.jpg', 'abc']]), delivered: ['C:\\photos\\one.jpg'] })).toBe(false);
    expect(await recordProjectDeliveryHeads({ ...project, receiptId: 'r', at: -1, heads, delivered: ['photo-1'] })).toBe(false);
    localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: 1, projects: [
      { ...project, receiptId: 'r', at: 1, heads: Object.fromEntries(heads), handle: {} }] }));
    expect(await loadProjectDeliveryHeads(project)).toBeNull();
  });

  it('notifies same-tab subscribers on a stored delivery', async () => {
    const listener = vi.fn();
    const unsubscribe = subscribeProjectDeliveryLedger(listener);
    await record([photo(1)]);
    expect(listener).toHaveBeenCalled();
    listener.mockClear();
    unsubscribe();
    await record([photo(2)], 'receipt-2');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('recordWatchedFolderDelivery', () => {
  const read = () => readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)!;

  it('takes a written photo off the changed list, and a later edit puts it back', async () => {
    const refs = [photo(1), photo(2)];
    await record(refs);
    const kept = [photo(1, { source: { kind: 'snapshot', tileDocumentId: 'tile-kept', fidelity: 'editable' } }), photo(2)];
    expect(diffProjectDeliveryState(kept, read()).changedOrNew.map(ref => ref.id)).toEqual(['photo-1']);
    expect(await recordWatchedFolderDelivery({ ...project, refs: [kept[0]!], at: 1_800_000_000_500 })).toBe(true);
    expect(diffProjectDeliveryState(kept, read()).changedOrNew).toEqual([]);
    expect(read().receiptId).toBe('receipt-1');
    const edited = [{ ...kept[0]!, revisionAtAdd: 9 }, kept[1]!];
    expect(diffProjectDeliveryState(edited, read()).changedOrNew.map(ref => ref.id)).toEqual(['photo-1']);
  });

  it('records a project never exported here under a token that names no receipt, and stores no name or path', async () => {
    const refs = Array.from({ length: 20 }, (_, index) => photo(index, { title: `mug-${index}.jpg` }));
    for (const ref of refs) await recordWatchedFolderDelivery({ ...project, refs: [ref], at: 1_800_000_000_000 });
    expect(Object.keys(read().heads)).toHaveLength(20);
    expect(read().receiptId).toBe(WATCHED_FOLDER_DELIVERY_ID);
    const raw = JSON.stringify(read());
    expect(raw).not.toMatch(/mug-|\.jpg|output|\//u);
  });

  it('stores nothing for no photos', async () => {
    expect(await recordWatchedFolderDelivery({ ...project, refs: [], at: 1 })).toBe(false);
    expect(read()).toBeNull();
  });
});

describe('deliveredPhotoIds', () => {
  const docs = [photo(1), photo(2), photo(3)];
  it('uses the written list for folder and ZIP deliveries', async () => {
    expect(deliveredPhotoIds(docs, { termination: 'stopped', unrequested: 1, summary: { total: 3, succeeded: 2, failed: [] },
      delivery: { kind: 'folder', written: ['photo-1', 'photo-2'], skipped: [] } })).toEqual(['photo-1', 'photo-2']);
  });
  it('counts browser downloads only when every photo was requested or failed', async () => {
    const failed = [{ id: 'photo-2', title: 'Photo 2.jpg', reason: 'x' }];
    expect(deliveredPhotoIds(docs, { termination: 'completed', unrequested: 0, summary: { total: 3, succeeded: 2, failed } }))
      .toEqual(['photo-1', 'photo-3']);
    expect(deliveredPhotoIds(docs, { termination: 'stopped', unrequested: 1, summary: { total: 3, succeeded: 1, failed: [] } }))
      .toEqual([]);
  });
});
