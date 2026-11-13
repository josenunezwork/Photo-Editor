// @vitest-environment jsdom
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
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
const { RECOVERY_REVIEW_LABEL } = await import('@/ui/canvas/recoverySessionCopy');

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
  function renderHub(recoveryReviewOpen: boolean) {
    const hub = (open: boolean) => (
      <TooltipProvider>
        <ProjectHub
          continueTabs={[]} hasLiveDocument={false} onActivateTab={async () => false} projectsSlot={null}
          newMeta={emptyCanvasActionMeta('new')} openMeta={emptyCanvasActionMeta('open')}
          pasteMeta={emptyCanvasActionMeta('paste')} sampleMeta={emptyCanvasActionMeta('sample')} sampleTourItems={[]}
          quickCanvasRequest={{ width: 100, height: 100, dpi: 72, fill: 'transparent' }}
          onOpenNewDocumentSetup={vi.fn()} onOpenFilePicker={vi.fn()} onImportFolder={vi.fn()} onPasteImage={vi.fn()}
          onCreateSample={vi.fn()} onCreateNewDocument={vi.fn()} onOpenSampleTour={vi.fn()} onOpenRecent={vi.fn()}
          recentPreview={[]} recentAssets={{}} onReviewRecovery={vi.fn()} recoveryReviewOpen={open}
        />
      </TooltipProvider>
    );
    const rendered = render(hub(recoveryReviewOpen));
    return { ...rendered, setOpen: (open: boolean) => rendered.rerender(hub(open)) };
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
    expect(screen.queryByRole('button', { name: RECOVERY_REVIEW_LABEL })).toBeNull();

    hub.setOpen(false);
    expect(await screen.findByRole('button', { name: RECOVERY_REVIEW_LABEL })).toBeTruthy();

    hub.setOpen(true);
    expect(screen.queryByRole('button', { name: RECOVERY_REVIEW_LABEL })).toBeNull();
  });

  it('stays away after the dialog closes when nothing is left to review', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const hub = renderHub(true);
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalled());
    hub.setOpen(false);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: RECOVERY_REVIEW_LABEL })).toBeNull();
  });
});
