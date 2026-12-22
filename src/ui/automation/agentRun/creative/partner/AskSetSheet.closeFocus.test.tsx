// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { AskSetSheet } from './AskSetSheet';
import { openAskSetProjectPhoto } from './askSetProject';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import { applyAskSet, type KeptAskLook } from './askSetLook';

vi.mock('./askSetProject', () => ({ openAskSetProjectPhoto: vi.fn() }));
vi.mock('./askSetLook', async importOriginal => ({ ...await importOriginal<typeof import('./askSetLook')>(), applyAskSet: vi.fn() }));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const project: LibraryProject = { id: 'focus-project', name: 'Focus', createdAt: 1, updatedAt: 1,
  documents: ['One', 'Two'].map(title => ({ id: title, title, addedAt: 1, width: 400, height: 300, layerCount: 1,
    thumbnail: null, source: { kind: 'snapshot', tileDocumentId: title } })) };
const blank = createBlankDocument(8, 8);
const look: KeptAskLook = { name: 'Warm look', sourceDocumentId: 'kept', sourceLongEdge: 8,
  operations: [{ kind: 'exposure', exposureMilliEv: 200 }], target: analysePhotoStatistics(new Uint8Array(8 * 8 * 4).fill(128))! };
type TabsState = ReturnType<typeof useDocumentTabsStore.getState>;
const tabOf = (id: string, doc: Document) => ({ id, title: id, kind: 'document', session: { document: doc } }) as unknown as TabsState['tabs'][number];

beforeEach(() => {
  vi.clearAllMocks();
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, ['One', 'Two']);
  useDocumentTabsStore.setState({ tabs: [tabOf('source', blank)], activeTabId: 'source' });
  // Opening a photo adds a preview tab the sheet owns, so unmounting it closes that tab.
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => {
    const doc = createBlankDocument(8, 8);
    useDocumentTabsStore.setState({ tabs: [...useDocumentTabsStore.getState().tabs, tabOf(id, doc)] });
    return { id, name: id, document: doc, projectRefId: id };
  });
  vi.mocked(applyAskSet).mockImplementation(async (_look, targets) =>
    targets.map(target => ({ id: target.id, name: target.name, applied: true, reason: null, milliseconds: 1 })));
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useDocumentTabsStore.setState(initialTabs, true);
  rememberProjectPhotoSelection(project.id, []);
});

let remountComposer = () => {};
/** Ask's composer outside the sheet, a control elsewhere, and a host that unmounts the sheet on close (as the Ask host does). */
function Host({ actions }: { actions: CanvasActions }) {
  const [open, setOpen] = useState(true);
  const [composerKey, setComposerKey] = useState(0);
  remountComposer = () => setComposerKey(key => key + 1);
  return <TooltipProvider>
    <textarea key={composerKey} data-ask-composer="true" aria-label="Ask" />
    <button type="button">Elsewhere</button>
    {open ? <AskSetSheet look={look} actions={actions} onClose={() => setOpen(false)} /> : null}
  </TooltipProvider>;
}

function closeTab(tabId: string) {
  useDocumentTabsStore.setState({ tabs: useDocumentTabsStore.getState().tabs.filter(tab => tab.id !== tabId) });
}
const tabIds = () => useDocumentTabsStore.getState().tabs.map(tab => tab.id);
const composer = () => window.document.querySelector<HTMLTextAreaElement>('textarea[data-ask-composer="true"]');

async function runToOutcomes(actions: CanvasActions) {
  const user = userEvent.setup();
  render(<Host actions={actions} />);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  await user.click(keep);
  const close = await screen.findByRole('button', { name: COPY.close });
  expect(tabIds()).toEqual(['source', 'One', 'Two']);
  await passSwapHold();
  return { user, close };
}

it('returns focus to the Ask composer after Close, once the preview tab closes settle', async () => {
  const closeDocumentTab = vi.fn(async (tabId: string) => { closeTab(tabId); });
  const { user, close } = await runToOutcomes({ previewAskSetLook: vi.fn(async () => ({ before: blank, after: { ...blank }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations })),
    switchDocumentTab: vi.fn(async () => {}), closeDocumentTab } as unknown as CanvasActions);
  await user.click(close);
  await waitFor(() => expect(tabIds()).toEqual(['source']));
  await waitFor(() => expect(window.document.activeElement).toBe(composer()));
  expect(closeDocumentTab.mock.calls.map(call => call[0])).toEqual(['One', 'Two']);
});

it('still ends on the composer when a preview close is deferred and the Ask host re-renders as it resolves', async () => {
  let resolveClose = () => {};
  const closeDocumentTab = vi.fn((tabId: string) => tabId === 'Two'
    ? new Promise<void>(resolve => { resolveClose = () => { closeTab(tabId); remountComposer(); resolve(); }; })
    : Promise.resolve(closeTab(tabId)));
  const { user, close } = await runToOutcomes({ previewAskSetLook: vi.fn(async () => ({ before: blank, after: { ...blank }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations })),
    switchDocumentTab: vi.fn(async () => {}), closeDocumentTab } as unknown as CanvasActions);
  await user.click(close);
  await waitFor(() => expect(closeDocumentTab).toHaveBeenCalledTimes(2));
  // Let the Dialog's own one-frame restore run while the close is still pending.
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  const before = composer();
  await act(async () => { resolveClose(); });
  expect(composer()).not.toBe(before);
  await waitFor(() => expect(tabIds()).toEqual(['source']));
  await waitFor(() => expect(window.document.activeElement).toBe(composer()));
});

it('keeps focus on a control outside the sheet that took it before the closes settle', async () => {
  let resolveClose = () => {};
  const closeDocumentTab = vi.fn((tabId: string) => tabId === 'Two'
    ? new Promise<void>(resolve => { resolveClose = () => { closeTab(tabId); resolve(); }; })
    : Promise.resolve(closeTab(tabId)));
  const { user, close } = await runToOutcomes({ previewAskSetLook: vi.fn(async () => ({ before: blank, after: { ...blank }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations })),
    switchDocumentTab: vi.fn(async () => {}), closeDocumentTab } as unknown as CanvasActions);
  await user.click(close);
  await waitFor(() => expect(closeDocumentTab).toHaveBeenCalledTimes(2));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
  act(() => elsewhere.focus());
  expect(window.document.activeElement).toBe(elsewhere);
  await act(async () => { resolveClose(); });
  await waitFor(() => expect(tabIds()).toEqual(['source']));
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 50)); });
  expect(window.document.activeElement).toBe(elsewhere);
});
