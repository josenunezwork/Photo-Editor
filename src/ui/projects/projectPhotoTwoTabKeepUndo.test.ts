// @vitest-environment jsdom
import { IDBFactory } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadProjectStrict,
  MAX_DOCUMENT_VERSIONS,
  mutateProjectTileReferences,
  pushProjectDocumentVersion,
  pushProjectDocumentVersionIfCapacityV1,
  restoreProjectDocumentVersion,
  saveProject,
} from '@/lib/library/libraryDb';
import { subscribeLibraryChanges } from '@/lib/library/libraryNotifications';
import { projectPhotoHead, type ProjectPhotoHead } from '@/lib/library/projectPhotoHead';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { findArchivedHeadVersion, planAskSetProjectRevert, type AskSetProjectRevertReceipt }
  from '@/ui/automation/agentRun/creative/partner/askSetProjectRevert';

/**
 * Two browser tabs share one IndexedDB. Each test commits tab A's Keep or Undo first, then replays
 * the write tab B would make from what it read before (its stale head), and checks that the stored
 * result tab A kept is never overwritten or dropped.
 */
const PROJECT = 'project';
const PHOTO = 'photo';

function photo(): LibraryDocumentRef {
  return {
    id: PHOTO, title: 'Locker.jpg', width: 12, height: 8, layerCount: 1, thumbnail: null, addedAt: 100,
    revisionAtAdd: 1, storageBytes: 400, source: { kind: 'snapshot', tileDocumentId: 'tile/opened', fidelity: 'editable' },
    versions: [{ id: 'older', tileDocumentId: 'tile/older', savedAt: 150, estimatedBytes: 300, revisionAtSave: 0 }],
  };
}

async function stored(): Promise<LibraryDocumentRef> {
  const ref = (await loadProjectStrict(PROJECT))?.documents.find(item => item.id === PHOTO);
  if (!ref) throw new Error('photo missing');
  return ref;
}

function storedTiles(ref: LibraryDocumentRef): string[] {
  return [ref.source.kind === 'snapshot' ? ref.source.tileDocumentId : 'handle',
    ...(ref.versions ?? []).map(version => version.tileDocumentId)].sort();
}

/** Tab A's Keep: archive the head it read and install the kept result, as saveProjectEdit does. */
async function keepInTabA(head: ProjectPhotoHead, tile: string, at: number): Promise<LibraryDocumentRef> {
  const result = await pushProjectDocumentVersionIfCapacityV1(PROJECT, PHOTO,
    { tileDocumentId: tile, estimatedBytes: 400, revision: 2 }, `archive-${tile}`, at, { mode: 'archive-head', expectedHead: head });
  if (result.status !== 'changed') throw new Error(`Keep in tab A did not commit: ${JSON.stringify(result)}`);
  return result.project.documents.find(item => item.id === PHOTO)!;
}

describe('two tabs on one project photo', () => {
  let opened: LibraryDocumentRef;
  let openedHead: ProjectPhotoHead;

  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    opened = photo();
    const project: LibraryProject = { id: PROJECT, name: 'Shop', createdAt: 10, updatedAt: 200, documents: [opened] };
    await saveProject(project);
    openedHead = projectPhotoHead(opened)!;
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('refuses tab B saving its older pixels over the result tab A kept', async () => {
    const kept = await keepInTabA(openedHead, 'tile/kept-in-a', 300);

    const save = await pushProjectDocumentVersionIfCapacityV1(PROJECT, PHOTO,
      { tileDocumentId: 'tile/stale-b', estimatedBytes: 400, revision: 5 }, 'archive-b', 310, { mode: 'archive-head', expectedHead: openedHead });
    // The confirmed-eviction save path makes the same check and would also drop a version.
    const evicting = await pushProjectDocumentVersion(PROJECT, PHOTO,
      { tileDocumentId: 'tile/stale-b2', estimatedBytes: 400, revision: 5 }, 'archive-b2', 311,
      { expectedHead: openedHead, allowEvictVersionId: 'older' });

    expect(save).toEqual({ status: 'refused', reason: 'head-moved' });
    expect(evicting.status).toBe('no-op');
    expect(await stored()).toEqual(kept);
    expect(storedTiles(await stored())).toEqual(['tile/kept-in-a', 'tile/older', 'tile/opened']);
  });

  it('refuses tab B restoring an older version it reviewed before tab A kept', async () => {
    const kept = await keepInTabA(openedHead, 'tile/kept-in-a', 300);
    const older = opened.versions![0];

    const restore = await restoreProjectDocumentVersion(PROJECT, PHOTO, older.id, 'archive-b', 310, {
      expectedProjectCreatedAt: 10, expectedHeadTileDocumentId: 'tile/opened', expectedHeadRevisionAtAdd: 1,
      expectedVersionTileDocumentId: older.tileDocumentId, expectedVersionRevisionAtSave: older.revisionAtSave,
      expectedVersionSavedAt: older.savedAt,
    });

    expect(restore).toEqual({ status: 'conflict', reason: 'head-moved' });
    expect(await stored()).toEqual(kept);
  });

  it('refuses tab A undoing its Keep after tab B saved over it, and keeps both results', async () => {
    const kept = await keepInTabA(openedHead, 'tile/kept-in-a', 300);
    const archived = findArchivedHeadVersion(opened, kept)!;
    const receipt: AskSetProjectRevertReceipt = {
      kind: 'version', projectId: PROJECT, refId: PHOTO, keptTileDocumentId: 'tile/kept-in-a',
      archivedVersionId: archived.id, beforeThumbnail: null,
    };
    // Tab B reloaded the kept result and saved its own edit on top of it.
    await keepInTabA(projectPhotoHead(kept)!, 'tile/saved-in-b', 310);
    const winner = await stored();

    let refusal: string | null = null;
    const undo = await mutateProjectTileReferences(PROJECT, fresh => {
      const plan = planAskSetProjectRevert(fresh, receipt, 'archive-undo', 320, MAX_DOCUMENT_VERSIONS);
      refusal = plan.refusal;
      return plan.project;
    }, 'version-eviction', 320);

    expect(refusal).toBe('head-moved');
    expect(undo.status).toBe('no-op');
    expect(await stored()).toEqual(winner);
    expect(storedTiles(winner)).toEqual(['tile/kept-in-a', 'tile/older', 'tile/opened', 'tile/saved-in-b']);
  });

  it('lets tab B save after tab A kept and undid, and still keeps the undone result as a version', async () => {
    const kept = await keepInTabA(openedHead, 'tile/kept-in-a', 300);
    const archived = findArchivedHeadVersion(opened, kept)!;
    const undo = await mutateProjectTileReferences(PROJECT, fresh => planAskSetProjectRevert(fresh, {
      kind: 'version', projectId: PROJECT, refId: PHOTO, keptTileDocumentId: 'tile/kept-in-a',
      archivedVersionId: archived.id, beforeThumbnail: null,
    }, 'archive-undo', 310, MAX_DOCUMENT_VERSIONS).project, 'version-eviction', 310);
    expect(undo.status).toBe('changed');
    // The head is back to what tab B opened, so tab B's edit is built on the current photo.
    expect(projectPhotoHead(await stored())).toEqual(openedHead);

    const save = await pushProjectDocumentVersionIfCapacityV1(PROJECT, PHOTO,
      { tileDocumentId: 'tile/saved-in-b', estimatedBytes: 400, revision: 5 }, 'archive-b', 320, { mode: 'archive-head', expectedHead: openedHead });

    expect(save.status).toBe('changed');
    expect(storedTiles(await stored())).toEqual(['tile/kept-in-a', 'tile/older', 'tile/opened', 'tile/saved-in-b']);
  });

  it('tells the other tab when a Keep moves the photo', async () => {
    const heard: unknown[] = [];
    const unsubscribe = subscribeLibraryChanges(change => { heard.push(change); });
    // Another tab's channel: the hint a Keep commits must reach it, not only this tab.
    const { PROCESS_RESOURCE_NAMES, scopedResourceName } = await import('@/lib/platform/resourceScope');
    const peer = new BroadcastChannel(scopedResourceName(PROCESS_RESOURCE_NAMES.libraryChanges));
    const received = new Promise<unknown>(resolve => { peer.onmessage = event => resolve(event.data); });
    try {
      await keepInTabA(openedHead, 'tile/kept-in-a', 300);
      await expect(received).resolves.toEqual({ kind: 'photo-head-changed', projectId: PROJECT, photoId: PHOTO });
    } finally {
      peer.close();
      unsubscribe();
    }
    expect(heard).toEqual([]);
  });
});
