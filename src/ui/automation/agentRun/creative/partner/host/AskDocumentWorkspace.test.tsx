// @vitest-environment jsdom
import { StrictMode, useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { AskDocumentWorkspace, type AskDocumentWorkspaceBinding } from './AskDocumentWorkspace';
import { ASK_DOCUMENT_COPY as COPY } from './askDocumentCopy';

const actions = vi.hoisted(() => ({ switchDocumentTab: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
afterEach(() => { cleanup(); useDocumentTabsStore.setState({ tabs: [], activeTabId: null }); useEditorStore.setState({ document: null }); vi.clearAllMocks(); });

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
  let binding: AskDocumentWorkspaceBinding;
  function CurrentPhoto({ value }: Readonly<{ value: AskDocumentWorkspaceBinding }>) {
    binding = value;
    useEffect(() => value.register({ prepare: async requests => {
      value.conversation.pending = [...requests]; value.conversation.sequence = [...requests]; value.conversation.generation++;
      return prepared();
    }, keep }), [value]);
    return <>{value.batchControls}</>;
  }
  render(<AskDocumentWorkspace>{value => <CurrentPhoto key={useEditorStore.getState().document?.id} value={value} />}</AskDocumentWorkspace>);
  binding!.conversation.sequence = ['fix the lighting', 'make it warmer'];
  return { prepared, keep, documents, current: () => binding! };
}

it('drafts all open photos and waits for the explicit Keep All gesture before any publication', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3));
  expect(f.prepared).toHaveBeenCalledTimes(3);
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
  await screen.findByText(COPY.batchReady(3));
  f.current().conversation.generation++;
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchFailed);
  expect(f.keep).toHaveBeenCalledTimes(2);
});

it('refuses to Keep All a document edited after its draft was prepared', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3));
  const tabs = useDocumentTabsStore.getState().tabs.map((tab, index) => index === 1 ? { ...tab, session: { ...tab.session!, document: { ...tab.session!.document!, revision: 1 } } } : tab);
  act(() => useDocumentTabsStore.setState({ tabs }));
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchFailed);
  expect(f.keep).toHaveBeenCalledTimes(2);
});
