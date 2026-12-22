// @vitest-environment jsdom
//
// The canvas refuses some gestures on purpose. These tests exercise the real
// pointer path and assert on the toast port, because every defect here is a
// refusal the user was never told about: a hint spent once for the lifetime of
// the mounted canvas, or a press that is swallowed in silence.

import { act, renderHook } from '@testing-library/react';
import { useRef, type MouseEvent as ReactMouseEvent, type PointerEvent } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  createBlankDocument,
  replaceLayers,
  updateLayer,
  type Document as EditorDocument,
} from '@/model/Document';
import {
  activeLayerOf,
  createAdjustmentLayer,
  createGroupLayer,
  createRasterLayer,
  createSmartObjectContent,
  createTextContent,
} from '@/model/Layer';
import { rasterizeRectangle, type Selection } from '@/model/Selection';
import type { Compositor } from '@/engine/Compositor';
import { flushPendingRasterCommit, hasLiveRasterGesture, hasPendingRasterCommit, liveRasterGestureSettled, rollBackLiveRasterGesture, type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import { EDITOR_ACTION_ERROR_COPY } from '@/ui/canvas/editorActionErrorCopy';
import { lockedTextLayerEditRefusalMessage } from '@/ui/canvas/textEditCopy';
import { HIDDEN_DRAWABLE_EDIT_NOTICE } from '@/ui/canvas/pixelOps/drawableEditCopy';
import { toolOptionsBarCopy } from '@/ui/layout/toolOptionsBarCopy';
import { GRADIENT_TARGET_REQUIRED_TOAST } from '@/lib/shell/toolHints';
import { createGradientPixels } from '@/tools/paint/gradient';
import { computeWandSelection } from '@/tools/select/fuzzy';
import {
  cloneSourceRefusalCopy,
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
  type InlineTextEditSettlement,
  BUCKET_OUTSIDE_LAYER_HINT,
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

function doubleClick(x: number, y: number): ReactMouseEvent<HTMLElement> {
  const target = globalThis.document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);

  return {
    type: 'dblclick', button: 0, clientX: x, clientY: y, currentTarget: target,
    preventDefault: vi.fn(),
  } as unknown as ReactMouseEvent<HTMLElement>;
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

  it('names a Smart Object in the product’s curly quotes', () => {
    const showToast = vi.fn();
    const blank = createBlankDocument(64, 64, 'smart');
    const smart = updateLayer(
      blank,
      blank.activeLayerId ?? '',
      (layer) => ({ ...layer, smartObject: createSmartObjectContent('Poster.psd') }),
    );
    act(() => useEditorStore.getState().setDocument(smart));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'brush' as const, showToast },
    });

    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toContain('“Poster.psd”');
    expect(showToast.mock.calls[0]?.[0]).not.toContain('"Poster.psd"');

    unmount();
  });
});

describe('a canvas press on a locked text layer names the lock', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('refuses the press once per layer instead of stacking a second text layer on it', () => {
    const showToast = vi.fn();
    act(() => useEditorStore.getState().setDocument(
      textLayerDocument('locked', ['Poster title'], ['Poster title']),
    ));
    const layerCount = useEditorStore.getState().document?.layers.length ?? 0;

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'text' as const, showToast },
    });

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenLastCalledWith(lockedTextLayerEditRefusalMessage('Poster title'), 'info');
    // The press is still consumed, and it mints nothing: the layer the user
    // aimed at stays the only text layer at that point.
    expect(press.preventDefault).toHaveBeenCalled();
    expect(useEditorStore.getState().document?.layers).toHaveLength(layerCount);

    // One hint per target: pressing the same locked layer again stays quiet.
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().document?.layers).toHaveLength(layerCount);

    unmount();
  });

  it('says nothing when the press is refused for a reason other than the lock', () => {
    const showToast = vi.fn();
    // An editable text layer whose inline edit declines to open: the port
    // returns false, but nothing here is locked, so there is no lock to name.
    act(() => useEditorStore.getState().setDocument(textLayerDocument('open', ['Caption'])));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'text' as const, showToast },
    });

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    expect(showToast).not.toHaveBeenCalled();
    expect(press.preventDefault).toHaveBeenCalled();

    unmount();
  });

  it('names the lock when a double-click opens no editor', () => {
    const showToast = vi.fn();
    act(() => useEditorStore.getState().setDocument(
      textLayerDocument('locked-dbl', ['Poster title'], ['Poster title']),
    ));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'move' as const, showToast },
    });

    act(() => result.current.onCanvasDoubleClick(doubleClick(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenLastCalledWith(lockedTextLayerEditRefusalMessage('Poster title'), 'info');

    unmount();
  });
});

describe('inline text settlement gates', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({ resourceBridge: resourceBridge(), viewport: { zoom: 1, panX: 0, panY: 0 } });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it.each<InlineTextEditSettlement>([
    { kind: 'retained', status: 'document-stale' },
    { kind: 'queued-for-composition' },
    { kind: 'settled', status: 'committed' },
  ])('consumes a $kind settlement before the pointer can start another text edit', (settlement) => {
    const beginInlineTextEdit = vi.fn(() => true);
    const commitInlineTextEdit = vi.fn(() => settlement);
    act(() => useEditorStore.getState().setDocument(textLayerDocument('settlement', ['Headline'])));
    const { result, unmount } = renderHook(useHarness, {
      initialProps: {
        activeTool: 'text' as const,
        beginInlineTextEdit,
        commitInlineTextEdit,
        inlineTextEdit: {} as InlineTextEditState,
        showToast: vi.fn(),
      },
    });

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));

    expect(commitInlineTextEdit).toHaveBeenCalledOnce();
    expect(beginInlineTextEdit).not.toHaveBeenCalled();
    expect(press.preventDefault).toHaveBeenCalled();
    unmount();
  });

  it('allows an unchanged settlement to continue into the intended text target', () => {
    const beginInlineTextEdit = vi.fn(() => true);
    const commitInlineTextEdit = vi.fn<CanvasInteractionPorts['commitInlineTextEdit']>(() => ({ kind: 'settled', status: 'unchanged' }));
    act(() => useEditorStore.getState().setDocument(textLayerDocument('unchanged', ['Headline'])));
    const { result, unmount } = renderHook(useHarness, {
      initialProps: {
        activeTool: 'text' as const,
        beginInlineTextEdit,
        commitInlineTextEdit,
        inlineTextEdit: {} as InlineTextEditState,
        showToast: vi.fn(),
      },
    });

    act(() => result.current.onPointerDown(pointerDown(12, 12)));

    expect(beginInlineTextEdit).toHaveBeenCalledOnce();
    unmount();
  });

  it('ends an unchanged edit on a click away without starting new text', () => {
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'Click away')));
    const initialProps: HarnessProps = {
      activeTool: 'text',
      commitInlineTextEdit: () => ({ kind: 'settled', status: 'unchanged' }),
      inlineTextEdit: {} as InlineTextEditState,
      showToast: vi.fn(),
    };
    const { result, rerender, unmount } = renderHook(useHarnessWithState, { initialProps });

    const press = pointerDown(12, 12);
    act(() => result.current.interaction.onPointerDown(press));
    expect(press.preventDefault).toHaveBeenCalled();
    expect(result.current.state.interactionRef.current).toBeNull();

    // With no edit open, the same press starts new text.
    rerender({ ...initialProps, inlineTextEdit: null });
    act(() => result.current.interaction.onPointerDown(pointerDown(12, 12)));
    expect(result.current.state.interactionRef.current?.type).toBe('text-placement');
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

  it('refuses before staging a drag when the active raster layer is locked', () => {
    const showToast = vi.fn();
    const blank = createBlankDocument(64, 64, 'gradient-locked');
    act(() => useEditorStore.getState().setDocument(updateLayer(
      blank,
      blank.activeLayerId ?? '',
      (layer) => ({ ...layer, locked: true }),
    )));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'gradient' as const, showToast },
    });

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));

    expect(showToast).toHaveBeenLastCalledWith(GRADIENT_TARGET_REQUIRED_TOAST, 'info');
    expect(press.preventDefault).toHaveBeenCalled();
    unmount();
  });

  it.each(['linear', 'radial', 'conical', 'reflected'] as const)('leaves pixels and History alone after a stationary %s click', (gradientShape) => {
    useEditorStore.getState().updateToolOptions({ gradientShape });
    const { bridge, finish, press } = openGradient();
    const before = useEditorStore.getState();

    finish(start);

    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
    expect(press.currentTarget.releasePointerCapture).toHaveBeenCalledWith(press.pointerId);
  });

  it.each([
    ['pointer jitter at low zoom', { x: 14, y: 13 }, { x: 14, y: 13 }, 0.25],
    ['a drag returning to its start', end, start, 1],
  ] as const)('does not fill on %s', (_description, moved, released, zoom) => {
    useEditorStore.getState().setViewport({ zoom, panX: 0, panY: 0 });
    const { bridge, finish, move } = openGradient();
    const history = useEditorStore.getState().history;

    move(moved);
    finish(released);

    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  });

  it.each(['pointercancel', 'Escape', 'lost capture'] as const)('discards a drag on %s', (cancellation) => {
    const { bridge, finish, move, press, result } = openGradient();
    const history = useEditorStore.getState().history;
    move(end);

    if (cancellation === 'pointercancel') finish(end, 'pointercancel');
    else if (cancellation === 'Escape') act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true }));
    });
    else act(() => result.current.cancelPaintGesture(press.pointerId));
    finish(end);

    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  });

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

  it('drops a drag if a viewport change maps the endpoints to the same source point', () => {
    const { bridge, finish, move } = openGradient();
    move(end);
    act(() => useEditorStore.getState().setViewport({ panX: end.x - start.x }));
    const history = useEditorStore.getState().history;

    finish(end);

    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
  });

  it('ignores a different pointer without losing the original drag', () => {
    const { bridge, finish, move, press, result } = openGradient();
    const otherId = press.pointerId + 1;
    const history = useEditorStore.getState().history;
    move(end);

    act(() => result.current.onPointerDown({ ...press, pointerId: otherId, clientX: end.x }));
    move({ x: 20, y: 30 }, otherId);
    finish(end, 'pointercancel', otherId);
    finish(end, 'pointerup', otherId);
    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);

    finish(end);
    expect(bridge.applyImage).toHaveBeenCalledOnce();
  });

  it.each([false, true])('writes exactly the selected ramp on release with one Undo (final move sample: %s)', (finalMoveSample) => {
    const selection = rasterizeRectangle({ x: 8, y: 8, w: 44, h: 12 }, { width: 64, height: 64 });
    const { before, bridge, move, finish } = openGradient(selection);
    const layer = activeLayerOf(before.document)!;
    move(finalMoveSample ? end : { x: 26, y: end.y });
    expect(bridge.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(before.history);

    finish(end);

    const { toolOptions, foregroundColor, backgroundColor } = before;
    const expected = createGradientPixels(64, 64, layer.offset, { start, end }, foregroundColor, backgroundColor,
      { shape: 'linear', colorMode: 'fg-bg', blendSpace: toolOptions.gradientBlendSpace, reverse: false, dither: toolOptions.gradientDither },
      selection, layer);
    expect(expected[(12 * 64 + 12) * 4 + 3]).toBe(255);
    expect(expected[(12 * 64 + 7) * 4 + 3]).toBe(0);
    expect(expected[(12 * 64 + 52) * 4 + 3]).toBe(0);
    expect(bridge.applyImage).toHaveBeenCalledOnce();
    const [layerId, kind, width, height, pixels, opacity, replace] = vi.mocked(bridge.applyImage).mock.calls[0];
    expect([layerId, kind, width, height, opacity, replace]).toEqual([layer.id, 'layer', 64, 64, 1, false]);
    expect(Buffer.from(pixels).equals(Buffer.from(expected)), 'The released ramp must match every expected byte').toBe(true);
    const { undoStack } = useEditorStore.getState().history;
    expect(undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(undoStack.at(-1)?.label).toBe('Linear gradient');
    act(() => useEditorStore.getState().undo());
    expect(bridge.restoreLayer).toHaveBeenCalledExactlyOnceWith(
      vi.mocked(bridge.copyLayer).mock.calls[0][1], layer.id,
    );
    expect(useEditorStore.getState().history.undoStack).toEqual(before.history.undoStack);
  });

  it.each([true, false])('hands the ramp to the shader fill and keeps the CPU fill when it refuses (shader accepts: %s)', (accepts) => {
    const applyGradient = vi.fn<NonNullable<LayerResourceBridge['applyGradient']>>(() => accepts);
    useEditorStore.setState({ resourceBridge: { ...resourceBridge(), applyGradient } });
    const selection = rasterizeRectangle({ x: 8, y: 8, w: 44, h: 12 }, { width: 64, height: 64 });
    const { before, bridge, finish } = openGradient(selection);
    const layer = activeLayerOf(before.document)!;

    finish(end);

    expect(applyGradient).toHaveBeenCalledOnce();
    const [layerId, kind, width, height, spec, opacity, clip] = applyGradient.mock.calls[0]!;
    expect([layerId, kind, width, height, opacity]).toEqual([layer.id, 'layer', 64, 64, 1]);
    expect([spec.shape, spec.startX, spec.startY, spec.stopCount, spec.dither]).toEqual([0, start.x, start.y, 2, before.toolOptions.gradientDither]);
    expect(spec.axisX).toBeCloseTo(1 / (end.x - start.x), 12);
    expect(clip).toEqual({ selection, shiftX: 0, shiftY: 0 });
    expect(bridge.applyImage).toHaveBeenCalledTimes(accepts ? 0 : 1);
    const { undoStack } = useEditorStore.getState().history;
    expect(undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(undoStack.at(-1)?.label).toBe('Linear gradient');
    act(() => useEditorStore.getState().undo());
    expect(bridge.restoreLayer).toHaveBeenCalledExactlyOnceWith(vi.mocked(bridge.copyLayer).mock.calls[0]![1], layer.id);
  });
});

describe('Healing edge feedback', () => {
  it('shows the fitting size on hover and offers one size change without reading pixels or adding History', () => {
    const showToast = vi.fn<CanvasInteractionPorts['showToast']>();
    const readLayerRegionPixelsSrgb = vi.fn<Compositor['readLayerRegionPixelsSrgb']>(() => null);
    const bridge = {
      ...resourceBridge(),
      captureDrawableTiles: vi.fn(() => []),
      restoreDrawableTilesChecked: vi.fn(),
      applyImageRegion: vi.fn(),
    } satisfies LayerResourceBridge;
    const editor = useEditorStore.getState();
    editor.setDocument(createBlankDocument(128, 128, 'Healing edge'));
    editor.setActiveTool('heal');
    editor.updateToolOptions({ brushSize: 48, healAutomatic: true, cloneSampleMerged: false, cloneSourceArmed: false });
    useEditorStore.setState({ resourceBridge: bridge, viewport: { zoom: 1, panX: 0, panY: 0 } });
    const before = useEditorStore.getState().history;
    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'heal', showToast, compositor: { readLayerRegionPixelsSrgb } as unknown as Compositor },
    });
    const readout = globalThis.document.createElement('div');
    result.current.healEdgeReadoutRef.current = readout;
    const edge = pointerDown(16, 32);

    act(() => result.current.onPointerMove({ ...pointerDown(32, 5), buttons: 0 }));
    expect(readout.hidden).toBe(false);
    expect(readout.style.top).toContain('37px');
    act(() => result.current.onPointerMove({ ...edge, buttons: 0 }));
    expect(readout.hidden).toBe(false);
    expect(readout.textContent).toBe(toolOptionsBarCopy.healEdgeCapacity(24));
    expect(showToast).not.toHaveBeenCalled();
    act(() => {
      result.current.onPointerDown(edge);
      result.current.onPointerDown(edge);
    });
    const replacementPolicy = expect.objectContaining({ replaceKey: 'healing-refusal' });
    expect(showToast).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenLastCalledWith(toolOptionsBarCopy.healEdgeRefusal, 'info', {
      label: toolOptionsBarCopy.healUseFittingSize(24),
      run: expect.any(Function),
    }, undefined, replacementPolicy);
    expect(readLayerRegionPixelsSrgb).not.toHaveBeenCalled();
    expect(bridge.applyImageRegion).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(before);

    act(() => showToast.mock.lastCall?.[2]?.run());
    expect(useEditorStore.getState().toolOptions.brushSize).toBe(24);
    expect(readout.hidden).toBe(true);
    expect(useEditorStore.getState().history).toBe(before);

    readLayerRegionPixelsSrgb.mockImplementation((_layer, rect) => ({
      width: rect.w, height: rect.h, data: new Uint8Array(rect.w * rect.h * 4).fill(255),
    }));
    const inside = pointerDown(32, 32);
    const corner = pointerDown(1, 32);
    act(() => {
      result.current.onPointerDown(inside);
      result.current.onPointerMove(corner);
    });
    expect(inside.currentTarget.setPointerCapture).toHaveBeenCalled();
    expect(showToast).toHaveBeenCalledTimes(2);
    act(() => result.current.endPointer({ ...corner, type: 'pointerup', buttons: 0 }));
    expect(hasPendingRasterCommit()).toBe(true);
    expect(showToast).toHaveBeenCalledTimes(2);
    act(flushPendingRasterCommit);
    expect(hasPendingRasterCommit()).toBe(false);
    expect(showToast).toHaveBeenCalledTimes(3);
    expect(showToast).toHaveBeenLastCalledWith(toolOptionsBarCopy.healEdgeRefusal, 'info', {
      label: toolOptionsBarCopy.healUseFittingSize(2),
      run: expect.any(Function),
    }, undefined, replacementPolicy);
    expect(useEditorStore.getState().history).toBe(before);
    unmount();
    editor.setResourceBridge(null);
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

  function hiddenLayerDocument() {
    const blank = createBlankDocument(64, 64, 'hidden');
    return updateLayer(blank, blank.activeLayerId!, (layer) => ({ ...layer, visible: false, hasMask: true }));
  }

  it.each([
    'brush', 'pencil', 'eraser', 'dodgeBurn', 'sponge', 'blurSharpen',
    'smudge', 'heal', 'clone', 'liquify', 'bucket', 'gradient',
  ] as const)('refuses a %s gesture on a hidden layer before writing pixels or History', (activeTool) => {
    act(() => useEditorStore.getState().setDocument(hiddenLayerDocument()));
    const { document: before, history, resourceBridge: bridge } = useEditorStore.getState();
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool, showToast } });
    // The cursor says so before the press does.
    expect(result.current.cursorClass).toBe('cursor-not-allowed');
    expect(result.current.pressBlock?.kind).toBe('hidden');

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));

    expect(showToast).toHaveBeenCalledExactlyOnceWith(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info', expect.objectContaining({ label: 'Show Layer' }));
    expect(bridge?.copyLayer).not.toHaveBeenCalled();
    expect(bridge?.applyCoverageRegion).not.toHaveBeenCalled();
    expect(bridge?.applyCoverage).not.toHaveBeenCalled();
    expect(bridge?.applyImage).not.toHaveBeenCalled();
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
  });

  it('refuses painting the mask of a visible child under a hidden group', () => {
    const blank = createBlankDocument(64, 64, 'hidden-group');
    const group = createGroupLayer({ name: 'Hidden group', width: 64, height: 64, visible: false });
    const child = createRasterLayer({ name: 'Child layer', width: 64, height: 64, parentId: group.id, hasMask: true });
    act(() => {
      useEditorStore.getState().setDocument(replaceLayers(blank, [group, child], child.id));
      useEditorStore.getState().setActiveEditTarget({ kind: 'mask', layerId: child.id });
    });
    const { history, resourceBridge: bridge } = useEditorStore.getState();
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'brush', showToast } });
    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));

    expect(showToast).toHaveBeenCalledExactlyOnceWith(HIDDEN_DRAWABLE_EDIT_NOTICE, 'info', undefined);
    expect(bridge?.copyMask).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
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

  it('says once that the stroke was cancelled when something the person did not do ends it', () => {
    const blank = createBlankDocument(64, 64, 'arrival-during-stroke');
    act(() => useEditorStore.getState().setDocument(blank));
    const bridge = useEditorStore.getState().resourceBridge!;
    const layerId = blank.activeLayerId!;
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'brush', showToast } });
    expect(hasLiveRasterGesture()).toBe(false);
    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    expect(hasLiveRasterGesture()).toBe(true);
    const history = useEditorStore.getState().history;

    act(() => rollBackLiveRasterGesture('arrival'));

    expect(bridge.restoreLayer).toHaveBeenCalledWith(expect.stringMatching(/^paint-backup/), layerId);
    expect(hasLiveRasterGesture()).toBe(false);
    expect(showToast).toHaveBeenCalledExactlyOnceWith(EDITOR_ACTION_ERROR_COPY.strokeCancelledByArrival, 'info');

    // Nothing is left to cancel: a second arrival and the release say nothing more and write no History.
    act(() => rollBackLiveRasterGesture('arrival'));
    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
  });

  it('lets a background command wait for the release: the stroke reaches History and nothing is said', async () => {
    const blank = createBlankDocument(64, 64, 'wait-during-stroke');
    act(() => useEditorStore.getState().setDocument(blank));
    const bridge = useEditorStore.getState().resourceBridge!;
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'brush', showToast } });
    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    const before = useEditorStore.getState().history.undoStack.length;
    let settled = false;
    const waiting = liveRasterGestureSettled().then(() => { settled = true; });
    await new Promise((resolve) => { setTimeout(resolve, 80); });
    expect(settled).toBe(false);

    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));
    await waiting;
    act(() => flushPendingRasterCommit());

    expect(bridge.restoreLayer).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(before + 1);
    expect(showToast).not.toHaveBeenCalled();
    unmount();
  });

  it('lets Clone set a sample point while its paint destination is hidden', () => {
    act(() => useEditorStore.getState().setDocument(hiddenLayerDocument()));
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'clone', showToast } });
    act(() => result.current.onPointerDown(pointerDown(12, 12, true)));

    expect(showToast).not.toHaveBeenCalled();
    expect(useEditorStore.getState().cloneSource?.point).toEqual({ x: 12, y: 12 });
    expect(useEditorStore.getState().resourceBridge?.copyLayer).not.toHaveBeenCalled();
    unmount();
  });
});

describe('the Clone source refusal points at the canvas', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('names the canvas, not the tool button, when no source point is set', () => {
    const showToast = vi.fn();
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'clone')));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: {
        activeTool: 'clone' as const,
        // The refusal is reached before any pixel is read, so the compositor
        // need only exist.
        compositor: {} as unknown as Compositor,
        showToast,
      },
    });

    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast).toHaveBeenLastCalledWith(cloneSourceRefusalCopy, 'info', undefined, undefined,
      expect.objectContaining({ replaceKey: 'clone-source' }));
    expect(cloneSourceRefusalCopy).not.toContain('Clone tool');
    // And it names a route a device without an Alt key can take, because the
    // tablet this refusal reaches has no other way to answer it.
    expect(cloneSourceRefusalCopy).toBe(toolOptionsBarCopy.cloneSourceRefusal);
    expect(cloneSourceRefusalCopy).toContain(toolOptionsBarCopy.cloneSourceArm);

    unmount();
  });
});

describe('the clone source can be set without an Alt key', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, cloneSourceArmed: false },
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  it('sets the source from an armed press with no modifier, and disarms in that same press', () => {
    const showToast = vi.fn();
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'armed')));
    act(() => useEditorStore.getState().updateToolOptions({ cloneSourceArmed: true }));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: {
        activeTool: 'clone' as const,
        compositor: { readLayerRegionPixelsSrgb: () => null } as unknown as Compositor,
        showToast,
      },
    });

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));

    // The mark on the photo is the confirmation; a good source needs no message.
    expect(showToast).not.toHaveBeenCalled();
    expect(press.preventDefault).toHaveBeenCalled();
    // Armed state never survives the press that spends it: the next drag paints.
    expect(useEditorStore.getState().toolOptions.cloneSourceArmed).toBe(false);
    const { history, cloneSource, document } = useEditorStore.getState();
    expect(cloneSource).toEqual({ documentId: document?.id, point: { x: 12, y: 12 } });
    expect(history.undoStack).toHaveLength(0);

    unmount();
  });

  it('leaves the flag alone when Alt sets the source, and refuses an unarmed press', () => {
    const showToast = vi.fn();
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'alt')));

    const { result, unmount } = renderHook(useHarness, {
      initialProps: {
        activeTool: 'heal' as const,
        compositor: { readLayerRegionPixelsSrgb: () => null } as unknown as Compositor,
        showToast,
      },
    });

    act(() => result.current.onPointerDown(pointerDown(12, 12, true)));
    expect(showToast).not.toHaveBeenCalled();
    expect(useEditorStore.getState().cloneSource?.point).toEqual({ x: 12, y: 12 });
    expect(useEditorStore.getState().toolOptions.healAutomatic).toBe(false);
    expect(useEditorStore.getState().toolOptions.cloneSourceArmed).toBe(false);

    unmount();
  });
});

describe('first-use selection cancellation', () => {
  it('lets Escape retire the loading gesture before its import can read or publish pixels', async () => {
    const doc = createBlankDocument(64, 64, 'Loading selection');
    useEditorStore.getState().setDocument(doc);
    useEditorStore.setState({ hubOpen: false, resourceBridge: resourceBridge(), viewport: { zoom: 1, panX: 0, panY: 0 } });
    selectionMath.loaded = false;
    let resolveLoad: (module: unknown) => void = () => undefined;
    selectionMath.load.mockReturnValue(new Promise(resolve => { resolveLoad = resolve; }));
    const read = vi.fn(() => null);
    const compositor = { readLayerPixelsSrgb: read, readCompositePixelsSrgb: read } as unknown as Compositor;
    const finish = vi.fn();
    const begin = vi.fn(() => finish);
    const history = useEditorStore.getState().history;
    const { result, unmount } = renderHook(() => useHarness({ activeTool: 'wand', showToast: vi.fn(), compositor, beginWandBusyOverlay: begin }));
    act(() => result.current.onPointerDown(pointerDown(4, 4)));
    expect(selectionMath.load).toHaveBeenCalled();
    act(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', cancelable: true, bubbles: true })));
    expect(finish).toHaveBeenCalledOnce();
    await act(async () => { selectionMath.loaded = true; resolveLoad(selectionMath.module); });
    expect(read).not.toHaveBeenCalled();
    expect(finish).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
    useEditorStore.getState().setResourceBridge(null);
  });
});

describe('the canvas cursor agrees with the press before it happens', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      // Wide enough on screen to keep the plain crosshair; a tinier brush has its own cursor (`toolCursor.test.ts`).
      toolOptions: { ...useEditorStore.getState().toolOptions, brushSize: 16, cloneSourceArmed: false },
    });
  });
  afterEach(() => useEditorStore.getState().setResourceBridge(null));

  const blank = () => createBlankDocument(64, 64, 'agree');
  const cases: readonly [string, () => EditorDocument, string | null][] = [
    ['an unlocked pixel layer', blank, null],
    ['a locked pixel layer', () => { const b = blank(); return updateLayer(b, b.activeLayerId!, (layer) => ({ ...layer, locked: true })); }, 'locked'],
    ['a group', () => { const g = createGroupLayer({ name: 'Group', width: 64, height: 64 }); return replaceLayers(blank(), [g], g.id); }, 'not-pixels'],
    ['a text layer', () => textLayerDocument('agree-text', ['Title']), 'text'],
  ];

  it.each(cases)('brush over %s', (_name, make, kind) => {
    act(() => useEditorStore.getState().setDocument(make()));
    const bridge = useEditorStore.getState().resourceBridge;
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'brush' as const, showToast: vi.fn() } });
    expect(result.current.pressBlock?.kind ?? null).toBe(kind);
    expect(result.current.cursorClass).toBe(kind ? 'cursor-not-allowed' : 'cursor-crosshair');

    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    // The press starts a stroke (backs the layer up) exactly when the cursor allowed it.
    expect(vi.mocked(bridge!.copyLayer).mock.calls.length + vi.mocked(bridge!.stageLayerBackup ?? vi.fn()).mock.calls.length > 0).toBe(kind === null);
    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));
    unmount();
  });

  // The tools that stroke only layer pixels, on a layer with a mask: the cursor
  // refuses the mask exactly when the real press backs nothing up.
  const maskTools = ['dodgeBurn', 'sponge', 'blurSharpen', 'smudge', 'liquify'] as const;
  const backups = (bridge: LayerResourceBridge) => [bridge.copyLayer, bridge.copyMask, bridge.stageLayerBackup, bridge.beginLazyLayerBackup, bridge.beginLazyMaskBackup]
    .reduce((count, fn) => count + (fn ? vi.mocked(fn).mock.calls.length : 0), 0);
  const maskedDocument = () => { const b = blank(); return updateLayer(b, b.activeLayerId!, (layer) => ({ ...layer, hasMask: true })); };
  it.each(maskTools.flatMap((tool) => [[tool, 'mask'], [tool, 'layer']] as const))('%s pressed on the %s of a masked layer', (activeTool, kind) => {
    const made = maskedDocument();
    act(() => {
      useEditorStore.getState().setDocument(made);
      useEditorStore.getState().setActiveEditTarget({ layerId: made.activeLayerId!, kind });
    });
    const bridge = useEditorStore.getState().resourceBridge!;
    // A compositor whose layer read refuses: a layer press backs up, then stops.
    const compositor = { readLayerPixelsSrgb: () => null } as unknown as Compositor;
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool, showToast: vi.fn(), compositor } });
    expect(result.current.pressBlock?.kind ?? null).toBe(kind === 'mask' ? 'mask' : null);
    expect(result.current.cursorClass).toBe(kind === 'mask' ? 'cursor-not-allowed' : 'cursor-crosshair');
    const press = pointerDown(12, 12);
    act(() => result.current.onPointerDown(press));
    expect(backups(bridge) > 0, 'the press started a stroke').toBe(kind === 'layer');
    act(() => result.current.endPointer({ ...press, type: 'pointerup', buttons: 0 }));
    unmount();
  });

  it('Healing on a mask is refused by the press, as the cursor says', () => {
    const made = maskedDocument();
    act(() => {
      useEditorStore.getState().setDocument(made);
      useEditorStore.getState().setActiveEditTarget({ layerId: made.activeLayerId!, kind: 'mask' });
      useEditorStore.getState().updateToolOptions({ healAutomatic: true });
    });
    const showToast = vi.fn();
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'heal' as const, showToast, compositor: {} as unknown as Compositor } });
    expect(result.current.pressBlock?.kind).toBe('mask');
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledExactlyOnceWith(paintRefusalCopy.maskSelected, 'info', expect.objectContaining({ label: 'Edit Pixels' }));
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unmount();
  });

  it('shows the Clone source target while Alt is held, and the plain crosshair after', () => {
    act(() => useEditorStore.getState().setDocument(blank()));
    // With no source a Clone press is refused, so the cursor says so (toolPressBlock 'clone-source').
    const documentId = useEditorStore.getState().document?.id ?? '';
    act(() => useEditorStore.setState({ cloneSource: { documentId, point: { x: 4, y: 4 } } }));
    const { result, unmount } = renderHook(useHarness, { initialProps: { activeTool: 'clone' as const, showToast: vi.fn() } });
    expect(result.current.cursorClass).toBe('cursor-crosshair');
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
    expect(result.current.cursorClass).toBe('cursor-clone-source');
    act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false })); });
    expect(result.current.cursorClass).toBe('cursor-crosshair');
    act(() => useEditorStore.getState().updateToolOptions({ cloneSourceArmed: true }));
    expect(result.current.cursorClass).toBe('cursor-clone-source');
    unmount();
  });
});

describe('the Color Picker hover swatch', () => {
  beforeEach(() => {
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: { ...useEditorStore.getState().toolOptions, pickerSampleMerged: true, pickerSampleSize: 1 },
    });
  });
  afterEach(() => { useEditorStore.getState().setResourceBridge(null); vi.restoreAllMocks(); });

  function hover(x: number, y: number, buttons = 0): PointerEvent<HTMLElement> {
    return { ...pointerDown(x, y), type: 'pointermove', buttons } as PointerEvent<HTMLElement>;
  }

  it('shows the colour a click would pick, read without a GPU stall when the pointer settles, and never during a press', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
    const runFrames = async () => { const due = frames.splice(0); for (const callback of due) callback(performance.now()); await flush(); };
    const settle = async () => { vi.runOnlyPendingTimers(); await runFrames(); };
    let clock = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const pixels = (rect: { w: number; h: number }) => ({
      data: new Uint8Array(rect.w * rect.h * 4).fill(0).map((_, index) => [0x33, 0x66, 0x99, 0xff][index % 4]!),
      width: rect.w,
      height: rect.h,
    });
    // The click's synchronous read; the hover must never reach it.
    const captureCompositeRectSample = vi.fn();
    let release: (() => void) | null = null;
    let hold = false;
    const readCompositeRegionPixelsSrgbAsync = vi.fn((_document: unknown, rect: { w: number; h: number }) => hold
      ? new Promise((resolve) => { release = () => resolve(pixels(rect)); })
      : Promise.resolve(pixels(rect)));
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'loupe')));
    const { result, unmount } = renderHook(useHarness, {
      initialProps: { activeTool: 'picker' as const, showToast: vi.fn(), compositor: { captureCompositeRectSample, readCompositeRegionPixelsSrgbAsync } as unknown as Compositor },
    });
    const loupe = globalThis.document.createElement('div');
    loupe.hidden = true;
    loupe.innerHTML = '<span data-picker-loupe-swatch></span><span data-picker-loupe-hex></span>';
    result.current.pickerLoupeRef.current = loupe;

    // The first move reads on the next frame; a second move in the same frame adds nothing.
    act(() => { result.current.onPointerMove(hover(10, 10)); result.current.onPointerMove(hover(11, 10)); });
    expect(readCompositeRegionPixelsSrgbAsync).not.toHaveBeenCalled();
    await runFrames();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(1);
    expect(readCompositeRegionPixelsSrgbAsync.mock.calls[0]![1]).toEqual({ x: 0, y: 0, w: 44, h: 43 });
    expect(loupe.hidden).toBe(false);
    expect(loupe.dataset.pickerLoupe).toBe('#336699');
    expect(loupe.querySelector('[data-picker-loupe-hex]')?.textContent).toBe('#336699');

    // Moving on soon after: the loupe redraws from the pixels it has, and reads again only once it settles.
    clock += 10;
    act(() => result.current.onPointerMove(hover(20, 20)));
    await runFrames();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(1);
    await settle();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(2);
    // Over the same document pixel it does not read again.
    clock += 300;
    act(() => result.current.onPointerMove(hover(20.4, 20.2)));
    await settle();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(2);

    // A read that lands after the pointer moved on shows the pixel under it now; the next settle reads again.
    hold = true;
    clock += 300;
    act(() => result.current.onPointerMove(hover(30, 30)));
    await settle();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(3);
    act(() => result.current.onPointerMove(hover(40, 40)));
    hold = false;
    release!();
    await flush();
    expect(loupe.style.transform).not.toBe('');
    await settle();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(4);
    expect(readCompositeRegionPixelsSrgbAsync.mock.calls[3]![1]).toEqual({ x: 8, y: 8, w: 56, h: 56 });

    // A press hides it, and off the photo it hides instead of showing a stale colour.
    act(() => result.current.onPointerMove(hover(40, 40, 1)));
    expect(loupe.hidden).toBe(true);
    clock += 100;
    act(() => result.current.onPointerMove(hover(200, 200)));
    await settle();
    expect(readCompositeRegionPixelsSrgbAsync).toHaveBeenCalledTimes(4);
    expect(loupe.hidden).toBe(true);
    expect(captureCompositeRectSample).not.toHaveBeenCalled();
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    unmount();
    vi.useRealTimers();
  });
});

describe('Magic Wand and Magnetic Lasso on locked layers and All Layers', () => {
  const realActiveRasterLayer: CanvasInteractionPorts['activeRasterLayer'] = (source) => {
    const layer = activeLayerOf(source);
    return layer?.type === 'raster' && !layer.locked ? layer : null;
  };

  function splitHalvesBuffer(width = 64, height = 64): { data: Uint8Array; width: number; height: number } {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = (y * width + x) * 4;
        const bright = x < width / 2 ? 240 : 16;
        data[index] = bright;
        data[index + 1] = bright;
        data[index + 2] = bright;
        data[index + 3] = 255;
      }
    }
    return { data, width, height };
  }

  function hover(x: number, y: number): PointerEvent<HTMLElement> {
    return { ...pointerDown(x, y), type: 'pointermove', buttons: 0 } as PointerEvent<HTMLElement>;
  }

  function canvasClick(x: number, y: number, detail = 1): ReactMouseEvent<HTMLElement> {
    const target = globalThis.document.createElement('div');
    target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
    return {
      type: 'click',
      button: 0,
      detail,
      clientX: x,
      clientY: y,
      currentTarget: target,
      preventDefault: vi.fn(),
    } as unknown as ReactMouseEvent<HTMLElement>;
  }

  beforeEach(() => {
    const math = { computeWandSelection, computeReducedWandPreview: vi.fn() };
    selectionMath.loaded = true;
    selectionMath.module = math;
    selectionMath.load.mockResolvedValue(math);
    useEditorStore.getState().setDocument(null);
    useEditorStore.setState({
      resourceBridge: resourceBridge(),
      viewport: { zoom: 1, panX: 0, panY: 0 },
      toolOptions: {
        ...useEditorStore.getState().toolOptions,
        wandAntialias: false,
        wandContiguous: true,
        wandCriterion: 'composite',
        wandDiagonal: false,
        wandFeather: 0,
        wandPreview: true,
        wandSampleMerged: false,
        wandThreshold: 15,
        magneticSampleMerged: false,
      },
    });
  });

  afterEach(() => {
    useEditorStore.getState().setResourceBridge(null);
    vi.restoreAllMocks();
  });

  it('previews and selects with Magic Wand on a locked raster layer', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

    const blank = createBlankDocument(64, 64, 'locked-wand');
    const locked = updateLayer(blank, blank.activeLayerId!, (layer) => ({ ...layer, locked: true }));
    act(() => useEditorStore.getState().setDocument(locked));

    const pixels = splitHalvesBuffer();
    const readLayerPixelsSrgb = vi.fn(() => pixels);
    const readCompositePixelsSrgb = vi.fn(() => pixels);
    const compositor = { readLayerPixelsSrgb, readCompositePixelsSrgb } as unknown as Compositor;
    const showToast = vi.fn();

    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: {
        activeTool: 'wand' as const,
        showToast,
        compositor,
        activeRasterLayer: realActiveRasterLayer,
      },
    });

    act(() => result.current.interaction.onPointerMove(hover(8, 12)));
    await act(async () => {
      const due = frames.splice(0);
      for (const callback of due) callback(0);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 64 });
    expect(readLayerPixelsSrgb).toHaveBeenCalled();

    act(() => result.current.interaction.onPointerDown(pointerDown(8, 12)));
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 64 });
    expect(showToast).not.toHaveBeenCalled();

    unmount();
  });

  it('outlines what a Bucket click would fill, inside the selection only, until the click', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const runFrames = () => act(async () => {
      for (const callback of frames.splice(0)) callback(0);
      await Promise.resolve();
      await Promise.resolve();
    });
    const blank = createBlankDocument(64, 64, 'bucket-hover');
    const selection = rasterizeRectangle({ x: 4, y: 6, w: 40, h: 20 }, { width: 64, height: 64, antialias: false });
    act(() => {
      useEditorStore.getState().setDocument({ ...blank, selection });
      useEditorStore.getState().setActiveTool('bucket');
      useEditorStore.getState().updateToolOptions({ bucketAntialias: false, bucketSampleMerged: false, fillOpacity: 100 });
    });
    const pixels = splitHalvesBuffer();
    const compositor = { readLayerPixelsSrgb: vi.fn(() => pixels), readCompositePixelsSrgb: vi.fn(() => pixels) } as unknown as Compositor;
    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: { activeTool: 'bucket' as const, showToast: vi.fn(), compositor, activeRasterLayer: realActiveRasterLayer },
    });

    act(() => result.current.interaction.onPointerMove(hover(8, 12)));
    await runFrames();
    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 4, y: 6, w: 28, h: 20 });

    // At 0% a click paints nothing, so nothing is promised.
    act(() => useEditorStore.getState().updateToolOptions({ fillOpacity: 0 }));
    expect(result.current.state.wandPreviewSelection).toBeNull();
    act(() => useEditorStore.getState().updateToolOptions({ fillOpacity: 100 }));
    act(() => result.current.interaction.onPointerMove(hover(8, 12)));
    await runFrames();
    expect(result.current.state.wandPreviewSelection).not.toBeNull();

    act(() => result.current.interaction.onPointerDown(pointerDown(8, 12)));
    await runFrames();
    expect(result.current.state.wandPreviewSelection).toBeNull();
    unmount();
  });

  it('says why a Bucket click beyond the layer fills nothing', () => {
    const blank = createBlankDocument(64, 64, 'bucket-outside');
    const small = updateLayer(blank, blank.activeLayerId!, (layer) => ({ ...layer, offset: { x: 40, y: 0 } }));
    act(() => {
      useEditorStore.getState().setDocument(small);
      useEditorStore.getState().setActiveTool('bucket');
      useEditorStore.getState().updateToolOptions({ bucketSampleMerged: false, fillOpacity: 100 });
    });
    const { history } = useEditorStore.getState();
    const showToast = vi.fn();
    const compositor = { readLayerPixelsSrgb: vi.fn(() => splitHalvesBuffer()) } as unknown as Compositor;
    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: { activeTool: 'bucket' as const, showToast, compositor, activeRasterLayer: realActiveRasterLayer },
    });
    act(() => result.current.interaction.onPointerDown(pointerDown(8, 12)));
    expect(showToast).toHaveBeenCalledExactlyOnceWith(BUCKET_OUTSIDE_LAYER_HINT, 'info');
    expect(useEditorStore.getState().history).toBe(history);
    unmount();
  });

  it('outlines what a Bucket Fill click would paint, inside the selection, and drops it for Alt', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const runFrames = () => act(async () => {
      for (const callback of frames.splice(0)) callback(0);
      for (let turn = 0; turn < 6; turn += 1) await Promise.resolve();
    });
    const data = new Float32Array(64 * 64);
    for (let y = 10; y < 30; y += 1) data.fill(1, y * 64 + 20, y * 64 + 50);
    const selection = { id: 'box', width: 64, height: 64, data, bounds: { x: 20, y: 10, w: 30, h: 20 }, feather: 0 };
    act(() => useEditorStore.getState().setDocument({ ...createBlankDocument(64, 64, 'bucket-preview'), selection }));
    act(() => useEditorStore.getState().updateToolOptions({
      bucketAntialias: false, bucketContiguous: true, bucketSampleMerged: false, bucketThreshold: 15, fillOpacity: 100,
    }));
    const pixels = splitHalvesBuffer();
    const compositor = { readLayerPixelsSrgb: vi.fn(() => pixels), readCompositePixelsSrgb: vi.fn(() => pixels) } as unknown as Compositor;
    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: { activeTool: 'bucket' as const, showToast: vi.fn(), compositor, activeRasterLayer: realActiveRasterLayer },
    });

    act(() => result.current.interaction.onPointerMove(hover(24, 12)));
    await runFrames();
    // The bright half ends at 32; the selection starts at 20.
    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 20, y: 10, w: 12, h: 20 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);

    // A threshold that takes in both halves shows at once, with the pointer at rest.
    act(() => useEditorStore.getState().updateToolOptions({ bucketThreshold: 255 }));
    await runFrames();
    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 20, y: 10, w: 30, h: 20 });

    // Alt picks a colour instead, so nothing would be filled.
    act(() => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Alt', altKey: true })); });
    expect(result.current.state.wandPreviewSelection).toBeNull();
    act(() => { window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Alt', altKey: false })); });

    // At 0% opacity a click paints nothing, so no outline promises otherwise.
    act(() => useEditorStore.getState().updateToolOptions({ fillOpacity: 0 }));
    act(() => result.current.interaction.onPointerMove(hover(26, 12)));
    await runFrames();
    expect(result.current.state.wandPreviewSelection).toBeNull();
    act(() => useEditorStore.getState().updateToolOptions({ fillOpacity: 100 }));
    unmount();
  });

  it('keeps the Magic Wand outline on screen between pointer moves, but drops it at once on an options change or leave', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    const runFrames = () => act(async () => {
      const due = frames.splice(0);
      for (const callback of due) callback(0);
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => useEditorStore.getState().setDocument(createBlankDocument(64, 64, 'wand-blink')));
    const pixels = splitHalvesBuffer();
    const compositor = { readLayerPixelsSrgb: vi.fn(() => pixels), readCompositePixelsSrgb: vi.fn(() => pixels) } as unknown as Compositor;
    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: { activeTool: 'wand' as const, showToast: vi.fn(), compositor, activeRasterLayer: realActiveRasterLayer },
    });

    act(() => result.current.interaction.onPointerMove(hover(8, 12)));
    await runFrames();
    const left = result.current.state.wandPreviewSelection;
    expect(left?.bounds).toEqual({ x: 0, y: 0, w: 32, h: 64 });

    // Moving to the other half: the left outline stays until the right one is ready.
    act(() => result.current.interaction.onPointerMove(hover(48, 20)));
    expect(result.current.state.wandPreviewSelection).toBe(left);
    await runFrames();
    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 32, y: 0, w: 32, h: 64 });

    // A tolerance change makes the shown outline stale: it goes at once.
    act(() => useEditorStore.getState().updateToolOptions({ wandThreshold: 40 }));
    expect(result.current.state.wandPreviewSelection).toBeNull();
    await runFrames();
    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 32, y: 0, w: 32, h: 64 });

    act(() => result.current.interaction.clearPointerCursor());
    expect(result.current.state.wandPreviewSelection).toBeNull();
    unmount();
  });

  it('previews and selects with Magic Wand Sample All Layers while an adjustment layer is active', async () => {
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => frames.push(callback));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);

    const blank = createBlankDocument(64, 64, 'adj-wand-merged');
    const adjustment = createAdjustmentLayer({ name: 'Exposure', width: 64, height: 64, effects: [] });
    const withAdjustment = replaceLayers(blank, [...blank.layers, adjustment], adjustment.id);
    act(() => {
      useEditorStore.getState().setDocument(withAdjustment);
      useEditorStore.getState().updateToolOptions({ wandSampleMerged: true });
    });

    const pixels = splitHalvesBuffer();
    const readLayerPixelsSrgb = vi.fn(() => pixels);
    const readCompositePixelsSrgb = vi.fn(() => pixels);
    const compositor = { readLayerPixelsSrgb, readCompositePixelsSrgb } as unknown as Compositor;
    const showToast = vi.fn();

    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: {
        activeTool: 'wand' as const,
        showToast,
        compositor,
        activeRasterLayer: realActiveRasterLayer,
      },
    });

    act(() => result.current.interaction.onPointerMove(hover(48, 20)));
    await act(async () => {
      const due = frames.splice(0);
      for (const callback of due) callback(0);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(result.current.state.wandPreviewSelection?.bounds).toEqual({ x: 32, y: 0, w: 32, h: 64 });
    expect(readCompositePixelsSrgb).toHaveBeenCalled();
    expect(readLayerPixelsSrgb).not.toHaveBeenCalled();

    act(() => result.current.interaction.onPointerDown(pointerDown(48, 20)));
    expect(useEditorStore.getState().document?.selection?.bounds).toEqual({ x: 32, y: 0, w: 32, h: 64 });
    expect(showToast).not.toHaveBeenCalled();

    unmount();
  });

  it('shows a helpful toast when Magic Wand clicks a non-raster layer with Sample All Layers off', () => {
    const blank = createBlankDocument(64, 64, 'adj-wand-layer');
    const adjustment = createAdjustmentLayer({ name: 'Exposure', width: 64, height: 64, effects: [] });
    const withAdjustment = replaceLayers(blank, [...blank.layers, adjustment], adjustment.id);
    act(() => {
      useEditorStore.getState().setDocument(withAdjustment);
      useEditorStore.getState().updateToolOptions({ wandSampleMerged: false });
    });

    const pixels = splitHalvesBuffer();
    const compositor = {
      readLayerPixelsSrgb: vi.fn(() => pixels),
      readCompositePixelsSrgb: vi.fn(() => pixels),
    } as unknown as Compositor;
    const showToast = vi.fn();

    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: {
        activeTool: 'wand' as const,
        showToast,
        compositor,
        activeRasterLayer: realActiveRasterLayer,
      },
    });

    act(() => result.current.interaction.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledWith('Select a pixel layer, or switch Sample to All layers.', 'info');
    expect(useEditorStore.getState().document?.selection).toBeNull();

    unmount();
  });

  it('snaps Magnetic Lasso to edges on a locked raster layer', () => {
    const blank = createBlankDocument(64, 64, 'locked-magnetic');
    const locked = updateLayer(blank, blank.activeLayerId!, (layer) => ({ ...layer, locked: true }));
    act(() => {
      useEditorStore.getState().setActiveTool('magneticLasso');
      useEditorStore.getState().setDocument(locked);
    });

    const pixels = splitHalvesBuffer();
    const readLayerPixelsSrgb = vi.fn(() => pixels);
    const readCompositePixelsSrgb = vi.fn(() => pixels);
    const compositor = { readLayerPixelsSrgb, readCompositePixelsSrgb } as unknown as Compositor;
    const showToast = vi.fn();

    const { result, unmount } = renderHook(useHarnessWithState, {
      initialProps: {
        activeTool: 'magneticLasso' as const,
        showToast,
        compositor,
        activeRasterLayer: realActiveRasterLayer,
      },
    });

    // Place first anchor near the vertical brightness edge at x=32, then second anchor below it.
    act(() => {
      result.current.interaction.onPointerDown(pointerDown(32, 10));
      result.current.interaction.onCanvasClick(canvasClick(32, 10));
    });
    act(() => {
      result.current.interaction.onPointerDown(pointerDown(32, 40));
      result.current.interaction.onCanvasClick(canvasClick(32, 40));
    });

    expect(readLayerPixelsSrgb).toHaveBeenCalled();
    const draft = result.current.state.interaction;
    expect(draft?.type).toBe('magneticLasso');
    if (draft?.type === 'magneticLasso') {
      // A livewire-snapped segment traces pixel-by-pixel (>2 points), whereas a failed session falls back to a 2-point straight line.
      expect(draft.segments).toHaveLength(1);
      expect(draft.segments[0]!.length).toBeGreaterThan(2);
    }

    unmount();
  });
});
