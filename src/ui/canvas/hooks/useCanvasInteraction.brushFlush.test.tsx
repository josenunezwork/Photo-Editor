// @vitest-environment jsdom
//
// Exercise the public pointer path with a bridge recorder. The assertions use
// upload rectangles at the compositor boundary: a later move may only upload
// its new footprint, while a changed paint style must replay the full gesture.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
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
});
