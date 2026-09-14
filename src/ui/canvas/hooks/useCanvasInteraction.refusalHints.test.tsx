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
  updateLayer,
  type Document as EditorDocument,
} from '@/model/Document';
import {
  activeLayerOf,
  createRasterLayer,
  createSmartObjectContent,
  createTextContent,
} from '@/model/Layer';
import { type LayerResourceBridge, useEditorStore } from '@/state/editorStore';
import {
  liveContentPaintRefusalCopy,
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

function resourceBridge(): LayerResourceBridge {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(),
    replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn(), applyCoverageRegion: vi.fn<LayerResourceBridge['applyCoverageRegion']>(),
    applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null),
    captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

function pointerDown(x: number, y: number): PointerEvent<HTMLElement> {
  const target = globalThis.document.createElement('div');
  target.getBoundingClientRect = () => new DOMRect(0, 0, 64, 64);
  target.setPointerCapture = vi.fn();
  target.releasePointerCapture = vi.fn();
  target.hasPointerCapture = vi.fn(() => true);

  // React's generic PointerEvent is not constructible. The hook consumes only
  // these DOM event fields; the cast preserves that boundary without an `any`.
  return {
    type: 'pointerdown', button: 0, buttons: 1, clientX: x, clientY: y, currentTarget: target,
    pointerId: 23, pointerType: 'mouse', pressure: 0.5, preventDefault: vi.fn(),
  } as unknown as PointerEvent<HTMLElement>;
}

interface HarnessProps {
  readonly activeTool: CanvasInteractionPorts['activeTool'];
  readonly showToast: CanvasInteractionPorts['showToast'];
}

function useHarness(props: HarnessProps): ReturnType<typeof useCanvasInteraction> {
  const state = useCanvasInteractionState();
  // Subscribe so a document or active-layer change rerenders every routing port
  // together, exactly as CanvasView does.
  const editor = useEditorStore();
  const containerRef = useRef(globalThis.document.createElement('div'));
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef: useRef(null),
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

/**
 * A document whose named layers all carry live text, the last one active.
 * Built directly rather than through `addTextLayer`, whose command rasterizes
 * the glyphs through a real 2D context that jsdom does not provide.
 */
function textLayerDocument(id: string, names: readonly string[]): EditorDocument {
  const base = createBlankDocument(64, 64, id);
  const added = names.map((name) => {
    const layer = createRasterLayer({ name, width: base.width, height: base.height });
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
    expect(showToast).toHaveBeenLastCalledWith(liveContentPaintRefusalCopy('Subhead'), 'info');

    // A second stroke on the same layer stays quiet — one hint per target.
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(1);

    // A different text layer is a new situation, so the sentence is reachable.
    act(() => useEditorStore.getState().setActiveLayer(first));
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenLastCalledWith(liveContentPaintRefusalCopy('Headline'), 'info');
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(2);

    // So is another document, which this hook survives without remounting.
    act(() => useEditorStore.getState().setDocument(textLayerDocument('B', ['Caption'])));
    act(() => result.current.onPointerDown(pointerDown(12, 12)));
    expect(showToast).toHaveBeenCalledTimes(3);
    expect(showToast).toHaveBeenLastCalledWith(liveContentPaintRefusalCopy('Caption'), 'info');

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
