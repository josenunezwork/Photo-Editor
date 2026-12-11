import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { photoMeasurementFileKey } from '@/lib/library/photoMeasurementCache';
import { PHOTO_TRIAGE_COPY, type PhotoTriageResult } from '@/lib/library/projectPhotoTriage';
import type { ProjectPhotoFileCheck } from '@/lib/library/projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { learnProjectBrandMarks } from './project-methods-lazy/projectMethodBrandMarks';
import { flagProjectTriage } from './projectTriageReview';
import { loadOriginalVersionPreview } from './version-review-lazy/originalVersionPreview';

// The three project readers that opened linked files themselves: triage's stale-photo check before a flag change,
// brand marks' byte digest for its cache key, and the version review's original preview.
const seam = vi.hoisted(() => ({
  calls: 0, project: null as LibraryProject | null, checked: null as ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck> | null,
  probed: null as File | null, stop: new Error('stop after the cache key'), probeStop: new Error('stop after the read'),
}));

vi.mock('@/lib/library/linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('@/lib/library/linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.calls++; return real.readLinkedFile(...args); } };
});
vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(),
  loadProjectStrict: async () => seam.project,
  mutateProject: async () => ({ status: 'changed', project: seam.project }),
}));
vi.mock('@/lib/library/projectPhotoPrepStore', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/projectPhotoPrepStore')>(),
  // Brand marks hands the files it checked to the prep read; stop there.
  readValidPhotoPreps: async (_project: unknown, _ids: unknown, options: { checkedFiles: ReadonlyMap<LibraryDocumentRef, ProjectPhotoFileCheck> }) => {
    seam.checked = options.checkedFiles;
    throw seam.stop;
  },
}));
vi.mock('@/lib/image/fastHeaderProbe', () => ({ probeImageDimensionsFast: async (file: File) => { seam.probed = file; throw seam.probeStop; } }));

afterEach(() => {
  seam.calls = 0; seam.project = null; seam.checked = null; seam.probed = null;
  useProjectTriageStore.setState({ view: null });
});

type State = 'granted' | 'query-denied' | 'no-query' | 'NotFoundError' | 'NotAllowedError' | 'TypeError' | 'query-throws';
const STATES: State[] = ['granted', 'query-denied', 'no-query', 'NotFoundError', 'NotAllowedError', 'TypeError', 'query-throws'];
const FILE = new File(['abc'], 'photo.jpg', { type: 'image/jpeg', lastModified: 7 });

function fakeHandle(state: State) {
  const failure = state === 'NotFoundError' || state === 'NotAllowedError' ? new DOMException('gone', state)
    : state === 'TypeError' ? new TypeError('broken') : null;
  const queryFailure = new Error('query broke');
  const handle = {
    kind: 'file', name: 'photo.jpg',
    queryPermission: vi.fn(async (): Promise<PermissionState> => {
      if (state === 'query-throws') throw queryFailure;
      return state === 'query-denied' ? 'denied' : 'granted';
    }),
    requestPermission: vi.fn(async () => 'denied'),
    getFile: vi.fn(async () => { if (failure) throw failure; return FILE; }),
  };
  if (state === 'no-query') {
    delete (handle as Partial<typeof handle>).queryPermission;
    delete (handle as Partial<typeof handle>).requestPermission;
  }
  return { handle, error: failure ?? (state === 'query-throws' ? queryFailure : null) };
}

function photo(handle: object): LibraryDocumentRef {
  return { id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'handle', handle: handle as FileSystemFileHandle } };
}

function project(ref: LibraryDocumentRef): LibraryProject {
  return { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [ref] };
}

async function settle(run: () => Promise<unknown>): Promise<{ value?: unknown; rejects?: unknown }> {
  try { return { value: await run() }; } catch (rejects) { return { rejects }; }
}

describe('projectTriageReview flagProjectTriage (no read check: every state reads)', () => {
  it.each(STATES)('%s gives main\'s message through readLinkedFile once', async state => {
    const { handle } = fakeHandle(state);
    seam.project = project(photo(handle));
    const change = { createdAt: 1, flag: 'pick' as const,
      targets: [{ id: 'photo', sourceKey: '', previous: undefined, fileKey: photoMeasurementFileKey(FILE) }] };
    useProjectTriageStore.setState({ view: { projectId: 'project', createdAt: 1, token: {}, phase: 'ready', done: 1, total: 1,
      result: { photos: [{ id: 'photo' }] } as unknown as PhotoTriageResult, offer: change, undo: null, message: null, busy: false } });
    await flagProjectTriage();
    // main: getFile ran with no check; any rejection fell into the catch.
    const ok = state === 'granted' || state === 'query-denied' || state === 'no-query' || state === 'query-throws';
    expect(useProjectTriageStore.getState().view?.message).toBe(ok ? PHOTO_TRIAGE_COPY.flagsSaved : PHOTO_TRIAGE_COPY.flagFailed);
    expect(handle.getFile).toHaveBeenCalledOnce();
    if (state !== 'no-query') expect(handle.queryPermission).not.toHaveBeenCalled();
    expect(seam.calls).toBe(1);
  });

  it('a changed file still refuses the flag', async () => {
    const { handle } = fakeHandle('granted');
    seam.project = project(photo(handle));
    const change = { createdAt: 1, flag: 'pick' as const, targets: [{ id: 'photo', sourceKey: '', previous: undefined, fileKey: 'other' }] };
    useProjectTriageStore.setState({ view: { projectId: 'project', createdAt: 1, token: {}, phase: 'ready', done: 1, total: 1,
      result: { photos: [{ id: 'photo' }] } as unknown as PhotoTriageResult, offer: change, undo: null, message: null, busy: false } });
    await flagProjectTriage();
    expect(useProjectTriageStore.getState().view?.message).toBe(PHOTO_TRIAGE_COPY.flagFailed);
  });
});

describe('projectMethodBrandMarks learnProjectBrandMarks hashHandles (query-only; no queryPermission = not granted)', () => {
  it.each(STATES)('%s hashes exactly as main through readLinkedFile once', async state => {
    const { handle } = fakeHandle(state);
    const ref = photo(handle);
    const outcome = await settle(() => learnProjectBrandMarks(project(ref)));
    expect(outcome.rejects).toBe(seam.stop);
    if (state === 'granted') {
      expect(seam.checked?.get(ref)).toEqual({ file: FILE, digest: await sha256Bytes(new Uint8Array(await FILE.arrayBuffer())) });
    } else {
      // main: not granted (including no queryPermission) or any rejection = this photo is not hashed.
      expect(seam.checked?.has(ref)).toBe(false);
    }
    expect(handle.getFile).toHaveBeenCalledTimes(state === 'granted' || state === 'NotFoundError' || state === 'NotAllowedError' || state === 'TypeError' ? 1 : 0);
    expect(seam.calls).toBe(1);
  });

  it('an abort between the check and the read stops with the abort reason without reading', async () => {
    const { handle } = fakeHandle('granted');
    const controller = new AbortController();
    const reason = new Error('left');
    handle.queryPermission.mockImplementationOnce(async () => { controller.abort(reason); return 'granted'; });
    await expect(learnProjectBrandMarks(project(photo(handle)), undefined, controller.signal)).rejects.toBe(reason);
    expect(handle.getFile).not.toHaveBeenCalled();
    expect(seam.checked).toBeNull();
    expect(seam.calls).toBe(1);
  });

  it('an abort during a failed open stops with the abort reason', async () => {
    const { handle } = fakeHandle('NotFoundError');
    const controller = new AbortController();
    const reason = new Error('left');
    handle.getFile.mockImplementationOnce(async () => { controller.abort(reason); throw new DOMException('gone', 'NotFoundError'); });
    await expect(learnProjectBrandMarks(project(photo(handle)), undefined, controller.signal)).rejects.toBe(reason);
    expect(seam.checked).toBeNull();
  });
});

describe('originalVersionPreview loadOriginalVersionPreview (query-only; no queryPermission = granted)', () => {
  it.each(STATES)('%s gives main\'s outcome through readLinkedFile once', async state => {
    const { handle, error } = fakeHandle(state);
    const source = { tileDocumentId: '', title: 'Photo', originalHandle: handle as unknown as FileSystemFileHandle };
    const outcome = await settle(() => loadOriginalVersionPreview(source));
    if (state === 'granted' || state === 'no-query') {
      expect(outcome.rejects).toBe(seam.probeStop);
      expect(seam.probed).toBe(FILE);
    } else if (state === 'query-denied') {
      expect(outcome).toEqual({ value: null });
      expect(handle.getFile).not.toHaveBeenCalled();
    } else {
      expect(outcome.rejects).toBe(error);
    }
    expect(handle.requestPermission?.mock.calls.length ?? 0).toBe(0);
    // A second visit reuses the same pending read.
    await settle(() => loadOriginalVersionPreview(source));
    expect(handle.getFile.mock.calls.length).toBeLessThanOrEqual(1);
    expect(seam.calls).toBe(1);
  });

  it('a source without an original handle reads nothing', async () => {
    expect(await loadOriginalVersionPreview({ tileDocumentId: '', title: 'Photo' })).toBeNull();
    expect(seam.calls).toBe(0);
  });
});
