// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { LOCAL_METHOD_IMPLEMENTATION_DIGEST } from '@/lib/automation/generalImage/methodLocalCatalog';
import type { LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import type { MethodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { installPlatformHost, webPlatformHost, type PlatformFoldersSection } from '@/lib/platform/host/platformHost';
import type { LibraryDocumentRef, LibraryProject } from './types';

const ports = vi.hoisted(() => ({
  project: null as unknown,
  linkedReads: [] as { kind: string; prompt: boolean }[],
  decodes: [] as string[],
}));
vi.mock('./libraryDb', () => ({ loadProjectStrict: async () => ports.project }));
vi.mock('./libraryNotifications', () => ({ subscribeLibraryChanges: () => () => undefined }));
vi.mock('@/lib/shell/askIdleScheduler', () => ({
  isAskInputPending: () => false, shouldYieldAskSlice: () => false, noteAskUserInput: () => undefined,
}));
// Every linked read records its source kind and prompt flag; the real read still runs against the fake host.
vi.mock('./linkedSource', async importActual => {
  const actual = await importActual<typeof import('./linkedSource')>();
  return { ...actual, readLinkedFile: (source: LibraryDocumentRef['source'], options: { prompt: boolean }) => {
    ports.linkedReads.push({ kind: source.kind, prompt: options.prompt });
    return actual.readLinkedFile(source, options as never);
  } };
});
// The decode needs a browser canvas: a byte-derived 8x8 raster stands in, with the real file witness fields.
vi.mock('@/lib/automation/project/jobs/projectMethodSourceReader', async importActual => {
  const actual = await importActual<typeof import('@/lib/automation/project/jobs/projectMethodSourceReader')>();
  const decode = async (id: string, file: File): Promise<LocalMethodSource> => {
    const bytes = new Uint8Array(await file.arrayBuffer());
    const rgba = new Uint8Array(8 * 8 * 4).map((_, index) => index % 4 === 3 ? 255 : bytes[index % bytes.length]!);
    return { width: 8, height: 8, rgba, identity: id, revision: `file:${file.lastModified}:${file.size}`,
      decoder: actual.PROJECT_METHOD_FILE_DECODER, orientation: 1, profile: 'srgb',
      originalByteDigest: await sha256Bytes(bytes), originalByteLength: bytes.byteLength };
  };
  return { ...actual,
    readProjectMethodPixels: async (input: { kind: string; id: string; file: File }) => { ports.decodes.push(`pixels:${input.id}`); return decode(input.id, input.file); },
    readProjectMethodSource: async (_project: unknown, id: string, options: { file?: File }) => {
      ports.decodes.push(`source:${id}`);
      if (!options.file) throw new Error('no file');
      return decode(id, options.file);
    },
  };
});
vi.mock('./photoMeasurementWorker', () => ({ measurePhotoMessage: async () => ({ evidence: { measured: true } }) }));
vi.mock('./projectThumbnailRender', () => ({ renderProjectThumbnail: async () => null }));
vi.mock('./projectPhotoBrandRaster', () => ({ decodeProjectPhotoForBrandMarks: async () => null }));

import { startProjectIdlePrep } from './projectPhotoPrepScheduler';
import { prepareProjectPhoto, type ProjectPhotoPrepRequest } from './projectPhotoPrep.worker';
import {
  projectPhotoPrepFolderCheckCount, projectPhotoPrepKey, readValidPhotoPrep, readVerifiedPhotoPrepClassical, writeProjectPhotoPrep,
} from './projectPhotoPrepStore';
import { clearProjectThumbnailCacheForTests, readCachedProjectThumbnail } from './projectThumbnailCache';
import { renderSharpGridThumbnail } from './projectGridThumbnails';

const GRANT = 'a'.repeat(32);
const OTHER_GRANT = 'b'.repeat(32);
const png = (seed: number, length = 24) => new Uint8Array(length).map((_, index) => (seed * 31 + index * 7) % 251);

interface FakeFolders { readonly files: Map<string, Uint8Array>; readonly counts: { read: number; write: number; other: number }; code?: string }

function fakeFolders(files: Record<string, Uint8Array>): FakeFolders {
  const state: FakeFolders = { files: new Map(Object.entries(files)), counts: { read: 0, write: 0, other: 0 } };
  const other = async () => { state.counts.other += 1; return { ok: false as const, code: 'failed' as const }; };
  const folders = {
    read: async ({ grantId, path }: { grantId: string; path: string }) => {
      state.counts.read += 1;
      if (state.code) return { ok: false as const, code: state.code };
      const bytes = state.files.get(`${grantId}/${path}`);
      return bytes ? { ok: true as const, value: bytes.slice() } : { ok: false as const, code: 'not-found' as const };
    },
    grants: async () => ({ ok: true as const, value: [{ id: GRANT, name: 'Shop' }, { id: OTHER_GRANT, name: 'Other' }] }),
    write: async () => { state.counts.write += 1; return { ok: false as const, code: 'denied' as const }; },
    pick: other, entries: other, reveal: other, watch: other, unwatch: other, forget: other,
    onChanged: () => () => undefined,
  } as unknown as PlatformFoldersSection;
  installPlatformHost({ ...webPlatformHost, folders });
  return state;
}

const base = { title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1, storageBytes: 100 };
const folderRef = async (id: string, path: string, bytes: Uint8Array, grantId = GRANT): Promise<LibraryDocumentRef> =>
  ({ ...base, id, sourceByteHash: await sha256Bytes(bytes), source: { kind: 'folder', grantId, path } });
const handleRef = async (id: string, bytes: Uint8Array): Promise<LibraryDocumentRef> => {
  const handle = { name: `${id}.png`, queryPermission: async () => 'granted',
    getFile: async () => new File([bytes.slice()], `${id}.png`, { type: 'image/png', lastModified: 7 }) };
  return { ...base, id, sourceByteHash: await sha256Bytes(bytes), source: { kind: 'handle', handle: handle as unknown as FileSystemFileHandle } };
};
const projectOf = (documents: LibraryDocumentRef[]): LibraryProject => ({ id: 'project', name: 'P', createdAt: 1, updatedAt: 1, documents });

class FakeWorker {
  static requests: ProjectPhotoPrepRequest[] = [];
  static replies: unknown[] = [];
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onerror: unknown = null;
  onmessageerror: unknown = null;
  terminated = false;
  postMessage(request: ProjectPhotoPrepRequest) {
    FakeWorker.requests.push(request);
    // The real worker body runs: its folder branch, hash refusal and measurementFileKey rule are under test.
    void prepareProjectPhoto(request).then(reply => { FakeWorker.replies.push(reply); this.onmessage?.({ data: reply }); });
  }
  terminate() { this.terminated = true; }
}

/** One idle-prep pass to completion: the scheduler retires its worker once nothing is pending. */
async function pass(project: LibraryProject): Promise<void> {
  ports.project = project;
  const workers: FakeWorker[] = [];
  const prep = startProjectIdlePrep(project, { visiblePhotoIds: () => [], workerFactory: () => {
    const worker = new FakeWorker();
    workers.push(worker);
    return worker as unknown as Worker;
  } });
  let quiet = 0;
  try {
    await vi.waitFor(() => {
      const busy = workers.some(worker => !worker.terminated);
      quiet = busy ? 0 : quiet + 1;
      if (quiet < 6) throw new Error('still preparing');
    }, { timeout: 8000, interval: 60 });
  } finally { prep.stop(); }
}

const folderRequests = () => FakeWorker.requests.filter(request => request.ref.source.kind === 'folder').map(request => request.ref.id);

// jsdom's Blob has no arrayBuffer(); the store and the worker both hash File bytes through it.
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Blob.prototype.arrayBuffer = function arrayBuffer(this: Blob) {
    return new Promise<ArrayBuffer>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result as ArrayBuffer);
      reader.onerror = () => reject(reader.error);
      reader.readAsArrayBuffer(this);
    });
  };
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  Object.defineProperty(navigator, 'storage', { configurable: true,
    value: { estimate: async () => ({ usage: 0, quota: 3_000_000_000 }) } });
  vi.stubGlobal('requestIdleCallback', undefined);
  FakeWorker.requests = [];
  FakeWorker.replies = [];
  ports.linkedReads = [];
  ports.decodes = [];
});
afterEach(() => {
  installPlatformHost(webPlatformHost);
  clearProjectThumbnailCacheForTests();
  vi.unstubAllGlobals();
});

describe('idle prep for desktop folder photos', () => {
  it('prepares and stores folder photos, then serves them from the store on the next pass', async () => {
    const bytesA = png(1); const bytesB = png(2); const bytesH = png(3);
    const host = fakeFolders({ [`${GRANT}/shoots/a.png`]: bytesA, [`${GRANT}/shoots/b.png`]: bytesB });
    const project = projectOf([await folderRef('a', 'shoots/a.png', bytesA), await folderRef('b', 'shoots/b.png', bytesB), await handleRef('h', bytesH)]);

    await pass(project);
    expect(folderRequests().sort()).toEqual(['a', 'b']);
    // The folder File travels with the request; a handle request keeps main's exact `{ ref, thumbnail }` shape.
    for (const request of FakeWorker.requests) {
      if (request.ref.source.kind === 'folder') expect(request.folderFile).toBeInstanceOf(File);
      else expect(Object.keys(request).sort()).toEqual(['ref', 'thumbnail']);
    }
    // The folder branch decodes the posted File directly; the handle still goes through readProjectMethodSource.
    expect(ports.decodes.sort()).toEqual(['pixels:a', 'pixels:b', 'source:h']);
    // Production path: one host read per folder photo per pass, none for the handle, never a prompt or a write.
    expect(host.counts.read).toBe(2);
    expect(ports.linkedReads.filter(read => read.kind !== 'folder')).toEqual([]);

    const firstReads = host.counts.read;
    const checks = projectPhotoPrepFolderCheckCount();
    const stored = await readValidPhotoPrep(project, 'a', { mattes: true });
    expect(projectPhotoPrepFolderCheckCount() - checks).toBe(1);
    expect(host.counts.read - firstReads).toBe(1);
    expect(stored?.witness.originalByteDigest).toBe(project.documents[0]!.sourceByteHash);
    expect(stored?.measurements).toEqual({ measured: true });
    // A folder File's lastModified is its read time: no file key that could never match again.
    expect(stored).not.toBeNull();
    expect(stored?.measurementFileKey).toBeUndefined();
    expect((await readValidPhotoPrep(project, 'h'))?.measurementFileKey).toBeTruthy();

    FakeWorker.requests = [];
    host.counts.read = 0;
    await pass(project);
    // Second pass: both rows verified from one query-only read each, no folder work for the worker.
    expect(folderRequests()).toEqual([]);
    expect(host.counts.read).toBe(2);
    expect(host.counts.write).toBe(0);
    expect(ports.linkedReads.some(read => read.prompt)).toBe(false);
  });

  it('never serves the old row for same-size other bytes, a moved file or another grant', async () => {
    const bytesA = png(1); const bytesB = png(2); const bytesC = png(4);
    const host = fakeFolders({ [`${GRANT}/a.png`]: bytesA, [`${GRANT}/b.png`]: bytesB, [`${GRANT}/c.png`]: bytesC });
    const [a, b, c] = [await folderRef('a', 'a.png', bytesA), await folderRef('b', 'b.png', bytesB), await folderRef('c', 'c.png', bytesC)];
    const project = projectOf([a, b, c]);
    await pass(project);
    expect(folderRequests().sort()).toEqual(['a', 'b', 'c']);
    for (const id of ['a', 'b', 'c']) expect(await readValidPhotoPrep(project, id)).not.toBeNull();

    // a: rewritten in place with the same size; b: moved to another path; c: same path under another grant.
    const rewritten = png(9);
    expect(rewritten.byteLength).toBe(bytesA.byteLength);
    host.files.set(`${GRANT}/a.png`, rewritten);
    host.files.set(`${GRANT}/moved/b.png`, bytesB);
    host.files.set(`${OTHER_GRANT}/c.png`, bytesC);
    const movedB: LibraryDocumentRef = { ...b, source: { kind: 'folder', grantId: GRANT, path: 'moved/b.png' } };
    const otherC: LibraryDocumentRef = { ...c, source: { kind: 'folder', grantId: OTHER_GRANT, path: 'c.png' } };
    const changed = projectOf([a, movedB, otherC]);
    expect(projectPhotoPrepKey(changed.id, movedB)).not.toBe(projectPhotoPrepKey(project.id, b));
    expect(projectPhotoPrepKey(changed.id, otherC)).not.toBe(projectPhotoPrepKey(project.id, c));
    expect(await readValidPhotoPrep(changed, 'a')).toBeNull();
    expect(await readValidPhotoPrep(changed, 'b')).toBeNull();
    expect(await readValidPhotoPrep(changed, 'c')).toBeNull();

    FakeWorker.requests = [];
    FakeWorker.replies = [];
    await pass(changed);
    // All three go back to the worker; the rewrite is refused by its hash check and never stored.
    expect(folderRequests().sort()).toEqual(['a', 'b', 'c']);
    expect(FakeWorker.replies).toContainEqual({ kind: 'skipped', reason: 'changed' });
    expect(await readValidPhotoPrep(changed, 'a')).toBeNull();
    expect((await readValidPhotoPrep(changed, 'b'))?.witness.originalByteDigest).toBe(b.sourceByteHash);
    expect((await readValidPhotoPrep(changed, 'c'))?.witness.originalByteDigest).toBe(c.sourceByteHash);
    expect(host.counts.write).toBe(0);
  });

  it.each([['denied'], ['not-found'], ['gone'], ['no host']])('skips a folder photo the host answers %s for, with no worker work and no write', async answer => {
    const bytes = png(5);
    const host = fakeFolders({ [`${GRANT}/a.png`]: bytes });
    if (answer === 'no host') installPlatformHost(webPlatformHost);
    else if (answer !== 'not-found') host.code = answer;
    else host.files.clear();
    const project = projectOf([await folderRef('a', 'a.png', bytes)]);
    await pass(project);
    expect(FakeWorker.requests).toEqual([]);
    expect(host.counts.write).toBe(0);
    expect(ports.linkedReads).toEqual([{ kind: 'folder', prompt: false }]);
    installPlatformHost({ ...webPlatformHost, folders: null } as never);
    expect(await readValidPhotoPrep(project, 'a')).toBeNull();
  });

  it('the prep worker refuses a folder photo without a posted File', async () => {
    const ref = await folderRef('a', 'a.png', png(1));
    expect(await prepareProjectPhoto({ ref, thumbnail: false })).toEqual({ kind: 'skipped', reason: 'no-access' });
    expect(ports.decodes).toEqual([]);
  });

  it('populates the sharp thumbnail cache during folder idle prep with zero extra host reads', async () => {
    vi.stubGlobal('ImageData', class FakeImageData {
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    });
    vi.stubGlobal('OffscreenCanvas', class FakeOffscreenCanvas {
      constructor(public width: number, public height: number) {}
      getContext() { return { putImageData: () => undefined }; }
      async convertToBlob(options?: { type?: string }) {
        const payload = new Uint8Array([0x52, 0x49, 0x46, 0x46]);
        const blob = new Blob([payload], { type: options?.type ?? 'image/webp' });
        Object.defineProperty(blob, 'arrayBuffer', { value: async () => payload.buffer });
        return blob;
      }
    });

    const bytesA = png(11);
    const host = fakeFolders({ [`${GRANT}/shoots/chair.png`]: bytesA });
    const ref = await folderRef('chair', 'shoots/chair.png', bytesA);
    const project = projectOf([ref]);

    expect(readCachedProjectThumbnail(ref, 320)).toBeNull();
    await pass(project);

    // Scheduler requests a thumbnail for uncached folder photos and populates the session LRU from the single prep read.
    expect(FakeWorker.requests).toHaveLength(1);
    expect(FakeWorker.requests[0]?.thumbnail).toBe(true);
    expect(host.counts.read).toBe(1);
    const cachedUrl = readCachedProjectThumbnail(ref, 320);
    expect(cachedUrl).toMatch(/^data:image\/webp;base64,/);

    // Subsequent sharp grid thumbnail read hits cache directly with zero extra folders.read IPCs or worker decodes.
    const gridThumb = await renderSharpGridThumbnail(ref, 320);
    expect(gridThumb?.displayUrl).toBe(cachedUrl);
    expect(host.counts.read).toBe(1);
  });
});

const IMPL = LOCAL_METHOD_IMPLEMENTATION_DIGEST;
const witnessFor = (ref: LibraryDocumentRef, revision: string, decoder: string, digest: string): MethodSampleWitness =>
  ({ id: ref.id, sourceIdentity: ref.id, revision, originalByteDigest: digest, pixelDigest: 'c'.repeat(64), width: 8, height: 8,
    decoder, orientation: 1, profile: 'srgb', originalProfile: null });
const classical = { evidence: { reason: 'ok' }, alpha: null, workingAlpha: null, hasAlpha: false, busy: false };

/** Writes a row exactly as main's writeProjectPhotoPrep stores it, without going through this branch's code. */
async function putMainRow(prepKey: string, docId: string, witness: MethodSampleWitness): Promise<void> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open('gimpshop-project-prep', 1);
    open.onupgradeneeded = () => {
      const photos = open.result.createObjectStore('photoPrep', { keyPath: 'prepKey' });
      photos.createIndex('byProjectId', 'projectId');
      photos.createIndex('byDocId', 'docId');
      const eviction = open.result.createObjectStore('eviction', { keyPath: 'prepKey' });
      eviction.createIndex('byProjectId', 'projectId');
      eviction.createIndex('byAccessedAt', 'accessedAt');
      open.result.createObjectStore('brandMarks');
      open.result.createObjectStore('mattes');
    };
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(['photoPrep', 'eviction', 'mattes'], 'readwrite');
    tx.objectStore('photoPrep').put({ witness, prepKey, projectId: 'project', docId, projectCreatedAt: 1, implementationDigest: IMPL });
    tx.objectStore('mattes').put({ pixelDigest: witness.pixelDigest, classical }, prepKey);
    tx.objectStore('eviction').put({ prepKey, projectId: 'project', projectCreatedAt: 1, docId, accessedAt: 1, bytes: 100 });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

describe('snapshot and handle rows stay as on main', () => {
  it('keys keep main\'s exact strings', async () => {
    const snap: LibraryDocumentRef = { ...base, id: 's', revisionAtAdd: 3, source: { kind: 'snapshot', tileDocumentId: 'tile' } };
    const handle = await handleRef('h', png(3));
    expect(projectPhotoPrepKey('project', snap)).toBe('v1:["project","s",8,8,"snap:tile:3"]');
    expect(projectPhotoPrepKey('project', handle)).toBe(`v1:["project","h",8,8,"handle:${handle.sourceByteHash}:100"]`);
    const folder = await folderRef('f', 'x/y.png', png(1));
    expect(projectPhotoPrepKey('project', folder)).toBe(`v1:["project","f",8,8,"folder:${folder.sourceByteHash}:100","${GRANT}","x/y.png"]`);
    expect(projectPhotoPrepKey('project', { ...folder, sourceByteHash: undefined })).toBeNull();
  });

  it('an old snapshot row and an old handle row written by main read back unchanged', async () => {
    const snap: LibraryDocumentRef = { ...base, id: 's', source: { kind: 'snapshot', tileDocumentId: 'tile' } };
    const snapWitness = witnessFor(snap, 'snapshot:tile:0', 'library-snapshot-composite-v1', 'c'.repeat(64));
    await putMainRow(projectPhotoPrepKey('project', snap)!, 's', snapWitness);
    const bytes = png(3);
    const handle = await handleRef('h', bytes);
    const handleWitness = witnessFor(handle, `file:7:${bytes.byteLength}`, 'browser-srgb-file-v1', handle.sourceByteHash!);
    await putMainRow(projectPhotoPrepKey('project', handle)!, 'h', handleWitness);
    const project = projectOf([snap, handle]);
    const checks = projectPhotoPrepFolderCheckCount();
    expect((await readValidPhotoPrep(project, 's', { mattes: true }))?.witness).toEqual(snapWitness);
    expect((await readValidPhotoPrep(project, 'h', { mattes: true }))?.mattes?.classical).toEqual(classical);
    expect(projectPhotoPrepFolderCheckCount() - checks).toBe(0);
    // The verified-classical read keeps main's exact compare for a handle: another lastModified misses.
    const locator = { prepKey: projectPhotoPrepKey('project', handle)!, projectCreatedAt: 1 };
    expect(await readVerifiedPhotoPrepClassical(locator, handleWitness)).toEqual(classical);
    expect(await readVerifiedPhotoPrepClassical(locator, { ...handleWitness, revision: `file:8:${bytes.byteLength}` })).toBeUndefined();
  });
});

describe('verified classical read for a folder row', () => {
  it('accepts only another read time with the same size and every other field equal', async () => {
    fakeFolders({});
    const folder = await folderRef('f', 'f.png', png(1));
    const stored = witnessFor(folder, 'file:5:24', 'browser-srgb-file-v1', folder.sourceByteHash!);
    const prepKey = projectPhotoPrepKey('project', folder)!;
    expect(await writeProjectPhotoPrep({ id: 'project', createdAt: 1 }, folder,
      { witness: stored, mattes: { pixelDigest: stored.pixelDigest, classical: classical as never } })).toBe(true);
    const locator = { prepKey, projectCreatedAt: 1 };
    expect(await readVerifiedPhotoPrepClassical(locator, { ...stored, revision: 'file:99:24' })).toEqual(classical);
    expect(await readVerifiedPhotoPrepClassical(locator, { ...stored, revision: 'file:99:25' })).toBeUndefined();
    expect(await readVerifiedPhotoPrepClassical(locator, { ...stored, revision: 'file:99:24', originalByteDigest: 'd'.repeat(64) })).toBeUndefined();
    expect(await readVerifiedPhotoPrepClassical(locator, { ...stored, revision: 'file:99:24', decoder: 'other' })).toBeUndefined();
  });

  it('refuses to store a folder witness without a recorded size or with another digest', async () => {
    const folder = await folderRef('f', 'f.png', png(1));
    const project = { id: 'project', createdAt: 1 };
    expect(await writeProjectPhotoPrep(project, folder, { witness: witnessFor(folder, 'snapshot:x', 'browser-srgb-file-v1', folder.sourceByteHash!) })).toBe(false);
    expect(await writeProjectPhotoPrep(project, folder, { witness: witnessFor(folder, 'file:5:24', 'browser-srgb-file-v1', 'e'.repeat(64)) })).toBe(false);
  });
});
