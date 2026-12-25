// @vitest-environment jsdom
//
// Healing on the current layer beside a cut-out's transparent edge: the repair
// matches the visible subject, and fully transparent pixels keep their alpha and
// their stored colour byte for byte. A dab that only covers transparent pixels
// changes nothing and adds no History entry.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import { useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts } from './useCanvasInteraction';
import type { StraightPaintGesturePort } from './useStraightPaintGesture';

type Rect = { x: number; y: number; w: number; h: number };
const W = 200;
const H = 200;
const EDGE = 100;

function useHarness({ compositor }: { compositor: Compositor }): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const straight: StraightPaintGesturePort = {
    prepare: vi.fn(() => null), move: vi.fn(), publishing: vi.fn(), settle: vi.fn(), retire: vi.fn(() => false), leave: vi.fn(), shift: vi.fn(),
  };
  const ports: CanvasInteractionPorts = {
    state, containerRef: useRef(document.createElement('div')), compositorRef: useRef(compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool, activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
    showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection, previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: (source) => activeLayerOf(source),
    straightPaintGesture: straight,
  };
  return useCanvasInteraction(ports);
}

const labels = () => useEditorStore.getState().history.undoStack.map((command) => command.label);

/** Left of EDGE: a bright subject with a dark blemish at (96, 100). Right: transparent, hidden colour `hidden`. */
function cutoutLayer(hidden: readonly [number, number, number]): Uint8Array {
  const layer = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
    const i = (y * W + x) * 4;
    if (x >= EDGE) { layer.set([...hidden, 0], i); continue; }
    const blemish = Math.hypot(x - 96, y - 100) <= 2;
    layer.set(blemish ? [40, 40, 40, 255] : [220, 200, 180, 255], i);
  }
  return layer;
}

async function healAt(layer: Uint8Array, x: number, y: number, whileDown?: () => void) {
  const sub = (rect: Rect) => {
    const data = new Uint8Array(rect.w * rect.h * 4);
    for (let row = 0; row < rect.h; row += 1) data.set(layer.subarray(((rect.y + row) * W + rect.x) * 4, ((rect.y + row) * W + rect.x + rect.w) * 4), row * rect.w * 4);
    return { width: rect.w, height: rect.h, data };
  };
  const compositor = {
    readLayerRegionPixelsSrgb: vi.fn((_layer: unknown, rect: Rect) => sub(rect)),
    readCompositeRegionPixelsSrgb: vi.fn((_doc: unknown, rect: Rect) => sub(rect)),
    adoptCachedCompositeRevision: vi.fn(),
  } as unknown as Compositor;
  const applyImageRegion = vi.fn((_layerId: string, _kind: unknown, _srcId: unknown, _w: number, _h: number, rect: Rect, data: Uint8Array) => {
    for (let row = 0; row < rect.h; row += 1) layer.set(data.subarray(row * rect.w * 4, (row + 1) * rect.w * 4), ((rect.y + row) * W + rect.x) * 4);
    return true;
  });
  const bridge = {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
    applyImageRegion: applyImageRegion as unknown as NonNullable<LayerResourceBridge['applyImageRegion']>,
    captureDrawableTiles: vi.fn<NonNullable<LayerResourceBridge['captureDrawableTiles']>>((_layerId, _kind, _srcId, rects) => rects.map((r) => ({
      version: 1 as const, storage: 'rgba8' as const, role: 'resource-color' as const,
      x: r.x, y: r.y, glY: H - (r.y + r.height), width: r.width, height: r.height,
      data: sub({ x: r.x, y: r.y, w: r.width, h: r.height }).data,
    }))),
    restoreDrawableTilesChecked: vi.fn(),
  } satisfies LayerResourceBridge;
  useEditorStore.getState().setDocument(createBlankDocument(W, H, 'cutout-doc'));
  useEditorStore.getState().setResourceBridge(bridge);
  useEditorStore.getState().setActiveTool('heal');
  // Sampled mode, source on clean subject pixels: the dab itself is what is under test.
  useEditorStore.setState({
    viewport: { zoom: 1, panX: 0, panY: 0 },
    cloneSource: { documentId: useEditorStore.getState().document!.id, point: { x: 40, y: 100 } },
    toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 16, brushOpacity: 100, healAutomatic: false, healHardness: 80, cloneSampleMerged: false },
  });
  const { result, unmount } = renderHook(useHarness, { initialProps: { compositor } });
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, W, H);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  const evt = (type: 'pointerdown' | 'pointerup') => ({
    type, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, currentTarget: target, pointerId: 43, pointerType: 'mouse', pressure: 1, preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>);
  act(() => {
    result.current.onPointerDown(evt('pointerdown'));
  });
  act(() => whileDown?.());
  act(() => {
    result.current.endPointer(evt('pointerup'));
  });
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, 50)); });
  unmount();
  return { applyImageRegion };
}

describe('Healing beside a transparent edge on the current layer', () => {
  beforeEach(() => useEditorStore.getState().setDocument(null));

  it.each([
    ['black', [0, 0, 0]],
    ['saturated red', [255, 0, 0]],
  ] as const)('repairs the subject and leaves transparent pixels untouched (hidden colour %s)', async (_label, hidden) => {
    const layer = cutoutLayer(hidden);
    const before = Uint8Array.from(layer);
    const { applyImageRegion } = await healAt(layer, 96, 100);
    expect(applyImageRegion).toHaveBeenCalled();
    expect(labels()).toEqual(['Healing brush']);
    let changedTransparent = 0;
    let worstVisible = 0;
    for (let y = 85; y < 115; y += 1) for (let x = 80; x < EDGE; x += 1) {
      const i = (y * W + x) * 4;
      worstVisible = Math.max(worstVisible, Math.abs(layer[i]! - 220), Math.abs(layer[i + 1]! - 200), Math.abs(layer[i + 2]! - 180));
    }
    for (let i = 0; i < layer.length; i += 4) {
      if (before[i + 3] !== 0) continue;
      if (layer[i] !== before[i] || layer[i + 1] !== before[i + 1] || layer[i + 2] !== before[i + 2] || layer[i + 3] !== 0) changedTransparent += 1;
    }
    expect(changedTransparent).toBe(0);
    // No dark or coloured fringe along the edge.
    expect(worstVisible).toBeLessThanOrEqual(4);
  });

  it('keeps a stroke whose tool key is pressed before the release', async () => {
    const layer = cutoutLayer([0, 0, 0]);
    await healAt(layer, 96, 100, () => useEditorStore.getState().setActiveTool('brush'));
    expect(labels()).toEqual(['Healing brush']);
    expect(layer[(100 * W + 96) * 4]).toBeGreaterThan(200);
  });

  it('adds no History entry when the dab covers only transparent pixels', async () => {
    const layer = cutoutLayer([255, 0, 0]);
    const before = Uint8Array.from(layer);
    const { applyImageRegion } = await healAt(layer, 160, 100);
    expect(applyImageRegion).not.toHaveBeenCalled();
    expect(labels()).toEqual([]);
    expect(Array.from(layer)).toEqual(Array.from(before));
  });
});
