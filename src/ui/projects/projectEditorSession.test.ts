import { afterEach, expect, it } from 'vitest';

import { createEmptyDocumentTab, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectDocumentLinks, projectDocumentLink, recordProjectDocumentCommit, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { projectEditorSession, projectSessionHasUnsavedEdit, projectUnsavedPhotoIds } from './projectEditorSession';
import { saveOpenProjectPhotos } from './saveAllPhotos';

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
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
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
  // A click that only selects a layer publishes a new clean document; that is no edit.
  expect([...projectUnsavedPhotoIds(twice, [documentTab('t', false)], 't', { ...second }, false)]).toEqual([]);
});

/** Saved, undone, edited differently up to the saved revision, then opened a second time from the project. */
function openTwice() {
  const opened = openPhoto(projectAt('original', 1));
  const saved = edited(opened);
  const project = projectAt('saved', saved.revision, ['original']);
  save(saved, project);
  const other = edited(opened, saved.revision);
  const again = openPhoto(project);
  const tabs = [documentTab('edit', true, other), documentTab('again', false, again)];
  useLibraryStore.setState({ projects: [project] });
  useDocumentTabsStore.setState({ tabs, activeTabId: 'again' });
  useEditorStore.setState({ document: again, dirty: false });
  return { project, tabs, other, again };
}

it('shows and saves the changed one of two tabs, though its revision equals the saved one', async () => {
  const { project, tabs, other, again } = openTwice();
  const session = projectEditorSession('p', 'mug', tabs, 'again', again);
  expect(session?.document).toBe(other);
  expect(projectSessionHasUnsavedEdit(project.documents[0]!, session)).toBe(true);
  // Without an editor nothing can be saved, and the changed tab is named.
  expect((await saveOpenProjectPhotos('p', ['mug'])).left.map(({ tabId }) => tabId)).toEqual(['edit']);
});

it('names a photo that is still unsaved although its Save said yes', async () => {
  openTwice();
  const actions = {
    saveCurrentDocument: async () => true, saveProject: async () => true, showToast: () => undefined,
    switchDocumentTab: async (tabId: string) => {
      useDocumentTabsStore.setState({ activeTabId: tabId });
      const tab = useDocumentTabsStore.getState().tabs.find(({ id }) => id === tabId);
      useEditorStore.setState({ document: tab?.session?.document ?? null, dirty: tab?.dirty ?? false });
    },
  } as unknown as ReturnType<NonNullable<Parameters<typeof saveOpenProjectPhotos>[2]>>;
  const outcome = await saveOpenProjectPhotos('p', ['mug'], () => actions);
  expect(outcome.saved).toEqual([]);
  expect(outcome.left.map(({ tabId }) => tabId)).toEqual(['edit']);
});

it('is not fooled by a raised revision of the stored photo', () => {
  // A linked file replaced outside and accepted: the stored number is raised, and a new document counts from its own first one.
  const raised = projectAt('original', 2);
  const opened = openPhoto(raised);
  const changed = edited(opened, 2);
  useLibraryStore.setState({ projects: [raised] });
  useDocumentTabsStore.setState({ tabs: [documentTab('t', true, opened)], activeTabId: 't' });
  useEditorStore.setState({ document: changed, dirty: true });
  expect(projectSessionHasUnsavedEdit(raised.documents[0]!, projectEditorSession('p', 'mug', useDocumentTabsStore.getState().tabs, 't', changed))).toBe(true);
});
