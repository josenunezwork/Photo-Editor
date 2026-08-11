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
