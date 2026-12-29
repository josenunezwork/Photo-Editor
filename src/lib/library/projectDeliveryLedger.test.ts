import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PROJECT_DELIVERY_LEDGER_KEY,
  PROJECT_DELIVERY_PROJECT_LIMIT,
  captureDeliveryHeads,
  deliveredPhotoIds,
  diffProjectDeliveryState,
  isAsDelivered,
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

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe('photoDeliveryHeadWitness', () => {
  it('changes when the head changes and stays put for editorial metadata', () => {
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

  it('marks photos changed after renaming or renumbering, without storing names or codes', () => {
    const refs = [photo(1, { title: '4702-1', product: { sku: '4702' } }), photo(2, { title: '4900-1', product: { sku: '4900' } })];
    expect(record(refs)).toBe(true);
    const renamed = [photo(1, { title: '4821-1', product: { sku: '4821' } }), refs[1]!];
    const state = diffProjectDeliveryState(renamed, readProjectDeliveryHeads(project.projectId, project.projectCreatedAt));
    expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-1']);
    expect(state.unchangedExportedCount).toBe(1);
    const raw = localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)!;
    expect(raw).not.toContain('4702');
    expect(raw).not.toContain('4821');
  });
});

describe('project delivery ledger', () => {
  it('finds exactly the changed or new photos after a 300-photo delivery', () => {
    const refs = Array.from({ length: 300 }, (_, index) => photo(index));
    expect(record(refs)).toBe(true);
    const next = refs.slice();
    next[3] = { ...next[3]!, source: { kind: 'snapshot', tileDocumentId: 'tile-kept-look', fidelity: 'editable' } };
    next[40] = { ...next[40]!, versions: [{ id: 'v1' } as never] };
    next[77] = { ...next[77]!, revisionAtAdd: 9 };
    next[150] = { ...next[150]!, rating: 4 };
    next.splice(200, 1, { ...next[200]!, width: 2000, height: 2000 });
    next.push(photo(300));
    const state = diffProjectDeliveryState(next, readProjectDeliveryHeads(project.projectId, project.projectCreatedAt));
    expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-3', 'photo-40', 'photo-77', 'photo-200', 'photo-300']);
    expect(state.unchangedExportedCount).toBe(296);
    expect(state.neverExportedCount).toBe(1);
    expect(state.lastReceiptId).toBe('receipt-1');
  });

  it('merges a later partial delivery onto earlier heads and only counts delivered photos', () => {
    const refs = [photo(1), photo(2), photo(3)];
    record(refs);
    const edited = [photo(1, { revisionAtAdd: 8 }), photo(2, { revisionAtAdd: 8 }), photo(3)];
    recordProjectDeliveryHeads({ ...project, receiptId: 'receipt-2', at: 1_800_000_000_500,
      heads: captureDeliveryHeads(edited), delivered: ['photo-1'] });
    const state = diffProjectDeliveryState(edited, readProjectDeliveryHeads(project.projectId, project.projectCreatedAt));
    expect(state.changedOrNew.map(ref => ref.id)).toEqual(['photo-2']);
    expect(state.lastReceiptId).toBe('receipt-2');
  });

  it('ignores a project incarnation with the same id and a different creation time', () => {
    record([photo(1)]);
    expect(readProjectDeliveryHeads(project.projectId, project.projectCreatedAt + 1)).toBeNull();
    const state = diffProjectDeliveryState([photo(1)], null);
    expect(state.changedOrNew).toHaveLength(1);
    expect(state.neverExportedCount).toBe(1);
  });

  it('keeps only the most recently delivered projects', () => {
    for (let index = 0; index <= PROJECT_DELIVERY_PROJECT_LIMIT; index += 1) {
      record([photo(1)], `receipt-${index}`, 1_800_000_000_000 + index, { projectId: `project-${index}`, projectCreatedAt: 1 });
    }
    expect(readProjectDeliveryHeads('project-0', 1)).toBeNull();
    expect(readProjectDeliveryHeads(`project-${PROJECT_DELIVERY_PROJECT_LIMIT}`, 1)).not.toBeNull();
    expect(readProjectDeliveryHeads('project-1', 1)).not.toBeNull();
  });

  it('reads corrupt or foreign data as empty and fails closed when storage refuses a write', () => {
    localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, '{not json');
    expect(readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)).toBeNull();
    localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify({ version: 2, projects: [] }));
    expect(readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)).toBeNull();
    vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
    expect(() => record([photo(1)])).not.toThrow();
    expect(record([photo(1)])).toBe(false);
  });

  it('keeps the newest projects when a full quota refuses the first writes', () => {
    const second = { projectId: 'project-2', projectCreatedAt: 1_700_000_000_001 };
    const more = [photo(1)];
    for (let n = 0; n < 4; n += 1) {
      record(more, `r${n}`, 1_800_000_000_000 + n, { projectId: `project-${n + 10}`, projectCreatedAt: 1_700_000_000_000 });
    }
    expect(record(more, 'r-new', 1_800_000_000_100, second)).toBe(true);
    const real = localStorage.setItem.bind(localStorage);
    let refused = 0;
    vi.spyOn(localStorage, 'setItem').mockImplementation((key, value) => {
      // The full list is too large; anything under three projects fits.
      if ((JSON.parse(value) as { projects: unknown[] }).projects.length > 2) { refused += 1; throw new DOMException('full', 'QuotaExceededError'); }
      real(key, value);
    });
    expect(record(more, 'r-newest', 1_800_000_000_200, project)).toBe(true);
    expect(refused).toBeGreaterThan(0);
    expect(readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)).not.toBeNull();
    expect(readProjectDeliveryHeads('project-10', 1_700_000_000_000)).toBeNull();
  });

  it('refuses records carrying paths, handles or fields outside the schema, on write and on read', () => {
    const heads = captureDeliveryHeads([photo(1)]);
    expect(recordProjectDeliveryHeads({ ...project, receiptId: 'r', at: 1, heads, delivered: ['photo-1'], path: '/Users/person' } as never)).toBe(false);
    expect(recordProjectDeliveryHeads({ ...project, projectId: 'a/b', receiptId: 'r', at: 1, heads, delivered: ['photo-1'] })).toBe(false);
    expect(recordProjectDeliveryHeads({ ...project, receiptId: 'r', at: 1,
      heads: new Map([['C:\\photos\\one.jpg', 'abc']]), delivered: ['C:\\photos\\one.jpg'] })).toBe(false);
    expect(recordProjectDeliveryHeads({ ...project, receiptId: 'r', at: -1, heads, delivered: ['photo-1'] })).toBe(false);
    expect(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)).toBeNull();

    record([photo(1)]);
    const stored = JSON.parse(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)!) as { projects: Record<string, unknown>[] };
    stored.projects[0] = { ...stored.projects[0], handle: {} };
    localStorage.setItem(PROJECT_DELIVERY_LEDGER_KEY, JSON.stringify(stored));
    expect(readProjectDeliveryHeads(project.projectId, project.projectCreatedAt)).toBeNull();
    const raw = JSON.stringify(stored);
    expect(raw).not.toContain('Photo 1');
  });

  it('notifies same-tab subscribers on a stored delivery', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeProjectDeliveryLedger(listener);
    record([photo(1)]);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    record([photo(2)], 'receipt-2');
    expect(listener).toHaveBeenCalledTimes(1);
  });
});

describe('recordWatchedFolderDelivery', () => {
  const read = () => readProjectDeliveryHeads(project.projectId, project.projectCreatedAt);

  it('takes a written photo off the changed list, and a later edit puts it back', () => {
    const refs = [photo(1), photo(2)];
    record(refs);
    const kept = [photo(1, { source: { kind: 'snapshot', tileDocumentId: 'tile-kept', fidelity: 'editable' } }), photo(2)];
    expect(diffProjectDeliveryState(kept, read()).changedOrNew.map(ref => ref.id)).toEqual(['photo-1']);
    expect(recordWatchedFolderDelivery({ ...project, refs: [kept[0]!], at: 1_800_000_000_500 })).toBe(true);
    expect(diffProjectDeliveryState(kept, read()).changedOrNew).toEqual([]);
    expect(read()?.receiptId).toBe('receipt-1');
    const edited = [{ ...kept[0]!, revisionAtAdd: 9 }, kept[1]!];
    expect(diffProjectDeliveryState(edited, read()).changedOrNew.map(ref => ref.id)).toEqual(['photo-1']);
  });

  it('records a project never exported here under a token that names no receipt, and stores no name or path', () => {
    const refs = Array.from({ length: 20 }, (_, index) => photo(index, { title: `mug-${index}.jpg` }));
    for (const ref of refs) recordWatchedFolderDelivery({ ...project, refs: [ref], at: 1_800_000_000_000 });
    expect(Object.keys(read()!.heads)).toHaveLength(20);
    expect(read()!.receiptId).toBe(WATCHED_FOLDER_DELIVERY_ID);
    const raw = localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)!;
    expect(raw).not.toMatch(/mug-|\.jpg|output|\//u);
  });

  it('stores nothing for no photos', () => {
    expect(recordWatchedFolderDelivery({ ...project, refs: [], at: 1 })).toBe(false);
    expect(localStorage.getItem(PROJECT_DELIVERY_LEDGER_KEY)).toBeNull();
  });
});

describe('deliveredPhotoIds', () => {
  const docs = [photo(1), photo(2), photo(3)];
  it('uses the written list for folder and ZIP deliveries', () => {
    expect(deliveredPhotoIds(docs, { termination: 'stopped', unrequested: 1, summary: { total: 3, succeeded: 2, failed: [] },
      delivery: { kind: 'folder', written: ['photo-1', 'photo-2'], skipped: [] } })).toEqual(['photo-1', 'photo-2']);
  });
  it('counts browser downloads only when every photo was requested or failed', () => {
    const failed = [{ id: 'photo-2', title: 'Photo 2.jpg', reason: 'x' }];
    expect(deliveredPhotoIds(docs, { termination: 'completed', unrequested: 0, summary: { total: 3, succeeded: 2, failed } }))
      .toEqual(['photo-1', 'photo-3']);
    expect(deliveredPhotoIds(docs, { termination: 'stopped', unrequested: 1, summary: { total: 3, succeeded: 1, failed: [] } }))
      .toEqual([]);
  });
});
