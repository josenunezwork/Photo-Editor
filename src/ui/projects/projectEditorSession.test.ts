import { afterEach, describe, expect, it } from 'vitest';
import { makeSingleLayerDocument } from '@/test/factories';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { projectEditorSession, projectEditorThumbnail, projectSessionHasUnsavedEdit } from './projectEditorSession';
afterEach(clearProjectDocumentLinks);
describe('project editor sessions', () => {
  it('uses current editor state for the active tab and its existing thumbnail', () => {
    const document = makeSingleLayerDocument();
    rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'r' });
    const tab = { ...createEmptyDocumentTab('t'), preview: 'data:image/png;base64,YQ==' };
    expect(projectEditorSession('p', 'r', [tab], 't', document)).toEqual({ tabId: 't', document, preview: tab.preview });
    expect(projectEditorSession('different', 'r', [tab], 't', document)).toBeNull();
    expect(projectEditorSession('p', 'r', [], 't', document)).toBeNull();
  });
  it('finds inactive edits and refuses same-name unlinked photos', () => {
    const document = makeSingleLayerDocument();
    const baseline = useEditorStore.getState();
    useEditorStore.setState({ document });
    const session = useEditorStore.getState().captureDocumentSession();
    useEditorStore.setState(baseline, true);
    const tab = { ...createEmptyDocumentTab('t'), session };
    rememberProjectDocumentLink(document.id, { projectId: 'p', refId: 'r' });
    expect(projectEditorSession('p', 'r', [tab], 'other', null)?.document).toBe(document);
    expect(projectEditorSession('p', 'other', [tab], 'other', null)).toBeNull();
  });
});

it('uses the existing tab preview even when it exceeds the durable Library thumbnail cap', () => {
  const preview = `data:image/png;base64,${'A'.repeat(100_000)}`;
  const ref = { thumbnail: 'data:image/png;base64,YQ==' } as import('@/lib/library/types').LibraryDocumentRef;
  expect(projectEditorThumbnail(ref, preview)).toBe(preview);
  expect(projectEditorThumbnail(ref, 'https://example.test/photo')).toBe(ref.thumbnail);
});

it('does not call the initial decoded linked revision an edit', () => {
  const document = makeSingleLayerDocument();
  const ref = { id: 'r' } as import('@/lib/library/types').LibraryDocumentRef;
  const session = { tabId: 't', document, preview: undefined, revisionAtOpen: document.revision };
  expect(projectSessionHasUnsavedEdit(ref, session)).toBe(false);
  expect(projectSessionHasUnsavedEdit(ref, { ...session, document: { ...document, revision: document.revision + 1 } })).toBe(true);
});
