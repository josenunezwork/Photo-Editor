import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import {
  flushPendingRasterCommit,
  hasPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';

import { applySelectionEdit } from './selectionEdit';

const initial = useEditorStore.getState();

function setup() {
  const document = createBlankDocument(6000, 4000);
  const layer = activeLayerOf(document)!;
  const start = vi.fn<NonNullable<LayerResourceBridge['beginLazyLayerBackup']>>(() => true);
  const draw = vi.fn(() => true);
  const dispose = vi.fn();
  const restore = vi.fn<LayerResourceBridge['restoreLayer']>();
  const compare = vi.fn<NonNullable<LayerResourceBridge['beginSelectionEditDifference']>>();
  const capture = vi.fn<NonNullable<LayerResourceBridge['beginCaptureDrawableTilePairAsync']>>();
  const syncCapture = vi.fn<NonNullable<LayerResourceBridge['captureDrawableTiles']>>();
  const commit = vi.fn<typeof initial.commitCompletedResourceCommand>();
  const bridge = {
    beginLazyLayerBackup: start,
    applySelectionCoverage: draw,
    disposeBackup: dispose,
    beginSelectionEditDifference: compare,
    beginCaptureDrawableTilePairAsync: capture,
    captureDrawableTiles: syncCapture,
    restoreDrawableTilesChecked: vi.fn(),
    restoreLayer: restore,
  } as unknown as LayerResourceBridge;
  useEditorStore.setState({ document, resourceBridge: bridge, commitCompletedResourceCommand: commit });
  const apply = (rect = { x: 0, y: 0, w: 6000, h: 4000 }, keepUnchanged = false) => applySelectionEdit({
    target: { layer, kind: 'layer', width: 6000, height: 4000, offset: layer.offset },
    coverage: { rect, bytes: null },
    label: 'Test fill',
    color: [1, 1, 1, 1],
    erase: false,
    keepUnchanged,
    onApplied: vi.fn(),
  });
  return { apply, capture, commit, compare, dispose, draw, restore, start, syncCapture };
}

afterEach(() => {
  flushPendingRasterCommit();
  useEditorStore.setState(initial);
  vi.useRealTimers();
});

describe('selection edit history', () => {
  it('compares a whole-layer fill asynchronously and drops an identical result', () => {
    vi.useFakeTimers();
    const { apply, commit, compare, dispose, draw, start, syncCapture } = setup();
    const finishSync = vi.fn(() => false);
    const pollReady = vi.fn(() => false);
    compare.mockReturnValue({ pollReady, finishSync, cancel: vi.fn() });
    apply();

    expect(draw).toHaveBeenCalledWith(
      expect.any(String), 'layer', start.mock.calls[0]?.[1], 6000, 4000,
      { x: 0, y: 0, w: 6000, h: 4000 }, null, [1, 1, 1, 1], false,
    );
    expect(compare).toHaveBeenCalledTimes(1);
    expect(syncCapture).not.toHaveBeenCalled();
    expect(hasPendingRasterCommit()).toBe(true);
    vi.advanceTimersByTime(8);
    expect(finishSync).not.toHaveBeenCalled();
    pollReady.mockReturnValue(true);
    vi.advanceTimersByTime(4);
    expect(finishSync).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    expect(hasPendingRasterCommit()).toBe(false);
  });

  it('keeps exact undo resources when an async tile capture fails', () => {
    const { apply, capture, commit, compare, dispose, restore, start, syncCapture } = setup();
    const finishSync = vi.fn(() => ({ before: [], after: [] }));
    capture.mockReturnValue({ pollReady: () => false, finishSync, cancel: vi.fn() });
    apply({ x: 132, y: 239, w: 1800, h: 970 });
    expect(capture.mock.calls.length).toBeGreaterThan(1);
    const submittedArea = capture.mock.calls.flatMap(([, , , , batch]) => batch)
      .reduce((area, rect) => area + rect.width * rect.height, 0);
    expect(submittedArea).toBe(1800 * 970);
    for (const [, , , , batch] of capture.mock.calls) expect(batch.length).toBeLessThanOrEqual(8);
    expect(commit).not.toHaveBeenCalled();
    flushPendingRasterCommit();
    expect(finishSync).toHaveBeenCalledTimes(1);
    expect(syncCapture).not.toHaveBeenCalled();
    expect(compare).not.toHaveBeenCalled();
    const [label, redo, undo, ids] = commit.mock.calls[0]!;
    expect(label).toBe('Test fill');
    expect(ids).toEqual([start.mock.calls[1]?.[1], start.mock.calls[0]?.[1]]);
    expect(dispose).not.toHaveBeenCalled();
    undo();
    redo();
    expect(restore.mock.calls.map(([sourceId]) => sourceId)).toEqual([ids?.[1], ids?.[0]]);
  });

  it('collects ready tile batches on separate turns before settling a no-op', () => {
    vi.useFakeTimers();
    const { apply, capture, commit, dispose } = setup();
    const transfer = vi.fn();
    capture.mockImplementation((_id, _kind, _before, _after, rects) => ({
      pollReady: () => true,
      finishSync: () => {
        transfer();
        const tiles = rects.map((rect) => ({
          ...rect,
          glY: 4000 - rect.y - rect.height,
          storage: 'rgba16f-half' as const,
          role: 'resource-color' as const,
          data: new Uint16Array(rect.width * rect.height * 4),
        }));
        return { before: tiles, after: tiles };
      },
      cancel: vi.fn(),
    }));
    apply({ x: 5, y: 5, w: 1024, h: 512 });
    const batches = capture.mock.calls.length;
    expect(batches).toBeGreaterThan(1);
    vi.advanceTimersByTime(4);
    expect(transfer).toHaveBeenCalledTimes(1);
    expect(hasPendingRasterCommit()).toBe(true);
    vi.advanceTimersByTime(4 * (batches - 1));
    expect(transfer).toHaveBeenCalledTimes(batches);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(commit).not.toHaveBeenCalled();
    expect(hasPendingRasterCommit()).toBe(false);
  });

  it('cancels a pending comparison if the backing document is replaced', () => {
    vi.useFakeTimers();
    const { apply, commit, compare, dispose } = setup();
    const cancel = vi.fn();
    const finishSync = vi.fn(() => true);
    compare.mockReturnValue({ pollReady: () => true, finishSync, cancel });
    apply();
    useEditorStore.setState({ document: createBlankDocument(16, 16) });
    vi.advanceTimersByTime(4);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(finishSync).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });

  it('preserves Cut history for identical pixels', () => {
    const { apply, commit, compare } = setup();
    apply(undefined, true);
    expect(compare).not.toHaveBeenCalled();
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('releases a failed backup or write without publishing history', () => {
    const { apply, commit, compare, dispose, draw } = setup();
    draw.mockReturnValue(false);
    apply();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(compare).not.toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
  });
});
