// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument, updateLayer } from '@/model/Document';
import { activeLayerOf, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { expectEscapeLeavesNoTrace, seedRedoStep } from '@/test/cancelledGesture';
import { transformCorners, type LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';

const viewport = { zoom: 0.75, panX: 100, panY: 100 };

function Canvas() {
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
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor,
    activeRasterLayer: (source) => {
      const layer = activeLayerOf(source);
      return layer?.type === 'raster' && !layer.locked ? layer : null;
    },
  };
  const gestures = useCanvasInteraction(ports);
  return (
    <section
      aria-label="Canvas"
      data-transform={state.interaction?.type === 'transform' ? state.interaction.mode : undefined}
      className={gestures.cursorClass}
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={(event) => gestures.endPointer(event)}
      onPointerCancel={(event) => gestures.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openCanvas(overrides: Partial<Layer> = {}, activeTool: 'transform' | 'move' | 'marquee' = 'transform') {
  const document = createBlankDocument(200, 200);
  const before = updateLayer(document, document.activeLayerId!, (layer) => ({ ...layer, ...overrides }));
  useEditorStore.getState().setDocument(before);
  // The editor keymap is suspended while the Project Hub is open.
  useEditorStore.setState({ activeTool, viewport, hubOpen: false });
  render(<Canvas />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return { canvas, before, layer: activeLayerOf(before)! };
}

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  point: LocalPoint,
  button = 0,
  modifiers: Pick<MouseEventInit, 'shiftKey'> = {},
) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    ...modifiers,
    bubbles: true, cancelable: true, button, buttons: type === 'pointerup' ? 0 : button === 1 ? 4 : 1,
    clientX: point.x * viewport.zoom + viewport.panX,
    clientY: point.y * viewport.zoom + viewport.panY,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

/** A drag draws on the next frame and reaches the store once the pointer rests; both happen here. */
const rest = () => act(() => { vi.advanceTimersByTime(1000); });

const offsetNow = () => activeLayerOf(useEditorStore.getState().document)?.offset;
const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  useEditorStore.getState().setDocument(null);
});

describe('Move tool drag', () => {
  it('lands the layer on whole document pixels when the view is zoomed out', () => {
    const { canvas } = openCanvas({}, 'move');

    pointer(canvas, 'pointerdown', { x: 100, y: 100 });
    // One screen pixel is 1.33 document px at this zoom, so raw deltas are fractional.
    pointer(canvas, 'pointermove', { x: 110.4, y: 97.3 });
    pointer(canvas, 'pointerup', { x: 110.4, y: 97.3 });

    expect(offsetNow()).toEqual({ x: 10, y: -3 });
    expect(undoLabels()).toEqual(['Move layer']);
  });

  it('keeps the locked axis exactly where it started under Shift', () => {
    const { canvas } = openCanvas({ offset: { x: 4.5, y: 7.25 } }, 'move');

    pointer(canvas, 'pointerdown', { x: 100, y: 100 });
    pointer(canvas, 'pointermove', { x: 130.2, y: 104 }, 0, { shiftKey: true });
    pointer(canvas, 'pointerup', { x: 130.2, y: 104 }, 0, { shiftKey: true });

    expect(offsetNow()).toEqual({ x: 35, y: 7.25 });
  });

  it('Escape puts the layer back and the release commits nothing', () => {
    const { canvas } = openCanvas({}, 'move');
    seedRedoStep();
    vi.useFakeTimers();
    expectEscapeLeavesNoTrace({
      drag: () => { pointer(canvas, 'pointerdown', { x: 100, y: 100 }); pointer(canvas, 'pointermove', { x: 140, y: 120 }); rest(); },
      release: () => { pointer(canvas, 'pointermove', { x: 150, y: 130 }); rest(); pointer(canvas, 'pointerup', { x: 150, y: 130 }); },
    });
  });
});

describe('Free Transform drag', () => {
  it.each([
    ['quad-move', { x: 100, y: 80 }],
    ['corner', { x: 160, y: 120 }],
    ['rotate', { x: 192, y: 152 }],
  ])('Escape during a %s drag leaves the layer and History as they were', (mode, start) => {
    const { canvas } = openCanvas({ offset: { x: 40, y: 40 }, size: { w: 120, h: 80 } });
    seedRedoStep();
    vi.useFakeTimers();
    const to = (travel: number) => ({ x: start.x - travel, y: start.y + travel / 2 });
    expectEscapeLeavesNoTrace({
      drag: () => {
        pointer(canvas, 'pointerdown', start);
        expect(canvas.dataset.transform).toBe(mode);
        pointer(canvas, 'pointermove', to(20));
        pointer(canvas, 'pointermove', to(40));
        rest();
      },
      release: () => { pointer(canvas, 'pointermove', to(50)); rest(); pointer(canvas, 'pointerup', to(50)); },
    });
  });
});

describe('Free Transform hover cursor', () => {
  const hover = (canvas: HTMLElement, point: LocalPoint) => fireEvent(canvas, Object.assign(new MouseEvent('pointermove', {
    bubbles: true, cancelable: true, buttons: 0,
    clientX: point.x * viewport.zoom + viewport.panX, clientY: point.y * viewport.zoom + viewport.panY,
  }), { pointerId: 1, pointerType: 'mouse' }));

  it('names the gesture under the pointer before any press', () => {
    const { canvas, layer } = openCanvas({ offset: { x: 40, y: 40 }, size: { w: 120, h: 80 } });
    const [topLeft, topRight, bottomRight] = transformCorners(layer);
    const slop = 10 / viewport.zoom;

    hover(canvas, { x: bottomRight.x + slop * 0.7, y: bottomRight.y + slop * 0.7 });
    expect(canvas.className).toBe('cursor-crop-nwse');
    hover(canvas, { x: topRight.x - slop, y: topRight.y });
    expect(canvas.className).toBe('cursor-crop-nesw');
    // A third of the way along the top side, well away from the midpoint handle.
    hover(canvas, { x: topLeft.x + 30, y: topLeft.y });
    expect(canvas.className).toBe('cursor-crop-ns');
    hover(canvas, { x: bottomRight.x + 24 / viewport.zoom, y: bottomRight.y + 24 / viewport.zoom });
    expect(canvas.className).toMatch(/^cursor-rotate-\d+$/u);
    hover(canvas, { x: 100, y: 80 });
    expect(canvas.className).toBe('cursor-crop-move');
    // Far from the box a press still turns it, by the nearest corner.
    hover(canvas, { x: 100, y: 190 });
    expect(canvas.className).toMatch(/^cursor-rotate-/);
  });
});

describe('Elliptical Marquee clipped at image edges', () => {
  it('commits a true semicircle clipped at x=0 instead of squashing into a narrow oval', () => {
    useEditorStore.getState().updateToolOptions({
      marqueeShape: 'ellipse',
      marqueeStyle: 'normal',
      marqueeAspectRatio: 'free',
      selectionMode: 'replace',
      featherRadius: 0,
    });
    const { canvas } = openCanvas({}, 'marquee');

    // Start inside the photo at (50, 50) and drag past the left edge to (-50, 150):
    // unclamped circle centered at (0, 100) with radius 50 (rect = -50, 50, 100, 100).
    pointer(canvas, 'pointerdown', { x: 50, y: 50 });
    pointer(canvas, 'pointermove', { x: -50, y: 150 });
    pointer(canvas, 'pointerup', { x: -50, y: 150 });

    const selection = useEditorStore.getState().document?.selection;
    expect(selection?.bounds).toEqual({ x: 0, y: 50, w: 50, h: 100 });
    // On a true r=50 semicircle centered at (0, 100), pixel (0, 60) lies well inside
    // (half-chord = sqrt(50^2 - 40^2) = 30), whereas a squashed rx=25 oval leaves it empty.
    expect(selection!.data[60 * 200 + 0]).toBe(1);
    expect(selection!.data[60 * 200 + 25]).toBe(1);
    expect(undoLabels()).toEqual(['Marquee select']);
  });
});
