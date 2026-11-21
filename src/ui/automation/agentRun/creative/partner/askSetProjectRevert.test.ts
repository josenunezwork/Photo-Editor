import { describe, expect, it } from 'vitest';
import type { LibraryDocumentRef, LibraryDocumentVersion, LibraryProject } from '@/lib/library/types';
import { findArchivedHeadVersion, planAskSetProjectRevert, type AskSetProjectRevertReceipt } from './askSetProjectRevert';

const handle = { kind: 'file', name: 'photo.jpg' } as unknown as FileSystemFileHandle;

function version(id: string, tile: string, savedAt: number): LibraryDocumentVersion {
  return { id, tileDocumentId: tile, savedAt, estimatedBytes: 10, revisionAtSave: 1 };
}

function ref(overrides: Partial<LibraryDocumentRef>): LibraryDocumentRef {
  return { id: 'ref-1', title: 'Photo', width: 100, height: 80, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'tile-head' }, ...overrides };
}

function project(document: LibraryDocumentRef): LibraryProject {
  return { id: 'project-1', name: 'Set', createdAt: 1, updatedAt: 100, documents: [document] };
}

function storedTiles(value: LibraryProject): Set<string> {
  const ids = new Set<string>();
  for (const item of value.documents) {
    if (item.source.kind === 'snapshot') ids.add(item.source.tileDocumentId);
    for (const stored of item.versions ?? []) ids.add(stored.tileDocumentId);
  }
  return ids;
}

describe('set Keep receipt', () => {
  it('finds the version holding the previous head even when older versions sort first', () => {
    const before = ref({ source: { kind: 'snapshot', tileDocumentId: 'tile-before' }, versions: [version('v-old', 'tile-old', 10)] });
    // saveProjectEdit keeps versions oldest first, so the archived head is last, not first.
    const saved = ref({
      source: { kind: 'snapshot', tileDocumentId: 'tile-kept' },
      versions: [version('v-old', 'tile-old', 10), version('v-archived', 'tile-before', 50)],
    });
    expect(findArchivedHeadVersion(before, saved)?.id).toBe('v-archived');
  });
});

describe('per-photo Undo of a set Keep', () => {
  it('restores the archived version, thumbnail and import provenance while keeping the result stored', () => {
    const current = project(ref({
      source: { kind: 'snapshot', tileDocumentId: 'tile-kept' },
      versions: [version('v-old', 'tile-old', 10), version('v-archived', 'tile-before', 50)],
      thumbnail: 'data:kept',
    }));
    const provenance = { tileDocumentId: 'tile-before', revision: 1, sourceByteHash: 'a'.repeat(64),
      byteLength: 100, compositeHash: 'b'.repeat(64), sourceFilename: 'Exact original.JPG' };
    const receipt: AskSetProjectRevertReceipt = { kind: 'version', projectId: 'project-1', refId: 'ref-1',
      keptTileDocumentId: 'tile-kept', archivedVersionId: 'v-archived', beforeThumbnail: 'data:before', beforeImportedSnapshot: provenance };
    const plan = planAskSetProjectRevert(current, receipt, 'v-new', 200, 5);
    expect(plan.refusal).toBeNull();
    const reverted = plan.project!.documents[0]!;
    expect(reverted.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'tile-before' });
    expect(reverted.thumbnail).toBe('data:before');
    expect(reverted.importedSnapshot).toEqual(provenance);
    expect(storedTiles(plan.project!)).toEqual(storedTiles(current));
  });

  it('refuses once something else was saved over the kept head', () => {
    const current = project(ref({
      source: { kind: 'snapshot', tileDocumentId: 'tile-later-edit' },
      versions: [version('v-archived', 'tile-before', 50), version('v-kept', 'tile-kept', 60)],
    }));
    const receipt: AskSetProjectRevertReceipt = { kind: 'version', projectId: 'project-1', refId: 'ref-1',
      keptTileDocumentId: 'tile-kept', archivedVersionId: 'v-archived', beforeThumbnail: null };
    expect(planAskSetProjectRevert(current, receipt, 'v-new', 200, 5)).toEqual({ project: null, refusal: 'head-moved' });
  });

  const handleReceipt: AskSetProjectRevertReceipt = {
    kind: 'handle', projectId: 'project-1', refId: 'ref-1', handle, keptTileDocumentId: 'tile-kept', keptRevision: 3,
    beforeThumbnail: 'data:before', beforeWidth: 100, beforeHeight: 80, beforeLayerCount: 1,
  };

  it('points a file-backed item back at its original file and keeps the kept result as a version', () => {
    const current = project(ref({ source: { kind: 'snapshot', tileDocumentId: 'tile-kept' }, originalHandle: handle }));
    const plan = planAskSetProjectRevert(current, handleReceipt, 'v-new', 200, 5);
    const reverted = plan.project!.documents[0]!;
    expect(reverted.source).toEqual({ kind: 'handle', handle });
    expect(reverted.versions?.map(item => item.tileDocumentId)).toEqual(['tile-kept']);
    expect(storedTiles(plan.project!)).toEqual(storedTiles(current));
  });

  it('refuses rather than drop the kept result when every version slot is used', () => {
    const full = [1, 2, 3, 4, 5].map(n => version(`v-${n}`, `tile-${n}`, n));
    const current = project(ref({ source: { kind: 'snapshot', tileDocumentId: 'tile-kept' }, originalHandle: handle, versions: full }));
    expect(planAskSetProjectRevert(current, handleReceipt, 'v-new', 200, 5)).toEqual({ project: null, refusal: 'version-slots-full' });
  });
});
