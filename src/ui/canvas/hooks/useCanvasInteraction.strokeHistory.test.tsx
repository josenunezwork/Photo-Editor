// @vitest-environment jsdom
//
// Every press-to-release of a paint tool is one History step, whatever the
// photo size. On a large drawable the stroke's tiles are read back
// asynchronously after release, so a second press can arrive while the first
// stroke's save is still pending. That press settles the save (publishing a
// new document revision) before it starts painting; it must still paint and
// get its own History step, and Undo/Redo must walk the strokes one at a time.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import type { Compositor } from '@/engine/Compositor';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { activeLayerOf, createRasterLayer } from '@/model/Layer';
import { bumpRevision, createBlankDocument } from '@/model/Document';
import { hasPendingRasterCommit, type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import type { ToolId } from '@/model/toolRegistry';
import {
  documentOnlyAdvancedByStrokeSave,
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';
import type { StraightPaintGesturePort } from './useStraightPaintGesture';

function bridgeRecorder() {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function event(type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 96, 96);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return { type, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, currentTarget: target, pointerId: 31, pointerType: 'mouse', pressure: 0.5, preventDefault: vi.fn() } as unknown as PointerEvent<HTMLElement>;
}

function straightPaintGesture(): StraightPaintGesturePort {
  return {
    prepare: vi.fn(() => null), move: vi.fn(), publishing: vi.fn(), settle: vi.fn(),
    retire: vi.fn(() => false), leave: vi.fn(), shift: vi.fn(),
  };
}

function useHarness({ activeTool, straight, compositor = null }: { activeTool: ToolId; straight: StraightPaintGesturePort; compositor?: Compositor | null }): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool, activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
    showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection, previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: (source) => activeLayerOf(source),
    straightPaintGesture: straight,
  };
  return useCanvasInteraction(ports);
}

function tiles(rects: readonly { x: number; y: number; width: number; height: number }[], fill: number): RawTextureTileSnapshot[] {
  return rects.map((r) => ({
    version: 1 as const, storage: 'rgba16f-half' as const, role: 'resource-color' as const,
    x: r.x, y: r.y, glY: 2000 - (r.y + r.height), width: r.width, height: r.height,
    data: new Uint16Array(r.width * r.height * 4).fill(fill),
  }));
}

/**
 * A large-photo bridge whose tile readback is never ready on its own: each
 * stroke's save stays pending until something settles it. Stroke N's tiles
 * read back as before = 10N+1, after = 10N+2, so a replay names its stroke.
 */
function pendingSaveBridge() {
  let captures = 0;
  const order: string[] = [];
  const restored: { stroke: number; side: 'before' | 'after' }[] = [];
  const bridge: LayerResourceBridge = {
    ...bridgeRecorder(),
    applyGpuBrushDabs: vi.fn(() => true),
    beginLazyLayerBackup: vi.fn(() => true),
    beginCaptureDrawableTilePairAsync: vi.fn((_layerId, _kind, _beforeId, _afterId, rects) => {
      captures += 1;
      const stroke = captures;
      order.push(`capture ${stroke}`);
      return {
        pollReady: () => false,
        finishSync: () => {
          order.push(`save ${stroke}`);
          return { before: tiles(rects, stroke * 10 + 1), after: tiles(rects, stroke * 10 + 2) };
        },
        cancel: vi.fn(),
      };
    }),
    restoreDrawableTilesChecked: vi.fn((_layerId, _kind, desired) => {
      const value = (desired[0]?.data as Uint16Array | undefined)?.[0] ?? 0;
      restored.push({ stroke: Math.floor(value / 10), side: value % 10 === 1 ? 'before' : 'after' });
    }),
  };
  return { bridge, restored, order, captures: () => captures };
}

function drag(result: { current: ReturnType<typeof useCanvasInteraction> }, y: number) {
  const down = event('pointerdown', 20, y);
  act(() => {
    result.current.onPointerDown(down);
    for (let x = 24; x <= 60; x += 4) result.current.onPointerMove(event('pointermove', x, y));
    result.current.endPointer(event('pointerup', 60, y));
  });
  return down;
}

const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);

describe.each([
  ['brush', 'Brush stroke'],
  ['eraser', 'Erase stroke'],
  ['dodgeBurn', 'Dodge stroke'],
] as const)('%s strokes made while the previous save is pending', (activeTool, label) => {
  beforeEach(() => {
    vi.useFakeTimers();
    const photo = createBlankDocument(2500, 2000, 'large-photo');
    useEditorStore.getState().setDocument(photo);
    useEditorStore.getState().setActiveTool(activeTool);
    useEditorStore.setState({
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, symmetryMode: 'off', brushSize: 20, brushSpacing: 25, brushSmoothing: 0, dodgeBurnMode: 'dodge' },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  it('gives each press-to-release its own History step, and Undo/Redo walk them one at a time', () => {
    const { bridge, restored, order, captures } = pendingSaveBridge();
    useEditorStore.setState({ resourceBridge: bridge });
    const straight = straightPaintGesture();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool, straight } });

    drag(result, 30);
    expect(hasPendingRasterCommit()).toBe(true);
    expect(labels()).toEqual([]);

    // The next press arrives before stroke 1's tiles are read back.
    const secondPress = drag(result, 60);
    expect(secondPress.currentTarget.setPointerCapture).toHaveBeenCalled();
    expect(captures()).toBe(2);
    expect(labels()).toEqual([label]);
    expect(hasPendingRasterCommit()).toBe(true);
    // Stroke 1 is saved before stroke 2 starts, so stroke 2 is saved against it.
    expect(order).toEqual(['capture 1', 'save 1', 'capture 2']);

    // Undo while stroke 2's save is still pending removes stroke 2 only.
    act(() => useEditorStore.getState().undo());
    expect(labels()).toEqual([label]);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(restored).toEqual([{ stroke: 2, side: 'before' }]);

    act(() => useEditorStore.getState().undo());
    expect(labels()).toEqual([]);
    expect(restored.at(-1)).toEqual({ stroke: 1, side: 'before' });

    act(() => useEditorStore.getState().redo());
    act(() => useEditorStore.getState().redo());
    expect(labels()).toEqual([label, label]);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
    expect(restored.slice(-2)).toEqual([{ stroke: 1, side: 'after' }, { stroke: 2, side: 'after' }]);

    // Nothing left pending, and a late timer adds nothing.
    act(() => { vi.advanceTimersByTime(50); });
    expect(labels()).toEqual([label, label]);
    unmount();
  });

  it('still lists the stroke when the late read of its pixels fails, and Undo puts the kept copy back', () => {
    const { bridge } = pendingSaveBridge();
    const refused = vi.fn(() => { throw new TextureRefusedError('refused'); });
    const failing = { ...bridge, captureDrawableTiles: refused, restoreLayer: vi.fn(), disposeBackup: vi.fn(),
      beginCaptureDrawableTilePairAsync: vi.fn(() => ({ pollReady: () => true, finishSync: refused, cancel: vi.fn() })) };
    useEditorStore.setState({ resourceBridge: failing });
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool, straight: straightPaintGesture() } });

    drag(result, 30);
    act(() => { vi.advanceTimersByTime(50); });
    expect(labels()).toEqual([label]);
    expect(failing.disposeBackup).not.toHaveBeenCalled();

    act(() => useEditorStore.getState().undo());
    expect(failing.restoreLayer).toHaveBeenCalledTimes(1);
    unmount();
  });
});

describe('documentOnlyAdvancedByStrokeSave', () => {
  it('accepts only the same document one revision on, nothing else changed', () => {
    const planned = createBlankDocument(64, 64, 'planned');
    const saved = bumpRevision(planned);
    expect(documentOnlyAdvancedByStrokeSave(planned, planned)).toBe(true);
    expect(documentOnlyAdvancedByStrokeSave(planned, saved)).toBe(true);
    expect(documentOnlyAdvancedByStrokeSave(planned, bumpRevision(saved))).toBe(false);
    expect(documentOnlyAdvancedByStrokeSave(planned, { ...saved, layers: [...saved.layers] })).toBe(false);
    expect(documentOnlyAdvancedByStrokeSave(planned, { ...saved, activeLayerId: null })).toBe(false);
    expect(documentOnlyAdvancedByStrokeSave(planned, { ...saved, id: 'other' })).toBe(false);
    expect(documentOnlyAdvancedByStrokeSave(planned, null)).toBe(false);
    expect(documentOnlyAdvancedByStrokeSave(null, saved)).toBe(false);
  });
});

describe('Healing Brush Sample: Merged on a transparent retouch layer', () => {
  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    useEditorStore.getState().setDocument(null);
  });

  it('writes visible tone-matched pixels on a blank layer, reuses cached composite tiles, and undoes to transparent in one step', async () => {
    const W = 200;
    const H = 200;
    const base = createBlankDocument(W, H, 'retouch-doc');
    const retouchLayer = createRasterLayer({ name: 'Retouch', width: W, height: H });
    const doc = { ...base, layers: [...base.layers, retouchLayer], activeLayerId: retouchLayer.id };

    // Bottom photo layer: warm neutral backdrop (180, 160, 140) with a small dark blemish around (100, 100).
    const backdrop = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y += 1) {
      for (let x = 0; x < W; x += 1) {
        const i = (y * W + x) * 4;
        const isBlemish = Math.hypot(x - 100, y - 100) <= 3;
        backdrop[i] = isBlemish ? 30 : 180;
        backdrop[i + 1] = isBlemish ? 30 : 160;
        backdrop[i + 2] = isBlemish ? 30 : 140;
        backdrop[i + 3] = 255;
      }
    }
    // Top retouch layer starts completely transparent.
    const retouch = new Uint8Array(W * H * 4);

    const readSubRect = (buf: Uint8Array, rect: { x: number; y: number; w: number; h: number }) => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let row = 0; row < rect.h; row += 1) {
        const srcOff = ((rect.y + row) * W + rect.x) * 4;
        data.set(buf.subarray(srcOff, srcOff + rect.w * 4), row * rect.w * 4);
      }
      return { width: rect.w, height: rect.h, data };
    };
    const writeSubRect = (buf: Uint8Array, rect: { x: number; y: number; w: number; h: number }, data: Uint8Array) => {
      for (let row = 0; row < rect.h; row += 1) {
        const dstOff = ((rect.y + row) * W + rect.x) * 4;
        buf.set(data.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), dstOff);
      }
    };

    const readCompositeRegionPixelsSrgb = vi.fn((_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let row = 0; row < rect.h; row += 1) {
        for (let col = 0; col < rect.w; col += 1) {
          const si = ((rect.y + row) * W + (rect.x + col)) * 4;
          const di = (row * rect.w + col) * 4;
          const ra = retouch[si + 3]! / 255;
          data[di] = Math.round(retouch[si]! * ra + backdrop[si]! * (1 - ra));
          data[di + 1] = Math.round(retouch[si + 1]! * ra + backdrop[si + 1]! * (1 - ra));
          data[di + 2] = Math.round(retouch[si + 2]! * ra + backdrop[si + 2]! * (1 - ra));
          data[di + 3] = 255;
        }
      }
      return { width: rect.w, height: rect.h, data };
    });

    const compositor = {
      readLayerRegionPixelsSrgb: vi.fn((_layer: unknown, rect: { x: number; y: number; w: number; h: number }) => readSubRect(retouch, rect)),
      readCompositeRegionPixelsSrgb,
      adoptCachedCompositeRevision: vi.fn(),
    } as unknown as Compositor;

    const bridge: LayerResourceBridge = {
      ...bridgeRecorder(),
      applyImageRegion: vi.fn((_layerId, _kind, _srcId, _w, _h, rect, data) => {
        writeSubRect(retouch, rect, data);
        return true;
      }),
      captureDrawableTiles: vi.fn<NonNullable<LayerResourceBridge['captureDrawableTiles']>>((_layerId, _kind, _srcId, rects) => rects.map((r) => ({
        version: 1 as const,
        storage: 'rgba8' as const,
        role: 'resource-color' as const,
        x: r.x,
        y: r.y,
        glY: H - (r.y + r.height),
        width: r.width,
        height: r.height,
        data: readSubRect(retouch, { x: r.x, y: r.y, w: r.width, h: r.height }).data,
      }))),
      restoreDrawableTilesChecked: vi.fn((_layerId, _kind, desired) => {
        for (const tile of desired) {
          writeSubRect(retouch, { x: tile.x, y: tile.y, w: tile.width, h: tile.height }, tile.data as Uint8Array);
        }
      }),
    };

    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setActiveTool('heal');
    useEditorStore.setState({
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: {
        ...useEditorStore.getState().toolOptions,
        brushSize: 16,
        brushOpacity: 100,
        healAutomatic: true,
        healHardness: 80,
        cloneSampleMerged: true,
      },
    });

    const straight = straightPaintGesture();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'heal' as const, straight, compositor } });

    const target = document.createElement('div');
    target.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
    target.setPointerCapture = vi.fn();
    target.releasePointerCapture = vi.fn();
    target.hasPointerCapture = vi.fn(() => true);
    const makeEvt = (type: 'pointerdown' | 'pointermove' | 'pointerup', x: number, y: number) => ({
      type, button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: x, clientY: y, currentTarget: target, pointerId: 41, pointerType: 'mouse', pressure: 1, preventDefault: vi.fn(),
    } as unknown as PointerEvent<HTMLElement>);

    act(() => {
      result.current.onPointerDown(makeEvt('pointerdown', 100, 100));
      result.current.onPointerMove(makeEvt('pointermove', 105, 100));
      result.current.endPointer(makeEvt('pointerup', 105, 100));
    });
    // Wait for MessageChannel-posted follow-up dab(s) to drain and commit.
    await vi.waitFor(() => {
      expect(labels()).toEqual(['Healing brush']);
    });

    // Center pixel on the blank retouch layer must now be opaque and tone-matched to the photo backdrop (not black/alpha-0).
    const center = (100 * W + 100) * 4;
    expect(retouch[center + 3]).toBe(255);
    expect(Math.abs(retouch[center]! - 180)).toBeLessThanOrEqual(4);
    expect(Math.abs(retouch[center + 1]! - 160)).toBeLessThanOrEqual(4);
    expect(Math.abs(retouch[center + 2]! - 140)).toBeLessThanOrEqual(4);
    // Feathered rim pixels must have partial alpha (0 < alpha < 255) rather than snapping to 0.
    let partialAlphaCount = 0;
    for (let i = 3; i < retouch.length; i += 4) {
      if (retouch[i]! > 0 && retouch[i]! < 255) partialAlphaCount += 1;
    }
    expect(partialAlphaCount).toBeGreaterThan(0);

    // The second dab reads back only the composite tiles the first dab changed (never an estimate of them).
    expect(readCompositeRegionPixelsSrgb).toHaveBeenCalledTimes(2);
    const [, firstRect] = readCompositeRegionPixelsSrgb.mock.calls[0]!;
    const [, secondRect] = readCompositeRegionPixelsSrgb.mock.calls[1]!;
    expect(firstRect).toEqual({ x: 0, y: 0, w: 200, h: 200 });
    expect(secondRect).toEqual({ x: 0, y: 0, w: 128, h: 128 });

    // Exactly one History command for the whole stroke.
    expect(labels()).toEqual(['Healing brush']);

    // One Undo restores the retouch layer completely to transparent.
    act(() => useEditorStore.getState().undo());
    expect(labels()).toEqual([]);
    let maxAlphaAfterUndo = 0;
    for (let i = 3; i < retouch.length; i += 4) {
      if (retouch[i]! > maxAlphaAfterUndo) maxAlphaAfterUndo = retouch[i]!;
    }
    expect(maxAlphaAfterUndo).toBe(0);

    // Redo brings back the repaired retouch pixels.
    act(() => useEditorStore.getState().redo());
    expect(retouch[center + 3]).toBe(255);

    unmount();
  });

  it('keeps an opaque layer as its own membrane when the composite above it is brighter', async () => {
    const W = 200;
    const H = 200;
    const doc = createBlankDocument(W, H, 'opaque-doc');
    // The only layer: an opaque warm backdrop with a dark blemish at (100, 100).
    const layer = new Uint8Array(W * H * 4);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      const i = (y * W + x) * 4;
      const isBlemish = Math.hypot(x - 100, y - 100) <= 3;
      layer[i] = isBlemish ? 30 : 180;
      layer[i + 1] = isBlemish ? 30 : 160;
      layer[i + 2] = isBlemish ? 30 : 140;
      layer[i + 3] = 255;
    }
    const sub = (rect: { x: number; y: number; w: number; h: number }, lift: number) => {
      const data = new Uint8Array(rect.w * rect.h * 4);
      for (let row = 0; row < rect.h; row += 1) for (let col = 0; col < rect.w; col += 1) {
        const si = ((rect.y + row) * W + rect.x + col) * 4;
        const di = (row * rect.w + col) * 4;
        for (let c = 0; c < 3; c += 1) data[di + c] = Math.min(255, layer[si + c]! + lift);
        data[di + 3] = layer[si + 3]!;
      }
      return { width: rect.w, height: rect.h, data };
    };
    // The composite is 50 levels brighter, as an adjustment layer above would make it.
    const compositor = {
      readLayerRegionPixelsSrgb: vi.fn((_layer: unknown, rect: { x: number; y: number; w: number; h: number }) => sub(rect, 0)),
      readCompositeRegionPixelsSrgb: vi.fn((_doc: unknown, rect: { x: number; y: number; w: number; h: number }) => sub(rect, 50)),
      adoptCachedCompositeRevision: vi.fn(),
    } as unknown as Compositor;
    const bridge: LayerResourceBridge = {
      ...bridgeRecorder(),
      applyImageRegion: vi.fn((_layerId, _kind, _srcId, _w, _h, rect, data) => {
        for (let row = 0; row < rect.h; row += 1) layer.set(data.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * W + rect.x) * 4);
        return true;
      }),
      captureDrawableTiles: vi.fn<NonNullable<LayerResourceBridge['captureDrawableTiles']>>((_layerId, _kind, _srcId, rects) => rects.map((r) => ({
        version: 1 as const, storage: 'rgba8' as const, role: 'resource-color' as const,
        x: r.x, y: r.y, glY: H - (r.y + r.height), width: r.width, height: r.height,
        data: sub({ x: r.x, y: r.y, w: r.width, h: r.height }, 0).data,
      }))),
      restoreDrawableTilesChecked: vi.fn(),
    };
    useEditorStore.getState().setDocument(doc);
    useEditorStore.getState().setResourceBridge(bridge);
    useEditorStore.getState().setActiveTool('heal');
    useEditorStore.setState({
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 16, brushOpacity: 100, healAutomatic: true, healHardness: 80, cloneSampleMerged: true },
    });
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'heal' as const, straight: straightPaintGesture(), compositor } });
    const target = document.createElement('div');
    target.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
    target.setPointerCapture = vi.fn();
    target.releasePointerCapture = vi.fn();
    target.hasPointerCapture = vi.fn(() => true);
    const makeEvt = (type: 'pointerdown' | 'pointerup', x: number, y: number) => ({
      type, button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: x, clientY: y, currentTarget: target, pointerId: 42, pointerType: 'mouse', pressure: 1, preventDefault: vi.fn(),
    } as unknown as PointerEvent<HTMLElement>);
    act(() => {
      result.current.onPointerDown(makeEvt('pointerdown', 100, 100));
      result.current.endPointer(makeEvt('pointerup', 100, 100));
    });
    await vi.waitFor(() => expect(labels()).toEqual(['Healing brush']));

    // The repair matches the layer's own tone; a composite membrane would bake the lift into the layer.
    const center = (100 * W + 100) * 4;
    expect(Math.abs(layer[center]! - 180)).toBeLessThanOrEqual(4);
    expect(Math.abs(layer[center + 1]! - 160)).toBeLessThanOrEqual(4);
    expect(Math.abs(layer[center + 2]! - 140)).toBeLessThanOrEqual(4);
    expect(layer[center + 3]).toBe(255);
    unmount();
  });
});
