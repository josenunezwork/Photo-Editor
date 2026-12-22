// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

const handle = vi.hoisted(() => ({ projectRecord: vi.fn() }));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => handle);

import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import { exportContentKeysFromRecord, writeExportRecord } from '@/lib/library/exportRecord/exportRecordWriter';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { EXPORT_RECORD_RE_READ_DEBOUNCE_MS, NO_EXPORT_RECORD, useExportRecord } from './useExportRecord';

const H = (c: string) => c.repeat(64);
const project = { id: 'project-1', createdAt: 7 };
const photo = (tile: string, versions = 0): LibraryDocumentRef => ({
  id: 'a', title: 'a', addedAt: 1, width: 10, height: 10, thumbnail: null, layerCount: 1,
  source: { kind: 'snapshot', tileDocumentId: tile, fidelity: 'editable' },
  ...(versions > 0 ? { versions: Array.from({ length: versions }, (_, index) => ({ id: `v${index}` })) } : {}),
}) as LibraryDocumentRef;
const exportedPhoto = photo('kept');
const documents = [exportedPhoto];
// The key the export wrote: the kept look's digest bound to the photo's head when it was written.
const keyAtExport = await exportContentKeysFromRecord(async () => ({
  readPhotoLatest: async () => ({ rows: [{ refId: 'a', kept: { outputDigest: H('1') } }], unreadable: 0, truncated: false }),
}) as unknown as Pick<ProjectRecordDb, 'readPhotoLatest'>)({ projectId: project.id, projectCreatedAt: project.createdAt }, [exportedPhoto]);
const exportedRow = { type: 'exported', seq: 1, at: 1, refId: 'a', receiptId: 'r', fileName: 'a.png', fileDigest: H('f'), fileByteLength: 1, contentKey: keyAtExport.get('a') };
const finishedRow = { type: 'export-finished', seq: 2, at: 2, refId: null, receiptId: 'r', destination: 'folder', outcome: 'completed',
  inProject: 1, asked: 1, written: 1, failed: 0, notReached: 0, leftOut: 0, unhashed: 0 };

function db(over: { unreadable?: number; latest?: string | null } = {}) {
  return {
    readEventsOfType: vi.fn(async (_project: unknown, type: string) => ({
      rows: type === 'exported' ? [exportedRow] : [finishedRow], unreadable: type === 'exported' ? over.unreadable ?? 0 : 0, truncated: false,
    })),
    readPhotoLatest: vi.fn(async () => ({ rows: [{ refId: 'a', kept: { outputDigest: over.latest === undefined ? H('1') : over.latest } }], unreadable: 0, truncated: false })),
  };
}

// A read passes through a lazy import and a digest, which finish in real time, not in a set number of microtasks. A test
// that holds the hook's clock still waits for them with the timer taken here, before any fake one.
const realSetTimeout = globalThis.setTimeout;
const realPause = (ms = 20) => act(async () => { await new Promise(resolve => realSetTimeout(resolve, ms)); });
/** Waits in real time until `check` passes, without moving a fake clock (`waitFor` would advance it). */
async function landed(check: () => void) {
  const until = performance.now() + 10_000;
  for (;;) {
    try { check(); return; } catch (error) { if (performance.now() > until) throw error; }
    await realPause(1);
  }
}

beforeAll(async () => { await import('@/lib/automation/project/record/projectRecordHandle'); });
beforeEach(() => { handle.projectRecord.mockReset(); localStorage.clear(); });
afterEach(cleanup);

it('reads the photos that would come out the same and the last export', async () => {
  handle.projectRecord.mockReturnValue(db());
  const { result } = renderHook(() => useExportRecord(project, documents));
  expect(result.current).toBe(NO_EXPORT_RECORD);
  await waitFor(() => expect([...result.current.sameContent]).toEqual(['a']));
  expect(result.current.last?.files).toEqual([{ photoId: 'a', fileName: 'a.png' }]);
  expect(result.current.writtenNames.get('')?.byPhoto.get('a')).toEqual(['a.png']);
});

it('stays empty when the record cannot be loaded', async () => {
  handle.projectRecord.mockImplementation(() => { throw new Error('no database'); });
  const { result } = renderHook(() => useExportRecord(project, documents));
  await waitFor(() => expect(handle.projectRecord).toHaveBeenCalled());
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(result.current).toBe(NO_EXPORT_RECORD);
});

it('says nothing is the same when an export row is unreadable', async () => {
  const made = db({ unreadable: 1 });
  handle.projectRecord.mockReturnValue(made);
  const { result } = renderHook(() => useExportRecord(project, documents));
  await waitFor(() => expect(made.readEventsOfType).toHaveBeenCalledTimes(2));
  await new Promise(resolve => setTimeout(resolve, 10));
  expect(result.current).toBe(NO_EXPORT_RECORD);
});

it('reads again once an export has written its record', async () => {
  const before = db({ latest: H('2') });
  handle.projectRecord.mockReturnValue(before);
  const { result } = renderHook(() => useExportRecord(project, documents));
  await waitFor(() => expect(result.current.last).not.toBeNull());
  expect(result.current.sameContent.size).toBe(0);
  handle.projectRecord.mockReturnValue(db());
  await writeExportRecord({ port: () => Promise.reject(new Error('none')), project: { projectId: 'x', projectCreatedAt: 1 }, receiptId: 'r2',
    destination: 'downloads', outcome: 'completed', projectPhotoIds: [], askedIds: [], result: null,
    tee: { deps: { resolveFile: async () => null, download: () => {} }, settle: async () => ({ files: [], unhashed: 0, handedOff: [] }) },
    contentKeys: Promise.resolve(new Map()) });
  await waitFor(() => expect([...result.current.sameContent]).toEqual(['a']));
});

it('counts a photo retouched by hand after Keep as changed, though its kept look is the one written', async () => {
  handle.projectRecord.mockReturnValue(db());
  const { result, rerender } = renderHook(({ now }) => useExportRecord(project, now), { initialProps: { now: documents } });
  await waitFor(() => expect([...result.current.sameContent]).toEqual(['a']));
  // A retouch saves a new head; the kept result (and its digest) stays the same.
  rerender({ now: [photo('retouched', 1)] });
  await waitFor(() => expect(result.current.last).not.toBeNull());
  expect(result.current.sameContent.size).toBe(0);
  rerender({ now: documents });
  await waitFor(() => expect([...result.current.sameContent]).toEqual(['a']));
});

it('debounces rapid head changes into one re-read instead of reading on every Keep', async () => {
  vi.useFakeTimers();
  try {
    const made = db();
    handle.projectRecord.mockReturnValue(made);
    const { result, rerender } = renderHook(({ now }) => useExportRecord(project, now), { initialProps: { now: documents } });
    // Initial mount reads immediately.
    await landed(() => expect([...result.current.sameContent]).toEqual(['a']));
    expect(made.readEventsOfType).toHaveBeenCalledTimes(2);
    expect(made.readPhotoLatest).toHaveBeenCalledTimes(1);

    // 20 rapid head changes (like Keep All) must trigger 0 reads while they arrive.
    for (let i = 1; i <= 20; i += 1) {
      rerender({ now: [photo(`kept-${i}`, i)] });
      await act(async () => { vi.advanceTimersByTime(50); });
    }
    await realPause();
    expect(made.readEventsOfType).toHaveBeenCalledTimes(2);
    expect(made.readPhotoLatest).toHaveBeenCalledTimes(1);

    // One debounce window after the last change runs exactly one re-read.
    await act(async () => {
      vi.advanceTimersByTime(EXPORT_RECORD_RE_READ_DEBOUNCE_MS);
    });
    await landed(() => expect(result.current.last).not.toBeNull());
    expect(made.readEventsOfType).toHaveBeenCalledTimes(4);
    expect(made.readPhotoLatest).toHaveBeenCalledTimes(2);
    expect(result.current.sameContent.size).toBe(0);
  } finally {
    vi.useRealTimers();
  }
});

it('aborts an in-flight read before readPhotoLatest and hashing when heads move or it unmounts', async () => {
  type PageAnswer = { rows: unknown[]; unreadable: number; truncated: boolean };
  const pendingExported: ((v: PageAnswer) => void)[] = [];
  const readPhotoLatest = vi.fn(async () => ({ rows: [{ refId: 'a', kept: { outputDigest: H('1') } }], unreadable: 0, truncated: false }));
  const readEventsOfType = vi.fn((_project: unknown, type: string) => {
    if (type === 'exported') return new Promise<PageAnswer>(resolve => { pendingExported.push(resolve); });
    return Promise.resolve({ rows: [finishedRow], unreadable: 0, truncated: false });
  });
  handle.projectRecord.mockReturnValue({ readEventsOfType, readPhotoLatest });

  const digestSpy = vi.spyOn(crypto.subtle, 'digest');
  // The hook's clock stands still, so the head always moves inside the window of the mount's read.
  vi.useFakeTimers();
  try {
    const { rerender, unmount } = renderHook(({ now }) => useExportRecord(project, now), { initialProps: { now: documents } });
    await landed(() => expect(pendingExported).toHaveLength(1));

    // Move a head while the first read is still waiting on readEventsOfType: it must be aborted before readPhotoLatest or hashing.
    rerender({ now: [photo('moved', 1)] });
    // Resolve the stale page 1 as truncated; page 2 must never be requested and readPhotoLatest/digest must never run.
    pendingExported[0]!({ rows: [exportedRow], unreadable: 0, truncated: true });
    await realPause();
    expect(readEventsOfType).toHaveBeenCalledTimes(2);
    expect(readPhotoLatest).not.toHaveBeenCalled();
    expect(digestSpy).not.toHaveBeenCalled();

    // Unmount before the debounced re-read fires: nothing else starts.
    unmount();
    vi.advanceTimersByTime(EXPORT_RECORD_RE_READ_DEBOUNCE_MS + 50);
    await realPause();
    expect(readEventsOfType).toHaveBeenCalledTimes(2);
    expect(readPhotoLatest).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
    digestSpy.mockRestore();
  }
});

it('reads at once on a lone change after a quiet spell, as before the debounce', async () => {
  vi.useFakeTimers();
  try {
    const made = db();
    handle.projectRecord.mockReturnValue(made);
    const { result, rerender } = renderHook(({ now }) => useExportRecord(project, now), { initialProps: { now: documents } });
    await landed(() => expect(result.current.last).not.toBeNull());
    expect(made.readEventsOfType).toHaveBeenCalledTimes(2);
    await act(async () => { vi.advanceTimersByTime(EXPORT_RECORD_RE_READ_DEBOUNCE_MS); });
    // One Keep after a quiet spell: the read starts without waiting out the window.
    rerender({ now: [photo('kept-once', 1)] });
    await landed(() => expect(made.readEventsOfType).toHaveBeenCalledTimes(4));
  } finally {
    vi.useRealTimers();
  }
});
