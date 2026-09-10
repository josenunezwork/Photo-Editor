// @vitest-environment jsdom
//
// This is deliberately a real hook/store exercise.  Its bridge has no GL
// backing; it records the compositor boundary which the ordinary brush path
// must reach.  Quick Mask never reaches that boundary.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { activeLayerOf } from '@/model/Layer';
import { createBlankDocument } from '@/model/Document';
import {
  type LayerResourceBridge,
  useEditorStore,
} from '@/state/editorStore';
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

function useHarness(): ReturnType<typeof useCanvasInteraction> {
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
    showToast: vi.fn(),
    setCursor: editor.setCursor,
    beginInlineTextEdit: vi.fn(() => false),
    commitInlineTextEdit: vi.fn(),
    inlineTextEdit: null,
    setInlineTextEdit: vi.fn(),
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
});
