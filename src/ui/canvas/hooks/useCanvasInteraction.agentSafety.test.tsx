// @vitest-environment jsdom

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { activeLayerOf } from '@/model/Layer';
import type { Compositor } from '@/engine/Compositor';
import { createBlankDocument } from '@/model/Document';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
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

function pointer(type: 'pointercancel' | 'pointerdown' | 'pointerup' | 'pointermove', pointerId = 37, x = 4, y = 4, altKey = false): PointerEvent<HTMLElement> {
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
    clientX: x,
    clientY: y,
    altKey,
    currentTarget: target,
    pointerId,
    pointerType: 'mouse',
    pressure: 0.5,
    preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

function useHarness(props: { tool?: 'brush' | 'clone' | 'move'; compositor?: Compositor; showToast?: CanvasInteractionPorts['showToast']; guides?: boolean } = {}): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  // Subscribe so restoreDocumentSession's atomic publication rerenders all
  // routing ports together (document, active target, and Quick Mask flag).
  const editor = useEditorStore();
  const containerRef = useRef(document.createElement('div'));
  const compositorRef = useRef<Compositor | null>(props.compositor ?? null);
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
    activeTool: props.tool ?? 'brush',
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: editor.showRulers,
    showGuides: props.guides ?? editor.showGuides,
    snapToGuides: editor.snapToGuides,
    openImageInDocumentTab: async () => undefined,
    showToast: props.showToast ?? vi.fn(),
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

describe('Quick Mask gesture safety', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      foregroundColor: '#ffffff',
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 2, brushOpacity: 100, brushFlow: 100 },
      showRulers: false,
      showGuides: false,
    });
    act(() => {
      useEditorStore.getState().setDocument(createBlankDocument(12, 12, 'Safety'));
      expect(useEditorStore.getState().toggleQuickMask()).toBe('entered');
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('discards a cancelled stroke and allows the next gesture to commit', () => {
    const { result, unmount } = renderHook(useHarness);
    const before = useEditorStore.getState().document;
    const historySize = useEditorStore.getState().history.undoStack.length;
    act(() => result.current.onPointerDown(pointer('pointerdown')));
    act(() => result.current.endPointer(pointer('pointercancel')));
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historySize);

    act(() => result.current.onPointerDown(pointer('pointerdown', 38)));
    act(() => result.current.endPointer(pointer('pointerup', 38)));
    expect(useEditorStore.getState().document?.selection?.data.some((value) => value > 0)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historySize + 1);
    unmount();
  });

  it('commits a completed stroke as one undoable selection change', () => {
    const { result, unmount } = renderHook(useHarness);
    const historySize = useEditorStore.getState().history.undoStack.length;
    act(() => result.current.onPointerDown(pointer('pointerdown')));
    act(() => result.current.endPointer(pointer('pointerup')));
    const painted = Array.from(useEditorStore.getState().document!.selection!.data);
    expect(painted.some((value) => value > 0)).toBe(true);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historySize + 1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.selection).toBeNull();
    act(() => useEditorStore.getState().redo());
    expect(Array.from(useEditorStore.getState().document!.selection!.data)).toEqual(painted);
    unmount();
  });
});


describe('Clone and guide gesture safety', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      showRulers: false,
      toolOptions: { ...useEditorStore.getState().toolOptions, cloneSourceArmed: false, cloneSampleMerged: false },
    });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'Safety')));
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('refuses an out-of-layer clone source without changing pixels or history', () => {
    const doc = useEditorStore.getState().document!;
    act(() => useEditorStore.getState().setDocument({ ...doc, layers: doc.layers.map((layer) => ({ ...layer, sourceSize: { w: 32, h: 32 }, size: { w: 32, h: 32 } })) }));
    const showToast = vi.fn();
    const bridge = useEditorStore.getState().resourceBridge!;
    const compositor = { readLayerPixelsSrgb: vi.fn(() => ({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4) })) } as unknown as Compositor;
    const { result, unmount } = renderHook(() => useHarness({ tool: 'clone', compositor, showToast }));
    const before = useEditorStore.getState().document;
    const historySize = useEditorStore.getState().history.undoStack.length;
    act(() => result.current.onPointerDown(pointer('pointerdown', 37, 40, 4, true)));
    act(() => result.current.onPointerDown(pointer('pointerdown', 38, 4, 4)));
    expect(showToast).toHaveBeenLastCalledWith(toolOptionsBarCopy.cloneSourceOutside(false), 'info', undefined, undefined,
      expect.objectContaining({ replaceKey: 'clone-source' }));
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.applyCoverageRegion).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historySize);
    unmount();
  });

  it.each(['pointerup', 'pointercancel'] as const)('samples the first Clone frame regionally and retires its source on %s', (ending) => {
    const bridge = useEditorStore.getState().resourceBridge!;
    const applyImageRegion = vi.fn(() => true);
    useEditorStore.setState({ resourceBridge: { ...bridge, applyImageRegion }, toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 8 } });
    const snapshot = {
      width: 64, height: 64, dispose: vi.fn(),
      readRegion: vi.fn((rect: { w: number; h: number }) => ({ width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4).fill(255) })),
    };
    const compositor = {
      createRasterStrokeSource: vi.fn(() => snapshot),
      readLayerPixelsSrgb: vi.fn(() => { throw new Error('Whole-photo readback on press'); }),
      // One pixel says whether This layer has anything to copy at the source.
      readLayerRegionPixelsSrgb: vi.fn((_layer: unknown, rect: { w: number; h: number }) => {
        if (rect.w * rect.h > 1) throw new Error('Large readback on press');
        return { width: 1, height: 1, data: new Uint8Array([0, 0, 0, 255]) };
      }),
    } as unknown as Compositor;
    const { result, unmount } = renderHook(() => useHarness({ tool: 'clone', compositor }));
    act(() => result.current.onPointerDown(pointer('pointerdown', 37, 4, 4, true)));
    act(() => result.current.onPointerDown(pointer('pointerdown', 38, 40, 40)));
    expect(snapshot.readRegion).toHaveBeenCalledOnce();
    expect(applyImageRegion).toHaveBeenCalledOnce();
    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    act(() => result.current.endPointer(pointer(ending, 38, 40, 40)));
    expect(snapshot.dispose).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(ending === 'pointerup' ? 1 : 0);
    unmount();
  });

  it('moves an existing guide on release and cancellation preserves its position', () => {
    let guideId: string | null = null;
    act(() => { guideId = useEditorStore.getState().addGuide('vertical', 20); });
    // 53 and 11 are clear of the 64 px canvas's edges, middle and thirds (21 and 43), which a dragged guide snaps to.
    const { result, unmount } = renderHook(() => useHarness({ tool: 'move', guides: true }));
    const historySize = useEditorStore.getState().history.undoStack.length;
    act(() => result.current.onPointerDown(pointer('pointerdown', 37, 20, 20)));
    act(() => result.current.onPointerMove(pointer('pointermove', 37, 53, 20)));
    act(() => result.current.endPointer(pointer('pointerup', 37, 53, 20)));
    expect(useEditorStore.getState().document?.guides.find((guide) => guide.id === guideId)?.position).toBe(53);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historySize + 1);
    act(() => result.current.onPointerDown(pointer('pointerdown', 38, 53, 20)));
    act(() => result.current.onPointerMove(pointer('pointermove', 38, 11, 20)));
    act(() => result.current.endPointer(pointer('pointercancel', 38, 11, 20)));
    expect(useEditorStore.getState().document?.guides.find((guide) => guide.id === guideId)?.position).toBe(53);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(historySize + 1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document?.guides.find((guide) => guide.id === guideId)?.position).toBe(20);
    unmount();
  });
});
