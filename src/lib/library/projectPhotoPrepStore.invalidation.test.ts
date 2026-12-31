import { storageRoom } from '@/lib/platform/storageRoom';
import { IDBFactory } from 'fake-indexeddb';
import { deflateSync } from 'fflate';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { deriveClassicalSubject } from '@/lib/automation/generalImage/methodLocalSubject';
import { runLocalMethod, type LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { methodSampleWitness } from '@/lib/automation/generalImage/methodSampleProof';
import { sampleTestSources, sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { loadProjectStrict, mutateProjectTileReferences, saveProject } from './libraryDb';
import { readPreparedProjectClassical, unpackPreparedProjectClassical } from './projectPhotoPrepClassical';
import {
  deleteProjectPrep, invalidateProjectPhotoPrep, projectPhotoPrepKey, pruneProjectPhotoPrep, readValidPhotoPrep,
  readVerifiedPhotoPrepClassical, writeProjectPhotoPrep,
  type ProjectPhotoPreparation,
} from './projectPhotoPrepStore';
import type { LibraryDocumentRef, LibraryProject } from './types';

const ref: LibraryDocumentRef = { id: 'photo-a', title: 'Photo', width: 80, height: 80, layerCount: 1,
  thumbnail: null, addedAt: 1, revisionAtAdd: 1, source: { kind: 'snapshot', tileDocumentId: 'original-tile' } };
const project: LibraryProject = { id: 'project-photos', name: 'Project', createdAt: 1, updatedAt: 2, documents: [ref] };
const estimate = vi.fn();

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('navigator', { storage: { estimate } });
  estimate.mockResolvedValue({ usage: 0, quota: 3_000_000_000 });
});
afterEach(() => vi.unstubAllGlobals());

async function cacheFor(ref: LibraryDocumentRef, owner = project) {
  const [example] = await sampleTestSources(1);
  const tile = ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : '';
  const source: LocalMethodSource = { ...example!, identity: ref.id, revision: `snapshot:${tile}:${ref.revisionAtAdd ?? 0}`,
    decoder: 'library-snapshot-composite-v1' };
  const witness = (await methodSampleWitness(ref.id, source))!;
  const classical = deriveClassicalSubject(source);
  const { alpha, ...evidence } = classical.evidence;
  const pack = (mask: Uint8Array | null) => mask && { bytes: deflateSync(mask), length: mask.length };
  const prep: ProjectPhotoPreparation = { witness, mattes: { pixelDigest: witness.pixelDigest,
    classical: { evidence, alpha: pack(alpha), workingAlpha: pack(classical.workingAlpha), hasAlpha: classical.hasAlpha, busy: classical.busy } } };
  expect(await writeProjectPhotoPrep(owner, ref, prep)).toBe(true);
  return { source, witness, classical, prep };
}

describe('disposable prep bound to a stored photo head', () => {
  it('misses after Keep, Undo, Save, and version restore, with preparation writing no Library data', async () => {
    await saveProject(project);
    const original = (await loadProjectStrict(project.id))!;
    await cacheFor(ref);
    expect(await readValidPhotoPrep(original, ref.id)).not.toBeNull();
    expect(await loadProjectStrict(project.id)).toEqual(original);

    const kept: LibraryDocumentRef = { ...ref, revisionAtAdd: 2, source: { kind: 'snapshot', tileDocumentId: 'kept-tile' } };
    for (const photo of [kept, ref, { ...kept, revisionAtAdd: 3, source: { kind: 'snapshot' as const, tileDocumentId: 'saved-tile' } }, kept]) {
      await mutateProjectTileReferences(project.id, current => ({ ...current, documents: [photo] }), 'project-replace');
      const current = (await loadProjectStrict(project.id))!;
      expect(await readValidPhotoPrep(current, ref.id)).toBeNull();
      await pruneProjectPhotoPrep(current);
      await cacheFor(photo, current);
      expect(await readValidPhotoPrep(current, ref.id)).not.toBeNull();
      expect(await loadProjectStrict(project.id)).toEqual(current);
    }
    const current = (await loadProjectStrict(project.id))!;
    await invalidateProjectPhotoPrep(project.id, project.createdAt, ref.id);
    expect(await readValidPhotoPrep(current, ref.id)).toBeNull();
  });

  it('rejects a different project incarnation, an ambiguous ref, and a deleted project cache', async () => {
    await cacheFor(ref);
    expect(await readValidPhotoPrep({ ...project, createdAt: 2 }, ref.id)).toBeNull();
    expect(await readValidPhotoPrep({ ...project, documents: [ref, ref] }, ref.id)).toBeNull();
    await deleteProjectPrep(project.id, project.createdAt);
    expect(await readValidPhotoPrep(project, ref.id)).toBeNull();
  });

  it('rejects a linked rewrite even when timestamp, size and persisted ref remain identical', async () => {
    const lastModified = 1_700_000_000_000;
    let bytes = new Uint8Array([1, 2, 3, 4]);
    let permission: PermissionState = 'granted';
    const handle = {
      queryPermission: async () => permission,
      getFile: async () => new File([bytes], 'photo.png', { lastModified }),
    } as unknown as FileSystemFileHandle;
    const hash = await sha256Bytes(bytes);
    const linked = { ...ref, sourceByteHash: hash, source: { kind: 'handle' as const, handle } };
    const owner = { ...project, documents: [linked] };
    const [example] = await sampleTestSources(1);
    const witness = (await methodSampleWitness(ref.id, { ...example!, identity: ref.id,
      decoder: 'browser-srgb-file-v1', revision: `file:${lastModified}:4`, originalByteDigest: hash }))!;
    expect(await writeProjectPhotoPrep(owner, linked, { witness })).toBe(true);
    expect(await readValidPhotoPrep(owner, ref.id)).toMatchObject({ witness });
    permission = 'prompt';
    expect(await readValidPhotoPrep(owner, ref.id)).toBeNull();
    permission = 'granted';
    bytes = new Uint8Array([4, 3, 2, 1]);
    expect(await readValidPhotoPrep(owner, ref.id)).toBeNull();
  });

  it('reuses bit-exact raw classical evidence and output bytes only for the verified pixels', async () => {
    const { source, witness, classical } = await cacheFor(ref);
    const prepared = await readPreparedProjectClassical(project, ref.id, source, witness, false);
    expect(prepared).toEqual(classical);
    const version = await sampleTestVersion();
    const expected = await runLocalMethod(version.definition, source);
    const readClassical = vi.fn(async (digest: string) => digest === witness.pixelDigest ? prepared : undefined);
    const actual = await runLocalMethod(version.definition, source, {}, undefined, { readClassical });
    expect(readClassical).toHaveBeenCalledWith(witness.pixelDigest, false);
    expect(expected.status).toBe('checks-passed');
    expect(actual).toEqual(expected);
    expect(await readPreparedProjectClassical(project, ref.id, source, { ...witness, pixelDigest: '1'.repeat(64) }, false)).toBeUndefined();
  });

  it('gives Apply workers the exact matte only after the current witness and cache incarnation match', async () => {
    const { source, witness, classical } = await cacheFor(ref);
    const locator = { prepKey: projectPhotoPrepKey(project.id, ref)!, projectCreatedAt: project.createdAt };
    const cached = await readVerifiedPhotoPrepClassical(locator, witness);
    expect(unpackPreparedProjectClassical(cached, source, false)).toEqual(classical);
    expect(await readVerifiedPhotoPrepClassical(locator, { ...witness, revision: 'changed-revision' })).toBeUndefined();
    expect(await readVerifiedPhotoPrepClassical(locator, { ...witness, originalByteDigest: '1'.repeat(64) })).toBeUndefined();
    expect(await readVerifiedPhotoPrepClassical(locator, { ...witness, pixelDigest: '2'.repeat(64) })).toBeUndefined();
    expect(await readVerifiedPhotoPrepClassical({ ...locator, projectCreatedAt: 2 }, witness)).toBeUndefined();
  });

  it('evicts oldest entries against current storage headroom, keeping a recently touched entry', async () => {
    const a = { ...ref, id: 'a' }, b = { ...ref, id: 'b' }, c = { ...ref, id: 'c' };
    const owner = { ...project, documents: [a, b, c] };
    const now = vi.spyOn(Date, 'now').mockReturnValue(10);
    try {
      const first = await cacheFor(a, owner);
      now.mockReturnValue(20);
      await cacheFor(b, owner);
      now.mockReturnValue(30);
      expect(await readValidPhotoPrep(owner, a.id)).not.toBeNull();
      const total = await new Promise<number>((resolve, reject) => {
        const open = indexedDB.open('gimpshop-project-prep');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const read = db.transaction('eviction').objectStore('eviction').get('totalBytes');
          read.onsuccess = () => { db.close(); resolve(read.result.bytes); };
          read.onerror = () => { db.close(); reject(read.error); };
        };
      });
      estimate.mockResolvedValue({ usage: 0, quota: (total + 32) * 10 });
      await storageRoom({ fresh: true });
      now.mockReturnValue(40);
      await cacheFor(c, owner);
      expect(await readValidPhotoPrep(owner, a.id)).not.toBeNull();
      expect(await readValidPhotoPrep(owner, b.id)).toBeNull();
      expect(await readValidPhotoPrep(owner, c.id)).not.toBeNull();
      estimate.mockResolvedValue({ usage: 100_000, quota: 100_000 });
      expect(await writeProjectPhotoPrep(owner, a, first.prep)).toBe(false);
      expect(await readValidPhotoPrep(owner, a.id)).toBeNull();
      expect(await readValidPhotoPrep(owner, c.id)).toBeNull();
    } finally { now.mockRestore(); }
  });
});
