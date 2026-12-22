// @vitest-environment jsdom
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import { publishAskSetGrid, type AskSetGridPublication } from '@/ui/automation/agentRun/creative/partner/askSetGridResults';
import type { AskSetTileView } from '@/ui/automation/agentRun/creative/partner/useAskSetController';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { openProjectMethodsFlow, requestProjectMethods } from './projectMethodsRequest';
import { PROJECT_LIFECYCLE_COPY } from './projectLifecycleCopy';
import { PROJECT_BUSY_REFUSAL, PROJECT_CHANGE_STILL_FINISHING } from './refusedProjectControlCopy';
import { chooseProjectOption, installProjectDetailHarness, project, renderDetail, versionedDocument } from './ProjectDetail.interactions.harness';

// Project Ask's drafts on the project grid: the one bar across the top, and the suggested look folded under it.
const mocks = vi.hoisted(() => ({ mounts: 0 }));

vi.mock('@/ui/projects/catalogue-flow/CatalogueLookProposal', () => {
  const Stub = ({ onAvailability }: { onAvailability: (available: boolean) => void }) => {
    useEffect(() => { mocks.mounts += 1; onAvailability(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps
    return <section data-look-stub="true"><button type="button">Fill More</button></section>;
  };
  return { CatalogueLookProposal: Stub, default: Stub };
});
vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/platform/fsAccess', async importOriginal => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));
vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));
vi.mock('@/lib/library/projectPhotoPrepScheduler', () => ({ startProjectIdlePrep: () => ({ setBlocked: () => undefined, stop: () => undefined }) }));
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFlow', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/projects/project-methods-lazy/projectMethodFlow')>(),
  readSavedProjectMethods: vi.fn(async () => ({ methods: [] })),
}));

installProjectDetailHarness();

beforeAll(() => {
  vi.stubGlobal('Worker', class {});
  vi.stubGlobal('OffscreenCanvas', class {});
});
afterAll(() => { vi.unstubAllGlobals(); });
beforeEach(() => { mocks.mounts = 0; });

/** The page suggests a look only on a project with three photos or more. */
afterEach(() => publishAskSetGrid(null));

const threePhotos = () => project('project-1', ['ref-1', 'ref-2', 'ref-3'].map(id => ({ ...versionedDocument(), id, title: id })));
const tile = (ordinal: number, checked: boolean) => ({
  id: `tile-${ordinal.toString()}`, ordinal, name: `ref-${ordinal.toString()}`, projectId: 'project-1', projectRefId: `ref-${ordinal.toString()}`, tabId: null,
  status: 'ready', beforeUrl: 'blob:before', afterUrl: 'blob:after', checked, skipped: false, isReferenceSource: false, hasFace: false, isBlurry: false,
  matteConfidence: 'none', warmthScore: 0, brightnessScore: 0, note: '', busyAction: null, canUndo: false,
}) as AskSetTileView;
function drafts(ticked: readonly number[]) {
  const calls: string[] = [];
  const publication: AskSetGridPublication = {
    projectId: 'project-1', label: 'light grey background', tiles: [1, 2, 3].map(n => tile(n, ticked.includes(n))), preparing: false, preparedCount: 3,
    keepingAll: false, keepProgress: null,
    onToggle: (id, checked) => calls.push(`${checked ? 'tick' : 'untick'} ${id}`),
    onKeepAll: () => calls.push('keep'),
    onDiscard: () => { calls.push('discard'); publishAskSetGrid(null); },
    onStop: () => calls.push('stop'),
  };
  return { publication, calls };
}
const keepButton = () => document.querySelector<HTMLButtonElement>('[data-ask-set-grid-keep-all]')!;
const stub = () => document.querySelector<HTMLElement>('[data-look-stub]');
const folded = () => document.querySelector('[data-project-look-folded]');

describe('Project page: Ask drafts on the grid', () => {
  it('comes into view once when it arrives, however far down the page is', () => {
    const calls: { bar: boolean; block: unknown }[] = [];
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = function (options) { calls.push({ bar: this.matches('[data-ask-set-grid-bar]'), block: (options as ScrollIntoViewOptions).block }); };
    try {
      renderDetail(threePhotos());
      act(() => { publishAskSetGrid(drafts([1]).publication); });
      act(() => { publishAskSetGrid(drafts([1, 2]).publication); });
      expect(calls.filter(call => call.bar)).toEqual([{ bar: true, block: 'nearest' }]);
    } finally { Element.prototype.scrollIntoView = original; }
  });

  it('Keep All with nothing ticked ticks every draft and keeps them, with no greyed button to wait on', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const { publication, calls } = drafts([]);
    act(() => publishAskSetGrid(publication));
    await waitFor(() => expect(keepButton()).not.toBeNull());
    expect(keepButton().textContent).toBe('Keep All');
    expect(keepButton().getAttribute('aria-disabled')).toBeNull();
    expect(keepButton().title).toBe('Keeps all 3 drafts, with one Undo each.');
    fireEvent.click(keepButton());
    expect(calls).toEqual(['tick tile-1', 'tick tile-2', 'tick tile-3', 'keep']);
  });

  it('once some drafts are ticked the button keeps those and says how many', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const { publication, calls } = drafts([1, 3]);
    act(() => publishAskSetGrid(publication));
    await waitFor(() => expect(keepButton()).not.toBeNull());
    expect(keepButton().textContent).toBe('Keep 2 Selected');
    fireEvent.click(keepButton());
    expect(calls).toEqual(['keep']);
  });

  it('a late click on Done does not keep a draft that has just come back, and Done itself closes at once', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const { publication, calls } = drafts([1, 2, 3]);
    act(() => publishAskSetGrid(publication));
    await waitFor(() => expect(keepButton()).not.toBeNull());
    fireEvent.click(keepButton());
    vi.useFakeTimers();
    try {
      const finished = { ...publication, tiles: publication.tiles.map(entry => ({ ...entry, status: 'kept' }) as AskSetTileView) };
      const done = () => document.querySelector<HTMLButtonElement>('[data-ask-set-grid-done]')!;
      act(() => publishAskSetGrid(finished));
      expect(done().getAttribute('aria-disabled')).toBeNull();
      // An Undo brings the drafts back, and Keep takes Done's place.
      act(() => publishAskSetGrid(publication));
      act(() => { vi.advanceTimersByTime(100); });
      expect(keepButton().getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(keepButton());
      expect(calls).toEqual(['keep']);
      act(() => { vi.advanceTimersByTime(700); });
      fireEvent.click(keepButton());
      expect(calls).toEqual(['keep', 'keep']);
      act(() => publishAskSetGrid(finished));
      fireEvent.click(done());
      expect(calls).toEqual(['keep', 'keep', 'discard']);
    } finally { vi.useRealTimers(); }
  });

  it('shows the number Ask calls each draft by, so "make #2 cooler" names a photo on the grid', () => {
    const { container } = renderDetail(threePhotos());
    act(() => publishAskSetGrid(drafts([1]).publication));
    const states = () => [...container.querySelectorAll('[data-project-look-state="ready"]')].map(node => node.textContent).sort();
    expect(states()).toEqual(['Ready · #1', 'Ready · #2', 'Ready · #3']);
    const { publication } = drafts([1]);
    act(() => publishAskSetGrid({ ...publication, tiles: publication.tiles.slice(0, 1) }));
    expect(states()).toEqual(['Ready']);
  });

  it('keeps a photo that could not be drafted on its tile, with Try Again there and the drafts beside it', () => {
    const { container } = renderDetail(threePhotos());
    const { publication } = drafts([1, 3]);
    const retried: string[] = [];
    act(() => publishAskSetGrid({ ...publication, onRetry: id => retried.push(id),
      tiles: publication.tiles.map(item => item.ordinal === 2 ? { ...item, status: 'error', afterUrl: null, checked: false, prepRetry: true } : item) }));
    expect(container.querySelectorAll('[data-project-look-state="ready"]')).toHaveLength(2);
    expect(container.textContent).toContain('Not drafted · #2');
    const buttons = [...container.querySelectorAll<HTMLButtonElement>('[data-ask-set-tile-retry]')];
    expect(buttons.map(button => [button.dataset.askSetTileRetry, button.textContent])).toEqual([['ref-2', 'Try Again']]);
    fireEvent.click(buttons[0]!);
    expect(retried).toEqual(['tile-2']);
  });

  it('a tick on a draft that is busy being kept is not sent to Ask', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const { publication, calls } = drafts([1]);
    const busy = { ...publication, tiles: publication.tiles.map(entry => entry.id === 'tile-2' ? { ...entry, busyAction: 'keeping' } as AskSetTileView : entry) };
    act(() => publishAskSetGrid(busy));
    await waitFor(() => expect(keepButton()).not.toBeNull());
    fireEvent.click(screen.getByRole('checkbox', { name: PROJECT_DOCUMENT_SELECTION_COPY.checkbox('ref-2') }));
    expect(calls).toEqual([]);
    fireEvent.click(screen.getByRole('checkbox', { name: PROJECT_DOCUMENT_SELECTION_COPY.checkbox('ref-3') }));
    expect(calls).toEqual(['tick tile-3']);
  });

  it('folds the suggested look for drafts while photos are selected too, and one Show brings it back', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Select Photos' }));
    fireEvent.click(screen.getByRole('checkbox', { name: PROJECT_DOCUMENT_SELECTION_COPY.checkbox('ref-2') }));
    const { publication } = drafts([]);
    act(() => publishAskSetGrid(publication));
    await waitFor(() => expect(folded()).not.toBeNull());
    fireEvent.click(folded()!.querySelector('button')!);
    await waitFor(() => expect(stub()!.closest('[hidden]')).toBeNull());
  });

  it('folds the suggested look while drafts are on the grid and opens it again when they are discarded', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    expect(folded()).toBeNull();
    const { publication, calls } = drafts([]);
    act(() => publishAskSetGrid(publication));
    await waitFor(() => expect(folded()).not.toBeNull());
    expect(stub()!.closest('[hidden]')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    expect(calls).toEqual(['discard']);
    await waitFor(() => expect(folded()).toBeNull());
    expect(stub()!.closest('[hidden]')).toBeNull();
  });

  it('while its photos are being kept: Stop is on the bar, nothing on the page opens or edits a photo, and tiles hold their places', async () => {
    const open = vi.fn(async () => ({ id: 'tab' }));
    renderDetail(threePhotos(), { canAddDocumentTab: true, showToast: vi.fn(), openLibrarySnapshotInTab: open } as unknown as CanvasActions);
    await waitFor(() => expect(stub()).not.toBeNull());
    const { publication, calls } = drafts([1, 2, 3]);
    act(() => publishAskSetGrid(publication));
    await waitFor(() => expect(keepButton()).not.toBeNull());
    const order = () => [...document.querySelectorAll<HTMLElement>('[data-project-photo-target]')].map(node => node.dataset.projectPhotoTarget);
    const before = order();
    let end = () => undefined as void;
    act(() => {
      end = beginHubKeep();
      publishAskSetGrid({ ...publication, keepingAll: true, keepProgress: { done: 1, total: 3 },
        tiles: publication.tiles.map((entry, at) => at === 1 ? { ...entry, status: 'kept', checked: false } as AskSetTileView : entry) });
    });
    expect(order()).toEqual(before);
    expect(document.querySelector('[data-ask-set-grid-bar]')!.textContent).toContain('Keeping 1 of 3');
    const photo = document.querySelector<HTMLElement>('[data-project-photo-target]')!;
    fireEvent.doubleClick(photo);
    fireEvent.keyDown(photo, { key: 'Enter' });
    expect(open).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }));
    expect(calls).toEqual(['stop']);
    act(() => { end(); publishAskSetGrid(publication); });
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull();
    fireEvent.doubleClick(document.querySelector<HTMLElement>('[data-project-photo-target]')!);
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  });

  it('while its photos are being kept, starting a run, a recipe or Looks, and deleting the project, wait with the reason', async () => {
    const user = userEvent.setup(), showToast = vi.fn();
    const shown = threePhotos();
    const remove = vi.fn(async () => undefined);
    useLibraryStore.setState({ projects: [shown], deleteProject: remove, projectAutomationProjectId: null });
    renderDetail(shown, { canAddDocumentTab: true, showToast } as unknown as CanvasActions);
    await waitFor(() => expect(stub()).not.toBeNull());
    // Open before the Keep starts, answered while it runs.
    await chooseProjectOption(user, PROJECT_LIFECYCLE_COPY.deleteProject);
    const dialog = await screen.findByRole('alertdialog', { name: PROJECT_LIFECYCLE_COPY.deleteTitle });
    const confirm = within(dialog).getByRole('button', { name: PROJECT_LIFECYCLE_COPY.deleteConfirm });
    let end = () => undefined as void;
    act(() => { end = beginHubKeep(); });
    await user.click(confirm);
    await within(dialog).findByText(PROJECT_CHANGE_STILL_FINISHING);
    expect(remove).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));

    for (const attribute of ['data-project-automation-open', 'data-project-run-automation']) {
      await user.click(screen.getByRole('button', { name: 'Project options' }));
      const item = await waitFor(() => { const found = document.querySelector<HTMLElement>(`[${attribute}]`); expect(found).not.toBeNull(); return found!; });
      expect(item.getAttribute('aria-disabled')).toBe('true');
      fireEvent.click(item);
      await user.keyboard('{Escape}');
    }
    expect(useLibraryStore.getState().projectAutomationProjectId).toBeNull();
    await chooseProjectOption(user, PROJECT_LIFECYCLE_COPY.deleteProject);
    expect(screen.queryByRole('alertdialog')).toBeNull();
    act(() => requestProjectMethods(shown.id));
    expect(openProjectMethodsFlow(shown.id)).toBeNull();
    expect(showToast.mock.calls.filter(call => call[0] === PROJECT_BUSY_REFUSAL).length).toBeGreaterThanOrEqual(2);
    expect(stub()!.closest('[inert]')).not.toBeNull();
    act(() => end());
    expect(stub()!.closest('[inert]')).toBeNull();
  });

  it('Undo on the page after a Keep points at the way to undo it, and undoes nothing itself', async () => {
    renderDetail(threePhotos());
    await waitFor(() => expect(stub()).not.toBeNull());
    const { publication, calls } = drafts([]);
    act(() => publishAskSetGrid({ ...publication, tiles: publication.tiles.map(entry => ({ ...entry, status: 'kept', canUndo: true }) as AskSetTileView) }));
    const bar = () => document.querySelector('[data-ask-set-grid-bar]')?.textContent ?? '';
    await waitFor(() => expect(bar()).toContain('kept'));
    expect(bar()).not.toContain('Name which photo number to undo');
    fireEvent.keyDown(document.querySelector('[data-project-photo-target]')!, { key: 'z', ctrlKey: true });
    await waitFor(() => expect(bar()).toContain('Name which photo number to undo (#1–#3), for example “undo #3”.'));
    expect(calls).toEqual([]);
  });
});
