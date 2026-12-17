// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
import { applyAskSet, type AskSetOutcome, type KeptAskLook } from './askSetLook';
import { saveAskSetRecipe } from './askSetRecipe';

vi.mock('./askSetProject', () => ({ openAskSetProjectPhoto: vi.fn() }));
vi.mock('./askSetRecipe', () => ({ saveAskSetRecipe: vi.fn() }));
vi.mock('./askSetLook', async importOriginal => ({ ...await importOriginal<typeof import('./askSetLook')>(), applyAskSet: vi.fn() }));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const project: LibraryProject = { id: 'busy-project', name: 'Busy', createdAt: 1, updatedAt: 1,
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
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => {
    const doc = createBlankDocument(8, 8);
    useDocumentTabsStore.setState({ tabs: [...useDocumentTabsStore.getState().tabs, tabOf(id, doc)] });
    return { id, name: id, document: doc, projectRefId: id };
  });
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useDocumentTabsStore.setState(initialTabs, true);
  rememberProjectPhotoSelection(project.id, []);
});

const actionsWith = (extra: Partial<Record<string, unknown>> = {}) => ({
  previewAskSetLook: vi.fn(async () => ({ before: blank, after: { ...blank }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations })),
  switchDocumentTab: vi.fn(async () => {}), closeDocumentTab: vi.fn(async () => {}), ...extra,
}) as unknown as CanvasActions;

async function renderReady(actions: CanvasActions) {
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={() => {}} /></TooltipProvider>);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  return keep;
}

it('hands focus from Keep to Stop when the run starts, and to Done when it ends', async () => {
  let finish = (_: readonly AskSetOutcome[]) => {};
  vi.mocked(applyAskSet).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const keep = await renderReady(actionsWith());
  act(() => keep.focus());
  fireEvent.click(keep);
  const stop = await screen.findByRole('button', { name: COPY.stop });
  await waitFor(() => expect(window.document.activeElement).toBe(stop));
  expect(applyAskSet).toHaveBeenCalledTimes(1);
  await act(async () => { finish([{ id: 'One', name: 'One', applied: true, reason: null, milliseconds: 1 }]); });
  const done = await screen.findByRole('button', { name: COPY.close });
  await waitFor(() => expect(window.document.activeElement).toBe(done));
});

it('keeps Add photos focusable while photos are being added; a second click does not reopen the picker, and Keep waits', async () => {
  let opened = (_: boolean) => {};
  const openImageFile = vi.fn(() => new Promise<boolean>(resolve => { opened = resolve; }));
  const keep = await renderReady(actionsWith({ openImageFile }));
  const add = screen.getByRole('button', { name: COPY.add });
  const picker = window.document.querySelector<HTMLInputElement>('input[type="file"]')!;
  const pickerClick = vi.spyOn(picker, 'click').mockImplementation(() => {});
  act(() => add.focus());
  fireEvent.click(add);
  expect(pickerClick).toHaveBeenCalledTimes(1);
  fireEvent.change(picker, { target: { files: [new File(['x'], 'extra.png', { type: 'image/png' })] } });
  await waitFor(() => expect(add.getAttribute('aria-disabled')).toBe('true'));
  expect(window.document.activeElement).toBe(add);
  expect((add as HTMLButtonElement).disabled).toBe(false);
  expect(openImageFile).toHaveBeenCalledTimes(1);
  fireEvent.click(add);
  expect(pickerClick).toHaveBeenCalledTimes(1);
  // Keep stays in the tab order but does not start a run while the add is still going.
  expect(keep.getAttribute('aria-disabled')).toBe('true');
  expect((keep as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(keep);
  expect(applyAskSet).not.toHaveBeenCalled();
  await act(async () => { opened(false); });
  await waitFor(() => expect(add.hasAttribute('aria-disabled')).toBe(false));
});

it('keeps Save as recipe focused after it saves; a second click saves nothing more', async () => {
  vi.mocked(saveAskSetRecipe).mockReturnValue({ id: 'recipe-1' } as ReturnType<typeof saveAskSetRecipe>);
  await renderReady(actionsWith());
  const save = screen.getByRole('button', { name: COPY.recipe });
  act(() => save.focus());
  fireEvent.click(save);
  await waitFor(() => expect(save.getAttribute('aria-disabled')).toBe('true'));
  expect(window.document.activeElement).toBe(save);
  expect((save as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(save);
  expect(saveAskSetRecipe).toHaveBeenCalledTimes(1);
});
