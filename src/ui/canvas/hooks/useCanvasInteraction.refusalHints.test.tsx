// @vitest-environment jsdom
//
// The canvas refuses some gestures on purpose. These tests exercise the real
// pointer path and assert on the toast port, because every defect here is a
// refusal the user was never told about: a hint spent once for the lifetime of
// the mounted canvas, or a press that is swallowed in silence.

import { act, renderHook } from '@testing-library/react';
import { useRef, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createBlankDocument,
  replaceLayers,
  type Document as EditorDocument,
} from '@/model/Document';
import {
  activeLayerOf,
  createRasterLayer,
  createTextContent,
} from '@/model/Layer';
import { type Selection } from '@/model/Selection';
import type { Compositor } from '@/engine/Compositor';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';
import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';
import type { InlineTextEditState } from './interactionTypes';
import { paintRefusalCopy } from './paintRefusal';

const selectionMath = vi.hoisted(() => ({ loaded: false, module: {}, load: vi.fn<() => Promise<unknown>>() }));
vi.mock('@/tools/select/wandSelectionMathLoader', () => ({
  loadWandSelectionMath: () => selectionMath.load(),
  wandSelectionMathIfLoaded: () => selectionMath.loaded ? selectionMath.module : null,
}));

function resourceBridge(): LayerResourceBridge {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
    replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(),
    applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    installLayerPixelsChecked: vi.fn(() => true),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function pointerDown(x: number, y: number, altKey = false): PointerEvent<HTMLElement> {
  const target = globalThis.document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);

  // React's generic PointerEvent is not constructible. The hook consumes only
  // these DOM event fields; the cast preserves that boundary without an `any`.
  return {
    altKey, type: 'pointerdown', button: 0, buttons: 1, clientX: x, clientY: y, currentTarget: target,
    pointerId: 23, pointerType: 'mouse', pressure: 0.5, preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

interface HarnessProps {
  readonly activeTool: CanvasInteractionPorts['activeTool'];
  readonly showToast: CanvasInteractionPorts['showToast'];
  readonly container?: HTMLElement;
  /** Clone reads the compositor before it reaches its source-point refusal. */
  readonly compositor?: Compositor;
  readonly beginWandBusyOverlay?: CanvasInteractionPorts['beginWandBusyOverlay'];
  readonly beginInlineTextEdit?: CanvasInteractionPorts['beginInlineTextEdit'];
  readonly commitInlineTextEdit?: CanvasInteractionPorts['commitInlineTextEdit'];
  readonly inlineTextEdit?: InlineTextEditState | null;
  readonly activeRasterLayer?: CanvasInteractionPorts['activeRasterLayer'];
}

function useHarnessWithState(props: HarnessProps): {
  readonly interaction: ReturnType<typeof useCanvasInteraction>;
  readonly state: ReturnType<typeof useCanvasInteractionState>;
} {
  const state = useCanvasInteractionState();
  // Subscribe so a document or active-layer change rerenders every routing port
  // together, exactly as CanvasView does.
  const editor = useEditorStore();
  const containerRef = useRef(props.container ?? globalThis.document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef: useRef(props.compositor ?? null),
    dirtyRef: useRef(false),
    tabOperationBusyRef: useRef(false),
    document: editor.document,
    viewport: editor.viewport,
    activeTool: props.activeTool,
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast: props.showToast,
    beginWandBusyOverlay: props.beginWandBusyOverlay,
    setCursor: editor.setCursor,
    beginInlineTextEdit: props.beginInlineTextEdit ?? vi.fn(() => false),
    commitInlineTextEdit: props.commitInlineTextEdit ?? vi.fn(),
    inlineTextEdit: props.inlineTextEdit ?? null,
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
    activeRasterLayer: props.activeRasterLayer ?? ((source) => activeLayerOf(source)),
  };
  return { interaction: useCanvasInteraction(ports), state };
}

function useHarness(props: HarnessProps): ReturnType<typeof useCanvasInteraction> {
  return useHarnessWithState(props).interaction;
}

/**
 * A document whose named layers all carry live text, the last one active.
 * Built directly rather than through `addTextLayer`, whose command rasterizes
 * the glyphs through a real 2D context that jsdom does not provide.
 */
function textLayerDocument(
  id: string,
  names: readonly string[],
  lockedNames: readonly string[] = [],
): EditorDocument {
  const base = createBlankDocument(64, 64, id);
  const added = names.map((name) => {
    const layer = createRasterLayer({ name, width: base.width, height: base.height });
    layer.locked = lockedNames.includes(name);
    layer.text = {
      ...createTextContent(base.width, base.height),
      boxHeight: 24,
      boxWidth: 40,
      content: name,
      x: 8,
      y: 8,
    };
    return layer;
  });
  const last = added.at(-1);
  expect(last).toBeTruthy();
  return replaceLayers(base, [...base.layers, ...added], last?.id ?? null);
}

describe('live content paint refusal re-arms for a new target', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 4 },
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('speaks once per target and again whenever the layer or document changes', () => {
    const showToast = vi.fn();
    const documentA = textLayerDocument('A', ['Headline', 'Subhead']);
    const first = documentA.layers.find((layer) => layer.name === 'Headline')?.id ?? '';
    act(() => useEditorStore.getState().setDocument(documentA));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'brush' as const, showToast },
    });

    // The second text layer is active: the refusal names it exactly once.
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenLastCalledWith(paintRefusalCopy.liveContentNewLayer('Subhead', 'text'), 'info', expect.objectContaining({ label: 'New Layer' }));

    // A second stroke on the same layer stays quiet — one hint per target.
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);

    // A different text layer is a new situation, so the sentence is reachable.
    act(() => useEditorStore.getState().setActiveLayer(first));
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenLastCalledWith(paintRefusalCopy.liveContentNewLayer('Headline', 'text'), 'info', expect.objectContaining({ label: 'New Layer' }));
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(2);

    // So is another document, which this hook survives without remounting.
    act(() => useEditorStore.getState().setDocument(textLayerDocument('B', ['Caption'])));
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(3);
    expect(showToast).toHaveBeenLastCalledWith(paintRefusalCopy.liveContentNewLayer('Caption', 'text'), 'info', expect.objectContaining({ label: 'New Layer' }));

    unmount();
  });

  it('refuses brush strokes on smart-object and vector layers while leaving masks paintable', () => {
    const showToast = vi.fn();
    const bridge = useEditorStore.getState().resourceBridge!;
    const base = createBlankDocument(64, 64, 'protected');
    const smart = { ...createRasterLayer({ name: 'Photo', width: 64, height: 64 }), smartObject: { version: 1 as const, name: 'Product' } };
    const shape = { ...createRasterLayer({ name: 'Shape', width: 64, height: 64 }), vector: {} as NonNullable<typeof smart.vector> };
    const maskedText = { ...createRasterLayer({ name: 'Title', width: 64, height: 64, hasMask: true }), text: createTextContent(64, 64) };
    act(() => useEditorStore.getState().setDocument(replaceLayers(base, [smart, shape, maskedText], smart.id)));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'brush' as const, showToast },
    });

    const smartPress = pointerDown(12, 12);
    act(() => result.current.onPointerDown(smartPress));
    expect(smartPress.preventDefault).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(bridge.copyLayer).not.toHaveBeenCalled();

    act(() => useEditorStore.getState().setActiveLayer(shape.id));
    const shapePress = pointerDown(12, 12);
    act(() => result.current.onPointerDown(shapePress));
    expect(shapePress.preventDefault).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(2);
    expect(bridge.copyLayer).not.toHaveBeenCalled();

    act(() => {
      useEditorStore.getState().setActiveLayer(maskedText.id);
      useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: maskedText.id });
    });
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(2);
    expect(bridge.copyMask).toHaveBeenCalledWith(maskedText.id, expect.any(String));

    unmount();
  });
});

describe('Gradient gestures', () => {
  const start = { x: 12, y: 12 };
  const end = { x: 48, y: 12 };

  function openGradient(selection?: Selection) {
    act(() => {
      useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'Gradient'));
      if (selection) useEditorStore.getState().setSelectionDirect(selection);
    });
    const before = useEditorStore.getState();
    const press = pointerDown(start.x, start.y);
    const captured = new Set<number>();
    const canvas = press.currentTarget;
    canvas.setPointerCapture = vi.fn(pointerId => { captured.add(pointerId); });
    canvas.hasPointerCapture = pointerId => captured.has(pointerId);
    canvas.releasePointerCapture = vi.fn(pointerId => { captured.delete(pointerId); });
    const { result } = renderHook(() => useHarness({
      activeTool: 'gradient', showToast: vi.fn(), container: canvas,
    }));
    act(() => result.current.onPointerDown(press));
    expect(press.currentTarget.setPointerCapture).toHaveBeenCalledWith(press.pointerId);
    return {
      before,
      bridge: before.resourceBridge!,
      result,
      press,
      move: (point: typeof start, pointerId = press.pointerId) => {
        act(() => result.current.onPointerMove({
          ...press, type: 'pointermove', clientX: point.x, clientY: point.y, pointerId,
        }));
      },
      finish: (point: typeof start, type = 'pointerup', pointerId = press.pointerId) => {
        act(() => result.current.endPointer({
          ...press, type, buttons: 0, clientX: point.x, clientY: point.y, pointerId,
        }));
      },
    };
  }

  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      hubOpen: false,
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
    useEditorStore.getState().setActiveTool('gradient');
    useEditorStore.getState().updateToolOptions({
      fillOpacity: 100,
      gradientShape: 'linear',
      gradientColorMode: 'fg-bg',
      gradientReverse: false,
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('drops a pending drag when its document changes', () => {
    const { bridge, finish, move, press } = openGradient();
    move(end);
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'Next photo')));
    const before = useEditorStore.getState();

    finish(end);

    expect(press.currentTarget.releasePointerCapture).toHaveBeenCalledExactlyOnceWith(press.pointerId);
    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });
});

describe('hidden drawable refusal', () => {
  beforeEach(() => {
    selectionMath.loaded = true;
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });
  afterEach(() => {
    selectionMath.loaded = false;
    useEditorStore.getState().setResourceBridge(null);
  });

  it('rolls back an unfinished stroke if its layer is hidden before release', () => {
    const blank = createBlankDocument(64, 64, 'hide-during-stroke');
    act(() => useEditorStore.getState().setDocument(blank));
    const bridge = useEditorStore.getState().resourceBridge;
    const layerId = blank.activeLayerId!;
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'brush', showToast } });
    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    expect(bridge?.copyLayer).toHaveBeenCalledWith(layerId, expect.any(String));
    act(() => useEditorStore.getState().setLayerVisibility(layerId, false));
    const history = useEditorStore.getState().history;

    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));

    expect(bridge?.restoreLayer).toHaveBeenCalledWith(expect.stringMatching(/^paint-backup/), layerId);
    expect(bridge?.disposeBackup).toHaveBeenCalledWith(expect.stringMatching(/^paint-backup/));
    expect(showToast).toHaveBeenCalledExactlyOnceWith(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info');
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
  });

  it('rolls back an unfinished stroke before Delete layer copies the layer for Undo', () => {
    const blank = createBlankDocument(64, 64, 'delete-during-stroke');
    act(() => useEditorStore.getState().setDocument(blank));
    act(() => useEditorStore.getState().addLayer());
    const bridge = useEditorStore.getState().resourceBridge!;
    const layerId = useEditorStore.getState().activeLayerId!;
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'brush', showToast } });
    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    const strokeBackup = vi.mocked(bridge.copyLayer).mock.calls.at(-1)![1];
    expect(strokeBackup).toMatch(/^paint-backup/);
    const before = useEditorStore.getState().history.undoStack.length;

    act(() => useEditorStore.getState().deleteActiveLayer());

    const restored = vi.mocked(bridge.restoreLayer).mock.calls.findIndex(([backupId, id]) => backupId === strokeBackup && id === layerId);
    const kept = vi.mocked(bridge.copyLayer).mock.calls.findIndex(([id, backupId]) => id === layerId && /^delete-layer-backup/.test(backupId));
    expect(restored).toBeGreaterThanOrEqual(0);
    expect(kept).toBeGreaterThanOrEqual(0);
    expect(vi.mocked(bridge.restoreLayer).mock.invocationCallOrder[restored]!)
      .toBeLessThan(vi.mocked(bridge.copyLayer).mock.invocationCallOrder[kept]!);

    // The release finds no stroke: nothing more is restored and no stroke reaches History.
    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));
    expect(vi.mocked(bridge.restoreLayer).mock.calls.filter(([backupId]) => backupId === strokeBackup)).toHaveLength(1);
    expect(useEditorStore.getState().history.undoStack.slice(before).map((command) => command.label)).toEqual(['Delete layer']);
    expect(showToast).not.toHaveBeenCalled();
    unmount();
  });
});
