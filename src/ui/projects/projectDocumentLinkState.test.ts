import { afterEach, describe, expect, it, vi } from 'vitest';

import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { createBlankDocument } from '@/model/Document';

function makeRef(tileDocumentId: string, revisionAtAdd: number): LibraryDocumentRef {
  return { id: 'ref-1', title: 'shoe.jpg', width: 100, height: 100, layerCount: 1, thumbnail: null, addedAt: 100,
    revisionAtAdd, source: { kind: 'snapshot', tileDocumentId, fidelity: 'editable' } };
}

function makeProject(ref: LibraryDocumentRef): LibraryProject {
  return { id: 'proj-1', name: 'Catalogue', createdAt: 100, updatedAt: 200, documents: [ref] } as LibraryProject;
}

/** A committed Library write, as libraryDb publishes it: listeners run on the transaction's `complete`. */
async function commitLocalWrite(project: LibraryProject, previous: LibraryProject): Promise<void> {
  const { publishLibraryChangeOnCommit } = await import('@/lib/library/libraryNotifications');
  const tx = new EventTarget() as IDBTransaction;
  publishLibraryChangeOnCommit(tx, { kind: 'project-changed', projectId: project.id }, project, previous);
  tx.dispatchEvent(new Event('complete'));
}

afterEach(() => {
  vi.doUnmock('@/lib/library/libraryNotifications');
  vi.resetModules();
});

describe('projectDocumentLinkState', () => {
  // 2026-12-07: a module-scope subscription read libraryNotifications' listener set while a production
  // chunk cycle had it uninitialized, and the built app failed to boot. Importing must not subscribe.
  it('does not subscribe to local project writes at import, only when the first link is remembered', async () => {
    vi.resetModules();
    const subscribe = vi.fn(() => () => {});
    vi.doMock('@/lib/library/libraryNotifications', async (original) => ({
      ...await original<typeof import('@/lib/library/libraryNotifications')>(),
      subscribeLocalProjectWrites: subscribe,
    }));
    await import('./projectDocumentLinkState');
    const { rememberProjectDocumentLink } = await import('./projectDocumentLinkage');
    expect(subscribe).not.toHaveBeenCalled();
    rememberProjectDocumentLink('doc-a', { projectId: 'proj-1', refId: 'ref-1' });
    rememberProjectDocumentLink('doc-b', { projectId: 'proj-1', refId: 'ref-1' });
    expect(subscribe).toHaveBeenCalledTimes(1);
  });

  it('still attributes this tab\'s own head write as local once a photo is linked', async () => {
    vi.resetModules();
    const { projectPhotoConflictOrigin } = await import('./projectDocumentLinkState');
    const { clearProjectDocumentLinks, projectDocumentLink, rememberProjectDocumentLink } = await import('./projectDocumentLinkage');
    const document = createBlankDocument(10, 10);
    const opened = makeRef('tile-v1', 1);
    const saved = makeRef('tile-v2', 2);
    rememberProjectDocumentLink(document.id, projectDocumentLink('proj-1', opened, 1, 100));
    expect(projectPhotoConflictOrigin(makeProject(saved), saved, document)).toBe('peer');
    await commitLocalWrite(makeProject(saved), makeProject(opened));
    expect(projectPhotoConflictOrigin(makeProject(saved), saved, document)).toBe('local');
    clearProjectDocumentLinks();
  });

  it('detects stale heads and recreated projects, and attributes a peer restore of the same snapshot back to peer', async () => {
    vi.resetModules();
    const { useEditorStore } = await import('@/state/editorStore');
    const { projectPhotoConflictOrigin, projectPhotoIsStale } = await import('./projectDocumentLinkState');
    const { clearProjectDocumentLinks, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } = await import('./projectDocumentLinkage');
    const document = createBlankDocument(10, 10);
    const previousDocument = useEditorStore.getState().document;
    const opened: LibraryDocumentRef = {
      ...makeRef('tile-v1', 1),
      versions: [{ id: 'ver-0', tileDocumentId: 'tile-v0', savedAt: 90, estimatedBytes: 100, revisionAtSave: 0 }],
    };
    const localSaved: LibraryDocumentRef = {
      ...makeRef('tile-v2', 2),
      versions: [
        { id: 'ver-0', tileDocumentId: 'tile-v0', savedAt: 90, estimatedBytes: 100, revisionAtSave: 0 },
        { id: 'ver-local-1', tileDocumentId: 'tile-v1', savedAt: 150, estimatedBytes: 100, revisionAtSave: 1 },
      ],
    };
    const peerRestoredSameTile: LibraryDocumentRef = {
      ...makeRef('tile-v2', 2),
      versions: [
        { id: 'ver-0', tileDocumentId: 'tile-v0', savedAt: 90, estimatedBytes: 100, revisionAtSave: 0 },
        { id: 'ver-local-1', tileDocumentId: 'tile-v1', savedAt: 150, estimatedBytes: 100, revisionAtSave: 1 },
        { id: 'ver-peer-restore', tileDocumentId: 'tile-v3', savedAt: 180, estimatedBytes: 100, revisionAtSave: 3 },
      ],
    };

    try {
      // Mount the live document in editorStore so rememberProjectDocumentLink records its open-head identity.
      useEditorStore.setState({ document });
      rememberProjectDocumentLink(document.id, projectDocumentLink('proj-1', opened, 1, 100));

      // Matching head and projectCreatedAt -> fresh.
      expect(projectPhotoIsStale(document, makeProject(opened), opened)).toBe(false);

      // Recreated project with the same id but different createdAt -> stale.
      expect(projectPhotoIsStale(document, { ...makeProject(opened), createdAt: 999 }, opened)).toBe(true);

      // Local write moves head -> stale with 'local' attribution.
      await commitLocalWrite(makeProject(localSaved), makeProject(opened));
      expect(projectPhotoIsStale(document, makeProject(localSaved), localSaved)).toBe(true);
      expect(projectPhotoConflictOrigin(makeProject(localSaved), localSaved, document)).toBe('local');

      // Peer tab later restores the same snapshot tile (new version list) -> must flip back to 'peer'.
      expect(projectPhotoConflictOrigin(makeProject(peerRestoredSameTile), peerRestoredSameTile, document)).toBe('peer');

      // A restore commit that does not match the live document's open head must not clear staleness.
      recordProjectDocumentCommit(document, makeProject(localSaved), localSaved, 'restore');
      expect(projectPhotoIsStale(document, makeProject(localSaved), localSaved)).toBe(true);

      // A capture commit of the live document advances the link so the photo is fresh again.
      recordProjectDocumentCommit(document, makeProject(localSaved), localSaved, 'capture');
      expect(projectPhotoIsStale(document, makeProject(localSaved), localSaved)).toBe(false);
    } finally {
      clearProjectDocumentLinks();
      useEditorStore.setState({ document: previousDocument });
    }
  });
});
