// @vitest-environment jsdom
import { StrictMode, useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useLibraryStore } from '@/state/libraryStore';
import { clearProjectDocumentLinks, rememberProjectDocumentLink } from '@/ui/projects/projectDocumentLinkage';
import { AskDocumentWorkspace, type AskDocumentPrepareOptions, type AskDocumentWorkspaceBinding } from './AskDocumentWorkspace';
import { ASK_DOCUMENT_COPY as COPY } from './askDocumentCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { bindAskPhotoLook } from './askDocumentConversations';

const actions = vi.hoisted(() => ({
  switchDocumentTab: vi.fn(),
  openLibrarySnapshotInTab: vi.fn(),
  sampleAskSetDocument: vi.fn(),
}));
const peerComposites = vi.hoisted(() => new Map<string, { width: number; height: number; data: Uint8Array }>());
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
vi.mock('@/lib/library/projectDocumentAccess', () => ({
  loadProjectDocuments: async () => ({
    loadProjectDocumentComposite: async (id: string) => peerComposites.get(id) ?? null,
  }),
}));
afterEach(() => {
  cleanup();
  peerComposites.clear();
  clearProjectDocumentLinks();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ document: null });
  useLibraryStore.setState({ projects: [], hubProjectId: null });
  vi.clearAllMocks();
});

function fixture() {
  const documents = ['A', 'B', 'C'].map(name => createBlankDocument(8, 8, name));
  const tabs = documents.map((document, index) => ({ ...createEmptyDocumentTab(`tab-${index}`), kind: 'document' as const, title: document.name,
    session: { ...useEditorStore.getState().captureDocumentSession(), document } }));
  useEditorStore.setState({ document: documents[0] });
  useDocumentTabsStore.setState({ tabs, activeTabId: tabs[0]!.id });
  actions.switchDocumentTab.mockImplementation(async (id: string) => {
    const tab = useDocumentTabsStore.getState().tabs.find(tab => tab.id === id);
    useDocumentTabsStore.setState({ activeTabId: id });
    useEditorStore.setState({ document: tab!.session!.document });
  });
  const prepared = vi.fn(async () => true), keep = vi.fn(async () => true);
  const canKeep = vi.fn(() => true);
  let binding: AskDocumentWorkspaceBinding;
  function CurrentPhoto({ value }: Readonly<{ value: AskDocumentWorkspaceBinding }>) {
    binding = value;
    useEffect(() => value.register({ prepare: async requests => {
      value.conversation.pending = [...requests]; value.conversation.sequence = [...requests]; value.conversation.generation++;
      return prepared();
    }, canKeep, keep }), [value]);
    return <>{value.batchControls}</>;
  }
  render(<AskDocumentWorkspace>{value => <CurrentPhoto key={useEditorStore.getState().document?.id} value={value} />}</AskDocumentWorkspace>);
  binding!.conversation.draftLook = bindAskPhotoLook(documents[0]!, 'draft', ['fix the lighting', 'make it warmer'],
    [{ kind: 'temperature', temperaturePermille: 260, tintPermille: 0 }], true);
  return { prepared, canKeep, keep, documents, current: () => binding! };
}

it('drafts all open photos and waits for the explicit Keep All gesture before any publication', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3, 'A'));
  expect(f.prepared).toHaveBeenCalledTimes(2);
  expect(f.keep).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.reviewEach }));
  await waitFor(() => expect(actions.switchDocumentTab).toHaveBeenLastCalledWith('tab-0'));
  fireEvent.click(screen.getByRole('button', { name: COPY.reviewEach }));
  await waitFor(() => expect(useEditorStore.getState().document).toBe(f.documents[1]));
  expect(f.keep).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchKept(3));
  expect(f.keep).toHaveBeenCalledTimes(3);
});

it('drafts on the other open photos and returns to the source without preparing or keeping it', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos('do the same to the other photos', true));
  await screen.findByText(COPY.batchReady(2, 'A'));
  expect(actions.switchDocumentTab.mock.calls).toEqual([['tab-1'], ['tab-2'], ['tab-0']]);
  expect(f.prepared).toHaveBeenCalledTimes(2);
  expect(f.keep).not.toHaveBeenCalled();
  expect(useEditorStore.getState().document).toBe(f.documents[0]);
});

it('keeps the source draft in place when its edit needs an area marked on each destination', async () => {
  const f = fixture();
  f.current().conversation.draftLook = bindAskPhotoLook(f.documents[0]!, 'draft', ['turn the blues teal'], [], false, true);
  act(() => f.current().onAllPhotos('do the same to the other photos', true));
  await screen.findByText(COPY.repeatMarkedArea);
  expect(actions.switchDocumentTab).not.toHaveBeenCalled();
  expect(f.keep).not.toHaveBeenCalled();
});

it('keeps a photo’s Keep Undo receipt through Strict Mode’s effect replay and forgets it only on a real unmount', async () => {
  const document = createBlankDocument(8, 8, 'A');
  useEditorStore.setState({ document });
  useDocumentTabsStore.setState({ tabs: [{ ...createEmptyDocumentTab('tab-a'), kind: 'document', title: 'A',
    session: { ...useEditorStore.getState().captureDocumentSession(), document } }], activeTabId: 'tab-a' });
  let binding: AskDocumentWorkspaceBinding | null = null;
  const view = () => <StrictMode><AskDocumentWorkspace>{value => { binding = value; return null; }}</AskDocumentWorkspace></StrictMode>;
  const mounted = render(view());
  const offer = { documentId: document.id, layerId: 'kept', command: new WeakRef({ label: 'Keep', do: () => {}, undo: () => {} }) };
  const held = binding!.conversation;
  held.keptUndo.offer = offer;
  await act(async () => { await Promise.resolve(); });
  mounted.rerender(view());
  expect(binding!.conversation).toBe(held);
  expect(binding!.conversation.keptUndo.offer).toBe(offer);
  mounted.unmount();
  await act(async () => { await Promise.resolve(); });
  expect(held.keptUndo.offer).toBeNull();
});

it('refuses to Keep All a photo whose draft was changed after the set was prepared', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3, 'A'));
  f.current().conversation.generation++;
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchSomeFailed(2, 3, true));
  expect(f.keep).toHaveBeenCalledTimes(2);
});

it('excludes drafts without a keepable exact review and rechecks the review at publication', async () => {
  const f = fixture();
  f.canKeep.mockImplementation(() => useEditorStore.getState().document?.name !== 'B');
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchSomeFailed(2, 3, false));
  f.canKeep.mockImplementation(() => useEditorStore.getState().document?.name !== 'C');
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await waitFor(() => expect(f.keep).toHaveBeenCalledOnce());
  await screen.findByText(COPY.batchSomeFailed(1, 2, true));
});

it('refuses to Keep All a document edited after its draft was prepared', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3, 'A'));
  const tabs = useDocumentTabsStore.getState().tabs.map((tab, index) => index === 1 ? { ...tab, session: { ...tab.session!, document: { ...tab.session!.document!, revision: 1 } } } : tab);
  act(() => useDocumentTabsStore.setState({ tabs }));
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchSomeFailed(2, 3, true));
  expect(f.keep).toHaveBeenCalledTimes(2);
});

it('opens the next project photo on onNextPhoto and drafts the reusable edit without writing History', async () => {
  const doc1 = createBlankDocument(16, 16, 'Photo 1');
  const doc2 = createBlankDocument(16, 16, 'Photo 2');
  const project: LibraryProject = {
    id: 'cat',
    name: 'Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: [
      { id: 'r1', title: 'Photo 1', width: 16, height: 16, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't1' } },
      { id: 'r2', title: 'Photo 2', width: 16, height: 16, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't2' } },
    ],
  };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  useEditorStore.setState({ document: doc1 });
  const session1 = useEditorStore.getState().captureDocumentSession();
  useDocumentTabsStore.setState({
    activeTabId: 'tab-1',
    tabs: [{ ...createEmptyDocumentTab('tab-1'), kind: 'document', title: 'Photo 1', session: session1 }],
  });
  rememberProjectDocumentLink(doc1.id, { projectId: project.id, refId: 'r1' });

  actions.openLibrarySnapshotInTab.mockImplementation(async (_tileId: string, title: string) => {
    useEditorStore.setState({ document: doc2 });
    const session2 = useEditorStore.getState().captureDocumentSession();
    useDocumentTabsStore.setState(state => ({
      activeTabId: 'tab-2',
      tabs: [...state.tabs, { ...createEmptyDocumentTab('tab-2'), kind: 'document', title, session: session2 }],
    }));
    return { opened: true };
  });

  const prepared = vi.fn(async (_requests: readonly string[], _reuseText?: string, _options?: AskDocumentPrepareOptions) => true);
  const keep = vi.fn(async () => true);
  let binding!: AskDocumentWorkspaceBinding;
  function Photo({ value }: Readonly<{ value: AskDocumentWorkspaceBinding }>) {
    binding = value;
    useEffect(() => value.register({ prepare: prepared, canKeep: () => true, keep }), [value]);
    return <>{value.batchControls}</>;
  }
  render(<AskDocumentWorkspace>{value => <Photo key={useEditorStore.getState().document?.id} value={value} />}</AskDocumentWorkspace>);
  const look = bindAskPhotoLook(doc1, 'draft', ['brighten it'], [{ kind: 'exposure', exposureMilliEv: 350 }], true)!;
  binding.conversation.draftLook = look;

  act(() => binding.onNextPhoto('do the same to the next photo'));
  await screen.findByText(COPY.nextPhotoDrafted('Photo 2', 'Photo 1'));
  expect(useEditorStore.getState().document).toBe(doc2);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(prepared).toHaveBeenCalledWith(
    ['brighten it'],
    'do the same to the next photo',
    { reuseLook: look.look },
  );
  expect(keep).not.toHaveBeenCalled();
});

it('leaves Next and all open photos in place when the current photo has only a discarded edit', async () => {
  const f = fixture();
  act(() => { void actions.switchDocumentTab('tab-1'); });
  expect(f.current().previousLook()?.sourceName).toBe('A');
  f.current().conversation.sequence = ['make it sharper'];
  f.current().conversation.draftLook = null;
  act(() => f.current().onNextPhoto('do the same to the next photo'));
  await screen.findByText(COPY.noEditToRepeat);
  act(() => f.current().onAllPhotos('apply this to all open photos'));
  expect(actions.switchDocumentTab).toHaveBeenCalledTimes(1);
  expect(useEditorStore.getState().document).toBe(f.documents[1]);
  expect(f.prepared).not.toHaveBeenCalled();
});

it.each([true, false])('matches only representative project peers (comparable: %s)', async comparable => {
  const solid = (r: number, g: number, b: number) => {
    const data = new Uint8Array(20 * 20 * 4);
    for (let i = 0; i < 400; i += 1) {
      data[i * 4] = r; data[i * 4 + 1] = g; data[i * 4 + 2] = b; data[i * 4 + 3] = 255;
    }
    return data;
  };
  const doc1 = createBlankDocument(20, 20, 'Hallway.jpg');
  const project: LibraryProject = {
    id: 'cat',
    name: 'Catalogue',
    createdAt: 1,
    updatedAt: 1,
    documents: [
      { id: 'r1', title: 'LockerA_1.jpg', width: 20, height: 20, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't1' } },
      { id: 'r2', title: comparable ? 'LockerA_2.jpg' : 'Studio 1.jpg', width: 20, height: 20, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't2' } },
      { id: 'r3', title: 'Studio 2.jpg', width: 20, height: 20, layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: 't3' } },
    ],
  };
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  useEditorStore.setState({ document: doc1 });
  rememberProjectDocumentLink(doc1.id, { projectId: project.id, refId: 'r1' });
  peerComposites.set('t2', { width: 20, height: 20, data: solid(175, 175, 175) });
  peerComposites.set('t3', { width: 20, height: 20, data: solid(185, 185, 185) });
  actions.sampleAskSetDocument.mockResolvedValue({ width: 20, height: 20, data: solid(100, 88, 70) });

  const prepared = vi.fn(async (_requests: readonly string[], _reuseText?: string, _options?: AskDocumentPrepareOptions) => true);
  let binding!: AskDocumentWorkspaceBinding;
  function Photo({ value }: Readonly<{ value: AskDocumentWorkspaceBinding }>) {
    binding = value;
    useEffect(() => value.register({ prepare: prepared, canKeep: () => true, keep: async () => true }), [value]);
    return <>{value.batchControls}</>;
  }
  render(<AskDocumentWorkspace>{value => <Photo key={useEditorStore.getState().document?.id} value={value} />}</AskDocumentWorkspace>);

  let outcome!: Awaited<ReturnType<AskDocumentWorkspaceBinding['onMatchToOthers']>>;
  await act(async () => {
    outcome = await binding.onMatchToOthers('match this photo to the others');
  });
  const reply = comparable ? ASK_COPY.matchDraft(['brightness'], ASK_COPY.matchPeerGroup('LockerA', project.name))
    : ASK_COPY.matchNoPeers(project.name);
  expect(outcome).toEqual({ handled: true, drafted: comparable, reply });
  if (comparable) {
    expect(prepared).toHaveBeenCalledWith([], 'match this photo to the others', {
      replyOverride: reply,
      fallbackOperations: [{ kind: 'exposure', exposureMilliEv: 450 }],
    });
  } else {
    expect(prepared).not.toHaveBeenCalled();
  }
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
});
