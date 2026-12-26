import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import {
  flushPendingRasterCommit,
  hasPendingRasterCommit,
  useEditorStore,
  type LayerResourceBridge,
} from '@/state/editorStore';

import { beginAsyncRawTextureTilePairCapture } from '@/engine/gl/rawTextureTileSnapshot';
import { paintWithinTransparencyLock } from '@/state/transparencyLock';
import { createFakeReadbackGl } from '@/test/fakeReadbackGl';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { commitFill, openFillPreview } from '@/ui/dialogs/fillPaint';

import { fullLayerHistoryBytes } from './regionTileHistory';
import { applySelectionEdit } from './selectionEdit';

const initial = useEditorStore.getState();

const grayTiles = new Map<string, Uint8Array>();
/** Opaque RGBA bytes of one grey, shared: the 24 MP tests compare hundreds of megabytes of them. Do not write to it. */
function grayTile(length: number, value: number): Uint8Array {
  const key = `${length}:${value}`;
  let tile = grayTiles.get(key);
  if (!tile) {
    tile = new Uint8Array(length).fill(value);
    for (let alpha = 3; alpha < length; alpha += 4) tile[alpha] = 255;
    grayTiles.set(key, tile);
  }
  return tile;
}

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
  return { apply, bridge, capture, commit, compare, dispose, draw, restore, start, syncCapture };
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

  it('keeps a whole 24 MP mask fill on spillable tile history with a bounded read window', () => {
    vi.useFakeTimers();
    const { capture, commit, dispose } = setup();
    const document = useEditorStore.getState().document!;
    const layer = activeLayerOf(document)!;
    const maskBackup = vi.fn();
    const checkedRestore = vi.fn();
    const bridge = useEditorStore.getState().resourceBridge as unknown as Record<string, unknown>;
    bridge.beginLazyMaskBackup = maskBackup;
    bridge.restoreDrawableTilesChecked = checkedRestore;
    let inFlight = 0;
    let peak = 0;
    const cancels: Array<ReturnType<typeof vi.fn>> = [];
    const tile = (rect: { x: number; y: number; width: number; height: number }, value: number) => ({
      ...rect,
      glY: 4000 - rect.y - rect.height,
      storage: 'rgba8' as const,
      role: 'resource-mask' as const,
      data: grayTile(rect.width * rect.height * 4, value).slice(),
    });
    capture.mockImplementation((_id, _kind, _before, _after, rects) => {
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      let open = true;
      const cancel = vi.fn(() => { if (open) inFlight -= 1; open = false; });
      cancels.push(cancel);
      return {
        pollReady: () => true,
        finishSync: () => {
          if (open) inFlight -= 1;
          open = false;
          return { before: rects.map((rect) => tile(rect, 0)), after: rects.map((rect) => tile(rect, 255)) };
        },
        cancel,
      };
    });
    applySelectionEdit({
      target: { layer, kind: 'mask', width: 6000, height: 4000, offset: layer.offset },
      coverage: { rect: { x: 0, y: 0, w: 6000, h: 4000 }, bytes: null },
      label: 'Fill mask',
      color: [1, 1, 1, 1],
      erase: false,
      onApplied: vi.fn(),
    });
    expect(maskBackup).toHaveBeenCalledTimes(1);
    expect(capture.mock.calls.length).toBeGreaterThan(0);
    expect(capture.mock.calls.length).toBeLessThanOrEqual(24);
    flushPendingRasterCommit();

    const batches = capture.mock.calls.map(([, , , , batch]) => batch);
    expect(batches).toHaveLength(48);
    expect(batches.flat()).toHaveLength(384);
    expect(batches.flat().reduce((area, rect) => area + rect.width * rect.height, 0)).toBe(6000 * 4000);
    expect(peak).toBeLessThanOrEqual(24);
    expect(maskBackup).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
    const [label, redo, undo, ids, memoryBytes, options] = commit.mock.calls[0]!;
    expect(label).toBe('Fill mask');
    expect(ids).toBeUndefined();
    expect(memoryBytes).toBeLessThan(fullLayerHistoryBytes(6000, 4000) / 100);
    expect(options?.spillController).toBeDefined();
    expect(dispose).toHaveBeenCalledTimes(1);

    undo();
    redo();
    const [[undoId, undoKind, undoDesired, undoCurrent], [, , redoDesired, redoCurrent]] = checkedRestore.mock.calls as Array<
      [string, string, Array<{ x: number; y: number; data: Uint8Array }>, Array<{ data: Uint8Array }>]
    >;
    expect([undoId, undoKind]).toEqual([layer.id, 'mask']);
    expect(undoDesired).toHaveLength(384);
    const gray = (entries: ReadonlyArray<{ data: Uint8Array }>, value: number) =>
      entries.every((entry) => Buffer.compare(entry.data, grayTile(entry.data.length, value)) === 0);
    expect(gray(undoDesired, 0)).toBe(true);
    expect(gray(undoCurrent!, 255)).toBe(true);
    expect(gray(redoDesired!, 255)).toBe(true);
    expect(gray(redoCurrent!, 0)).toBe(true);
    expect(new Set(undoDesired.map((entry) => `${entry.x},${entry.y}`)).size).toBe(384);
  });

  it('reads a whole 24 MP RGBA8 mask through the real async capture instead of copying it again', () => {
    const { capture, commit, dispose } = setup();
    const layer = activeLayerOf(useEditorStore.getState().document!)!;
    const maskBackup = vi.fn();
    const checkedRestore = vi.fn();
    const bridge = useEditorStore.getState().resourceBridge as unknown as Record<string, unknown>;
    bridge.beginLazyMaskBackup = maskBackup;
    bridge.restoreDrawableTilesChecked = checkedRestore;
    const fake = createFakeReadbackGl();
    const backupMask = fake.texture(6000, 4000, () => [0, 0, 0, 255]);
    const liveMask = fake.texture(6000, 4000, () => [255, 255, 255, 255]);
    let peakBuffers = 0;
    capture.mockImplementation((layerId, kind, beforeId, afterId, rects, options) => {
      expect([layerId, kind, afterId]).toEqual([layer.id, 'mask', layer.id]);
      const started = beginAsyncRawTextureTilePairCapture(fake.gl, beforeId === layer.id ? liveMask : backupMask, liveMask, 'resource-mask', rects, options);
      peakBuffers = Math.max(peakBuffers, fake.livePackBuffers());
      return started;
    });
    applySelectionEdit({
      target: { layer, kind: 'mask', width: 6000, height: 4000, offset: layer.offset },
      coverage: { rect: { x: 0, y: 0, w: 6000, h: 4000 }, bytes: null },
      label: 'Fill mask',
      color: [1, 1, 1, 1],
      erase: false,
      onApplied: vi.fn(),
    });
    flushPendingRasterCommit();

    expect(maskBackup).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(48);
    expect(fake.readPixelsCalls()).toBe(2 * 384);
    expect(peakBuffers).toBeLessThanOrEqual(24);
    expect(fake.livePackBuffers()).toBe(0);
    expect(commit).toHaveBeenCalledTimes(1);
    const [, redo, undo, ids, memoryBytes, options] = commit.mock.calls[0]!;
    expect(ids).toBeUndefined();
    expect(memoryBytes).toBeLessThan(fullLayerHistoryBytes(6000, 4000) / 100);
    expect(options?.spillController).toBeDefined();
    expect(dispose).toHaveBeenCalledTimes(1);
    undo();
    redo();
    const [[, , undoDesired], [, , redoDesired]] = checkedRestore.mock.calls as Array<[string, string, Array<{ data: Uint8Array }>]>;
    expect(undoDesired).toHaveLength(384);
    expect(undoDesired.every((entry) => Buffer.compare(entry.data, grayTile(entry.data.length, 0)) === 0)).toBe(true);
    expect(redoDesired!.every((entry) => Buffer.compare(entry.data, grayTile(entry.data.length, 255)) === 0)).toBe(true);
  });

  it('stops submitting mask tile reads and cancels every open read when the document changes', () => {
    vi.useFakeTimers();
    const { capture, commit, dispose } = setup();
    const layer = activeLayerOf(useEditorStore.getState().document!)!;
    (useEditorStore.getState().resourceBridge as unknown as Record<string, unknown>).beginLazyMaskBackup = vi.fn();
    const cancels: Array<ReturnType<typeof vi.fn>> = [];
    const finishes: Array<ReturnType<typeof vi.fn>> = [];
    capture.mockImplementation((_id, _kind, _before, _after, rects) => {
      const cancel = vi.fn();
      const finishSync = vi.fn(() => ({
        before: rects.map((rect) => ({ ...rect, glY: 0, storage: 'rgba8' as const, role: 'resource-mask' as const, data: new Uint8Array(rect.width * rect.height * 4) })),
        after: rects.map((rect) => ({ ...rect, glY: 0, storage: 'rgba8' as const, role: 'resource-mask' as const, data: new Uint8Array(rect.width * rect.height * 4).fill(255) })),
      }));
      cancels.push(cancel);
      finishes.push(finishSync);
      return { pollReady: () => true, finishSync, cancel };
    });
    applySelectionEdit({
      target: { layer, kind: 'mask', width: 6000, height: 4000, offset: layer.offset },
      coverage: { rect: { x: 0, y: 0, w: 6000, h: 4000 }, bytes: null },
      label: 'Fill mask',
      color: [0, 0, 0, 1],
      erase: false,
      onApplied: vi.fn(),
    });
    vi.advanceTimersByTime(4 * 3);
    const submitted = capture.mock.calls.length;
    expect(submitted).toBeGreaterThan(0);
    expect(submitted).toBeLessThan(48);
    useEditorStore.setState({ document: createBlankDocument(16, 16) });
    vi.advanceTimersByTime(4 * 100);
    expect(capture).toHaveBeenCalledTimes(submitted);
    const open = cancels.filter((_cancel, index) => finishes[index]!.mock.calls.length === 0);
    expect(open.length).toBeGreaterThan(0);
    for (const cancel of open) expect(cancel).toHaveBeenCalled();
    expect(commit).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(hasPendingRasterCommit()).toBe(false);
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

describe('Fill on a layer with locked transparent pixels', () => {
  it('leaves clear areas clear on the photo and in the step, also after Preserve transparency was on for a while', () => {
    const { bridge } = setup();
    let kept = 0;
    const keep = <T>(run: () => T): T => { kept += 1; return run(); };
    const draw = () => true;
    const blank = createBlankDocument(8, 8);
    useEditorStore.setState({
      document: { ...blank, layers: blank.layers.map((layer) => ({ ...layer, transparencyLocked: true })) },
      resourceBridge: {
        ...bridge, duplicateLayer: vi.fn(),
        ...paintWithinTransparencyLock({
          applyCoverage: draw, applyCoverageRegion: draw, applyDisplacementWarp: draw, applyGpuBrushDabs: draw, applyGpuCloneDabs: draw,
          applyGradient: draw, applyImage: draw, applyImageRegion: draw, applySelectionCoverage: draw,
        }, keep),
      } as LayerResourceBridge,
    });
    const fill = { blend: 'multiply', color: '#808080', opacity: 100, preserveTransparency: false } as const;
    // The dialog read this for the switch, and still hands it over with the switch off.
    const alpha = new Float32Array(64);
    const preview = openFillPreview(() => ({ code: 'shown', leaseToken: 'lease' }) as ReturnType<CanvasActions['previewTransientDocument']>)!;
    expect([preview.show(fill, alpha), kept]).toEqual([true, 1]);
    commitFill(fill, alpha, 'Fill with color', () => undefined);
    expect(kept).toBe(2);
  });
});
