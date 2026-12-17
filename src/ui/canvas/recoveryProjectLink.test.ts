import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { isTiledRecoverySession, loadRecoverySession, type StoredTiledSession } from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectDocumentLinks, forgetProjectDocumentLink, getProjectDocumentLink, rememberProjectDocumentLink, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';
import { prepareRecoveryProjectLink, recoveryProjectLinkFor, resolveRecoveryProjectLink } from './recoveryProjectLink';

/** The hydrated Library cache, the one Save reads. */
function library(projects: LibraryProject[]) {
  useLibraryStore.setState({ hydrated: true, projects, hydrateLibrary: vi.fn(async () => true) });
}

const PROJECT_CREATED = 1_700_000_000_000;
function project(overrides: Partial<LibraryProject> = {}, refIds = ['ref-photo']): LibraryProject {
  return { id: 'project-a', name: 'Spring catalogue', createdAt: PROJECT_CREATED, updatedAt: PROJECT_CREATED,
    documents: refIds.map(id => ({ id, source: { kind: 'snapshot' } })), ...overrides } as unknown as LibraryProject;
}
const LINK: ProjectDocumentLink = {
  projectId: 'project-a', projectName: 'Old name', refId: 'ref-photo', revisionAtOpen: 3,
  tileDocumentIdAtOpen: 'tile-head', head: { tileDocumentId: 'tile-head', revisionAtAdd: 2 }, projectCreatedAt: PROJECT_CREATED,
};

function linkedTab(id: string, link: ProjectDocumentLink | null): DocumentTabSession {
  const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
  const document = createDocument({ name: id, width: 1, height: 1, layers: [layer] });
  useEditorStore.getState().setDocument(document);
  if (link) rememberProjectDocumentLink(document.id, link);
  return { id, title: id, kind: 'document', dirty: true, memoryBytes: 0, session: { ...useEditorStore.getState().captureDocumentSession()!, dirty: true } };
}

async function checkpointAndReload(tab: DocumentTabSession): Promise<StoredTiledSession> {
  const result = await writeRecoveryCheckpointTabs(() => [tab], id => (id === tab.id ? tab.session : null), {
    readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }),
    readMaskPixels: () => null, onLostMasks: () => {}, masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' },
  });
  expect(result).toEqual({ ok: true, saved: 1, failed: [] });
  const offered = await loadRecoverySession(tab.id);
  if (!offered || !isTiledRecoverySession(offered)) throw new Error('no tiled checkpoint');
  return offered;
}

/** What CanvasView does: resolve before the document goes live, then link the restored id. */
async function restoreInto(stored: StoredTiledSession): Promise<string> {
  const apply = await prepareRecoveryProjectLink(stored.projectLink);
  const restoredId = `restored-${stored.tabId}`;
  apply(restoredId);
  return restoredId;
}

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  clearProjectDocumentLinks();
  library([]);
});
afterEach(() => {
  clearProjectDocumentLinks();
  vi.unstubAllGlobals();
});

describe('a restored recovery checkpoint keeps its project photo', () => {
  it('a linked checkpoint restores with the same project and photo linkage', async () => {
    library([project()]);
    const stored = await checkpointAndReload(linkedTab('tab-linked', LINK));
    expect(stored.projectLink).toEqual(LINK);

    const restoredId = await restoreInto(stored);
    // Same photo and open head (so Save writes back and conflicts still show); the name is the project's current one.
    expect(getProjectDocumentLink(restoredId)).toEqual({ ...LINK, projectName: 'Spring catalogue' });
  });

  it('a checkpoint without ids restores unlinked, as before', async () => {
    const stored = await checkpointAndReload(linkedTab('tab-unlinked', null));
    expect(stored.projectLink).toBeUndefined();
    const restoredId = await restoreInto(stored);
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
    expect(useLibraryStore.getState().hydrateLibrary).not.toHaveBeenCalled();
  });

  it('a checkpoint whose project was deleted restores unlinked', async () => {
    library([project({ id: 'project-b' })]);
    const restoredId = await restoreInto(await checkpointAndReload(linkedTab('tab-gone', LINK)));
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
  });

  it('a checkpoint whose photo was removed from the project restores unlinked', async () => {
    library([project({}, ['ref-other'])]);
    const restoredId = await restoreInto(await checkpointAndReload(linkedTab('tab-photo-gone', LINK)));
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
  });
});

describe('resolveRecoveryProjectLink', () => {
  it('refuses a project id that now names a different project', async () => {
    await expect(resolveRecoveryProjectLink(LINK, async () => project({ createdAt: PROJECT_CREATED + 1 }))).resolves.toBeNull();
  });
  it('refuses when the Library cannot be read', async () => {
    await expect(resolveRecoveryProjectLink(LINK, async () => { throw new Error('blocked'); })).resolves.toBeNull();
  });
  it.each([undefined, null, 'project-a', {}, { projectId: 'project-a' }, { ...LINK, head: { tileDocumentId: 4 } }, { ...LINK, revisionAtOpen: 'x' }])(
    'refuses a malformed stored link %#', async stored => {
      const load = vi.fn(async () => project());
      await expect(resolveRecoveryProjectLink(stored, load)).resolves.toBeNull();
      expect(load).not.toHaveBeenCalled();
    });
  it('copies only plain link fields for the checkpoint', () => {
    rememberProjectDocumentLink('doc-x', { projectId: 'p', refId: 'r' });
    expect(recoveryProjectLinkFor('doc-x')).toEqual({ projectId: 'p', refId: 'r' });
    expect(recoveryProjectLinkFor('doc-none')).toBeUndefined();
  });
});

describe('fix round 1: a restore never links to a photo Save cannot write', () => {
  it('a checkpoint whose project is in Recently deleted restores unlinked', async () => {
    library([project({ deletedAt: PROJECT_CREATED + 5 })]);
    const restoredId = await restoreInto(await checkpointAndReload(linkedTab('tab-trashed', LINK)));
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
  });
  it('refuses a project moved to Recently deleted', async () => {
    await expect(resolveRecoveryProjectLink(LINK, async () => project({ deletedAt: PROJECT_CREATED + 5 }))).resolves.toBeNull();
  });
  it('refuses a photo whose bytes are on another device (placeholder)', async () => {
    const remote = project();
    (remote.documents[0] as { source: unknown }).source = { kind: 'placeholder', reason: 'remote-pending' };
    await expect(resolveRecoveryProjectLink(LINK, async () => remote)).resolves.toBeNull();
  });

  it('hydrates the Library first, so Save finds the linked project in the store', async () => {
    const hydrateLibrary = vi.fn(async () => { useLibraryStore.setState({ hydrated: true, projects: [project()] }); return true; });
    useLibraryStore.setState({ hydrated: false, projects: [], hydrateLibrary });
    const restoredId = await restoreInto(await checkpointAndReload(linkedTab('tab-cold', LINK)));
    expect(hydrateLibrary).toHaveBeenCalled();
    expect(getProjectDocumentLink(restoredId)?.refId).toBe('ref-photo');
    expect(useLibraryStore.getState().projects.some(entry => entry.id === 'project-a')).toBe(true);
  });

  it('restores unlinked when the Library cannot be hydrated', async () => {
    useLibraryStore.setState({ hydrated: false, projects: [], hydrateLibrary: vi.fn(async () => {}) });
    const restoredId = await restoreInto(await checkpointAndReload(linkedTab('tab-cold-fail', LINK)));
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
  });
});

describe('fix round 1: the stored link follows the live link', () => {
  const LINK_V2: ProjectDocumentLink = { ...LINK, revisionAtOpen: 9, head: { tileDocumentId: 'tile-head-2', revisionAtAdd: 8 } };
  const pixels = { readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }), readMaskPixels: () => null, onLostMasks: () => {}, masks: { maskIsGone: () => false, reinstallMask: () => {}, maskGeometryToken: () => '0' } };

  it('a link change without a document change rewrites the checkpoint (head update, added, removed)', async () => {
    const tab = linkedTab('tab-relink', LINK);
    const documentId = tab.session!.document!.id;
    await checkpointAndReload(tab);

    rememberProjectDocumentLink(documentId, LINK_V2, false);
    expect((await checkpointAndReload(tab)).projectLink).toEqual(LINK_V2);

    forgetProjectDocumentLink(documentId);
    expect((await checkpointAndReload(tab)).projectLink).toBeUndefined();

    rememberProjectDocumentLink(documentId, LINK, false);
    expect((await checkpointAndReload(tab)).projectLink).toEqual(LINK);
  });

  it('a link change during the write supersedes it instead of confirming the old link', async () => {
    const tab = linkedTab('tab-race', LINK);
    const documentId = tab.session!.document!.id;
    const result = await writeRecoveryCheckpointTabs(() => [tab], id => (id === tab.id ? tab.session : null), {
      ...pixels,
      readLayerPixels: async () => {
        rememberProjectDocumentLink(documentId, LINK_V2, false);
        return pixels.readLayerPixels();
      },
    });
    expect(result.ok).toBe(false);
    const stored = await loadRecoverySession(tab.id);
    expect(stored && isTiledRecoverySession(stored) ? stored.projectLink : undefined).not.toEqual(LINK);
  });
});
