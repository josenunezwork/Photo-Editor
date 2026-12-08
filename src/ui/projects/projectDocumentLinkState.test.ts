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
});
