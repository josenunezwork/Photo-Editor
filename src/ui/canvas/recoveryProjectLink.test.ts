import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import { loadProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { isTiledRecoverySession, loadRecoverySession, type StoredTiledSession } from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { clearProjectDocumentLinks, getProjectDocumentLink, rememberProjectDocumentLink, type ProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { writeRecoveryCheckpointTabs } from './recoveryCheckpointWriter';
import { prepareRecoveryProjectLink, recoveryProjectLinkFor, resolveRecoveryProjectLink } from './recoveryProjectLink';

vi.mock('@/lib/library/libraryDb', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/library/libraryDb')>(),
  loadProject: vi.fn(),
}));

const PROJECT_CREATED = 1_700_000_000_000;
function project(overrides: Partial<LibraryProject> = {}, refIds = ['ref-photo']): LibraryProject {
  return { id: 'project-a', name: 'Spring catalogue', createdAt: PROJECT_CREATED, updatedAt: PROJECT_CREATED,
    documents: refIds.map(id => ({ id })), ...overrides } as unknown as LibraryProject;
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
    readMaskPixels: () => null,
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
  vi.mocked(loadProject).mockReset();
});
afterEach(() => {
  clearProjectDocumentLinks();
  vi.unstubAllGlobals();
});

describe('a restored recovery checkpoint keeps its project photo', () => {
  it('a linked checkpoint restores with the same project and photo linkage', async () => {
    vi.mocked(loadProject).mockResolvedValue(project());
    const stored = await checkpointAndReload(linkedTab('tab-linked', LINK));
    expect(stored.projectLink).toEqual(LINK);

    const restoredId = await restoreInto(stored);
    expect(loadProject).toHaveBeenCalledWith('project-a');
    // Same photo and open head (so Save writes back and conflicts still show); the name is the project's current one.
    expect(getProjectDocumentLink(restoredId)).toEqual({ ...LINK, projectName: 'Spring catalogue' });
  });

  it('a checkpoint without ids restores unlinked, as before', async () => {
    const stored = await checkpointAndReload(linkedTab('tab-unlinked', null));
    expect(stored.projectLink).toBeUndefined();
    const restoredId = await restoreInto(stored);
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
    expect(loadProject).not.toHaveBeenCalled();
  });

  it('a checkpoint whose project was deleted restores unlinked', async () => {
    vi.mocked(loadProject).mockResolvedValue(null);
    const restoredId = await restoreInto(await checkpointAndReload(linkedTab('tab-gone', LINK)));
    expect(loadProject).toHaveBeenCalledWith('project-a');
    expect(getProjectDocumentLink(restoredId)).toBeUndefined();
  });

  it('a checkpoint whose photo was removed from the project restores unlinked', async () => {
    vi.mocked(loadProject).mockResolvedValue(project({}, ['ref-other']));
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
