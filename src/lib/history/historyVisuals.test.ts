import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';

import { HistoryThumbnailCache } from './historyVisuals';

function dataUrl(bytes: number): string {
  return 'data:image/png;base64,' + 'A'.repeat(Math.max(1, Math.floor(bytes / 2)));
}

describe('HistoryThumbnailCache', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not abort a later manual capture of a key whose automatic capture already finished', async () => {
    vi.useFakeTimers();
    const cache = new HistoryThumbnailCache();
    cache.schedule('k', async () => ({ dataUrl: dataUrl(64) }));
    await vi.runAllTimersAsync();
    expect(cache.status('k')).toBe('ready');
    cache.retain(new Set());
    let manualSignal: AbortSignal | null = null as AbortSignal | null;
    cache.request('k', (signal) => { manualSignal = signal; return new Promise(() => undefined); });
    expect(cache.status('k')).toBe('pending');

    cache.cancelScheduledCapture();

    expect(manualSignal?.aborted).toBe(false);
    expect(cache.status('k')).toBe('pending');
  });

  it('publishes an edit synchronously without starting thumbnail capture', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Idle history source'));
    const cache = useEditorStore.getState().historyThumbnailCache;
    const schedule = vi.spyOn(cache, 'schedule');

    useEditorStore.getState().commitCompletedResourceCommand('Brush', () => undefined, () => undefined);

    expect(schedule).not.toHaveBeenCalled();
    expect(useEditorStore.getState().historyThumbnailCaptureTarget).toMatchObject({
      document: useEditorStore.getState().document,
      entryIndex: 0,
    });
  });

  it('carries the pushed command identity and a superseding generation (CR8 §1.6)', () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Guard evidence source'));
    useEditorStore.getState().commitCompletedResourceCommand('Brush', () => undefined, () => undefined);

    const first = useEditorStore.getState().historyThumbnailCaptureTarget;
    const firstStack = useEditorStore.getState().history.undoStack;
    // Identity, not equality: the target names the exact object on the stack.
    expect(first?.command).toBe(firstStack[firstStack.length - 1]);
    expect(Number.isSafeInteger(first?.generation)).toBe(true);

    useEditorStore.getState().commitCompletedResourceCommand('Brush', () => undefined, () => undefined);
    const second = useEditorStore.getState().historyThumbnailCaptureTarget;
    const secondStack = useEditorStore.getState().history.undoStack;
    expect(second?.command).toBe(secondStack[secondStack.length - 1]);
    expect(second?.command).not.toBe(first?.command);
    // A newer commit supersedes an older pending capture.
    expect((second?.generation ?? 0) > (first?.generation ?? 0)).toBe(true);

    // Undo then a divergent push reuses entryIndex 1 for a DIFFERENT command:
    // the exact reason a Guard cache may not key on the index.
    useEditorStore.getState().undo();
    useEditorStore.getState().commitCompletedResourceCommand('Levels', () => undefined, () => undefined);
    const third = useEditorStore.getState().historyThumbnailCaptureTarget;
    expect(third?.entryIndex).toBe(second?.entryIndex);
    expect(third?.command).not.toBe(second?.command);
    expect((third?.generation ?? 0) > (second?.generation ?? 0)).toBe(true);
  });

  it('starts a queued capture only once idle work runs', async () => {
    vi.useFakeTimers();
    const cache = new HistoryThumbnailCache();
    const capture = vi.fn(async () => ({ dataUrl: dataUrl(64) }));

    cache.schedule('idle-state', capture);
    expect(capture).not.toHaveBeenCalled();

    await vi.runAllTimersAsync();
    expect(capture).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(cache.status('idle-state')).toBe('ready'));
  });

  it('coalesces rapid automatic captures to the newest state', async () => {
    vi.useFakeTimers();
    const cache = new HistoryThumbnailCache();
    const first = vi.fn(async () => ({ dataUrl: dataUrl(64) }));
    const latest = vi.fn(async () => ({ dataUrl: dataUrl(64) }));

    cache.schedule('first', first);
    cache.schedule('latest', latest);
    await vi.runAllTimersAsync();

    expect(first).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledOnce();
    await vi.waitFor(() => expect(cache.status('latest')).toBe('ready'));
  });

  it('lets a superseded automatic capture be requested again instead of staying pending', async () => {
    vi.useFakeTimers();
    const cache = new HistoryThumbnailCache();
    const signals: AbortSignal[] = [];
    const neverSettles = vi.fn((signal: AbortSignal) => {
      signals.push(signal);
      return new Promise<null>(() => undefined);
    });

    cache.schedule('first', neverSettles);
    await vi.runAllTimersAsync();
    expect(cache.status('first')).toBe('pending');

    cache.schedule('second', async () => ({ dataUrl: dataUrl(64) }));
    expect(signals[0]?.aborted).toBe(true);
    expect(cache.status('first')).toBe('placeholder');

    cache.request('first', async () => ({ dataUrl: dataUrl(64) }));
    await vi.waitFor(() => expect(cache.status('first')).toBe('ready'));
  });

  it('uses an LRU and accounts retained image-string bytes', async () => {
    const cache = new HistoryThumbnailCache();
    cache.setByteCeiling(160);
    cache.request('old', async () => ({ dataUrl: dataUrl(80) }));
    await vi.waitFor(() => expect(cache.status('old')).toBe('ready'));
    cache.request('new', async () => ({ dataUrl: dataUrl(80) }));
    await vi.waitFor(() => expect(cache.status('new')).toBe('ready'));

    expect(cache.status('old')).toBe('placeholder');
    expect(cache.memoryBytes).toBeLessThanOrEqual(160);
  });

  it('turns an unavailable renderer capture into a stable placeholder without throwing', async () => {
    const cache = new HistoryThumbnailCache();
    cache.request('lost-context', async () => null);

    await vi.waitFor(() => expect(cache.status('lost-context')).toBe('unavailable'));
    expect(cache.thumbnail('lost-context')).toBeNull();
  });

  it('aborts in-flight work when the panel cache closes', async () => {
    const cache = new HistoryThumbnailCache();
    const captured = { signal: null as AbortSignal | null };
    cache.request('pending', async (signal) => {
      captured.signal = signal;
      return new Promise(() => undefined);
    });
    await vi.waitFor(() => expect(captured.signal).not.toBeNull());
    cache.clear();

    expect(captured.signal?.aborted).toBe(true);
    expect(cache.status('pending')).toBe('placeholder');
  });

  it('keeps document revision and history length unchanged while a cached scrub preview enters and leaves', async () => {
    useEditorStore.getState().setDocument(createBlankDocument(8, 8, 'Scrub source'));
    useEditorStore.getState().commitCompletedResourceCommand('Paint stroke', () => undefined, () => undefined);
    const before = useEditorStore.getState();
    const revision = before.document?.revision;
    const historyLength = before.history.undoStack.length + before.history.redoStack.length;
    const display = vi.fn();
    const cache = new HistoryThumbnailCache();
    cache.request('state', async () => ({ dataUrl: dataUrl(80) }));
    await vi.waitFor(() => expect(cache.status('state')).toBe('ready'));

    const thumbnail = cache.thumbnail('state');
    display(thumbnail ? { dataUrl: thumbnail.dataUrl, label: 'Paint stroke' } : null);
    display(null);

    const after = useEditorStore.getState();
    expect(after.document?.revision).toBe(revision);
    expect(after.history.undoStack.length + after.history.redoStack.length).toBe(historyLength);
    expect(display).toHaveBeenNthCalledWith(2, null);
  });
});
