// @vitest-environment jsdom
//
// Exercise the public pointer path with a bridge recorder. The assertions use
// upload rectangles at the compositor boundary: a later move may only upload
// its new footprint, while a changed paint style must replay the full gesture.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function bridgeRecorder() {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function event(type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel', x: number, y: number): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 96, 96);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);
  return { type, button: 0, buttons: 1, clientX: x, clientY: y, currentTarget: target, pointerId: 19, pointerType: 'mouse', pressure: 0.5, preventDefault: vi.fn() } as unknown as PointerEvent<HTMLElement>;
}

function useHarness(schedulePaintFrameFlush?: (flush: () => void) => void, compositor: Compositor | null = null): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(compositor), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool, activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor, showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor, beginInlineTextEdit: vi.fn(() => false), commitInlineTextEdit: vi.fn(), inlineTextEdit: null,
    showZoomReadout: vi.fn(), setViewport: editor.setViewport, zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide, deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection, previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange, executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor, recordPickedColor: editor.recordPickedColor, activeRasterLayer: (source) => activeLayerOf(source),
    schedulePaintFrameFlush,
  };
  return useCanvasInteraction(ports);
}

describe('brush changed-since-flush uploads', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ activeTool: 'brush', resourceBridge: null, viewport: { zoom: 1, panX: 0, panY: 0 }, foregroundColor: '#ffffff', toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 6, brushFlow: 100, brushOpacity: 100, brushSpacing: 100, brushSmoothing: 0, symmetryMode: 'both' } });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('uploads only the latest symmetry footprint until a style change requires full accumulated coverage', () => {
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge, document: createBlankDocument(96, 96, 'flush') });
    const { result, unmount } = renderHook(useHarness);

    act(() => result.current.onPointerDown(event('pointerdown', 12, 12)));
    const initial = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    expect(initial).toEqual(expect.objectContaining({ x: expect.any(Number), y: expect.any(Number), w: expect.any(Number), h: expect.any(Number) }));

    act(() => result.current.onPointerMove(event('pointermove', 36, 12)));
    const incremental = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    expect(incremental!.x).toBeGreaterThan(initial!.x);
    expect(incremental!.w).toBeLessThan(initial!.w + 48);

    act(() => useEditorStore.getState().setForegroundColor('#ff0000'));
    act(() => result.current.onPointerMove(event('pointermove', 60, 12)));
    const restyled = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    // The full replay must include the first mirrored dabs, not merely the last move.
    expect(restyled!.x).toBe(initial!.x);
    expect(restyled!.y).toBe(initial!.y);
    expect(restyled!.w).toBeGreaterThan(incremental!.w);

    act(() => useEditorStore.setState({ channelTarget: { alpha: false, blue: false, green: true, red: false } }));
    act(() => result.current.onPointerMove(event('pointermove', 60, 12)));
    const channelReplay = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    // A channel target is published to the compositor on rAF. The following
    // no-dab event must retain the conservative full replay, not clear it.
    expect(channelReplay).toEqual(restyled);
    const callsAfterChannelChange = bridge.applyCoverageRegion.mock.calls.length;
    act(() => result.current.onPointerMove(event('pointermove', 60, 12)));
    expect(bridge.applyCoverageRegion).toHaveBeenCalledTimes(callsAfterChannelChange + 1);
    expect(bridge.applyCoverageRegion.mock.calls.at(-1)?.[5]).toEqual(restyled);

    act(() => result.current.endPointer(event('pointercancel', 60, 12)));
    unmount();
  });

  it('skips a no-dab move when only a symmetry sibling has logical coverage', () => {
    const bridge = bridgeRecorder();
    const document = createBlankDocument(96, 96, 'symmetry-selection');
    const selection = new Float32Array(96 * 96);
    for (let y = 70; y < 96; y += 1) {
      for (let x = 70; x < 96; x += 1) selection[y * 96 + x] = 1;
    }
    useEditorStore.setState({ resourceBridge: bridge, document: { ...document, selection: createSelectionFromMask(96, 96, selection) } });
    const { result, unmount } = renderHook(useHarness);

    act(() => result.current.onPointerDown(event('pointerdown', 12, 12)));
    expect(bridge.applyCoverageRegion).toHaveBeenCalledOnce();
    // The primary is selection-clipped; its bottom-right symmetry sibling is
    // the only painted stroke. Repeating the same point makes no new dab.
    act(() => result.current.onPointerMove(event('pointermove', 12, 12)));
    expect(bridge.applyCoverageRegion).toHaveBeenCalledOnce();
    expect(bridge.applyCoverage).not.toHaveBeenCalled();

    act(() => result.current.endPointer(event('pointercancel', 12, 12)));
    unmount();
  });

  it('retains full replay when channels change and return before pointerdown', () => {
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge, document: createBlankDocument(96, 96, 'channels-before-down') });
    const { result, unmount } = renderHook(useHarness);
    act(() => {
      useEditorStore.getState().selectChannelRow('red');
      useEditorStore.getState().resetChannels();
    });
    act(() => result.current.onPointerDown(event('pointerdown', 12, 12)));
    const initial = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    act(() => result.current.onPointerMove(event('pointermove', 36, 12)));
    expect(bridge.applyCoverageRegion.mock.calls.at(-1)?.[5]).toEqual(initial);
    act(() => result.current.endPointer(event('pointercancel', 36, 12)));
    unmount();
  });

  it('starts with full replay when the canvas mounts with restricted channels', () => {
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge, document: createBlankDocument(96, 96, 'initial-channels') });
    useEditorStore.getState().selectChannelRow('red');
    const { result, unmount } = renderHook(useHarness);
    act(() => result.current.onPointerDown(event('pointerdown', 12, 12)));
    const initial = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    act(() => result.current.onPointerMove(event('pointermove', 36, 12)));
    expect(bridge.applyCoverageRegion.mock.calls.at(-1)?.[5]).toEqual(initial);
    act(() => result.current.endPointer(event('pointercancel', 36, 12)));
    unmount();
  });

  it.each(['document', 'bridge'] as const)('replays earlier coverage when the %s identity changes', (identity) => {
    const bridge = bridgeRecorder();
    const document = createBlankDocument(96, 96, 'identity');
    useEditorStore.setState({ resourceBridge: bridge, document });
    const { result, unmount } = renderHook(useHarness);
    act(() => result.current.onPointerDown(event('pointerdown', 12, 12)));
    const initial = bridge.applyCoverageRegion.mock.calls.at(-1)?.[5];
    act(() => result.current.onPointerMove(event('pointermove', 36, 12)));
    expect(bridge.applyCoverageRegion.mock.calls.at(-1)?.[5].x).toBeGreaterThan(initial!.x);
    const nextBridge = identity === 'bridge' ? bridgeRecorder() : bridge;
    act(() => useEditorStore.setState(identity === 'bridge'
      ? { resourceBridge: nextBridge }
      : { document: { ...document, revision: document.revision + 1 } }));
    act(() => result.current.onPointerMove(event('pointermove', 60, 12)));
    expect(nextBridge.applyCoverageRegion.mock.calls.at(-1)?.[5]).toEqual(initial);
    act(() => result.current.endPointer(event('pointercancel', 60, 12)));
    unmount();
  });

  it('keeps a stroke under a selection on the GPU dab path and hands the flush its selection', () => {
    const applyGpuBrushDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    const bridge = { ...bridgeRecorder(), applyGpuBrushDabs };
    const selection = createSelectionFromMask(96, 96, new Float32Array(96 * 96).fill(1));
    useEditorStore.setState({
      resourceBridge: bridge,
      document: { ...createBlankDocument(96, 96, 'gpu-selection'), selection },
      toolOptions: { ...useEditorStore.getState().toolOptions, symmetryMode: 'off', brushSize: 6, brushSpacing: 100, brushSmoothing: 0 },
    });
    const { result, unmount } = renderHook(useHarness);

    act(() => result.current.onPointerDown(event('pointerdown', 10, 20)));
    expect(applyGpuBrushDabs).toHaveBeenCalledTimes(1);
    expect(applyGpuBrushDabs.mock.calls[0]?.[7]).toHaveLength(1);
    expect(applyGpuBrushDabs.mock.calls[0]?.[14]).toEqual({ selection, shiftX: 0, shiftY: 0 });
    // No per-pixel CPU coverage was stamped or uploaded.
    expect(bridge.applyCoverageRegion).not.toHaveBeenCalled();

    act(() => result.current.endPointer(event('pointercancel', 10, 20)));
    unmount();
  });

  it('batches coalesced pointer moves into one per-frame GPU dab flush', () => {
    const applyGpuBrushDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    const bridge = { ...bridgeRecorder(), applyGpuBrushDabs };
    useEditorStore.setState({
      resourceBridge: bridge,
      document: createBlankDocument(96, 96, 'gpu-batch'),
      toolOptions: { ...useEditorStore.getState().toolOptions, symmetryMode: 'off', brushSize: 6, brushSpacing: 100, brushSmoothing: 0 },
    });
    let pendingFlush: (() => void) | null = null;
    const schedulePaintFrameFlush = vi.fn((flush: () => void) => { pendingFlush = flush; });
    const { result, unmount } = renderHook(() => useHarness(schedulePaintFrameFlush));

    // Pointer-down flushes the opening dab immediately.
    act(() => result.current.onPointerDown(event('pointerdown', 10, 20)));
    expect(applyGpuBrushDabs).toHaveBeenCalledTimes(1);
    expect(applyGpuBrushDabs.mock.calls[0]?.[7]).toHaveLength(1);
    expect(applyGpuBrushDabs.mock.calls[0]?.[8]).toBe(true);

    // Two intra-frame pointermoves, the first carrying 3 coalesced samples, schedule a single rAF flush.
    const coalescedMove = {
      ...event('pointermove', 28, 20),
      nativeEvent: {
        getCoalescedEvents: () => [
          { clientX: 16, clientY: 20, pointerType: 'mouse', pressure: 0.5 },
          { clientX: 22, clientY: 20, pointerType: 'mouse', pressure: 0.5 },
          { clientX: 28, clientY: 20, pointerType: 'mouse', pressure: 0.5 },
        ],
      },
    } as unknown as PointerEvent<HTMLElement>;
    act(() => {
      result.current.onPointerMove(coalescedMove);
      result.current.onPointerMove(event('pointermove', 34, 20));
    });
    expect(applyGpuBrushDabs).toHaveBeenCalledTimes(1);
    expect(schedulePaintFrameFlush).toHaveBeenCalledTimes(1);

    act(() => pendingFlush?.());
    expect(applyGpuBrushDabs).toHaveBeenCalledTimes(2);
    expect(applyGpuBrushDabs.mock.calls[1]?.[7].length).toBeGreaterThanOrEqual(4);
    expect(applyGpuBrushDabs.mock.calls[1]?.[8]).toBe(false);
    expect(bridge.applyCoverageRegion).not.toHaveBeenCalled();

    act(() => result.current.endPointer(event('pointercancel', 34, 20)));
    unmount();
  });

  it('drops queued dabs and rolls back on the next move if the stroke layer is hidden', () => {
    const applyGpuBrushDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    const bridge = { ...bridgeRecorder(), applyGpuBrushDabs };
    const document = createBlankDocument(96, 96, 'hidden-queued-dabs');
    useEditorStore.setState({ resourceBridge: bridge, document });
    const schedulePaintFrameFlush = vi.fn<(flush: () => void) => void>();
    const { result, unmount } = renderHook(() => useHarness(schedulePaintFrameFlush));

    act(() => result.current.onPointerDown(event('pointerdown', 12, 12)));
    act(() => result.current.onPointerMove(event('pointermove', 36, 12)));
    expect(applyGpuBrushDabs).toHaveBeenCalledOnce();
    expect(schedulePaintFrameFlush).toHaveBeenCalledOnce();
    act(() => useEditorStore.getState().setLayerVisibility(document.activeLayerId!, false));
    const { history } = useEditorStore.getState();

    act(() => schedulePaintFrameFlush.mock.calls[0]![0]());
    act(() => result.current.onPointerMove(event('pointermove', 60, 12)));
    expect(applyGpuBrushDabs).toHaveBeenCalledOnce();
    expect(bridge.restoreLayer).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/^paint-backup/), document.activeLayerId);
    act(() => result.current.endPointer(event('pointerup', 60, 12)));
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
  });

  it('flushes a pending async PBO stroke commit synchronously on immediate Undo and tab session capture', () => {
    vi.useFakeTimers();
    try {
      const finishCalls: number[] = [];
      const cancelCalls: number[] = [];
      const restoreDrawableTilesChecked = vi.fn<NonNullable<LayerResourceBridge['restoreDrawableTilesChecked']>>();
      const beginCaptureDrawableTilePairAsync = vi.fn<NonNullable<LayerResourceBridge['beginCaptureDrawableTilePairAsync']>>(
        (_layerId, _kind, _beforeId, _afterId, rects) => ({
          pollReady: () => false,
          finishSync: () => {
            finishCalls.push(rects.length);
            return {
              before: rects.map((r) => ({
                version: 1 as const,
                storage: 'rgba16f-half' as const,
                role: 'resource-color' as const,
                x: r.x,
                y: r.y,
                glY: 2000 - (r.y + r.height),
                width: r.width,
                height: r.height,
                data: new Uint16Array(r.width * r.height * 4).fill(1),
              })),
              after: rects.map((r) => ({
                version: 1 as const,
                storage: 'rgba16f-half' as const,
                role: 'resource-color' as const,
                x: r.x,
                y: r.y,
                glY: 2000 - (r.y + r.height),
                width: r.width,
                height: r.height,
                data: new Uint16Array(r.width * r.height * 4).fill(2),
              })),
            };
          },
          cancel: () => { cancelCalls.push(1); },
        }),
      );
      const bridge: LayerResourceBridge = {
        ...bridgeRecorder(),
        applyGpuBrushDabs: vi.fn(() => true),
        beginLazyLayerBackup: vi.fn(() => true),
        beginCaptureDrawableTilePairAsync,
        restoreDrawableTilesChecked,
      };
      const firstPhoto = createBlankDocument(2500, 2000, 'photo-1');
      const secondPhoto = createBlankDocument(2500, 2000, 'photo-2');
      useEditorStore.setState({
        resourceBridge: bridge,
        document: firstPhoto,
        toolOptions: { ...useEditorStore.getState().toolOptions, symmetryMode: 'off', brushSize: 20, brushSpacing: 25, brushSmoothing: 0 },
      });
      const { result, unmount } = renderHook(useHarness);

      // Stroke 1: immediate Undo before the 2 ms PBO poll timer fires must settle and undo the stroke.
      act(() => {
        result.current.onPointerDown(event('pointerdown', 40, 40));
        result.current.endPointer(event('pointerup', 40, 40));
      });
      expect(beginCaptureDrawableTilePairAsync).toHaveBeenCalledTimes(1);
      expect(finishCalls).toHaveLength(0);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

      act(() => useEditorStore.getState().undo());
      expect(finishCalls).toHaveLength(1);
      expect(restoreDrawableTilesChecked).toHaveBeenCalledTimes(1);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(useEditorStore.getState().history.redoStack).toHaveLength(1);

      // Stroke 2: immediate tab switch (`captureDocumentSession` + `setDocument`) just after pointer-up
      // must keep Stroke 2 on `photo-1`'s session History and leave `photo-2` clean.
      act(() => {
        result.current.onPointerDown(event('pointerdown', 60, 60));
        result.current.endPointer(event('pointerup', 60, 60));
      });
      expect(beginCaptureDrawableTilePairAsync).toHaveBeenCalledTimes(2);
      expect(finishCalls).toHaveLength(1);

      let capturedFirstSession!: ReturnType<ReturnType<typeof useEditorStore.getState>['captureDocumentSession']>;
      act(() => {
        capturedFirstSession = useEditorStore.getState().captureDocumentSession();
        useEditorStore.getState().setDocument(secondPhoto);
      });
      expect(finishCalls).toHaveLength(2);
      expect(capturedFirstSession.history.undoStack).toHaveLength(1);
      expect(useEditorStore.getState().document?.id).toBe(secondPhoto.id);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

      act(() => { vi.advanceTimersByTime(20); });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      expect(cancelCalls).toHaveLength(0);

      unmount();
    } finally {
      vi.useRealTimers();
    }
  });

  it('erases a layer mask toward 0 regardless of foreground color and settles grid tiles without CPU rasterization', () => {
    const applyGpuBrushDabs = vi.fn<NonNullable<LayerResourceBridge['applyGpuBrushDabs']>>(() => true);
    const captureDrawableTiles = vi.fn<NonNullable<LayerResourceBridge['captureDrawableTiles']>>((_layerId, _kind, sourceId, rects) =>
      rects.map((r) => ({
        version: 1 as const,
        storage: 'rgba8' as const,
        role: 'resource-mask' as const,
        x: r.x,
        y: r.y,
        glY: 512 - (r.y + r.height),
        width: r.width,
        height: r.height,
        data: new Uint8Array(r.width * r.height * 4).fill(sourceId === baseLayer.id ? 64 : 255),
      })),
    );
    const bridge: LayerResourceBridge = {
      ...bridgeRecorder(),
      applyGpuBrushDabs,
      captureDrawableTiles,
      restoreDrawableTilesChecked: vi.fn(),
    };
    const rawDoc = createBlankDocument(512, 512, 'mask-erase');
    const baseLayer = { ...rawDoc.layers[0]!, hasMask: true, maskEnabled: true };
    const maskedDoc = { ...rawDoc, layers: [baseLayer] };
    useEditorStore.setState({
      activeTool: 'eraser',
      foregroundColor: '#ffffff',
      resourceBridge: bridge,
      document: maskedDoc,
      activeEditTarget: { kind: 'mask', layerId: baseLayer.id },
      toolOptions: { ...useEditorStore.getState().toolOptions, symmetryMode: 'off', brushSize: 20, brushSpacing: 25, brushSmoothing: 0 },
    });
    const { result, unmount } = renderHook(useHarness);

    act(() => {
      result.current.onPointerDown(event('pointerdown', 48, 48));
      result.current.endPointer(event('pointerup', 48, 48));
    });

    expect(applyGpuBrushDabs).toHaveBeenCalledTimes(1);
    expect(applyGpuBrushDabs.mock.calls[0]?.[1]).toBe('mask');
    expect(applyGpuBrushDabs.mock.calls[0]?.[9]).toEqual([0, 0, 0, 1]);
    expect(captureDrawableTiles).toHaveBeenCalledTimes(2);
    expect(captureDrawableTiles.mock.calls[0]?.[3]).toEqual([{ x: 0, y: 0, width: 256, height: 256 }]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    unmount();
  });
});

it.each([false, true])('full-layer smudge records history only when native pixels change (changed: %s)', (changed) => {
  const bridge = bridgeRecorder();
  const source = createBlankDocument(96, 96, 'Smudge');
  // A horizontal ramp, so the drag really moves colour (smudging flat colour writes nothing).
  const pixels = new Uint8Array(96 * 96 * 4);
  for (let i = 0; i < pixels.length; i += 4) pixels.fill((i / 4) % 96 * 2, i, i + 3).fill(255, i + 3, i + 4);
  const captureDrawableTiles = vi.fn((_layerId: string, _kind: string, id: string, rects: readonly { x: number; y: number; width: number; height: number }[]): RawTextureTileSnapshot[] => rects.map(rect => ({
    ...rect, glY: 96 - rect.y - rect.height, role: 'resource-color', storage: 'rgba16f-float32',
    data: new Float32Array(rect.width * rect.height * 4).fill(changed && id === source.layers[0]!.id ? 0.3 : 0.25),
  })));
  useEditorStore.getState().setDocument(source);
  useEditorStore.setState({ activeTool: 'smudge', resourceBridge: { ...bridge, captureDrawableTiles },
    viewport: { zoom: 1, panX: 0, panY: 0 }, toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 20, brushSmoothing: 0, smudgeRate: 50 } });
  const compositor = { readLayerPixelsSrgb: () => ({ width: 96, height: 96, data: pixels }), isContextLost: () => false } as unknown as Compositor;
  const before = useEditorStore.getState();
  const { result, unmount } = renderHook(() => useHarness(undefined, compositor));
  act(() => result.current.onPointerDown(event('pointerdown', 30, 30)));
  act(() => result.current.onPointerMove(event('pointermove', 45, 30)));
  act(() => result.current.endPointer(event('pointerup', 45, 30)));
  expect(bridge.applyImage).toHaveBeenCalled();
  const after = useEditorStore.getState();
  expect(after.history.undoStack.length).toBe(before.history.undoStack.length + (changed ? 1 : 0));
  if (changed) {
    expect(after.history.undoStack.at(-1)?.label).toBe('Smudge stroke');
    act(() => after.undo());
    expect(bridge.restoreLayer).toHaveBeenCalledWith(expect.stringContaining('smudge-backup'), source.layers[0]!.id);
  } else {
    expect(after.document).toBe(before.document);
    expect(after.dirty).toBe(before.dirty);
    expect(bridge.disposeBackup).toHaveBeenCalledWith(expect.stringContaining('smudge-backup'));
    expect(bridge.copyLayer).toHaveBeenCalledTimes(1);
  }
  unmount();
  useEditorStore.getState().setResourceBridge(null);
});
