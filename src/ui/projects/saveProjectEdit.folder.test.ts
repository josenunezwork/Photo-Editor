import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProject, loadProjectStrict, MAX_DOCUMENT_VERSIONS, mutateProjectTileReferences, saveProject } from '@/lib/library/libraryDb';
import { runControlledProjectExport, type ProjectExportDeps } from '@/lib/library/batchExport';
import { buildExistingPhotoCandidateIndex } from '@/lib/library/bulkIngestDuplicates';
import { replaceProjectImportUpgrades, undoProjectImportUpgrades } from '@/lib/library/organization-lazy/projectImportUpgradeActions';
import { findImportUpgradeMatches, photoHasKeptEdits } from '@/lib/library/organization-lazy/projectImportUpgradeMatch';
import type { LibraryDocumentRef, LibraryFolderFileLink, LibraryProject } from '@/lib/library/types';
import { makeSingleLayerDocument } from '@/test/factories';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { planAskSetProjectRevert, type AskSetProjectRevertReceipt } from '@/ui/automation/agentRun/creative/partner/askSetProjectRevert';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks } from './projectDocumentLinkage';
import { saveProjectEdit } from './saveProjectEdit';

// Keep/Undo parity for a photo linked through a desktop folder grant: wherever a kept linked
// photo retains `originalHandle`, a kept folder photo retains its `originalFolder` twin.
const editor = useEditorStore.getState(), library = useLibraryStore.getState();
const thumbnail = 'data:image/png;base64,YQ==';
const GRANT = 'b'.repeat(32);
const LINK: LibraryFolderFileLink = { grantId: GRANT, path: 'shoots/day 1/shelf.jpg' };
const handle = { kind: 'file', name: 'shelf.jpg' } as FileSystemFileHandle;
let actions: CanvasActions;

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory()); clearProjectDocumentLinks();
  actions = { snapshotComposite: vi.fn(async () => ({ dataUrl: thumbnail })),
    captureLibrarySnapshot: vi.fn(async () => ({ tileDocumentId: 'saved-edit', fidelity: 'editable' as const, estimatedBytes: 16 })) } as unknown as CanvasActions;
});
afterEach(() => { useEditorStore.setState(editor, true); useLibraryStore.setState(library, true); clearProjectDocumentLinks(); vi.unstubAllGlobals(); });

async function seed(source: LibraryDocumentRef['source']) {
  const document = makeSingleLayerDocument({}, { name: 'shelf.jpg' });
  const ref: LibraryDocumentRef = { id: 'photo', title: 'shelf.jpg', width: 2, height: 2, layerCount: 1, addedAt: 1, thumbnail, source,
    revisionAtAdd: document.revision, sourceByteHash: 'c'.repeat(64) };
  const project: LibraryProject = { id: 'project', name: 'Photos', createdAt: 1, updatedAt: 1, documents: [ref] };
  await saveProject(project);
  const stored = (await loadProjectStrict(project.id))!;
  useLibraryStore.setState({ projects: [stored] }); useEditorStore.setState({ document });
  return { ref: stored.documents[0]!, document, project: stored };
}

/** The receipt useAskSetController records for a linked photo's Keep, and the Undo it runs. */
function receiptFor(before: LibraryDocumentRef, kept: LibraryDocumentRef): AskSetProjectRevertReceipt {
  if (kept.source.kind !== 'snapshot') throw new Error('not kept');
  const shared = { projectId: 'project', refId: before.id, keptTileDocumentId: kept.source.tileDocumentId, keptFidelity: kept.source.fidelity,
    keptStorageBytes: kept.storageBytes, keptRevision: kept.revisionAtAdd ?? 1, beforeThumbnail: before.thumbnail, beforeWidth: before.width,
    beforeHeight: before.height, beforeLayerCount: before.layerCount, beforeRevisionAtAdd: before.revisionAtAdd, beforeStorageBytes: before.storageBytes };
  if (before.source.kind === 'handle') return { kind: 'handle', handle: before.source.handle, ...shared };
  if (before.source.kind === 'folder') return { kind: 'folder', folder: { grantId: before.source.grantId, path: before.source.path }, ...shared };
  throw new Error('not linked');
}
async function askUndo(receipt: AskSetProjectRevertReceipt) {
  const result = await mutateProjectTileReferences('project', fresh => planAskSetProjectRevert(fresh, receipt, 'archived-kept', 50, MAX_DOCUMENT_VERSIONS).project,
    'version-eviction', 50);
  expect(result.status).toBe('changed');
  return (await loadProject('project'))!.documents[0]!;
}

describe('editor save Keep and Ask-set Undo on a folder-linked photo', () => {
  it('moves the folder link into originalFolder on Keep and restores { kind: folder, grantId, path } on Undo', async () => {
    const { ref, document } = await seed({ kind: 'folder', ...LINK });
    const saved = await saveProjectEdit('project', ref, document, actions);
    const kept = (await loadProject('project'))!.documents[0]!;
    expect(kept).toEqual(saved);
    expect(kept.source).toEqual({ kind: 'snapshot', tileDocumentId: 'saved-edit', fidelity: 'editable' });
    expect(kept.originalFolder).toEqual(LINK);
    expect('originalHandle' in kept).toBe(false);
    expect(kept.sourceByteHash).toBeUndefined();

    const restored = await askUndo(receiptFor(ref, kept));
    expect(restored.source).toEqual({ kind: 'folder', grantId: GRANT, path: 'shoots/day 1/shelf.jpg' });
    expect('originalFolder' in restored).toBe(false);
    // The kept result stays stored as a version; everything else is the row as it was before Keep.
    expect(restored.versions).toEqual([expect.objectContaining({ id: 'archived-kept', tileDocumentId: 'saved-edit' })]);
    // As for a handle photo, the Ask-set Undo drops the import hash and stores the thumbnail under a new key. Keep opened it.
    const { versions: _versions, sourceByteHash: _hash, originalHandle: _handle, storageBytes: _bytes, thumbnail: _thumb, lastOpenedAt, linkedFile, ...rest } = restored;
    const { sourceByteHash: _beforeHash, thumbnail: _beforeThumb, ...beforeRest } = ref;
    expect(rest).toEqual(beforeRest);
    // What the file held stays known, so another one put in its place is still noticed.
    expect(linkedFile).toEqual({ hash: ref.sourceByteHash });
    expect(lastOpenedAt).toBeGreaterThan(0);
  });

  it('keeps a handle-only photo free of any originalFolder key through the same steps', async () => {
    const { ref, document } = await seed({ kind: 'handle', handle });
    const saved = await saveProjectEdit('project', ref, document, actions);
    expect(saved.originalHandle).toEqual(handle);
    expect('originalFolder' in saved).toBe(false);
    expect(Object.keys(saved)).toEqual(['id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'thumbnail', 'source', 'revisionAtAdd',
      'linkedFile', 'originalHandle', 'storageBytes', 'lastOpenedAt']);
    const restored = await askUndo(receiptFor(ref, saved));
    expect(restored.source).toEqual({ kind: 'handle', handle });
    expect('originalFolder' in restored).toBe(false);
    expect(Object.keys(restored)).toEqual(['id', 'title', 'width', 'height', 'layerCount', 'addedAt', 'thumbnail', 'source', 'revisionAtAdd',
      'linkedFile', 'originalHandle', 'storageBytes', 'lastOpenedAt', 'versions']);
  });
});

describe('a kept folder photo is read as main reads a kept handle photo', () => {
  const kept = (extra: Partial<LibraryDocumentRef>): LibraryDocumentRef => ({ id: 'kept', title: 'Photo', width: 10, height: 10, layerCount: 1,
    thumbnail: null, addedAt: 0, source: { kind: 'snapshot', tileDocumentId: 'tile-kept' }, ...extra });

  it('batch export keeps the original suffix for a kept folder photo and a live folder photo', async () => {
    const original = new File(['jpeg'], 'shelf.jpg', { type: 'image/jpeg' });
    const exportName = async (ref: LibraryDocumentRef) => {
      const download = vi.fn();
      const deps: ProjectExportDeps = { resolveFile: async () => original, download };
      await runControlledProjectExport([ref], deps, { current: () => true, sourceCurrent: () => true, sourceChangedReason: 'changed', progress: () => {} });
      return download.mock.calls[0]?.[1];
    };
    expect(await exportName(kept({ originalHandle: handle }))).toBe('Photo.jpg');
    expect(await exportName(kept({ originalFolder: LINK }))).toBe('Photo.jpg');
    expect(await exportName(kept({ source: { kind: 'folder', ...LINK } }))).toBe('Photo.jpg');
    expect(await exportName(kept({}))).toBe('Photo.png');
  });

  it('import upgrade sees kept edits on a kept folder photo', () => {
    expect(photoHasKeptEdits(kept({ originalHandle: handle }))).toBe(true);
    expect(photoHasKeptEdits(kept({ originalFolder: LINK }))).toBe(true);
    expect(photoHasKeptEdits(kept({}))).toBe(false);
  });

  it('duplicate detection never offers a kept folder photo as an untouched import snapshot', () => {
    const importedSnapshot = { tileDocumentId: 'tile-kept', revision: 1, sourceByteHash: 'd'.repeat(64), byteLength: 4, compositeHash: 'e'.repeat(64) };
    const untouched = kept({ revisionAtAdd: 1, importedSnapshot });
    expect(buildExistingPhotoCandidateIndex([untouched])?.size).toBe(1);
    expect(buildExistingPhotoCandidateIndex([{ ...untouched, originalHandle: handle }])).toBeNull();
    expect(buildExistingPhotoCandidateIndex([{ ...untouched, originalFolder: LINK }])).toBeNull();
  });

  it('import upgrade keeps originalFolder on the replaced photo and its Undo restores the row', async () => {
    const existing = kept({ id: 'ex-1', title: 'SKU-1', width: 320, height: 320, revisionAtAdd: 2, storageBytes: 100,
      source: { kind: 'snapshot', tileDocumentId: 'tile-320', fidelity: 'editable' }, originalFolder: LINK });
    const incoming = kept({ id: 'in-1', title: 'SKU-1', width: 1200, height: 1200, revisionAtAdd: 1, storageBytes: 400,
      source: { kind: 'snapshot', tileDocumentId: 'tile-1200', fidelity: 'editable' } });
    await saveProject({ id: 'proj-up', name: 'Upgrade', createdAt: 5, updatedAt: 5, documents: [existing, incoming] });
    const before = (await loadProjectStrict('proj-up'))!;
    const pairs = await findImportUpgradeMatches({ documents: before.documents, priorDocumentIds: new Set(['ex-1']),
      written: [{ id: 'in-1', fileName: 'SKU-1.jpg' }] });
    expect(pairs).toHaveLength(1);
    const run = await replaceProjectImportUpgrades({ projectId: 'proj-up', projectCreatedAt: 5, pairs },
      { verifySnapshotExists: async () => true, isPhotoOpenInCurrentTab: () => false, isCloudBacked: () => false, now: () => 500 });
    expect(run.replacedCount).toBe(1);
    const upgraded = (await loadProjectStrict('proj-up'))!.documents[0]!;
    expect(upgraded.source).toEqual({ kind: 'snapshot', tileDocumentId: 'tile-1200', fidelity: 'editable' });
    expect(upgraded.originalFolder).toEqual(LINK);
    const undone = await undoProjectImportUpgrades(run.undoReceipt!, { isPhotoOpenInCurrentTab: () => false, isCloudBacked: () => false, now: () => 600 });
    expect(undone.status).toBe('undone');
    const restored = (await loadProjectStrict('proj-up'))!.documents[0]!;
    expect(restored.originalFolder).toEqual(LINK);
    expect(restored.source).toEqual(existing.source);
  });
});
