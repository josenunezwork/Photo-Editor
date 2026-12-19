// @vitest-environment jsdom
// A typed set request started the way the browser editor starts it: under React's StrictMode (main.tsx), a linked
// project photo open in its editor tab (hub closed), Ask still carrying that project's scope. Goes through the real
// chain (useDeferredAskSet → AskSetRuntime → useAskSetController → review surface); only photo reads and cutout
// runtime are stand-ins.
import { StrictMode } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAskSetRequest } from '@/lib/automation/agent/creativePartner/setRequestCompiler';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { createBlankDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { useDeferredAskSet } from './useDeferredAskSet';

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutout', () => ({
  warmSubjectCutoutRuntime: async () => undefined,
  computeSubjectCutout: async () => null,
}));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async () => ({ width: 20, height: 20, data: new Uint8Array(1600).fill(160) }),
    projectSnapshotStorageHeadroom: async () => Infinity,
    projectDocumentToFile: vi.fn(),
  }),
}));

const REFS = ['photo-1', 'photo-2', 'photo-3', 'photo-4', 'photo-5'];
const project: LibraryProject = {
  id: 'project', name: 'Jars', createdAt: 1, updatedAt: 1,
  documents: REFS.map(id => ({
    id, title: `Jar ${id.slice(-1)}`, width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: `tile-${id}` },
  })),
};
const otherProject: LibraryProject = {
  id: 'other-project', name: 'Bottles', createdAt: 2, updatedAt: 2,
  documents: [{
    id: 'other-ref', title: 'Bottle 1', width: 360, height: 360, layerCount: 1, thumbnail: null, addedAt: 2,
    source: { kind: 'snapshot', tileDocumentId: 'tile-other-ref' },
  }],
};

const REQUEST = 'make all of these white background';
const replies: string[] = [];

function TypedAsk() {
  const { askSet, surface } = useDeferredAskSet({
    actions: { applyAskSetFullSize: vi.fn() } as unknown as CanvasActions, visible: true,
    onReply: text => { replies.push(text); }, engineCost: undefined,
  });
  return <>
    <button type="button" onClick={() => {
      const intent = readAskSetRequest(REQUEST, { hasOpenDocument: true, availableSetCount: REFS.length });
      if (!intent) throw new Error(`Expected set intent for: ${REQUEST}`);
      askSet.startSetDraft(intent);
    }}>Send</button>
    {surface}
  </>;
}

const review = () => document.querySelector('[data-ask-set-review]');

/** Shows `doc` in the editor as the app does: the active document tab holds it. */
function showInEditor(doc: ReturnType<typeof createBlankDocument>) {
  useEditorStore.setState({ document: doc, hubOpen: false });
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab(`tab-${doc.id}`), kind: 'document', title: doc.name,
    session: { ...useEditorStore.getState().captureDocumentSession(), document: doc } }], activeTabId: `tab-${doc.id}` });
}

async function renderAndSubmit() {
  render(<StrictMode><TypedAsk /></StrictMode>);
  await userEvent.click(screen.getByRole('button', { name: 'Send' }));
}

beforeEach(() => {
  replies.length = 0;
  // Ask was opened on the project, then a project photo was opened from Review: Ask keeps the project's scope.
  useAgentWorkspaceStore.setState({ projectScopeId: project.id, hubAskProjectId: null, editorAskBeforeHub: null });
  useLibraryStore.setState({ projects: [project, otherProject], hubProjectId: project.id, hubSection: 'projects' });
  const doc = createBlankDocument(360, 360, 'Jar 1');
  showInEditor(doc);
  rememberProjectDocumentLink(doc.id, { projectId: project.id, refId: 'photo-1', projectCreatedAt: project.createdAt });
  vi.stubGlobal('URL', class extends URL {
    static createObjectURL() { return 'blob:preview'; }
    static revokeObjectURL() {}
  });
});

afterEach(() => {
  cleanup();
  clearProjectDocumentLinks();
  useEditorStore.setState({ document: null });
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useAgentWorkspaceStore.setState({ projectScopeId: null });
  vi.unstubAllGlobals();
});

it('shows and keeps a typed set started beside an open linked project photo while Ask carries that project\'s scope', { timeout: 30_000 }, async () => {
  await renderAndSubmit();

  await waitFor(() => expect(review()).not.toBeNull(), { timeout: 5_000 });
  // A few more turns: a retire that followed the showing would take the review back.
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
  expect(review()).not.toBeNull();
  expect(review()!.textContent).toContain('Jar 1');
  expect(review()!.textContent).toContain('Jar 5');
});

it.each([
  ['a photo from no project', null],
  ['another project\'s photo', otherProject.id],
] as const)('closes the typed set when the editor shows %s, though Ask still carries the project\'s scope', { timeout: 30_000 }, async (_, targetProject) => {
  await renderAndSubmit();
  await waitFor(() => expect(review()).not.toBeNull(), { timeout: 5_000 });

  const other = createBlankDocument(10, 10, 'Other');
  if (targetProject) rememberProjectDocumentLink(other.id, { projectId: targetProject, refId: 'other-ref' });
  act(() => { showInEditor(other); });
  await waitFor(() => expect(review()).toBeNull());
});

// The photo on screen outranks Ask's scope (W1 in the scope rule's table): before, the scope moving to another
// project closed the set though the editor still showed one of its photos.
it('keeps the typed set when Ask\'s scope moves to another project while the editor still shows a photo of the set\'s project', { timeout: 30_000 }, async () => {
  await renderAndSubmit();
  await waitFor(() => expect(review()).not.toBeNull(), { timeout: 5_000 });

  act(() => {
    useAgentWorkspaceStore.setState({ projectScopeId: otherProject.id });
    useLibraryStore.setState({ hubProjectId: otherProject.id });
  });
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
  expect(review()).not.toBeNull();
});

it.each([
  ['removed from the project list', (list: LibraryProject[]) => list.filter(item => item.id !== project.id)],
  ['marked deleted', (list: LibraryProject[]) => list.map(item => (item.id === project.id ? { ...item, deletedAt: 99 } : item))],
] as const)('closes the typed set when the project is %s', { timeout: 30_000 }, async (_, update) => {
  await renderAndSubmit();
  await waitFor(() => expect(review()).not.toBeNull(), { timeout: 5_000 });

  act(() => {
    useLibraryStore.setState(state => ({ projects: update(state.projects) }));
  });
  await waitFor(() => expect(review()).toBeNull());
});

it.each([
  ['the photo is closed', false],
  ['the editor shows another photo of the same project', true],
] as const)('keeps the typed set when %s', { timeout: 30_000 }, async (_, sameProjectPhoto) => {
  await renderAndSubmit();
  await waitFor(() => expect(review()).not.toBeNull(), { timeout: 5_000 });

  if (sameProjectPhoto) {
    const sibling = createBlankDocument(360, 360, 'Jar 3');
    rememberProjectDocumentLink(sibling.id, { projectId: project.id, refId: 'photo-3', projectCreatedAt: project.createdAt });
    act(() => { showInEditor(sibling); });
  } else {
    act(() => {
      useEditorStore.setState({ document: null });
      useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
    });
  }
  for (let i = 0; i < 5; i += 1) await act(async () => { await Promise.resolve(); });
  expect(review()).not.toBeNull();
});
