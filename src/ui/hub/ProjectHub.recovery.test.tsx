// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import type { RecoveryInventoryReadResult, StoredSession } from '@/lib/platform/sessionRecovery';

const readRecoveryInventory = vi.fn<() => Promise<RecoveryInventoryReadResult>>();
const inventoryListeners = new Set<() => void>();
vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform/sessionRecovery')>(),
  readRecoveryInventory: () => readRecoveryInventory(),
  onRecoveryInventoryChange: (listener: () => void) => {
    inventoryListeners.add(listener);
    return () => { inventoryListeners.delete(listener); };
  },
}));

const { ProjectHub, RECOVERY_REREAD_DELAYS_MS, useRecoveryCheckpointsWaiting } = await import('./ProjectHub');
const { emptyCanvasActionMeta } = await import('@/lib/shell/emptyCanvas');
const { useEditorStore } = await import('@/state/editorStore');
const { useLibraryStore } = await import('@/state/libraryStore');
const { TooltipProvider } = await import('@/ui/primitives');
const { RECOVERY_RAIL_LABEL, RECOVERY_STARTUP_NOTICE_COPY } = await import('@/ui/canvas/recoverySessionCopy');
import type { RecoveryStartupNoticeView } from '@/ui/canvas/hooks/useRecoveryReview';

function session(tabId: string): StoredSession {
  return { tabId, savedAt: 1 } as StoredSession;
}

function tab(id: string): DocumentTabSummary {
  return { id, title: id, kind: 'document', dirty: false, memoryBytes: 0 } as DocumentTabSummary;
}

beforeEach(() => { readRecoveryInventory.mockReset(); });
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('useRecoveryCheckpointsWaiting', () => {
  it('stays hidden when the inventory reads empty or unavailable', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const empty = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(1));
    expect(empty.result.current).toBe(false);

    readRecoveryInventory.mockResolvedValue({ status: 'unavailable' });
    const unavailable = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(2));
    expect(unavailable.result.current).toBe(false);
  });

  it('shows when a stored checkpoint belongs to a tab that is not open, and hides once that tab is open', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('tab-a')] });
    const hook = renderHook(({ tabs }) => useRecoveryCheckpointsWaiting(true, tabs), { initialProps: { tabs: [] as DocumentTabSummary[] } });
    await waitFor(() => expect(hook.result.current).toBe(true));

    hook.rerender({ tabs: [tab('tab-a')] });
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hook.result.current).toBe(false));
  });

  it('shows when the inventory cannot be confirmed, so a failure is never hidden', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'unconfirmed' });
    const unconfirmed = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(unconfirmed.result.current).toBe(true));
  });

  it('shows when the inventory read throws', async () => {
    readRecoveryInventory.mockImplementation(async () => { throw new Error('read failed'); });
    const thrown = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(thrown.result.current).toBe(true));
  });

  it('does not read the inventory when the hub has no recovery review to offer', () => {
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(false, []));
    expect(hook.result.current).toBe(false);
    expect(readRecoveryInventory).not.toHaveBeenCalled();
  });

  it('shows a checkpoint that the mount-time read missed once a bounded re-read finds it, then stops re-reading', async () => {
    vi.useFakeTimers();
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await act(async () => { await Promise.resolve(); });
    expect(hook.result.current).toBe(false);

    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('tab-a')] });
    await act(async () => { await vi.advanceTimersByTimeAsync(RECOVERY_REREAD_DELAYS_MS[0]); });
    expect(hook.result.current).toBe(true);

    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(readRecoveryInventory).toHaveBeenCalledTimes(1 + RECOVERY_REREAD_DELAYS_MS.length);
  });

  it('hides the button after this window deletes the checkpoint, without a tab change', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('tab-a')] });
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(hook.result.current).toBe(true));

    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const reads = readRecoveryInventory.mock.calls.length;
    act(() => { for (const listener of inventoryListeners) listener(); });
    expect(readRecoveryInventory).toHaveBeenCalledTimes(reads + 1);
    await waitFor(() => expect(hook.result.current).toBe(false));
  });

  it('re-reads when the window regains focus or becomes visible', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(1));

    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('tab-a')] });
    act(() => { window.dispatchEvent(new Event('focus')); });
    expect(readRecoveryInventory).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(hook.result.current).toBe(true));

    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    act(() => { document.dispatchEvent(new Event('visibilitychange')); });
    expect(readRecoveryInventory).toHaveBeenCalledTimes(3);
    await waitFor(() => expect(hook.result.current).toBe(false));
  });

  it('lets the latest read decide when an earlier read settles last', async () => {
    let settleFirst: (result: RecoveryInventoryReadResult) => void = () => undefined;
    readRecoveryInventory.mockImplementationOnce(() => new Promise((resolve) => { settleFirst = resolve; }));
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(2));

    await act(async () => { settleFirst({ status: 'read', sessions: [session('tab-a')] }); });
    expect(hook.result.current).toBe(false);
  });

  it('stops listening once unmounted', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(1));
    hook.unmount();
    expect(inventoryListeners.size).toBe(0);
    window.dispatchEvent(new Event('focus'));
    expect(readRecoveryInventory).toHaveBeenCalledTimes(1);
  });
});

describe('the hub Review Recovery Checkpoints button beside the recovery review dialog', () => {
  function renderHub(recoveryReviewOpen: boolean, recoveryNotice: RecoveryStartupNoticeView | null = null) {
    const hub = (open: boolean, notice: RecoveryStartupNoticeView | null = recoveryNotice) => (
      <TooltipProvider>
        <ProjectHub
          continueTabs={[]} hasLiveDocument={false} onActivateTab={async () => false} projectsSlot={null}
          newMeta={emptyCanvasActionMeta('new')} openMeta={emptyCanvasActionMeta('open')}
          pasteMeta={emptyCanvasActionMeta('paste')} sampleMeta={emptyCanvasActionMeta('sample')} sampleTourItems={[]}
          quickCanvasRequest={{ width: 100, height: 100, dpi: 72, fill: 'transparent' }}
          onOpenNewDocumentSetup={vi.fn()} onOpenFilePicker={vi.fn()} onImportFolder={vi.fn()} onPasteImage={vi.fn()}
          onCreateSample={vi.fn()} onCreateNewDocument={vi.fn()} onOpenSampleTour={vi.fn()} onOpenRecent={vi.fn()}
          recentPreview={[]} recentAssets={{}} onReviewRecovery={vi.fn()} recoveryReviewOpen={open} recoveryNotice={notice}
        />
      </TooltipProvider>
    );
    const rendered = render(hub(recoveryReviewOpen));
    return {
      ...rendered,
      setOpen: (open: boolean) => rendered.rerender(hub(open)),
      setNotice: (notice: RecoveryStartupNoticeView | null) => rendered.rerender(hub(recoveryReviewOpen, notice)),
    };
  }

  beforeEach(() => {
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubAdaptiveLandingPending: false });
  });

  it('is not shown while the dialog is open, and returns when it closes with checkpoints still waiting', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('closed-tab')] });
    const hub = renderHub(true);
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: RECOVERY_RAIL_LABEL })).toBeNull();

    hub.setOpen(false);
    expect(await screen.findByRole('button', { name: RECOVERY_RAIL_LABEL })).toBeTruthy();

    hub.setOpen(true);
    expect(screen.queryByRole('button', { name: RECOVERY_RAIL_LABEL })).toBeNull();
  });

  it('stays away after the dialog closes when nothing is left to review', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const hub = renderHub(true);
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalled());
    hub.setOpen(false);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: RECOVERY_RAIL_LABEL })).toBeNull();
  });
});

describe('the startup recovery notice on the Hub', () => {
  function notice(overrides: Partial<RecoveryStartupNoticeView> = {}): RecoveryStartupNoticeView {
    return { kind: 'read', message: RECOVERY_STARTUP_NOTICE_COPY.waiting(3), actionLabel: RECOVERY_STARTUP_NOTICE_COPY.restore,
      busy: false, onRestore: vi.fn(), onDismiss: vi.fn(), ...overrides };
  }
  function hub(recoveryNotice: RecoveryStartupNoticeView | null) {
    return (
      <TooltipProvider>
        <ProjectHub
          continueTabs={[]} hasLiveDocument={false} onActivateTab={async () => false} projectsSlot={null}
          newMeta={emptyCanvasActionMeta('new')} openMeta={emptyCanvasActionMeta('open')}
          pasteMeta={emptyCanvasActionMeta('paste')} sampleMeta={emptyCanvasActionMeta('sample')} sampleTourItems={[]}
          quickCanvasRequest={{ width: 100, height: 100, dpi: 72, fill: 'transparent' }}
          onOpenNewDocumentSetup={vi.fn()} onOpenFilePicker={vi.fn()} onImportFolder={vi.fn()} onPasteImage={vi.fn()}
          onCreateSample={vi.fn()} onCreateNewDocument={vi.fn()} onOpenSampleTour={vi.fn()} onOpenRecent={vi.fn()}
          recentPreview={[]} recentAssets={{}} onReviewRecovery={vi.fn()} recoveryReviewOpen={false} recoveryNotice={recoveryNotice}
        />
      </TooltipProvider>
    );
  }

  beforeEach(() => {
    useEditorStore.setState({ hubOpen: true });
    useLibraryStore.setState({ hydrated: true, projects: [], hubSection: 'start', hubAdaptiveLandingPending: false });
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('closed-tab')] });
  });

  it('arrives in an already-mounted polite status line, above the drop area, without taking focus', async () => {
    const rendered = render(hub(null));
    const status = screen.getByRole('status', { name: '' , hidden: true });
    expect(status.textContent).toBe('');
    const before = document.activeElement;
    const shown = notice();
    rendered.rerender(hub(shown));
    expect(screen.getAllByRole('status').find((node) => node.textContent === shown.message)).toBeTruthy();
    expect(status.getAttribute('aria-live')).toBe('polite');
    expect(status.textContent).toBe(shown.message);
    expect(document.activeElement).toBe(before);
    const region = screen.getByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region });
    const drop = document.querySelector('[data-hub-drop-hint]')!;
    expect(region.compareDocumentPosition(drop) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('Restore and Dismiss are keyboard-reachable buttons that do what they say', async () => {
    const shown = notice();
    render(hub(shown));
    const restore = screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.restore });
    const dismiss = screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.dismiss });
    expect(restore.tabIndex).toBe(0);
    expect(dismiss.tabIndex).toBe(0);
    restore.click();
    expect(shown.onRestore).toHaveBeenCalledTimes(1);
    expect(shown.onDismiss).not.toHaveBeenCalled();
    dismiss.click();
    expect(shown.onDismiss).toHaveBeenCalledTimes(1);
  });

  it('the close button names what Not Now does in a tooltip, and the single-copy line says what Restore does', async () => {
    render(hub(notice({ message: RECOVERY_STARTUP_NOTICE_COPY.single('Tote bag', '5 min ago') })));
    const dismiss = screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.dismiss });
    expect(dismiss.getAttribute('title')).toBeNull();
    // The sentence left the banner and is Restore's tooltip; the full message stays in the line's title.
    const bannerText = screen.getAllByRole('status').map((node) => node.textContent).join(' ');
    expect(bannerText).toContain('Unsaved work on “Tote bag” from 5 min ago.');
    expect(bannerText).not.toContain('Restore opens it');
    expect(screen.getAllByRole('status')[0]!.getAttribute('title')).toContain('undo history starts empty');
    expect(RECOVERY_STARTUP_NOTICE_COPY.restoreHint).toBe('Opens it in the editor. Undo history starts empty.');
    act(() => { screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.restore }).focus(); });
    expect((await screen.findAllByText(RECOVERY_STARTUP_NOTICE_COPY.restoreHint)).length).toBeGreaterThan(0);
    expect(RECOVERY_STARTUP_NOTICE_COPY.dismissHint)
      .toBe('Not now. Nothing is deleted: recovery copies stay on this device under File → Review Recovery Copies…');
    act(() => { dismiss.focus(); });
    expect((await screen.findAllByText(RECOVERY_STARTUP_NOTICE_COPY.dismissHint)).length).toBeGreaterThan(0);
  });

  it('replaces the Review Recovery Checkpoints button while it shows; the button returns after Dismiss', async () => {
    const rendered = render(hub(notice()));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalled());
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: RECOVERY_RAIL_LABEL })).toBeNull();
    rendered.rerender(hub(null));
    expect(await screen.findByRole('button', { name: RECOVERY_RAIL_LABEL })).toBeTruthy();
    expect(screen.queryByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region })).toBeNull();
  });

  it('a busy notice ignores presses', () => {
    const shown = notice({ busy: true, message: RECOVERY_STARTUP_NOTICE_COPY.restoring('Tote bag') });
    render(hub(shown));
    screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.restore }).click();
    screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.dismiss }).click();
    expect(shown.onRestore).not.toHaveBeenCalled();
    expect(shown.onDismiss).not.toHaveBeenCalled();
  });

  it('shows a failed read with Review, never hiding it', () => {
    render(hub(notice({ kind: 'unconfirmed', message: RECOVERY_STARTUP_NOTICE_COPY.unconfirmed, actionLabel: RECOVERY_STARTUP_NOTICE_COPY.review })));
    const region = screen.getByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region });
    expect(within(region).getByRole('status').textContent).toBe(RECOVERY_STARTUP_NOTICE_COPY.unconfirmed);
    expect(screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.review })).toBeTruthy();
  });

  it('uses the calm status-band surface with a warning-toned icon and renders Restore, Review…, and Dismiss on single-copy notices', () => {
    const onReview = vi.fn();
    const shown = notice({
      message: RECOVERY_STARTUP_NOTICE_COPY.single('Tote bag', '5 min ago'),
      onReview,
    });
    render(hub(shown));
    const region = screen.getByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region });
    const classes = region.className.split(/\s+/u);
    expect(classes).toContain('bg-panel');
    expect(classes).toContain('rounded-panel');
    expect(classes).toContain('min-h-9');
    expect(classes).not.toContain('border-warn-border');
    expect(classes).not.toContain('bg-warn-surface');
    expect(classes).not.toContain('flex-wrap');
    const icon = region.querySelector('svg');
    expect(icon).toBeTruthy();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
    expect(icon?.getAttribute('class')?.split(/\s+/u)).toContain('text-warn');

    const buttons = Array.from(region.querySelectorAll('button'));
    expect(buttons.map((button) => button.textContent)).toEqual([
      RECOVERY_STARTUP_NOTICE_COPY.restore,
      RECOVERY_STARTUP_NOTICE_COPY.reviewCopy,
      '',
    ]);
    // Closing is an icon-only X that keeps the dialog's own name, "Not Now".
    expect(buttons[2]!.getAttribute('aria-label')).toBe('Not Now');
    expect(buttons[2]!.getAttribute('title')).toBeNull();
    expect(buttons[2]!.className.split(/\s+/u)).toContain('w-7');
    expect(region.className.split(/\s+/u)).toContain('py-1.5');
    expect(buttons[0]!.className.split(/\s+/u)).toContain('btn-quiet');
    expect(buttons[0]!.className.split(/\s+/u)).toContain('min-h-7');
    expect(buttons[1]!.className.split(/\s+/u)).toContain('btn-ghost');
    expect(buttons[1]!.className.split(/\s+/u)).toContain('min-h-7');
    expect(buttons[2]!.className.split(/\s+/u)).toContain('btn-ghost');
    const review = screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.reviewCopy });
    expect(review.tabIndex).toBe(0);
    review.click();
    expect(onReview).toHaveBeenCalledTimes(1);
    expect(shown.onRestore).not.toHaveBeenCalled();
    expect(shown.onDismiss).not.toHaveBeenCalled();
  });

  it('clamps to two lines with the first sentence in primary ink and follow-up sentences in secondary ink', () => {
    const first = RECOVERY_STARTUP_NOTICE_COPY.waiting(20);
    const second = RECOVERY_STARTUP_NOTICE_COPY.newerCopies;
    const full = `${first} ${second}`;
    const rendered = render(hub(notice({ message: full })));
    const region = screen.getByRole('region', { name: RECOVERY_STARTUP_NOTICE_COPY.region });
    const status = within(region).getByRole('status');
    expect(status.textContent).toBe(full);
    expect(status.getAttribute('title')).toBe(full);
    const classes = status.className.split(/\s+/u);
    expect(classes).toContain('line-clamp-2');
    expect(classes).not.toContain('truncate');
    expect(classes).toContain('text-primary');
    const spans = Array.from(status.querySelectorAll('span'));
    expect(spans).toHaveLength(2);
    expect(spans[0]!.textContent).toBe(first);
    expect(spans[0]!.className).not.toContain('text-secondary');
    expect(spans[1]!.textContent).toBe(` ${second}`);
    expect(spans[1]!.className.split(/\s+/u)).toContain('text-secondary');

    // A document name containing ". " inside curly quotes must stay intact in the primary sentence.
    const quotedFirst = 'Unsaved work on “Dr. Smith” from 5 min ago.';
    const quotedSecond = RECOVERY_STARTUP_NOTICE_COPY.newerCopies;
    rendered.rerender(hub(notice({ message: `${quotedFirst} ${quotedSecond}` })));
    const quotedSpans = Array.from(status.querySelectorAll('span'));
    expect(quotedSpans).toHaveLength(2);
    expect(quotedSpans[0]!.textContent).toBe(quotedFirst);
    expect(quotedSpans[1]!.textContent).toBe(` ${quotedSecond}`);
    expect(status.textContent).toBe(`${quotedFirst} ${quotedSecond}`);

    // The single-copy message keeps the Restore sentence in its text; the banner shows only the first sentence.
    const single = RECOVERY_STARTUP_NOTICE_COPY.single('Dr. Smith', '5 min ago');
    expect(single.slice(quotedFirst.length + 1)).toBe(RECOVERY_STARTUP_NOTICE_COPY.restoreNote);
    rendered.rerender(hub(notice({ message: single })));
    expect(status.textContent).toBe(quotedFirst);
    expect(status.querySelectorAll('span')).toHaveLength(0);

    // A single sentence stays primary with no secondary span.
    rendered.rerender(hub(notice({ message: first })));
    expect(status.querySelectorAll('span')).toHaveLength(0);
    expect(status.textContent).toBe(first);
  });

  it('omits Review… when onReview is absent and ignores Review… while busy', () => {
    const rendered = render(hub(notice()));
    expect(screen.queryByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.reviewCopy })).toBeNull();

    const onReview = vi.fn();
    rendered.rerender(hub(notice({ busy: true, message: RECOVERY_STARTUP_NOTICE_COPY.restoring('Tote bag'), onReview })));
    screen.getByRole('button', { name: RECOVERY_STARTUP_NOTICE_COPY.reviewCopy }).click();
    expect(onReview).not.toHaveBeenCalled();
  });

  it('renders the post-Dismiss fallback button as a quiet ghost control with a History icon', async () => {
    render(hub(null));
    const fallback = await screen.findByRole('button', { name: RECOVERY_RAIL_LABEL });
    const classes = fallback.className.split(/\s+/u);
    expect(fallback.textContent).toBe('Recovery Copies…');
    // Last in the 168 px rail column, outside the nav whose arrow keys rove the sections.
    // It shares the rail's foot with the docked Activity seat, which comes after it.
    const foot = fallback.parentElement!;
    const column = foot.parentElement!;
    expect(column.className).toContain('w-[168px]');
    expect(column.lastElementChild).toBe(foot);
    expect(foot.className).toContain('mt-auto');
    expect(foot.firstElementChild).toBe(fallback);
    expect(fallback.nextElementSibling?.getAttribute('data-hub-activity-seat')).toBe('true');
    expect(fallback.closest('nav')).toBeNull();
    expect(column.querySelector('nav')).not.toBeNull();
    expect(classes).toContain('btn-ghost');
    // Its icon and words start where the section names above do.
    expect(classes).not.toContain('justify-center');
    expect(classes).toEqual(expect.arrayContaining(['gap-2.5', 'px-3']));
    expect(classes).not.toContain('bg-button-fill');
    const icon = fallback.querySelector('svg');
    expect(icon).toBeTruthy();
    expect(icon?.getAttribute('aria-hidden')).toBe('true');
  });
});
