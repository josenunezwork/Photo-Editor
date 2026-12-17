// @vitest-environment jsdom
import { useEffect } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { createBlankDocument } from '@/model/Document';
import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { AskDocumentWorkspace, type AskDocumentWorkspaceBinding } from './AskDocumentWorkspace';
import { ASK_DOCUMENT_COPY as COPY } from './askDocumentCopy';
import { ASK_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { bindAskPhotoLook } from './askDocumentConversations';

const actions = vi.hoisted(() => ({ switchDocumentTab: vi.fn() }));
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useCanvasActions: () => actions }));
afterEach(() => {
  cleanup();
  useDocumentTabsStore.setState({ tabs: [], activeTabId: null });
  useEditorStore.setState({ document: null });
  vi.clearAllMocks();
});

function fixture(names: readonly string[] = ['A', 'B', 'C']) {
  const documents = names.map(name => createBlankDocument(8, 8, name));
  const tabs = documents.map((document, index) => ({ ...createEmptyDocumentTab(`tab-${index}`), kind: 'document' as const, title: document.name,
    session: { ...useEditorStore.getState().captureDocumentSession(), document } }));
  useEditorStore.setState({ document: documents[0] });
  useDocumentTabsStore.setState({ tabs, activeTabId: tabs[0]!.id });
  actions.switchDocumentTab.mockImplementation(async (id: string) => {
    const tab = useDocumentTabsStore.getState().tabs.find(tab => tab.id === id);
    useDocumentTabsStore.setState({ activeTabId: id });
    useEditorStore.setState({ document: tab!.session!.document });
  });
  const keep = vi.fn(async () => true);
  let binding: AskDocumentWorkspaceBinding;
  function CurrentPhoto({ value }: Readonly<{ value: AskDocumentWorkspaceBinding }>) {
    binding = value;
    useEffect(() => value.register({ prepare: async requests => {
      value.conversation.pending = [...requests]; value.conversation.sequence = [...requests]; value.conversation.generation++;
      return true;
    }, canKeep: () => true, keep }), [value]);
    return <>{value.batchControls}</>;
  }
  render(<AskDocumentWorkspace>{value => <CurrentPhoto key={useEditorStore.getState().document?.id} value={value} />}</AskDocumentWorkspace>);
  binding!.conversation.draftLook = bindAskPhotoLook(documents[0]!, 'draft', ['make it warmer'],
    [{ kind: 'temperature', temperaturePermille: 260, tintPermille: 0 }], true);
  return { keep, current: () => binding! };
}

const banner = () => document.querySelector('[data-ask-open-photo-drafts]');

it('lets the person dismiss the batch banner when no other photo is open', async () => {
  const f = fixture(['A']);
  act(() => f.current().onAllPhotos('apply this to all photos', true));
  await screen.findByText(COPY.noOtherOpenPhotos);
  fireEvent.click(screen.getByRole('button', { name: COPY.dismissNotice }));
  expect(banner()).toBeNull();
});

it('keeps Review Each over the unkept photos after a Keep All where no Keep succeeded', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3, 'A'));
  f.keep.mockResolvedValue(false);
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchNoneReady(true));
  expect(banner()?.textContent).not.toMatch(/^Some/);
  expect(screen.queryByRole('button', { name: COPY.keepAll })).toBeNull();
  actions.switchDocumentTab.mockClear();
  fireEvent.click(screen.getByRole('button', { name: COPY.reviewEach }));
  await waitFor(() => expect(actions.switchDocumentTab).toHaveBeenCalledWith('tab-0'));
  fireEvent.click(screen.getByRole('button', { name: COPY.dismissNotice }));
  expect(banner()).toBeNull();
});

it('reviews only the photos that were not kept after a partial Keep All', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3, 'A'));
  f.keep.mockImplementation(async () => useEditorStore.getState().document?.name !== 'B');
  fireEvent.click(screen.getByRole('button', { name: COPY.keepAll }));
  await screen.findByText(COPY.batchSomeFailed(2, 3, true));
  actions.switchDocumentTab.mockClear();
  fireEvent.click(screen.getByRole('button', { name: COPY.reviewEach }));
  fireEvent.click(screen.getByRole('button', { name: COPY.reviewEach }));
  await waitFor(() => expect(actions.switchDocumentTab).toHaveBeenCalledTimes(2));
  expect(actions.switchDocumentTab.mock.calls).toEqual([['tab-1'], ['tab-1']]);
});

it('answers a request sent while the open photos are still being drafted', async () => {
  const f = fixture();
  actions.switchDocumentTab.mockImplementation(() => new Promise<void>(() => {}));
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchWorking);
  let outcome!: Awaited<ReturnType<AskDocumentWorkspaceBinding['onMatchToOthers']>>;
  await act(async () => { outcome = await f.current().onMatchToOthers('match this photo to the others'); });
  expect(outcome.reply).not.toBe(ASK_COPY.matchNoPeers(null));
  expect(outcome.reply).toBe(COPY.stillWorking);
  expect(screen.queryByText(COPY.stillWorking)).toBeNull();
  act(() => f.current().onNextPhoto('do the next photo too'));
  await screen.findByText(COPY.stillWorking);
  expect(screen.queryByRole('button', { name: COPY.dismissNotice })).toBeNull();
});

it('keeps focus on Keep All while the keep runs and marks it busy without native disabling', async () => {
  const f = fixture();
  act(() => f.current().onAllPhotos());
  await screen.findByText(COPY.batchReady(3, 'A'));
  const keepAll = screen.getByRole('button', { name: COPY.keepAll }) as HTMLButtonElement;
  keepAll.focus();
  actions.switchDocumentTab.mockImplementation(() => new Promise<void>(() => {}));
  fireEvent.click(keepAll);
  await screen.findByText(COPY.keeping);
  const held = screen.getByRole('button', { name: COPY.keepAll }) as HTMLButtonElement;
  expect(held).toBe(keepAll);
  expect(document.activeElement).toBe(keepAll);
  expect(keepAll.disabled).toBe(false);
  expect(keepAll.getAttribute('aria-disabled')).toBe('true');
  const calls = actions.switchDocumentTab.mock.calls.length;
  fireEvent.click(keepAll);
  fireEvent.click(screen.getByRole('button', { name: COPY.reviewEach }));
  expect(actions.switchDocumentTab.mock.calls.length).toBe(calls);
  expect(f.keep).not.toHaveBeenCalled();
});
