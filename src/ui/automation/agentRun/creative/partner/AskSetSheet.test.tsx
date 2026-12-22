// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { rememberProjectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import { createBlankDocument } from '@/model/Document';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import type { Document } from '@/model/Document';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { TooltipProvider } from '@/ui/primitives';
import { chooseSelectOption } from '@/ui/automation/agentRun/chooseSelectOption';
import { AskSetSheet, ASK_SET_LEFT_OUT } from './AskSetSheet';
import { ASK_PROJECT_COPY } from './host/askProjectCopy';
import { openAskSetProjectPhoto } from './askSetProject';
import { ASK_SET_COPY as COPY } from './askSetCopy';
import { applyAskSet, type KeptAskLook } from './askSetLook';

vi.mock('./askSetProject', () => ({ openAskSetProjectPhoto: vi.fn() }));
vi.mock('./askSetLook', async importOriginal => ({ ...await importOriginal<typeof import('./askSetLook')>(), applyAskSet: vi.fn() }));
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialTabs = useDocumentTabsStore.getState();
const project: LibraryProject = { id: 'spring-project', name: 'Spring', createdAt: 1, updatedAt: 1,
  documents: ['One', 'Two', 'Three'].map(title => ({ id: title, title, addedAt: 1, width: 4000, height: 3000, layerCount: 1,
    thumbnail: null, source: { kind: 'snapshot', tileDocumentId: title } })) };
const document = createBlankDocument(8, 8);
const look: KeptAskLook = { name: 'Warm look', sourceDocumentId: 'kept', sourceLongEdge: 8,
  operations: [{ kind: 'exposure', exposureMilliEv: 200 }], target: analysePhotoStatistics(new Uint8Array(8 * 8 * 4).fill(128))! };
const preview = vi.fn(async () => ({ before: document, after: { ...document }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations }));
const actions = { previewAskSetLook: preview, switchDocumentTab: vi.fn(async () => {}) } as unknown as CanvasActions;
beforeEach(() => {
  vi.clearAllMocks();
  useLibraryStore.setState({ projects: [project], hubProjectId: project.id });
  rememberProjectPhotoSelection(project.id, ['One', 'Two']);
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => ({ id, name: id, document, projectRefId: id }));
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useDocumentTabsStore.setState(initialTabs, true);
  rememberProjectPhotoSelection(project.id, []);
});

it('previews the selected grid photos by default, counts only checked previews, and can review the whole project', async () => {
  const user = userEvent.setup();
  const before = useEditorStore.getState();
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  expect(screen.getByRole('combobox', { name: COPY.targets }).textContent).toContain(COPY.selection);
  expect(vi.mocked(openAskSetProjectPhoto).mock.calls.map(call => call[1])).toEqual(['One', 'Two']);
  expect(screen.getAllByRole('presentation')).toHaveLength(2);
  expect(screen.getByText(COPY.reviewCount(2, 2))).toBeTruthy();
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
  await user.click(screen.getByRole('checkbox', { name: 'Two' }));
  expect(screen.getByRole('button', { name: COPY.keepCount(1) })).toBeTruthy();
  chooseSelectOption(screen.getByRole('combobox', { name: COPY.targets }), COPY.project);
  await waitFor(() => expect(screen.getByText(COPY.reviewCount(2, 3))).toBeTruthy());
  expect(screen.getAllByRole('presentation')).toHaveLength(3);
  expect(useEditorStore.getState().document).toBe(before.document);
  expect(useEditorStore.getState().history).toBe(before.history);
});

it('calls the kept change an edit, so "look" stays the word for a saved project look', async () => {
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByRole('button', { name: COPY.keepCount(2) });
  expect(screen.getByText('Edit: Warm look')).toBeTruthy();
  expect(COPY.description).toBe('Preview this edit on each photo. Keep changes only the selected photos, one Undo each. Everything stays on this device.');
  expect([COPY.empty, COPY.unavailable, COPY.unsupported]).toEqual(['Open or add another photo to try this edit.',
    'Keep an on-device, whole-photo edit first.', 'This edit uses a selected area. Keep a whole-photo edit to use it on a set.']);
});

it('does not offer a Keep for photos whose previews could not load', async () => {
  vi.mocked(openAskSetProjectPhoto).mockRejectedValue(new Error(COPY.loadFailed));
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText(COPY.reviewCount(0, 2));
  expect(screen.getByRole('button', { name: COPY.keepCount(0) }).hasAttribute('disabled')).toBe(true);
  expect(preview).not.toHaveBeenCalled();
});

it('does not display exception details when a preview fails', async () => {
  vi.mocked(openAskSetProjectPhoto).mockRejectedValue(new Error('RAW_PRIVATE_PATH 409'));
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText(COPY.reviewCount(0, 2));
  expect(window.document.body.textContent).not.toContain('RAW_PRIVATE_PATH 409');
  expect(screen.getAllByText(COPY.previewFailed).length).toBeGreaterThan(0);
});

it('ticks, counts, runs and measures progress over only the photos with a preview', async () => {
  const user = userEvent.setup();
  rememberProjectPhotoSelection(project.id, ['One', 'Two', 'Three']);
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => ({ id, name: id, document: id === 'Three' ? { ...document } : document, projectRefId: id }));
  const failing = vi.fn(async (doc: unknown) => doc === document ? preview() : null);
  let finish = () => {};
  vi.mocked(applyAskSet).mockImplementation(async (_look, targets, _signal, ports) => {
    ports.onStart?.(1, targets[0]!);
    await new Promise<void>(resolve => { finish = resolve; });
    return targets.map(target => ({ id: target.id, name: target.name, applied: true, reason: null, milliseconds: 1 }));
  });
  render(<TooltipProvider><AskSetSheet look={look} actions={{ ...actions, previewAskSetLook: failing } as unknown as CanvasActions} onClose={vi.fn()} /></TooltipProvider>);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  expect(screen.getByText(COPY.reviewCount(2, 3))).toBeTruthy();
  const failed = screen.getByRole('checkbox', { name: 'Three' }) as HTMLInputElement;
  expect(failed.checked).toBe(false);
  expect(failed.disabled).toBe(true);
  const describedBy = failed.getAttribute('aria-describedby') ?? '';
  expect(describedBy.split(' ').map(id => window.document.getElementById(id)?.textContent).join(' ')).toContain(COPY.previewFailed);
  expect(window.document.body.textContent).not.toContain(ASK_SET_LEFT_OUT);
  expect(failed.closest('.grid')?.querySelectorAll(':scope > span.text-secondary')).toHaveLength(1);
  await user.click(keep);
  await waitFor(() => expect(screen.getByText(COPY.progress(1, 2, 'One'))).toBeTruthy());
  expect(vi.mocked(applyAskSet).mock.calls[0]![1].map(target => target.id)).toEqual(['One', 'Two']);
  finish();
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.close })).toBeTruthy());
});

type TabsState = ReturnType<typeof useDocumentTabsStore.getState>;
const tabOf = (id: string, doc: Document) => ({ id, title: id, kind: 'document', session: { document: doc } }) as unknown as TabsState['tabs'][number];
function tabHarness(userTabs: readonly string[]) {
  const docs = new Map<string, Document>();
  const user = createBlankDocument(8, 8);
  useDocumentTabsStore.setState({ tabs: userTabs.map(id => tabOf(id, user)), activeTabId: 'source' });
  // Opening a photo adds its tab unless that tab is already open (the existing-session path).
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => {
    const state = useDocumentTabsStore.getState();
    const existing = state.tabs.find(tab => tab.id === id);
    if (existing) return { id, name: id, document: existing.session!.document!, projectRefId: id };
    const doc = createBlankDocument(8, 8);
    docs.set(id, doc);
    useDocumentTabsStore.setState({ tabs: [...state.tabs, tabOf(id, doc)] });
    return { id, name: id, document: doc, projectRefId: id };
  });
  const closeDocumentTab = vi.fn(async (tabId: string) => {
    useDocumentTabsStore.setState({ tabs: useDocumentTabsStore.getState().tabs.filter(tab => tab.id !== tabId) });
  });
  return { docs, closeDocumentTab, tabIds: () => useDocumentTabsStore.getState().tabs.map(tab => tab.id) };
}

it('closes on dismiss exactly the preview tabs the sheet opened, so the tab count is restored', async () => {
  const user = userEvent.setup();
  const harness = tabHarness(['source']);
  const onClose = vi.fn();
  const view = render(<TooltipProvider><AskSetSheet look={look} actions={{ ...actions, closeDocumentTab: harness.closeDocumentTab } as unknown as CanvasActions} onClose={onClose} /></TooltipProvider>);
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.keepCount(2) }).hasAttribute('disabled')).toBe(false));
  expect(harness.tabIds()).toEqual(['source', 'One', 'Two']);
  await user.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalled();
  view.unmount();
  await waitFor(() => expect(harness.tabIds()).toEqual(['source']));
  expect(harness.closeDocumentTab.mock.calls.map(call => call[0])).toEqual(['One', 'Two']);
});

it('never closes a tab the user had open or a preview whose document changed', async () => {
  const harness = tabHarness(['source', 'One']);
  const view = render(<TooltipProvider><AskSetSheet look={look} actions={{ ...actions, closeDocumentTab: harness.closeDocumentTab } as unknown as CanvasActions} onClose={vi.fn()} /></TooltipProvider>);
  await waitFor(() => expect(screen.getByRole('button', { name: COPY.keepCount(2) }).hasAttribute('disabled')).toBe(false));
  // 'One' was already open; 'Two' was opened by the sheet and then kept (its document replaced).
  expect(harness.tabIds()).toEqual(['source', 'One', 'Two']);
  useDocumentTabsStore.setState({ tabs: useDocumentTabsStore.getState().tabs.map(tab => tab.id === 'Two' ? tabOf('Two', { ...harness.docs.get('Two')! }) : tab) });
  view.unmount();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(harness.closeDocumentTab).not.toHaveBeenCalled();
  expect(harness.tabIds()).toEqual(['source', 'One', 'Two']);
});

it('shows X of Y in the footer while preparing previews', async () => {
  rememberProjectPhotoSelection(project.id, ['One', 'Two', 'Three']);
  const gates = new Map<string, () => void>();
  const gatedPreview = vi.fn((doc: Document) => new Promise<Awaited<ReturnType<typeof preview>>>(resolve => {
    gates.set(doc.name, () => resolve({ before: doc, after: { ...doc }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations }));
  }));
  vi.mocked(openAskSetProjectPhoto).mockImplementation(async (_project, id) => ({ id, name: id, document: createBlankDocument(8, 8, id), projectRefId: id }));
  render(<TooltipProvider><AskSetSheet look={look} actions={{ ...actions, previewAskSetLook: gatedPreview } as unknown as CanvasActions} onClose={vi.fn()} /></TooltipProvider>);
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Preparing previews: 0 of 3…'));
  await waitFor(() => expect(gates.has('One')).toBe(true));
  await act(async () => { gates.get('One')?.(); });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Preparing previews: 1 of 3…'));
  await waitFor(() => expect(gates.has('Two')).toBe(true));
  await act(async () => { gates.get('Two')?.(); });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe('Preparing previews: 2 of 3…'));
  await waitFor(() => expect(gates.has('Three')).toBe(true));
  await act(async () => { gates.get('Three')?.(); });
  await waitFor(() => expect(screen.getByRole('status').textContent).toBe(COPY.reviewCount(3, 3)));
});

it('aborts preparation and closes cleanly on Escape during Preparing previews', async () => {
  const user = userEvent.setup();
  rememberProjectPhotoSelection(project.id, ['One', 'Two', 'Three']);
  const harness = tabHarness(['source']);
  let releaseFirst = null as (() => void) | null;
  const gatedPreview = vi.fn((doc: Document) => new Promise<Awaited<ReturnType<typeof preview>>>(resolve => {
    releaseFirst = () => resolve({ before: doc, after: { ...doc }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations });
  }));
  const onClose = vi.fn();
  const view = render(<TooltipProvider><AskSetSheet look={look} actions={{ ...actions, previewAskSetLook: gatedPreview, closeDocumentTab: harness.closeDocumentTab } as unknown as CanvasActions} onClose={onClose} /></TooltipProvider>);
  await waitFor(() => expect(releaseFirst).not.toBeNull());
  expect(screen.getByRole('status').textContent).toBe('Preparing previews: 0 of 3…');
  expect(harness.tabIds()).toEqual(['source', 'One']);
  await user.keyboard('{Escape}');
  expect(onClose).toHaveBeenCalledTimes(1);
  view.unmount();
  await act(async () => { releaseFirst?.(); });
  await waitFor(() => expect(harness.tabIds()).toEqual(['source']));
  expect(vi.mocked(openAskSetProjectPhoto).mock.calls.map(call => call[1])).toEqual(['One']);
});

it('aborts preparation when the dialog Close button is clicked during Preparing previews', async () => {
  const user = userEvent.setup();
  rememberProjectPhotoSelection(project.id, ['One', 'Two']);
  let releaseFirst = null as (() => void) | null;
  const gatedPreview = vi.fn((doc: Document) => new Promise<Awaited<ReturnType<typeof preview>>>(resolve => {
    releaseFirst = () => resolve({ before: doc, after: { ...doc }, url: 'data:image/png;base64,', plainUrl: '', operations: look.operations });
  }));
  const onClose = vi.fn();
  render(<TooltipProvider><AskSetSheet look={look} actions={{ ...actions, previewAskSetLook: gatedPreview } as unknown as CanvasActions} onClose={onClose} /></TooltipProvider>);
  await waitFor(() => expect(releaseFirst).not.toBeNull());
  await user.click(screen.getByRole('button', { name: `Close ${COPY.title} dialog` }));
  expect(onClose).toHaveBeenCalledTimes(1);
  await act(async () => { releaseFirst?.(); });
  await new Promise(resolve => setTimeout(resolve, 20));
  expect(vi.mocked(openAskSetProjectPhoto).mock.calls.map(call => call[1])).toEqual(['One']);
});

it('keeps Escape blocked while Keep is running', async () => {
  const user = userEvent.setup();
  let finish = null as (() => void) | null;
  vi.mocked(applyAskSet).mockImplementation(async (_look, targets) => {
    await new Promise<void>(resolve => { finish = resolve; });
    return targets.map(target => ({ id: target.id, name: target.name, applied: true, reason: null, milliseconds: 1 }));
  });
  const onClose = vi.fn();
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={onClose} /></TooltipProvider>);
  const keep = await screen.findByRole('button', { name: COPY.keepCount(2) });
  await waitFor(() => expect(keep.hasAttribute('disabled')).toBe(false));
  await user.click(keep);
  await screen.findByRole('button', { name: COPY.stop });
  await user.keyboard('{Escape}');
  expect(onClose).not.toHaveBeenCalled();
  await act(async () => { finish?.(); });
  await screen.findByRole('button', { name: COPY.close });
});

it.each([
  ['label colour protection', 'Keep label colours unchanged', ASK_PROJECT_COPY.briefBlocked],
  ['white background protection', 'Keep background pure white', ASK_PROJECT_COPY.whiteBlocked],
])('shows one brief-block line and no preview-failed copy for %s', async (_label, rule, expected) => {
  useLibraryStore.setState({
    projects: [{ ...project, brief: { objective: rule, keep: [], avoid: [], successChecks: [], updatedAt: 1 } }],
    hubProjectId: project.id,
  });
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText(COPY.reviewCount(0, 2));
  expect(screen.getByRole('button', { name: COPY.keepCount(0) }).hasAttribute('disabled')).toBe(true);
  expect(preview).not.toHaveBeenCalled();
  expect(screen.getAllByText(expected)).toHaveLength(2);
  expect(window.document.body.textContent).not.toContain(ASK_SET_LEFT_OUT);
  for (const name of ['One', 'Two']) {
    const checkbox = screen.getByRole('checkbox', { name }) as HTMLInputElement;
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(true);
    const describedBy = checkbox.getAttribute('aria-describedby') ?? '';
    expect(describedBy.split(' ').map(id => window.document.getElementById(id)?.textContent).join(' ')).toBe(expected);
    expect(checkbox.closest('.grid')?.querySelectorAll(':scope > span.text-secondary')).toHaveLength(1);
  }
});

it('shows one line for load-failed targets without duplicating the left-out copy', async () => {
  vi.mocked(openAskSetProjectPhoto).mockRejectedValue(new Error(COPY.loadFailed));
  render(<TooltipProvider><AskSetSheet look={look} actions={actions} onClose={vi.fn()} /></TooltipProvider>);
  await screen.findByText(COPY.reviewCount(0, 2));
  expect(screen.getAllByText(COPY.loadFailed)).toHaveLength(2);
  expect(window.document.body.textContent).not.toContain(ASK_SET_LEFT_OUT);
  const checkbox = screen.getByRole('checkbox', { name: 'One' }) as HTMLInputElement;
  const describedBy = checkbox.getAttribute('aria-describedby') ?? '';
  expect(describedBy.split(' ').map(id => window.document.getElementById(id)?.textContent).join(' ')).toBe(COPY.loadFailed);
  expect(checkbox.closest('.grid')?.querySelectorAll(':scope > span.text-secondary')).toHaveLength(1);
});
