// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

// The Shape tool's drag box is the geometry both the rubber band
// (`CanvasView` calls `shapePathFromRect(kind, interaction.rect)`) and the
// commit read, so the box is published on the element for the test to see.
const showToast = vi.fn();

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
    openImageInDocumentTab: async () => undefined, showToast, setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null, showZoomReadout: vi.fn(), setViewport: editor.setViewport,
    zoomAtPoint: editor.zoomAtPoint, addGuide: editor.addGuide, moveGuide: editor.moveGuide,
    deleteGuide: editor.deleteGuide, applySelection: editor.applySelection,
    previewDocument: editor.previewDocument, commitDocumentChange: editor.commitDocumentChange,
    executeManualDocumentGeometry: vi.fn(), commitCompletedResourceCommand: editor.commitCompletedResourceCommand,
    setForegroundColor: editor.setForegroundColor, setBackgroundColor: editor.setBackgroundColor,
    recordPickedColor: editor.recordPickedColor, activeRasterLayer: activeLayerOf,
  };
  const handlers = useCanvasInteraction(ports);
  const shape = state.interaction?.type === 'shape' ? state.interaction : null;

  return (
    <section
      aria-label="Canvas"
      data-shape-rect={shape ? JSON.stringify(shape.rect) : ''}
      id="canvas-workspace"
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={handlers.endPointer}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

type Point = readonly [number, number];

interface Modifiers {
  readonly shiftKey?: boolean;
  readonly altKey?: boolean;
}

function pointer(canvas: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', [clientX, clientY]: Point, modifiers: Modifiers = {}) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    bubbles: true, cancelable: true, clientX, clientY, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...modifiers,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function openCanvas(shapeKind: 'line' | 'rect' = 'line') {
  useEditorStore.getState().updateToolOptions({ shapeKind });
  useEditorStore.getState().setActiveTool('shape');
  render(<Canvas />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return canvas;
}

/** Press, move halfway, move to the end, and report the live drag box just before release. */
function drag(canvas: HTMLElement, start: Point, end: Point, modifiers: Modifiers = {}) {
  pointer(canvas, 'pointerdown', start, modifiers);
  pointer(canvas, 'pointermove', [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2], modifiers);
  pointer(canvas, 'pointermove', end, modifiers);
  const live = JSON.parse(canvas.dataset.shapeRect || 'null') as { x: number; y: number; w: number; h: number } | null;
  pointer(canvas, 'pointerup', end, modifiers);
  return live;
}

function committedSubpaths() {
  return activeLayerOf(useEditorStore.getState().document)?.vector?.shapes[0]?.path.subpaths;
}

function line(from: Point, to: Point) {
  return [{ closed: false, anchors: [{ x: from[0], y: from[1] }, { x: to[0], y: to[1] }] }];
}

describe('Shape tool line direction', () => {
  beforeEach(() => {
    showToast.mockClear();
    useEditorStore.getState().setDocument(createBlankDocument(100, 100, 'Line direction'));
    useEditorStore.setState({
      activeTool: 'move', experienceMode: 'pro', hubOpen: false,
      viewport: { zoom: 1, panX: 0, panY: 0 },
    });
  });

  afterEach(() => {
    cleanup();
    useEditorStore.getState().updateToolOptions({ shapeKind: 'rect' });
    useEditorStore.getState().setDocument(null);
  });

  it.each([
    ['up and to the right', [20, 80], [50, 20]],
    ['down and to the left', [50, 20], [20, 80]],
    ['up and to the left', [50, 80], [20, 20]],
    ['down and to the right', [20, 20], [50, 80]],
  ] as const)('previews and commits a line dragged %s from the press to the release', (_direction, start, end) => {
    const canvas = openCanvas();
    const before = useEditorStore.getState();

    const live = drag(canvas, start, end);

    expect(live).toEqual({ x: start[0], y: start[1], w: end[0] - start[0], h: end[1] - start[1] });
    expect(committedSubpaths()).toEqual(line(start, end));
    const after = useEditorStore.getState();
    expect(after.history.undoStack).toHaveLength(before.history.undoStack.length + 1);
    expect(after.history.undoStack.at(-1)?.label).toBe('Add shape layer');
    expect(showToast, 'the drawn shape is its own confirmation').not.toHaveBeenCalled();

    act(() => after.undo());
    expect(useEditorStore.getState().document).toEqual(before.document);
  });

  it.each([
    ['horizontal', [20, 40], [70, 40]],
    ['vertical', [40, 70], [40, 20]],
  ] as const)('commits a %s line even though its drag box has no area', (_axis, start, end) => {
    const canvas = openCanvas();

    drag(canvas, start, end);

    expect(committedSubpaths()).toEqual(line(start, end));
  });

  it('draws a line with its stroke when Fill and Stroke are both off, and still refuses a rectangle', () => {
    useEditorStore.getState().updateToolOptions({ vectorFillEnabled: false, vectorStrokeEnabled: false });
    try {
      const canvas = openCanvas();
      drag(canvas, [20, 40], [70, 40]);
      expect(committedSubpaths()).toEqual(line([20, 40], [70, 40]));
      expect(activeLayerOf(useEditorStore.getState().document)?.vector?.shapes[0]?.stroke.enabled).toBe(true);

      act(() => useEditorStore.getState().updateToolOptions({ shapeKind: 'rect' }));
      const before = useEditorStore.getState();
      drag(canvas, [10, 10], [40, 40]);
      expect(useEditorStore.getState().document).toBe(before.document);
    } finally {
      useEditorStore.getState().updateToolOptions({ vectorFillEnabled: true, vectorStrokeEnabled: false });
    }
  });

  it('refuses a press with no drag', () => {
    const canvas = openCanvas();
    const before = useEditorStore.getState();

    drag(canvas, [30, 30], [30, 30]);

    expect(useEditorStore.getState().document).toBe(before.document);
    expect(useEditorStore.getState().history).toBe(before.history);
  });

  it.each([
    ['a rising diagonal', [20, 80], [52, 22], [78, 22]],
    ['a falling-left diagonal', [70, 20], [40, 62], [28, 62]],
    ['the horizontal', [20, 50], [70, 58], [70, 50]],
    ['the vertical', [50, 80], [56, 30], [50, 30]],
  ] as const)('snaps a Shift drag to %s and keeps its direction', (_snap, start, end, snapped) => {
    const canvas = openCanvas();

    const live = drag(canvas, start, end, { shiftKey: true });

    expect(live).toEqual({ x: start[0], y: start[1], w: snapped[0] - start[0], h: snapped[1] - start[1] });
    expect(committedSubpaths()).toEqual(line(start, snapped));
  });

  it('centres an Alt drag on the press and keeps its direction', () => {
    const canvas = openCanvas();

    drag(canvas, [50, 50], [70, 30], { altKey: true });

    expect(committedSubpaths()).toEqual(line([30, 70], [70, 30]));
  });

  it('still normalizes the drag box of a closed shape', () => {
    const canvas = openCanvas('rect');

    const live = drag(canvas, [50, 80], [20, 20]);

    expect(live).toEqual({ x: 20, y: 20, w: 30, h: 60 });
    expect(committedSubpaths()?.[0]?.anchors[0]).toEqual({ x: 20, y: 20 });
  });
});
