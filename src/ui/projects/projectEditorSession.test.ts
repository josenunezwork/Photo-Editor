import { afterEach, expect, it } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, type Document } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectDocumentLinks, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { projectUnsavedPhotoIds } from './projectEditorSession';

/** The project after its photo was stored as `head`, with `behind` as its older versions. */
const projectAt = (head: string, revisionAtAdd: number, behind: readonly string[] = []): LibraryProject => ({
  id: 'p', name: 'Mugs', createdAt: 1, updatedAt: revisionAtAdd, documents: [{
    id: 'mug', title: 'mug.jpg', addedAt: 1, width: 8, height: 8, layerCount: 1, thumbnail: null, revisionAtAdd,
    source: { kind: 'snapshot', tileDocumentId: head, fidelity: 'editable' },
    versions: behind.map(id => ({ id, tileDocumentId: id, savedAt: 1, estimatedBytes: 1, revisionAtSave: 1 })),
  }],
});
const documentTab = (id: string, dirty: boolean, document?: Document) => ({
  ...createEmptyDocumentTab(id), kind: 'document', dirty, ...(document ? { session: { document, dirty } } : {}),
}) as DocumentTabSession;
function openPhoto(project: LibraryProject): Document {
  const document = createBlankDocument(8, 8, 'mug.jpg');
  useEditorStore.setState({ document });
  rememberProjectDocumentLink(document.id, projectDocumentLink(project.id, project.documents[0]!, document.revision, project.createdAt));
  return document;
}
const edited = (document: Document, revision = document.revision + 1): Document => ({ ...document, revision });
const save = (document: Document, project: LibraryProject) => { recordProjectDocumentCommit(document, project, project.documents[0]!); };

afterEach(() => {
  clearProjectDocumentLinks();
  useEditorStore.setState({ document: null, dirty: false });
  useLibraryStore.setState({ projects: [] });
});

it('counts a photo undone to before its last save, but not one another version was put in front of', () => {
  const opened = openPhoto(projectAt('original', 1));
  const first = edited(opened);
  save(first, projectAt('first', first.revision, ['original']));
  const unsaved = (project: LibraryProject, live: Document) => [...projectUnsavedPhotoIds(project, [documentTab('t', true)], 't', live, true)];
  expect(unsaved(projectAt('look', 9, ['original', 'first']), first)).toEqual([]);
  const second = edited(first);
  const twice = projectAt('second', second.revision, ['original', 'first']);
  save(second, twice);
  expect(unsaved(twice, second)).toEqual([]);
  expect(unsaved(twice, first)).toEqual(['mug']);
});
