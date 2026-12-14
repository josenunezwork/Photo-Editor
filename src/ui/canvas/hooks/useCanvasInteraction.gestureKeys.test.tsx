// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizePolygon } from '@/model/Selection';
import { type LayerResourceBridge, useEditorStore, type EditorState } from '@/state/editorStore';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';

// Keys pressed while a canvas gesture is still in flight: the polygon lasso
// draft, a Text tool placement drag, and a Move tool drag.

function Canvas({ beginInlineTextPlacement }: { readonly beginInlineTextPlacement?: CanvasInteractionPorts['beginInlineTextPlacement'] }) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: false, snapToGuides: false,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    beginInlineTextPlacement,
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
  };
  const handlers = useCanvasInteraction(ports);
  const draft = state.interaction;
  return (
    <section
      aria-label="Canvas"
      data-interaction={draft?.type ?? 'none'}
      data-vertices={draft?.type === 'lasso' ? draft.points.length : 0}
      onClick={handlers.onCanvasClick}
      onDoubleClick={handlers.onCanvasDoubleClick}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.endPointer}
      onPointerCancel={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openCanvas(activeTool: EditorState['activeTool'], beginInlineTextPlacement?: CanvasInteractionPorts['beginInlineTextPlacement']) {
  useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Gesture keys'));
  useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon', selectionMode: 'replace', featherRadius: 0 });
  // The editor keymap is suspended while the Project Hub is open.
  useEditorStore.setState({ activeTool, hubOpen: false, experienceMode: 'pro', viewport: { zoom: 1, panX: 0, panY: 0 } });
  render(<Canvas beginInlineTextPlacement={beginInlineTextPlacement} />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return canvas;
}

type Position = readonly [number, number];

function pointer(canvas: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', [clientX, clientY]: Position) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerup' ? 0 : 1, detail: 0,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function click(canvas: HTMLElement, point: Position) {
  pointer(canvas, 'pointerdown', point);
  pointer(canvas, 'pointerup', point);
  fireEvent.click(canvas, { detail: 1, clientX: point[0], clientY: point[1] });
}

function key(init: KeyboardEventInit) {
  const event = new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init });
  act(() => { window.dispatchEvent(event); });
  return event;
}

function bridgeRecorder() {
  return {
    createLayer: vi.fn(), duplicateLayer: vi.fn(), disposeLayer: vi.fn(), disposeBackup: vi.fn(),
    flipLayer: vi.fn(), rotateLayer: vi.fn(), clearLayer: vi.fn(), createMask: vi.fn(), deleteMask: vi.fn(),
    copyLayer: vi.fn(), restoreLayer: vi.fn(), replaceLayer: vi.fn(), copyMask: vi.fn(), restoreMask: vi.fn(), replaceMask: vi.fn(), uploadMask: vi.fn(), applyMask: vi.fn(),
    applyCoverage: vi.fn<LayerResourceBridge['applyCoverage']>(), applyCoverageRegion: vi.fn(), applyImage: vi.fn(), applyDisplacementWarp: vi.fn(), resampleDrawable: vi.fn(),
    applySelectionCoverage: vi.fn<NonNullable<LayerResourceBridge['applySelectionCoverage']>>(() => true),
    invalidateEffectCache: vi.fn(), invalidateEffectCaches: vi.fn(), captureHistogram: vi.fn(() => null), captureCompositeSample: vi.fn(() => null), getPerfStats: vi.fn(() => null), runBenchmark: vi.fn(() => null),
  } satisfies LayerResourceBridge;
}

const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);
const corners = [[10, 10], [50, 10], [50, 50], [10, 50]] as const;

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setResourceBridge(null);
});

describe('Backspace in a polygon lasso draft', () => {
  it('removes the last point, and Enter then commits the shorter polygon', () => {
    const canvas = openCanvas('lasso');
    corners.forEach((point) => click(canvas, point));
    expect(canvas.dataset.vertices).toBe('4');

    expect(key({ key: 'Backspace' }).defaultPrevented).toBe(true);
    expect(canvas.dataset.vertices).toBe('3');
    expect(undoLabels()).toEqual([]);

    key({ key: 'Enter' });
    expect(canvas.dataset.vertices).toBe('0');
    expect(undoLabels()).toEqual(['Polygon lasso select']);
    const expected = rasterizePolygon(corners.slice(0, 3).map(([x, y]) => ({ x, y })), { width: 100, height: 100, antialias: true });
    expect(useEditorStore.getState().document?.selection?.data).toEqual(expected.data);
  });

  it('keeps the double-click finish working after a point is removed', () => {
    const canvas = openCanvas('lasso');
    corners.forEach((point) => click(canvas, point));
    key({ key: 'Delete' });
    expect(canvas.dataset.vertices).toBe('3');
    // The second click of a double-click lands on the last accepted vertex.
    pointer(canvas, 'pointerdown', corners[2]);
    pointer(canvas, 'pointerup', corners[2]);
    fireEvent.click(canvas, { detail: 2, clientX: corners[2][0], clientY: corners[2][1] });
    expect(canvas.dataset.vertices).toBe('0');
    expect(undoLabels()).toEqual(['Polygon lasso select']);
  });

  it('abandons the draft at the last point without editing the document', () => {
    const canvas = openCanvas('lasso');
    const before = useEditorStore.getState().document;
    click(canvas, corners[0]);
    expect(canvas.dataset.vertices).toBe('1');
    key({ key: 'Backspace' });
    expect(canvas.dataset.interaction).toBe('none');
    expect(useEditorStore.getState().document).toBe(before);
    expect(undoLabels()).toEqual([]);
  });
});

describe('Text tool placement drag', () => {
  it('Escape mid-drag cancels the box, and the release opens nothing', () => {
    const begin = vi.fn();
    const canvas = openCanvas('text', begin);
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 40]);
    expect(canvas.dataset.interaction).toBe('text-placement');
    expect(key({ key: 'Escape' }).defaultPrevented).toBe(true);
    expect(canvas.releasePointerCapture).toHaveBeenCalledWith(1);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(begin).not.toHaveBeenCalled();
  });

  it('a tool switch mid-drag drops the box, and the release opens nothing', () => {
    const begin = vi.fn();
    const canvas = openCanvas('text', begin);
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 40]);
    act(() => { useEditorStore.getState().setActiveTool('brush'); });
    expect(canvas.dataset.interaction).toBe('none');
    pointer(canvas, 'pointerup', [60, 40]);
    expect(begin).not.toHaveBeenCalled();
  });

  it('still opens a box on an ordinary release', () => {
    const begin = vi.fn();
    const canvas = openCanvas('text', begin);
    pointer(canvas, 'pointerdown', [10, 10]);
    pointer(canvas, 'pointermove', [60, 40]);
    pointer(canvas, 'pointerup', [60, 40]);
    expect(begin).toHaveBeenCalledTimes(1);
  });
});

describe('Keys during a Move tool drag', () => {
  it('ArrowRight mid-drag does not nudge: the release records one Move layer that Undo reverses', () => {
    const canvas = openCanvas('move');
    const before = useEditorStore.getState().document;
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [60, 55]);

    expect(key({ key: 'ArrowRight' }).defaultPrevented).toBe(true);
    expect(undoLabels()).toEqual([]);

    pointer(canvas, 'pointerup', [60, 55]);
    expect(undoLabels()).toEqual(['Move layer']);
    expect(activeLayerOf(useEditorStore.getState().document)?.offset).toEqual({ x: 10, y: 5 });

    act(() => useEditorStore.getState().undo());
    expect(activeLayerOf(useEditorStore.getState().document)?.offset).toEqual(activeLayerOf(before)?.offset);
    expect(undoLabels()).toEqual([]);
  });

  it('Alt+Backspace mid-drag adds no History entry', () => {
    const canvas = openCanvas('move');
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge });
    pointer(canvas, 'pointerdown', [50, 50]);
    pointer(canvas, 'pointermove', [60, 55]);

    expect(key({ key: 'Backspace', altKey: true }).defaultPrevented).toBe(true);
    expect(undoLabels()).toEqual([]);
    expect(bridge.applyCoverage).not.toHaveBeenCalled();
    expect(bridge.applySelectionCoverage).not.toHaveBeenCalled();

    pointer(canvas, 'pointerup', [60, 55]);
    expect(undoLabels()).toEqual(['Move layer']);
  });

  it('Alt+Backspace with no drag still fills the layer', () => {
    openCanvas('move');
    const bridge = bridgeRecorder();
    useEditorStore.setState({ resourceBridge: bridge });
    key({ key: 'Backspace', altKey: true });
    expect(undoLabels()).toEqual(['Fill with Foreground Color']);
  });
});
