import { afterEach, describe, expect, it } from 'vitest';
import { makeSingleLayerDocument } from '@/test/factories';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from './projectDocumentLinkage';
import { projectEditorSession, projectEditorThumbnail, projectSessionHasUnsavedEdit, projectUnsavedPhotoIds, projectUnsavedSessionPreview } from './projectEditorSession';
import type { LibraryProject } from '@/lib/library/types';
import { recordProjectCollectionSave } from './projectCollectionSaveState';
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

it('flags the active photo’s live edits and ignores an identically named unlinked tab', () => {
  const baseline = useEditorStore.getState();
  const source = makeSingleLayerDocument();
  const unrelated = { ...makeSingleLayerDocument(), name: source.name };
  const project = { id: 'p', createdAt: 1, documents: [{ id: 'r', source: { kind: 'snapshot', tileDocumentId: 'saved' } }] } as LibraryProject;
  try {
    useEditorStore.setState({ document: unrelated });
    const session = useEditorStore.getState().captureDocumentSession();
    useEditorStore.setState({ document: source });
    rememberProjectDocumentLink(source.id, { projectId: 'p', refId: 'r', projectCreatedAt: 1 });
    const tabs = [createEmptyDocumentTab('active'), { ...createEmptyDocumentTab('unrelated'), dirty: true, session }];
    expect(projectUnsavedPhotoIds(project, tabs, 'active', source, false)).toEqual(new Set());
    expect(projectUnsavedPhotoIds(project, tabs, 'active', { ...source }, true)).toEqual(new Set(['r']));
    const flattened = { ...source };
    recordProjectCollectionSave(flattened, { projectId: 'p', projectName: 'Project', refId: 'r', tileDocumentId: 'saved', fidelity: 'flattened', savedAt: 1 });
    expect(projectUnsavedPhotoIds(project, tabs, 'active', flattened, true)).toEqual(new Set());
  } finally { useEditorStore.setState(baseline, true); }
});

it('keeps a live edit visible when an unchanged copy is opened later, and prefers the active edit', () => {
  const baseline = useEditorStore.getState();
  const original = makeSingleLayerDocument();
  const edited = { ...original, revision: original.revision + 1 };
  const later = makeSingleLayerDocument();
  rememberProjectDocumentLink(edited.id, { projectId: 'p', refId: 'r', revisionAtOpen: original.revision });
  rememberProjectDocumentLink(later.id, { projectId: 'p', refId: 'r', revisionAtOpen: later.revision });
  try {
    useEditorStore.setState({ document: edited });
    const session = useEditorStore.getState().captureDocumentSession();
    const tabs = [{ ...createEmptyDocumentTab('edited'), session }, createEmptyDocumentTab('later')];
    expect(projectEditorSession('p', 'r', tabs, 'later', later)?.document).toBe(edited);
    const activeEdit = { ...later, revision: later.revision + 1 };
    expect(projectEditorSession('p', 'r', tabs, 'later', activeEdit)?.document).toBe(activeEdit);
  } finally { useEditorStore.setState(baseline, true); }
});

it('yields to the saved head thumbnail once a version is saved or when the tab preview belongs to an older revision', () => {
  const savedHead = 'data:image/webp;base64,UklGRg==';
  const staleColourPreview = 'data:image/png;base64,Y29sb3Vy';
  const liveBwPreview = 'data:image/png;base64,Ync=';
  const document = { ...makeSingleLayerDocument(), revision: 2 };
  const savedRef = { id: 'r', revisionAtAdd: 2, thumbnail: savedHead } as import('@/lib/library/types').LibraryDocumentRef;
  const unsavedRef = { id: 'r', revisionAtAdd: 1, thumbnail: savedHead } as import('@/lib/library/types').LibraryDocumentRef;

  expect(projectUnsavedSessionPreview(savedRef, { tabId: 't', document, preview: staleColourPreview, previewRevision: 1 })).toBeNull();
  expect(projectUnsavedSessionPreview(savedRef, { tabId: 't', document, preview: liveBwPreview, previewRevision: 2 })).toBeNull();
  expect(projectUnsavedSessionPreview(unsavedRef, { tabId: 't', document, preview: staleColourPreview, previewRevision: 1 })).toBeNull();
  expect(projectUnsavedSessionPreview(unsavedRef, { tabId: 't', document, preview: liveBwPreview, previewRevision: 2 })).toBe(liveBwPreview);
});
