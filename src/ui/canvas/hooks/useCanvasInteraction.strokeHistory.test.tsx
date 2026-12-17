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

import type { RawTextureTileSnapshot } from '@/engine/gl/rawTextureTileSnapshot';
import { activeLayerOf } from '@/model/Layer';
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

function useHarness({ activeTool, straight }: { activeTool: ToolId; straight: StraightPaintGesturePort }): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state, containerRef, compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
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
