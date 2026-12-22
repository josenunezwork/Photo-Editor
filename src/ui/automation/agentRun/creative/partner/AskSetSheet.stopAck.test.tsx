// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { createBlankDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { AskSetSheet } from './AskSetSheet';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import type { KeptAskLook } from './askSetLook';

// The real applyAskSet runs here: Stop is exercised through the sheet's own run ports.
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const look: KeptAskLook = { name: 'Warm look', sourceDocumentId: 'kept', sourceLongEdge: 8,
  operations: [{ kind: 'exposure', exposureMilliEv: 200 }], target: analysePhotoStatistics(new Uint8Array(8 * 8 * 4).fill(128))! };
type TabsState = ReturnType<typeof useDocumentTabsStore.getState>;
const tabOf = (id: string, doc: Document) => ({ id, title: id, kind: 'document', session: { document: doc } }) as unknown as TabsState['tabs'][number];
const docs = new Map<string, Document>();
const commit = vi.fn(() => true);

function setUpTabs(names: readonly string[]) {
  const source = { ...createBlankDocument(8, 8), id: 'kept' };
  docs.clear();
  docs.set('source', source);
  for (const name of names) docs.set(name, createBlankDocument(8, 8));
  useDocumentTabsStore.setState({ tabs: [...docs].map(([id, doc]) => tabOf(id, doc)), activeTabId: 'source' });
  useEditorStore.setState({ document: source, commitDocumentChange: commit } as unknown as Partial<ReturnType<typeof useEditorStore.getState>>);
}

/** Switches tabs for real; `hold` makes the switch to that tab wait until the returned release is called. */
function actionsWith(options: { hold?: string; changed?: string } = {}) {
  let release = () => {};
  const held = new Promise<void>(resolve => { release = resolve; });
  const switchDocumentTab = vi.fn(async (id: string) => {
    if (id === options.hold) { options.hold = undefined; await held; }
    useDocumentTabsStore.setState({ activeTabId: id });
    // A tab that "changed" after its preview holds a different document than the one previewed.
    useEditorStore.setState({ document: id === options.changed ? createBlankDocument(8, 8) : docs.get(id)! });
  });
  const actions = {
    previewAskSetLook: vi.fn(async (doc: Document) => ({ before: doc, after: { ...doc }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations })),
    switchDocumentTab, closeDocumentTab: vi.fn(async () => {}),
  } as unknown as CanvasActions;
  return { actions, release: () => release() };
}

beforeEach(() => {
  vi.clearAllMocks();
  useLibraryStore.setState({ projects: [], hubProjectId: null });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useDocumentTabsStore.setState(initialTabs, true);
});

async function startRun(actions: CanvasActions, count: number) {
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={() => {}} /></TooltipProvider>);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(count) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  act(() => keep.focus());
  fireEvent.click(keep);
  return keep;
}

const listed = () => Array.from(window.document.querySelectorAll('li')).map(item => item.textContent ?? '');

it('acknowledges Stop on the same focused button, refuses a second press, and leads the result with Stopped', async () => {
  setUpTabs(['One', 'Two']);
  const { actions, release } = actionsWith({ hold: 'One' });
  const keep = await startRun(actions, 2);
  const stop = await screen.findByRole('button', { name: COPY.stop });
  expect(stop).toBe(keep);
  await waitFor(() => expect(screen.getByText(COPY.progress(1, 2, 'One'))).toBeTruthy());
  const abort = vi.spyOn(AbortController.prototype, 'abort');
  await passSwapHold();
  fireEvent.click(stop);
  expect(abort).toHaveBeenCalledTimes(1);
  await waitFor(() => expect(stop.textContent).toBe(COPY.stopping));
  expect(stop.getAttribute('aria-disabled')).toBe('true');
  expect((stop as HTMLButtonElement).disabled).toBe(false);
  expect(window.document.activeElement).toBe(stop);
  expect(screen.getByText(COPY.stoppingAfter('One'))).toBeTruthy();
  expect(() => fireEvent.click(stop)).not.toThrow();
  expect(abort).toHaveBeenCalledTimes(1);
  await act(async () => { release(); });
  const done = await screen.findByRole('button', { name: COPY.close });
  expect(done).toBe(stop);
  expect(screen.getByText(COPY.stoppedSummary(0, 2))).toBeTruthy();
  expect(COPY.stoppedSummary(0, 2)).toBe('Stopped. 0 photos changed; 2 not started.');
  expect(listed().some(text => text.includes(COPY.stopped))).toBe(false);
  expect(commit).not.toHaveBeenCalled();
});

it('keeps the plain summary on a run nobody stopped', async () => {
  setUpTabs(['One', 'Two']);
  const { actions } = actionsWith();
  await startRun(actions, 2);
  await screen.findByRole('button', { name: COPY.close });
  expect(screen.getByText(COPY.summary(2, 0))).toBeTruthy();
  expect(commit).toHaveBeenCalledTimes(2);
});

it('still lists a real failure after a Stop, and only that one', async () => {
  setUpTabs(['One', 'Two', 'Three']);
  const { actions, release } = actionsWith({ changed: 'One', hold: 'Two' });
  await startRun(actions, 3);
  const stop = await screen.findByRole('button', { name: COPY.stop });
  await waitFor(() => expect(screen.getByText(COPY.progress(2, 3, 'Two'))).toBeTruthy());
  await passSwapHold();
  fireEvent.click(stop);
  await waitFor(() => expect(screen.getByText(COPY.stoppingAfter('Two'))).toBeTruthy());
  await act(async () => { release(); });
  await screen.findByRole('button', { name: COPY.close });
  expect(screen.getByText(COPY.stoppedSummary(0, 2))).toBeTruthy();
  expect(listed()).toEqual([`One: ${COPY.changed}`]);
});

it('says Stopping… with no name and counts versions in the project summary', () => {
  expect(COPY.stoppingAfter()).toBe('Stopping…');
  expect(COPY.stoppingAfter('One')).toBe('Finishing One, then stopping…');
  expect(COPY.stoppedSavedSummary(1, 0, 1)).toBe('Stopped. 1 version saved; 0 photos kept in tabs; 1 not started.');
});

it('a late click on Keep does not stop the run, and a late click on Stop does not close the result', async () => {
  setUpTabs(['One', 'Two']);
  const { actions, release } = actionsWith({ hold: 'One' });
  const onClose = vi.fn();
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={onClose} /></TooltipProvider>);
  const seat = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(seat.hasAttribute('disabled')).toBe(false));
  const abort = vi.spyOn(AbortController.prototype, 'abort');
  const pass = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  try {
    fireEvent.click(seat);
    await pass(100);
    expect(seat.textContent).toBe(COPY.stop);
    fireEvent.click(seat);
    expect(abort).not.toHaveBeenCalled();
    await pass(700);
    fireEvent.click(seat);
    expect(abort).toHaveBeenCalledTimes(1);
    release();
    await pass(100);
    expect(seat.textContent).toBe(COPY.close);
    fireEvent.click(seat);
    expect(onClose).not.toHaveBeenCalled();
    await pass(700);
    fireEvent.click(seat);
    expect(onClose).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});
