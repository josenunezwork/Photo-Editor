// @vitest-environment jsdom
//
// This is deliberately a real hook/store exercise.  Its bridge has no GL
// backing; it records the compositor boundary which the ordinary brush path
// must reach.  Quick Mask never reaches that boundary.

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { QUICK_MASK_LAYER_EDIT_REFUSAL } from '@/lib/shell/toolHints';
import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import { createSelectionFromMask } from '@/model/Selection';
import {
  type LayerResourceBridge,
  useEditorStore,
} from '@/state/editorStore';
import { refuseLayerEditDuringQuickMask } from '@/ui/canvas/CanvasView';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function resourceBridge() {
  return {
    createLayer: vi.fn(),
    duplicateLayer: vi.fn(),
    disposeLayer: vi.fn(),
    disposeBackup: vi.fn(),
    flipLayer: vi.fn(),
    rotateLayer: vi.fn(),
    clearLayer: vi.fn(),
    createMask: vi.fn(),
    deleteMask: vi.fn(),
    copyLayer: vi.fn(),
    restoreLayer: vi.fn(),
    replaceLayer: vi.fn(),
    copyMask: vi.fn(),
    restoreMask: vi.fn(),
    replaceMask: vi.fn(),
    uploadMask: vi.fn(),
    applyMask: vi.fn(),
    applyCoverage: vi.fn(),
    applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(),
    applySelectionCoverage: vi.fn<NonNullable<LayerResourceBridge['applySelectionCoverage']>>(() => true),
    applyImage: vi.fn(),
    applyDisplacementWarp: vi.fn(),
    resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(),
    invalidateEffectCaches: vi.fn(),
    captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null),
    getPerfStats: vi.fn(() => null),
    runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function pointer(type: 'pointercancel' | 'pointerdown' | 'pointerup', pointerId = 37): PointerEvent<HTMLElement> {
  const target = document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);

  // React's generic PointerEvent is not constructible. The hook consumes only
  // these DOM event fields; the cast preserves that boundary without an `any`.
  return {
    type,
    button: 0,
    clientX: 4,
    clientY: 4,
    currentTarget: target,
    pointerId,
    pointerType: 'mouse',
    pressure: 0.5,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

function useHarness(showToast: CanvasInteractionPorts['showToast'] = vi.fn()): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  // Subscribe so restoreDocumentSession's atomic publication rerenders all
  // routing ports together (document, active target, and Quick Mask flag).
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const compositorRef = useRef(null);
  const dirtyRef = useRef(false);
  const tabOperationBusyRef = useRef(false);
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef,
    dirtyRef,
    tabOperationBusyRef,
    document: editor.document,
    viewport: editor.viewport,
    activeTool: 'brush',
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: editor.showRulers,
    showGuides: editor.showGuides,
    snapToGuides: editor.snapToGuides,
    openImageInDocumentTab: async () => undefined,
    showToast,
    setCursor: editor.setCursor,
    beginInlineTextEdit: vi.fn(() => false),
    commitInlineTextEdit: vi.fn(),
    inlineTextEdit: null,
    showZoomReadout: vi.fn(),
    setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint,
    addGuide: editor.addGuide,
    moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide,
    applySelection: editor.applySelection,
    previewDocument: editor.previewDocument,
    commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(),
    commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor,
    setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor,
    activeRasterLayer: (source) => activeLayerOf(source),
  };
  return useCanvasInteraction(ports);
}

describe('Quick Mask document-session paint routing', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: null,
      viewport: { zoom: 1, panX: 0, panY: 0 },
      foregroundColor: '#ffffff',
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 2, brushOpacity: 100, brushFlow: 100 },
      showRulers: false,
      showGuides: false,
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('restores each tab\'s Quick Mask routing before its next brush gesture', () => {
    const bridge = resourceBridge();
    useEditorStore.setState({ resourceBridge: bridge });
    const { result, unmount } = renderHook(useHarness);

    act(() => {
      useEditorStore.getState().setDocument(createBlankDocument(12, 12, 'A'));
      expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
    });
    const tabA = useEditorStore.getState().captureDocumentSession();
    expect(tabA.quickMaskActive).toBe(true);

    act(() => useEditorStore.getState().setDocument(createBlankDocument(12, 12, 'B')));
    const tabB = useEditorStore.getState().captureDocumentSession();
    expect(tabB.quickMaskActive).toBe(false);

    // Exercise the actual A -> B restore boundary rather than relying on B
    // still being live after capture.
    act(() => useEditorStore.getState().restoreDocumentSession(tabA));
    act(() => useEditorStore.getState().restoreDocumentSession(tabB));

    // This is the ordinary B-layer start: its only observable product effect
    // before gesture completion is a resource backup plus paint application.
    act(() => result.current.onPointerDown(pointer('pointerdown')));
    expect(bridge.copyLayer).toHaveBeenCalledOnce();
    expect(bridge.applyCoverageRegion).toHaveBeenCalledOnce();
    expect(bridge.applyCoverageRegion.mock.calls[0]?.[0]).toBe(tabB.document?.activeLayerId);
    expect(bridge.applyCoverageRegion.mock.calls[0]?.[1]).toBe('layer');
    expect(bridge.applyCoverageRegion.mock.calls[0]?.[6].some((value) => value > 0)).toBe(true);
    expect(useEditorStore.getState().document?.selection).toBeNull();
    act(() => result.current.endPointer(pointer('pointercancel')));

    bridge.copyLayer.mockClear();
    bridge.applyCoverageRegion.mockClear();
    act(() => useEditorStore.getState().restoreDocumentSession(tabA));
    expect(useEditorStore.getState().document).toBe(tabA.document);

    // A now routes the same pointer sequence entirely through selection mask
    // composition. It must neither snapshot nor apply its raster layer.
    act(() => result.current.onPointerDown(pointer('pointerdown')));
    act(() => result.current.endPointer(pointer('pointerup')));
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.applyCoverageRegion).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document?.selection?.data.some((value) => value > 0)).toBe(true);
    expect(useEditorStore.getState().document?.selection?.data.some((value) => value < 1)).toBe(true);

    // The reverse restore is included so this test proves state belongs to the
    // session and does not merely exercise a one-way stale closure.
    act(() => useEditorStore.getState().restoreDocumentSession(tabB));
    expect(useEditorStore.getState().quickMaskActive).toBe(false);
    unmount();
  });

  it.each([
    { label: 'Delete', key: 'Delete' },
    { label: 'Backspace', key: 'Backspace' },
    { label: 'Alt+Backspace', key: 'Backspace', altKey: true },
    { label: 'Cmd+Backspace', key: 'Backspace', metaKey: true },
    { label: 'Ctrl+Backspace', key: 'Backspace', ctrlKey: true },
  ])('blocks $label from mutating layer pixels while Quick Mask is on, then restores normal editing on exit', ({ key, altKey, metaKey, ctrlKey }) => {
    const bridge = resourceBridge();
    const baseDoc = createBlankDocument(8, 8, 'qm-shortcuts');
    const selectionMask = new Float32Array(64);
    selectionMask[0] = 1;
    const withSelection = {
      ...baseDoc,
      selection: createSelectionFromMask(8, 8, selectionMask),
    };
    useEditorStore.setState({
      hubOpen: false,
      resourceBridge: bridge,
      document: withSelection,
      foregroundColor: '#ff0000',
      backgroundColor: '#0000ff',
    });
    const showToast = vi.fn();
    const { unmount } = renderHook(() => useHarness(showToast));

    act(() => {
      expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
    });
    const historyBefore = useEditorStore.getState().history;
    const blockedEvent = new KeyboardEvent('keydown', { key, altKey, metaKey, ctrlKey, bubbles: true, cancelable: true });

    act(() => { window.dispatchEvent(blockedEvent); });

    expect(blockedEvent.defaultPrevented).toBe(true);
    expect(showToast).toHaveBeenCalledExactlyOnceWith(QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(historyBefore);

    // Exiting Quick Mask restores normal Delete / Fill behavior.
    act(() => {
      expect(useEditorStore.getState().toggleQuickMask()).toBe('exited');
    });
    const allowedEvent = new KeyboardEvent('keydown', { key, altKey, metaKey, ctrlKey, bubbles: true, cancelable: true });
    act(() => { window.dispatchEvent(allowedEvent); });

    expect(bridge.applySelectionCoverage).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history).not.toBe(historyBefore);
    unmount();
  });

  it('blocks Alt+Backspace and Cmd+Backspace during Quick Mask even with no active selection', () => {
    const bridge = resourceBridge();
    useEditorStore.setState({
      hubOpen: false,
      resourceBridge: bridge,
      document: createBlankDocument(8, 8, 'qm-fill-no-sel'),
      foregroundColor: '#ff0000',
      backgroundColor: '#0000ff',
    });
    const showToast = vi.fn();
    const { unmount } = renderHook(() => useHarness(showToast));

    act(() => {
      expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
    });
    const historyBefore = useEditorStore.getState().history;

    const fgEvent = new KeyboardEvent('keydown', { key: 'Backspace', altKey: true, bubbles: true, cancelable: true });
    const bgEvent = new KeyboardEvent('keydown', { key: 'Backspace', metaKey: true, bubbles: true, cancelable: true });
    act(() => {
      window.dispatchEvent(fgEvent);
      window.dispatchEvent(bgEvent);
    });

    expect(fgEvent.defaultPrevented).toBe(true);
    expect(bgEvent.defaultPrevented).toBe(true);
    // Every refused press says why; a second press is not silent.
    expect(showToast).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenNthCalledWith(1, QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');
    expect(showToast).toHaveBeenNthCalledWith(2, QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(historyBefore);
    unmount();
  });

  it('refuses layer pixel commands during Quick Mask before they read or write the layer', () => {
    const showToast = vi.fn();
    expect(refuseLayerEditDuringQuickMask(false, showToast)).toBe(false);
    expect(showToast).not.toHaveBeenCalled();

    expect(refuseLayerEditDuringQuickMask(true, showToast)).toBe(true);
    expect(showToast).toHaveBeenCalledExactlyOnceWith(QUICK_MASK_LAYER_EDIT_REFUSAL, 'info');

    // Order pin, in addition to the behaviour above: each canvas action that
    // writes the active layer (Cut, Content-Aware/Smooth Fill, Remove Red-eye,
    // baked filters, Match Color to Layer Below) refuses before its first readback.
    const source = readFileSync(resolve(process.cwd(), 'src/ui/canvas/CanvasView.tsx'), 'utf8');
    const body = (start: string, end: string) => {
      const from = source.indexOf(start);
      const to = source.indexOf(end, from);
      expect(from).toBeGreaterThan(-1);
      expect(to).toBeGreaterThan(from);
      return source.slice(from, to);
    };
    const guardFirst = (text: string, laterMarkers: readonly string[]) => {
      const guard = text.indexOf('refuseLayerEditDuringQuickMask(');
      expect(guard).toBeGreaterThan(-1);
      for (const marker of laterMarkers) {
        const at = text.indexOf(marker);
        expect(at).toBeGreaterThan(guard);
      }
    };
    guardFirst(body('const cutPixelsToClipboard = useCallback(', 'const deferHeavyWork = useCallback('), ['flushPendingRasterCommit()', 'readLayerPixelsSrgbAsync', 'applySelectionEdit']);
    guardFirst(body('const runSelectionFill = useCallback(', 'const contentAwareFill = useCallback('), ['assertCanvasMutationActive(']);
    guardFirst(body('const redEyeRemoval = useCallback(', 'const runWholeLayerPixelOp = useCallback('), ['readLayerRegionPixelsSrgb']);
    guardFirst(body('const runWholeLayerPixelOp = useCallback(', 'const wholeLayerFilterActions'), ['assertCanvasMutationActive(']);
    guardFirst(body('const matchColorToBelow = useCallback(', 'const pasteImageFromClipboard = useCallback('), ['assertCanvasMutationActive(']);
  });

  it('consumes multi-point getCoalescedEvents samples during Quick Mask paint', () => {
    const bridge = resourceBridge();
    useEditorStore.setState({
      resourceBridge: bridge,
      document: createBlankDocument(100, 100, 'qm-coalesced'),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      foregroundColor: '#ffffff',
      toolOptions: {
        ...useEditorStore.getState().toolOptions,
        brushSize: 6,
        brushHardness: 100,
        brushOpacity: 100,
        brushFlow: 100,
        brushSpacing: 25,
        brushSmoothing: 0,
      },
    });
    const { result, unmount } = renderHook(() => useHarness());

    act(() => {
      expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
    });

    const target = document.createElement('div');
    target.getBoundingClientRect = () => new DOMRect(0, 0, 100, 100);
    target.setPointerCapture = vi.fn();
    target.releasePointerCapture = vi.fn();
    target.hasPointerCapture = vi.fn(() => true);

    const down = {
      type: 'pointerdown',
      button: 0,
      buttons: 1,
      clientX: 10,
      clientY: 10,
      currentTarget: target,
      pointerId: 88,
      pointerType: 'pen',
      pressure: 1,
      preventDefault: vi.fn(),
    } as unknown as PointerEvent<HTMLElement>;

    // Move directly from (10, 10) to (10, 80) on the outer event, with an intermediate
    // coalesced dogleg point out at (80, 45) that only appears if coalesced events are drained.
    const move = {
      type: 'pointermove',
      button: 0,
      buttons: 1,
      clientX: 10,
      clientY: 80,
      currentTarget: target,
      pointerId: 88,
      pointerType: 'pen',
      pressure: 1,
      preventDefault: vi.fn(),
      nativeEvent: {
        getCoalescedEvents: () => [
          { clientX: 80, clientY: 45, pressure: 1 },
          { clientX: 10, clientY: 80, pressure: 1 },
        ],
      },
    } as unknown as PointerEvent<HTMLElement>;

    const up = {
      type: 'pointerup',
      button: 0,
      buttons: 0,
      clientX: 10,
      clientY: 80,
      currentTarget: target,
      pointerId: 88,
      pointerType: 'pen',
      pressure: 1,
      preventDefault: vi.fn(),
    } as unknown as PointerEvent<HTMLElement>;

    act(() => {
      result.current.onPointerDown(down);
      result.current.onPointerMove(move);
      result.current.endPointer(up);
    });

    const selection = useEditorStore.getState().document?.selection;
    expect(selection).not.toBeNull();
    // Intermediate coalesced vertex (80, 45) must have coverage > 0.
    expect(selection!.data[45 * 100 + 80]).toBeGreaterThan(0);
    expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Quick mask paint');
    unmount();
  });
});
