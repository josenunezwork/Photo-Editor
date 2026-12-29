// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { waitForHook as waitFor } from '@/test/waitForHook';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { RecoveryInventoryReadResult, StoredSession } from '@/lib/platform/sessionRecovery';
import { recordRecoveryDeparture, readRecoveryDeparture } from '@/lib/platform/recoveryDeparture';
import { createDocument } from '@/model/Document';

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

const { useRecoveryReview } = await import('./useRecoveryReview');
const { useEditorStore } = await import('@/state/editorStore');
const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
const { RECOVERY_STARTUP_NOTICE_COPY: copy } = await import('@/ui/canvas/recoverySessionCopy');

const HOUR = 60 * 60 * 1000;

function offer(tabId: string, name: string, savedAt = Date.now() - 23 * HOUR): StoredSession {
  return { tabId, name, savedAt, width: 10, height: 10, layerCount: 1, archive: new Uint8Array() } as unknown as StoredSession;
}

function restored(sessions: StoredSession[]) {
  return Promise.resolve({ retained: [], unattempted: [], notice: 'restored ' + sessions.length.toString() });
}

describe('startup recovery tells, it does not open the review', () => {
  beforeEach(() => {
    readRecoveryInventory.mockReset();
    window.sessionStorage.clear();
    useEditorStore.setState({ document: null, hubOpen: true });
    useDocumentTabsStore.getState().publish([], null);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it('restores every waiting copy from the notice, the last one worked on in front, and keeps offering what did not come back', async () => {
    const sessions = [{ ...offer('a', 'One'), savedAt: 3 }, { ...offer('b', 'Two'), savedAt: 2 }, { ...offer('c', 'Three'), savedAt: 1 }];
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions });
    const restoreSessions = vi.fn(restored);
    const { result, unmount } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.open).toBe(false);
    expect(result.current.startupNotice).toMatchObject({ kind: 'read', message: copy.waiting(3), actionLabel: copy.restoreAll, busy: false });
    act(() => { result.current.startupNotice!.onRestore(); });
    // The progress covers the editor while photos take the front one after another.
    expect(result.current).toMatchObject({ open: true, phase: 'restoring', startupNotice: null });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(restoreSessions.mock.calls[0]![0].map(({ name }) => name)).toEqual(['Three', 'Two', 'One']);
    unmount();

    const partly = renderHook(() => useRecoveryReview((offered: StoredSession[]) => Promise.resolve({ retained: offered.slice(0, 1), unattempted: [], notice: null })));
    await waitFor(() => expect(partly.result.current.startupNotice).not.toBeNull());
    act(() => { partly.result.current.startupNotice!.onRestore(); });
    await waitFor(() => expect(partly.result.current.open && partly.result.current.phase === 'ready').toBe(true));
    expect(partly.result.current.rows.map(({ summary }) => summary)).toEqual([expect.stringContaining('Three')]);
    expect(partly.result.current.startupNotice).toBeNull();
  });

  it('restores only the copy a card shows, and leaves the others waiting with the review closed', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('a', 'One'), offer('b', 'Two'), offer('c', 'Three')] });
    const restoreSessions = vi.fn(restored);
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    act(() => { result.current.restoreCopy('b'); });
    await waitFor(() => expect(restoreSessions).toHaveBeenCalledTimes(1));
    expect(restoreSessions.mock.calls[0]![0].map(({ name }) => name)).toEqual(['Two']);
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(result.current.open).toBe(false);
  });

  it('restores what it can, and lists a newer and an empty copy with the reason and Delete only', async () => {
    const newer = { ...offer('newer', 'Two'), kind: 'tiled-v2', checkpointId: 'n', tileDocumentId: 'recovery-v2/newer', needsNewerVersion: true } as unknown as StoredSession;
    const empty = { reason: 'empty' as const, name: '', savedAt: 1, witness: { tabId: 'empty', checkpointId: 'stored-at-1', tileDocumentId: 'recovery-v2/empty' } };
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('a', 'One'), newer], unreadable: [empty] });
    const restoreSessions = vi.fn(restored);
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice).toMatchObject({ actionLabel: copy.restore, lost: expect.stringContaining('2 recovery copies') as string });
    act(() => { result.current.startupNotice!.onRestore(); });
    await waitFor(() => expect(result.current.startupNotice).toBeNull());
    expect(restoreSessions.mock.calls.map(([sessions]) => sessions.map(({ name }) => name))).toEqual([['One']]);

    act(() => { result.current.restoreCopy('newer'); });
    await waitFor(() => expect(result.current.open && result.current.phase === 'ready').toBe(true));
    expect(restoreSessions).toHaveBeenCalledTimes(1);
    const held = result.current.rows.filter((row) => row.cannotRestore);
    expect(held).toHaveLength(2);
    expect(held.every((row) => row.limit)).toBe(true);
    act(() => { result.current.select([held[1]!.key]); });
    act(() => { result.current.reviewDeletion(); });
    expect(result.current.deletion?.rows).toMatchObject([{ witness: empty.witness, outcome: 'ready' }]);
  });

  it('tells nothing and opens nothing when no checkpoint waits', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(1));
    await act(async () => { await Promise.resolve(); });
    expect(result.current.startupNotice).toBeNull();
    expect(result.current.open).toBe(false);
  });

  it('discloses that a just-written recovery copy can miss the edit completed before reload', async () => {
    const earlierCopy = { ...offer('locker', 'Blue locker', Date.now()), layerCount: 2 };
    recordRecoveryDeparture([['locker', []]]);
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [earlierCopy] });
    const restoreSessions = vi.fn(restored);
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));

    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice?.message).toBe(copy.single('Blue locker', 'just now') + ' ' + copy.olderCopy);
    act(() => { result.current.startupNotice!.onRestore(); });
    expect(restoreSessions.mock.calls[0]![0]).toEqual([earlierCopy]);
    await waitFor(() => expect(result.current.startupNotice).toBeNull());
  });

  it.each([
    ['landed', 'departing-capture', false],
    ['already committed', 'committed-focus-capture', false],
    ['older', 'previous-capture', true],
  ] as const)('checks the stored checkpoint identity when the %s capture is offered', async (_capture, checkpointId, mayMissLatestEdits) => {
    const locker = {
      ...offer('locker', 'Blue locker'),
      kind: 'tiled-v2',
      checkpointId,
      tileDocumentId: 'recovery-v2/locker',
    } as StoredSession;
    recordRecoveryDeparture([['locker', ['departing-capture', 'committed-focus-capture']]]);
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [locker, offer('other', 'Unrelated')] });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));

    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice?.message).toBe(copy.waiting(2) + (mayMissLatestEdits ? ' ' + copy.olderCopies : ''));
    act(() => { result.current.startupNotice!.onDismiss(); });
    await act(async () => { await result.current.review(); });
    expect(result.current.rows.map((row) => row.mayMissLatestEdits)).toEqual([mayMissLatestEdits, false]);
    act(() => result.current.observeHandled(locker));
    expect(readRecoveryDeparture().has('locker')).toBe(false);
  });

  it('says what was lost beside the copies it offers, never in their place', async () => {
    const locker = { ...offer('locker', 'Blue locker'), kind: 'tiled-v2', checkpointId: 'previous-capture', tileDocumentId: 'recovery-v2/locker' } as StoredSession;
    recordRecoveryDeparture([['locker', ['departing-capture', 'committed-focus-capture']], ['gone', []]]);
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [locker, offer('other', 'Unrelated')] });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));

    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice?.message).toBe(copy.waiting(2) + ' ' + copy.olderCopies);
    expect(result.current.startupNotice?.lost).toBe(copy.missing(1));
  });

  it('reports a missing checkpoint even when the inventory has no offers', async () => {
    recordRecoveryDeparture([['locker', []]]);
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const restoreSessions = vi.fn(restored);
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));

    await waitFor(() => expect(result.current.startupNotice).toMatchObject({ message: copy.missing(1), actionLabel: copy.review }));
    act(() => { result.current.startupNotice!.onRestore(); });
    await waitFor(() => expect(result.current.open && result.current.phase === 'ready').toBe(true));
    expect(result.current.notice).toBe(copy.missing(1));
    expect(restoreSessions).not.toHaveBeenCalled();
  });

  it('acknowledges missing coverage on Dismiss without forgetting unreviewed older copies', async () => {
    recordRecoveryDeparture([['missing', []], ['older', []]]);
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('older', 'Earlier')] });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    act(() => result.current.startupNotice!.onDismiss());
    expect([...readRecoveryDeparture()]).toEqual([['older', []]]);
  });

  it('names exactly one checkpoint and restores it directly through the review restore, without opening the review', async () => {
    const tote = offer('tote', 'Tote bag');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [tote] });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const restoreSessions = vi.fn(async (sessions: StoredSession[]) => { await held; return restored(sessions); });
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice?.message).toBe(copy.single('Tote bag', '23 hr ago'));

    act(() => { result.current.startupNotice!.onRestore(); });
    expect(restoreSessions).toHaveBeenCalledTimes(1);
    expect(restoreSessions.mock.calls[0]![0]).toEqual([tote]);
    expect(result.current.open).toBe(false);
    expect(result.current.startupNotice).toMatchObject({ busy: true, message: copy.restoring('Tote bag') });
    // A second press while restoring starts nothing.
    act(() => { result.current.startupNotice!.onRestore(); });
    expect(restoreSessions).toHaveBeenCalledTimes(1);

    await act(async () => { release(); await held; });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(result.current.open).toBe(false);
    expect(result.current.startupNotice).toBeNull();
    expect(readRecoveryInventory).toHaveBeenCalledTimes(1);
  });

  it('keeps the notice, still closed, when the direct restore is not confirmed', async () => {
    const tote = offer('tote', 'Tote bag');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [tote] });
    const restoreSessions = vi.fn(async () => ({ retained: [tote], unattempted: [], notice: 'not confirmed' }));
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    act(() => { result.current.startupNotice!.onRestore(); });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(result.current.open).toBe(false);
    expect(result.current.startupNotice).toMatchObject({ busy: false, message: copy.single('Tote bag', '23 hr ago') });
  });

  it.each([
    ['an unconfirmed read', () => readRecoveryInventory.mockResolvedValue({ status: 'unconfirmed' }), 'unconfirmed' as const],
    ['a read that throws', () => readRecoveryInventory.mockRejectedValue(new Error('blocked')), 'unconfirmed' as const],
    ['unavailable storage', () => readRecoveryInventory.mockResolvedValue({ status: 'unavailable' }), 'unavailable' as const],
  ])('states %s in the notice instead of hiding it; Review opens the review with Try Again', async (_label, arrange, kind) => {
    arrange();
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.open).toBe(false);
    expect(result.current.startupNotice).toMatchObject({ kind, message: copy[kind], actionLabel: copy.review });

    act(() => { result.current.startupNotice!.onRestore(); });
    await waitFor(() => expect(result.current.open && result.current.phase === 'ready').toBe(true));
    expect(result.current.inventory).toBe(kind);
    expect(result.current.startupNotice).toBeNull();
  });

  it('Dismiss hides the notice for this session and restores, deletes and opens nothing', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('a', 'One'), offer('b', 'Two')] });
    const restoreSessions = vi.fn(restored);
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    act(() => { result.current.startupNotice!.onDismiss(); });
    expect(result.current.startupNotice).toBeNull();
    expect(result.current.open).toBe(false);
    expect(result.current.rows).toEqual([]);
    expect(restoreSessions).not.toHaveBeenCalled();
    expect(readRecoveryInventory).toHaveBeenCalledTimes(1);
  });

  it('Dismiss also hides a failed-read notice; the Hub button keeps offering the review', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'unconfirmed' });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    act(() => { result.current.startupNotice!.onDismiss(); });
    expect(result.current.startupNotice).toBeNull();
    expect(result.current.open).toBe(false);
  });

  it('with a document open at startup, still tells (no modal) and, with no Hub on screen, through the toast', async () => {
    useEditorStore.setState({ document: createDocument({ name: 'Open', width: 2, height: 2 }), hubOpen: false });
    const tote = offer('tote', 'Tote bag');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [tote] });
    const restoreSessions = vi.fn(restored);
    const announce = vi.fn();
    const { result } = renderHook(() => useRecoveryReview(restoreSessions, announce));
    await waitFor(() => expect(announce).toHaveBeenCalledTimes(1));
    expect(result.current.open).toBe(false);
    const [message, tone, action] = announce.mock.calls[0]!;
    expect(message).toBe(copy.single('Tote bag', '23 hr ago'));
    expect(tone).toBe('info');
    expect(action.label).toBe(copy.restore);

    act(() => { action.run(); });
    expect(restoreSessions.mock.calls[0]![0]).toEqual([tote]);
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(result.current.open).toBe(false);
  });

  it('does not toast while the Hub is on screen: the Hub line is the one notice', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('a', 'One'), offer('b', 'Two')] });
    const announce = vi.fn();
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored), announce));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(announce).not.toHaveBeenCalled();
  });

  it('leaves checkpoints for open tabs out of the notice', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('open-tab', 'Open'), offer('closed', 'Closed')] });
    useDocumentTabsStore.setState({ tabs: [{ id: 'open-tab' }] } as never);
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
    expect(result.current.startupNotice?.message).toContain('“Closed”');
  });

  it('offers onReview on a single-copy notice to open the review without restoring, and omits it when the primary action already opens the review', async () => {
    const tote = offer('tote', 'Tote bag');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [tote] });
    const restoreSessions = vi.fn(restored);
    const single = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(single.result.current.startupNotice).not.toBeNull());
    expect(single.result.current.startupNotice?.onReview).toBeTypeOf('function');

    act(() => { single.result.current.startupNotice!.onReview!(); });
    await waitFor(() => expect(single.result.current.open && single.result.current.phase === 'ready').toBe(true));
    expect(single.result.current.rows).toHaveLength(1);
    expect(single.result.current.startupNotice).toBeNull();
    expect(restoreSessions).not.toHaveBeenCalled();
    single.unmount();

    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [offer('a', 'One'), offer('b', 'Two')] });
    const multiple = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(multiple.result.current.startupNotice).not.toBeNull());
    expect(multiple.result.current.startupNotice?.onReview).toBeTypeOf('function');
    multiple.unmount();

    readRecoveryInventory.mockResolvedValue({ status: 'unconfirmed' });
    const unconfirmed = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(unconfirmed.result.current.startupNotice).not.toBeNull());
    expect(unconfirmed.result.current.startupNotice?.onReview).toBeUndefined();
    unconfirmed.unmount();
  });

  it('ignores onReview while a direct single-copy restore is in progress', async () => {
    const tote = offer('tote', 'Tote bag');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [tote] });
    let release!: () => void;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const restoreSessions = vi.fn(async (sessions: StoredSession[]) => { await held; return restored(sessions); });
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice?.onReview).toBeTypeOf('function'));

    act(() => { result.current.startupNotice!.onRestore(); });
    act(() => { result.current.startupNotice!.onReview?.(); });
    expect(result.current.open).toBe(false);
    expect(readRecoveryInventory).toHaveBeenCalledTimes(1);

    await act(async () => { release(); await held; });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
  });

  it('updates and clears the startup notice when a waiting copy is deleted elsewhere', async () => {
    const a = offer('a', 'One');
    const b = offer('b', 'Two');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [a, b] });
    const announce = vi.fn();
    useEditorStore.setState({ hubOpen: false });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored), announce));
    await waitFor(() => expect(result.current.startupNotice?.message).toBe(copy.waiting(2)));
    expect(announce).toHaveBeenCalledTimes(1);

    // Deleting one copy updates the startup notice to the remaining copy without re-toasting.
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [b] });
    act(() => { for (const listener of inventoryListeners) listener(); });
    await waitFor(() => expect(result.current.startupNotice?.message).toContain('“Two”'));
    expect(announce).toHaveBeenCalledTimes(1);

    // Deleting the last copy clears the startup notice completely.
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    act(() => { for (const listener of inventoryListeners) listener(); });
    await waitFor(() => expect(result.current.startupNotice).toBeNull());
  });

  it('stops offering copies another window opened, once the person is back, and never calls them lost', async () => {
    const [a, b] = [offer('a', 'One'), offer('b', 'Two')];
    recordRecoveryDeparture([['a', []], ['b', []]]);
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [a, b] });
    const { result } = renderHook(() => useRecoveryReview(vi.fn(restored)));
    await waitFor(() => expect(result.current.startupNotice?.message).toContain(copy.waiting(2)));

    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    act(() => { window.dispatchEvent(new Event('focus')); });
    await waitFor(() => expect(result.current.startupNotice).toBeNull());
    expect(readRecoveryDeparture().size).toBe(0);
  });
});
