import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { methodSampleWitness, type MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { projectPhotoPreviewFile } from './projectGridThumbnails';
import { decodeProjectPhotoForBrandMarks } from './projectPhotoBrandRaster';
import { readValidPhotoPrep, writeProjectPhotoPrep } from './projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from './types';

// The grid thumbnail, the prep cache witness and the brand-mark learn raster read linked originals through
// readLinkedFile. Each is checked against main's copy of its read (the oracles below) for every handle state.
const seam = vi.hoisted(() => ({ calls: 0, snapshotFile: new File(['s'], 'snap.png', { type: 'image/png' }) }));

vi.mock('./linkedSource', async importOriginal => {
  const real = await importOriginal<typeof import('./linkedSource')>();
  return { ...real, readLinkedFile: (...args: Parameters<typeof real.readLinkedFile>) => { seam.calls++; return real.readLinkedFile(...args); } };
});
vi.mock('./projectDocuments', async importOriginal => ({
  ...await importOriginal<typeof import('./projectDocuments')>(),
  projectDocumentToFile: async () => seam.snapshotFile,
  loadProjectDocumentFittedComposite: async () => null,
}));

type State = 'granted' | 'denied' | 'prompt' | 'no-query' | 'NotFoundError' | 'NotAllowedError' | 'SecurityError' | 'TypeError' | 'query-throws';
const STATES: State[] = ['granted', 'denied', 'prompt', 'no-query', 'NotFoundError', 'NotAllowedError', 'SecurityError', 'TypeError', 'query-throws'];
const BYTES = new Uint8Array([1, 2, 3]);
const FILE = new File([BYTES], 'photo.jpg', { type: 'image/jpeg', lastModified: 7 });

function fakeHandle(state: State) {
  const failure = state === 'NotFoundError' || state === 'NotAllowedError' || state === 'SecurityError' ? new DOMException('gone', state)
    : state === 'TypeError' ? new TypeError('broken') : null;
  const queryFailure = new Error('query broke');
  const handle = {
    kind: 'file', name: 'photo.jpg',
    queryPermission: vi.fn(async (): Promise<PermissionState> => {
      if (state === 'query-throws') throw queryFailure;
      return state === 'denied' ? 'denied' : state === 'prompt' ? 'prompt' : 'granted';
    }),
    requestPermission: vi.fn(async (): Promise<PermissionState> => 'granted'),
    getFile: vi.fn(async () => { if (failure) throw failure; return FILE; }),
  };
  if (state === 'no-query') delete (handle as Partial<typeof handle>).queryPermission;
  return handle;
}

function photo(handle: object, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return { id: 'photo', title: 'Photo', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail: null,
    source: { kind: 'handle', handle: handle as FileSystemFileHandle }, ...extra };
}

async function settle(run: () => Promise<unknown>): Promise<{ value?: unknown; rejects?: unknown }> {
  try { return { value: await run() }; } catch (rejects) { return { rejects }; }
}

function calls(handle: ReturnType<typeof fakeHandle>) {
  return { query: handle.queryPermission?.mock.calls.length ?? 0, getFile: handle.getFile.mock.calls.length };
}

afterEach(() => {
  seam.calls = 0;
  vi.unstubAllGlobals();
});

// main's projectPhotoPreviewFile handle branch (image/jpeg files return as read).
async function mainPreviewFile(handle: FileSystemFileHandle): Promise<File | null> {
  if (!handle.queryPermission || await handle.queryPermission({ mode: 'read' }) !== 'granted') return null;
  return handle.getFile();
}

describe('projectGridThumbnails projectPhotoPreviewFile (query only; no queryPermission = not read; open failures reject)', () => {
  it.each(STATES)('%s matches main through readLinkedFile once', async state => {
    const oracle = fakeHandle(state);
    const expected = await settle(() => mainPreviewFile(oracle as unknown as FileSystemFileHandle));
    const handle = fakeHandle(state);
    const actual = await settle(() => projectPhotoPreviewFile(photo(handle)));
    expect(actual).toEqual(expected);
    if (expected.rejects) expect(Object.getPrototypeOf(actual.rejects)).toBe(Object.getPrototypeOf(expected.rejects));
    expect(calls(handle)).toEqual(calls(oracle));
    expect(handle.requestPermission).not.toHaveBeenCalled();
    expect(seam.calls).toBe(1);
  });

  it('rejects with the very error getFile rejected with', async () => {
    for (const state of ['NotFoundError', 'NotAllowedError', 'TypeError'] as const) {
      const handle = fakeHandle(state);
      const error = await handle.getFile().catch((reason: unknown) => reason);
      handle.getFile.mockRejectedValueOnce(error);
      await expect(projectPhotoPreviewFile(photo(handle))).rejects.toBe(error);
    }
  });

  it('a snapshot source reads its composite without readLinkedFile', async () => {
    const snapshot = photo({}, { source: { kind: 'snapshot', tileDocumentId: 'tile' } });
    expect(await projectPhotoPreviewFile(snapshot)).toBe(seam.snapshotFile);
    expect(seam.calls).toBe(0);
  });
});

// main's verifyHandleUnchanged handle branch without checkedFiles.
async function mainVerify(handle: FileSystemFileHandle, witness: MethodSampleWitness): Promise<boolean> {
  try {
    if (await handle.queryPermission?.({ mode: 'read' }) !== 'granted') return false;
    const file = await handle.getFile();
    if (witness.revision !== `file:${file.lastModified}:${file.size}`) return false;
    return await sha256Bytes(new Uint8Array(await file.arrayBuffer())) === witness.originalByteDigest;
  } catch { return false; }
}

describe('projectPhotoPrepStore linked witness (query only; no queryPermission = not read; failures = miss)', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('navigator', { storage: { estimate: async () => ({ usage: 0, quota: 3_000_000_000 }) } });
  });

  async function storedRow(handle: object) {
    const hash = await sha256Bytes(BYTES);
    const ref = photo(handle, { sourceByteHash: hash, revisionAtAdd: 1, width: 80, height: 80 });
    const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 2, documents: [ref] };
    const [example] = await sampleTestSources(1);
    const witness = (await methodSampleWitness(ref.id, { ...example!, identity: ref.id,
      decoder: 'browser-srgb-file-v1', revision: `file:${FILE.lastModified}:${FILE.size}`, originalByteDigest: hash }))!;
    // A row in the shape main writes today.
    expect(await writeProjectPhotoPrep(project, ref, { witness })).toBe(true);
    return { project, witness };
  }

  it.each(STATES)('%s reads a stored row exactly as main through readLinkedFile once', async state => {
    const oracle = fakeHandle(state);
    const handle = fakeHandle(state);
    const { project, witness } = await storedRow(handle);
    const expected = await mainVerify(oracle as unknown as FileSystemFileHandle, witness);
    expect(expected).toBe(state === 'granted');
    const queriesBefore = calls(handle).query;
    const read = await readValidPhotoPrep(project, 'photo');
    if (expected) expect(read).toMatchObject({ witness });
    else expect(read).toBeNull();
    expect({ ...calls(handle), query: calls(handle).query - queriesBefore }).toEqual(calls(oracle));
    expect(handle.requestPermission).not.toHaveBeenCalled();
    expect(seam.calls).toBe(1);
  });

  it('a changed file on disk still misses', async () => {
    const handle = fakeHandle('granted');
    const { project } = await storedRow(handle);
    handle.getFile.mockResolvedValueOnce(new File([new Uint8Array([3, 2, 1])], 'photo.jpg', { lastModified: 7 }));
    expect(await readValidPhotoPrep(project, 'photo')).toBeNull();
    expect(seam.calls).toBe(1);
  });

  it('checked files skip the read entirely', async () => {
    const handle = fakeHandle('granted');
    const { project, witness } = await storedRow(handle);
    const ref = project.documents[0]!;
    const read = await readValidPhotoPrep(project, 'photo', { checkedFiles: new Map([[ref, { file: FILE, digest: witness.originalByteDigest }]]) });
    expect(read).toMatchObject({ witness });
    expect(handle.getFile).not.toHaveBeenCalled();
    expect(seam.calls).toBe(0);
  });
});

// main's decodeProjectPhotoForBrandMarks handle branch up to the decode, which records the file it was given.
async function mainBrandRaster(handle: FileSystemFileHandle, decode: (file: Blob) => Promise<unknown>, verifiedFile?: File): Promise<unknown> {
  try {
    if (!verifiedFile && await handle.queryPermission?.({ mode: 'read' }) !== 'granted') return null;
    const file = verifiedFile ?? await handle.getFile();
    return await decode(file);
  } catch {
    return null;
  }
}

describe('projectPhotoBrandRaster learn raster (query only unless verified; no queryPermission = not read; failures = null)', () => {
  function stubDecode() {
    const decoded: Blob[] = [];
    // createImageBitmap failing makes the decode return null after recording which file it saw.
    vi.stubGlobal('createImageBitmap', vi.fn(async (file: Blob) => { decoded.push(file); throw new Error('no decoder here'); }));
    return decoded;
  }

  it.each(STATES)('%s matches main through readLinkedFile once', async state => {
    const oracle = fakeHandle(state);
    const oracleDecoded: Blob[] = [];
    const expected = await mainBrandRaster(oracle as unknown as FileSystemFileHandle, async file => { oracleDecoded.push(file); return null; });
    const decoded = stubDecode();
    const handle = fakeHandle(state);
    expect(await decodeProjectPhotoForBrandMarks(photo(handle))).toBe(expected);
    expect(decoded).toEqual(oracleDecoded);
    expect(calls(handle)).toEqual(calls(oracle));
    expect(handle.requestPermission).not.toHaveBeenCalled();
    expect(seam.calls).toBe(1);
  });

  it.each(STATES)('%s with a verified file skips the check and the read, as main does', async state => {
    const verified = new File([BYTES], 'verified.jpg', { type: 'image/jpeg' });
    const decoded = stubDecode();
    const handle = fakeHandle(state);
    expect(await decodeProjectPhotoForBrandMarks(photo(handle), verified)).toBeNull();
    expect(decoded).toEqual([verified]);
    expect(calls(handle)).toEqual({ query: 0, getFile: 0 });
    expect(seam.calls).toBe(1);
  });

  it('a snapshot source never reaches readLinkedFile', async () => {
    expect(await decodeProjectPhotoForBrandMarks({ source: { kind: 'snapshot', tileDocumentId: 'tile' } })).toBeNull();
    expect(seam.calls).toBe(0);
  });
});
