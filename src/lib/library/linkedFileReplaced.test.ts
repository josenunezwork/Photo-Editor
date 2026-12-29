import { describe, expect, it, vi } from 'vitest';

import { sha256Blob } from '@/lib/automation/core/digest';
import { isLinkedFileUnproven, linkedFileFacts, readLinkedFile } from './linkedSource';
import type { LibraryDocumentRef } from './types';

const digest = vi.hoisted(() => ({ reads: 0 }));
vi.mock('@/lib/automation/core/digest', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/automation/core/digest')>();
  return { ...real, sha256Blob: (blob: Blob) => { digest.reads += 1; return real.sha256Blob(blob); } };
});

const fileOf = (bytes: string, modified: number) => new File([bytes], 'mug.jpg', { lastModified: modified });
const handleOf = (file: () => File) => ({ kind: 'file', name: 'mug.jpg', getFile: async () => file() }) as unknown as FileSystemFileHandle;

async function linked(added: File, now: () => File, facts: 'all' | 'hash' = 'all'): Promise<LibraryDocumentRef> {
  const hash = await sha256Blob(added);
  digest.reads = 0;
  return { id: 'mug', title: 'mug', width: 1, height: 1, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'handle', handle: handleOf(now) },
    sourceByteHash: hash, ...(facts === 'all' ? { linkedFile: { hash, size: added.size, modified: added.lastModified } } : {}) };
}
const read = (ref: LibraryDocumentRef) => readLinkedFile(ref.source, { mustBe: ref, prompt: false });

describe('a linked file that is no longer the one the photo was added from', () => {
  it('is refused, also with the size and an older date of its own, and is still readable to look at', async () => {
    let now = fileOf('a red mug', 50);
    const ref = await linked(now, () => now);
    expect((await read(ref)).ok).toBe(true);
    for (const other of [fileOf('a blue mug', 50), fileOf('a tan mug', 20)]) {
      now = other;
      expect(await read(ref)).toMatchObject({ ok: false, reason: 'replaced' });
    }
    expect((await readLinkedFile(ref.source, { mustBe: 'whatever-is-there', prompt: false })).ok).toBe(true);
  });

  it('is noticed without reading an unchanged file, and a file only touched is read once', async () => {
    let now = fileOf('a red mug', 50);
    const ref = await linked(now, () => now);
    await read(ref);
    expect(digest.reads).toBe(0);
    now = fileOf('a red mug', 90);
    expect([(await read(ref)).ok, (await read(ref)).ok]).toEqual([true, true]);
    expect(digest.reads).toBe(1);
  });

  it('is refused for a photo stored before the size and date were', async () => {
    let now = fileOf('a red mug', 50);
    const ref = await linked(now, () => now, 'hash');
    expect((await read(ref)).ok).toBe(true);
    now = fileOf('a tan mug', 40);
    expect(await read(ref)).toMatchObject({ reason: 'replaced' });
  });

  it('is still known once an edit was saved, but not after another file took the photo’s place', async () => {
    const now = fileOf('a red mug', 50);
    const { source, sourceByteHash, ...ref } = await linked(now, () => now);
    const edited: LibraryDocumentRef = { ...ref, source: { kind: 'snapshot', tileDocumentId: 'edit' }, originalHandle: (source as { handle: FileSystemFileHandle }).handle,
      versions: [{ id: 'v', tileDocumentId: 'before', savedAt: 1, estimatedBytes: 1, revisionAtSave: 0 }] };
    expect(linkedFileFacts(edited)?.hash).toBe(sourceByteHash);
    const replaced = { ...edited, replacedSource: { tileDocumentId: 'edit', archivedVersionId: 'v', priorVersionIds: ['v'] } };
    expect(linkedFileFacts(replaced)).toBeUndefined();
  });

  it('is told by its date for a photo edited before the hash was kept, and by what was first seen when it is older', async () => {
    let now = fileOf('a red mug', 50);
    const { source, sourceByteHash: _hash, ...ref } = await linked(now, () => now, 'hash');
    const edited: LibraryDocumentRef = { ...ref, addedAt: 60, source: { kind: 'snapshot', tileDocumentId: 'edit' }, originalHandle: (source as { handle: FileSystemFileHandle }).handle };
    const use = (photo: LibraryDocumentRef) => readLinkedFile(source, { mustBe: photo, prompt: false });
    expect((await use(edited)).ok).toBe(true);
    expect(isLinkedFileUnproven(edited)).toBe(true);
    now = fileOf('a blue mug', 70);
    expect(await use(edited)).toMatchObject({ reason: 'replaced' });
    now = fileOf('a blue mug', 40);
    expect((await use(edited)).ok).toBe(true);
    expect(await use({ ...edited, linkedFile: { size: 9, modified: 50 } })).toMatchObject({ reason: 'replaced' });
  });
});
