// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import { createHistoryState } from '@/state/history';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { Toolbar } from '@/ui/layout/Toolbar';
import { useHeldCombineMode } from '@/lib/selection/heldCombineMode';
import { TooltipProvider } from '@/ui/primitives';

import {
  useCanvasInteraction,
  useCanvasInteractionState,
  type CanvasInteractionPorts,
} from './useCanvasInteraction';

const VIEWPORT = { zoom: 1, panX: 0, panY: 0 };

function CanvasHarness() {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state,
    containerRef,
    compositorRef: useRef(null),
    dirtyRef: useRef(false),
    tabOperationBusyRef: useRef(false),
    document: editor.document,
    viewport: editor.viewport,
    activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget,
    toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor,
    backgroundColor: editor.backgroundColor,
    showRulers: false,
    showGuides: false,
    snapToGuides: false,
    openImageInDocumentTab: async () => undefined,
    showToast: vi.fn(),
    setCursor: editor.setCursor,
    beginInlineTextEdit: () => false,
    commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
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
    activeRasterLayer: activeLayerOf,
  };
  const handlers = useCanvasInteraction(ports);
  return (
    <section
      aria-label="Canvas"
      data-carried={state.selectionMoveRef.current ? 'yes' : 'no'}
      data-space-panning={state.spacePanning ? 'yes' : 'no'}
      id="canvas-workspace"
      onClick={handlers.onCanvasClick}
      onDoubleClick={handlers.onCanvasDoubleClick}
      onPointerDown={handlers.onPointerDown}
      onPointerMove={handlers.onPointerMove}
      onPointerUp={(event) => handlers.endPointer(event)}
      onPointerCancel={(event) => handlers.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function HeldMode() {
  return <output aria-label="Held mode">{useHeldCombineMode() ?? 'none'}</output>;
}

function mountEditor(tool: 'marquee' | 'lasso') {
  const doc = createBlankDocument(200, 150, 'Canvas Test');
  useEditorStore.setState({
    document: null,
    history: createHistoryState(),
    hubOpen: false,
    quickMaskActive: false,
    viewport: VIEWPORT,
  });
  useEditorStore.getState().setDocument(doc);
  useEditorStore.getState().setActiveTool(tool);
  useEditorStore.getState().updateToolOptions({
    selectionMode: 'replace',
    marqueeShape: 'rectangle',
    marqueeStyle: 'normal',
    marqueeAspectRatio: 'free',
    lassoMode: 'freehand',
    featherRadius: 0,
  });

  render(
    <TooltipProvider>
      <Toolbar />
      <CanvasHarness />
      <HeldMode />
    </TooltipProvider>,
  );

  const canvas = screen.getByRole('region', { name: 'Canvas' });
  screen.getByRole('toolbar', { name: 'Editor tools' }).scrollTo = vi.fn();
  let captured = false;
  canvas.setPointerCapture = vi.fn(() => { captured = true; });
  canvas.hasPointerCapture = () => captured;
  canvas.releasePointerCapture = vi.fn(() => { captured = false; });
  canvas.getClientRects = () => [{ width: 200, height: 150 }] as unknown as DOMRectList;
  return { canvas };
}

function pointerEvent(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  point: LocalPoint,
  modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {},
) {
  act(() => {
    fireEvent(
      canvas,
      Object.assign(
        new MouseEvent(type, {
          ...modifiers,
          bubbles: true,
          cancelable: true,
          button: 0,
          buttons: type === 'pointerup' || type === 'pointercancel' ? 0 : 1,
          clientX: point.x,
          clientY: point.y,
        }),
        { pointerId: 1, pointerType: 'mouse' },
      ),
    );
  });
}

function clickCanvas(canvas: HTMLElement, point: LocalPoint, detail = 1, modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {}) {
  pointerEvent(canvas, 'pointerdown', point, modifiers);
  pointerEvent(canvas, 'pointerup', point);
  act(() => {
    fireEvent.click(canvas, { detail, clientX: point.x, clientY: point.y });
  });
}

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().clearHistory();
});

describe('Canvas selection interaction defects', () => {
  it(
    'pointercancel during a marquee drag should clear marqueeGestureRef so Space on focused toolbar buttons is not hijacked forever',
    () => {
      const { canvas } = mountEditor('marquee');
      const marqueeBtn = screen.getByRole('button', { name: /Marquee tool/i });
      marqueeBtn.focus();
      expect(document.activeElement).toBe(marqueeBtn);

      // Start dragging a marquee, then lose the pointer via pointercancel (e.g., OS gesture / focus steal).
      pointerEvent(canvas, 'pointerdown', { x: 20, y: 20 });
      pointerEvent(canvas, 'pointermove', { x: 80, y: 70 });
      pointerEvent(canvas, 'pointercancel', { x: 80, y: 70 });

      expect(useEditorStore.getState().document!.selection).toBeNull();

      // Now pressing Space while focused on a toolbar button must reach the button (not be intercepted as canvas pan).
      const spaceDown = new KeyboardEvent('keydown', {
        key: ' ',
        code: 'Space',
        bubbles: true,
        cancelable: true,
      });
      act(() => {
        marqueeBtn.dispatchEvent(spaceDown);
      });
      expect(spaceDown.defaultPrevented).toBe(false);
      expect(canvas.dataset.spacePanning).toBe('no');
    },
  );

  it(
    'freehand lasso with collinear zero-area path inside the canvas should not push a History entry or install a bounds-less selection husk',
    () => {
      const { canvas } = mountEditor('lasso');
      const beforeUndoCount = useEditorStore.getState().history.undoStack.length;

      // Drag a straight horizontal line inside the canvas (>= 3 points, travel >= 3 px, zero enclosed area).
      pointerEvent(canvas, 'pointerdown', { x: 20, y: 40 });
      pointerEvent(canvas, 'pointermove', { x: 60, y: 40 });
      pointerEvent(canvas, 'pointermove', { x: 100, y: 40 });
      pointerEvent(canvas, 'pointerup', { x: 100, y: 40 });

      expect(useEditorStore.getState().document!.selection).toBeNull();
      expect(useEditorStore.getState().history.undoStack.length).toBe(beforeUndoCount);
    },
  );

  it(
    'polygon lasso committed with collinear zero-area vertices inside the canvas should not push a History entry or install a bounds-less selection husk',
    () => {
      const { canvas } = mountEditor('lasso');
      act(() => {
        useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' });
      });
      const beforeUndoCount = useEditorStore.getState().history.undoStack.length;

      clickCanvas(canvas, { x: 20, y: 40 });
      clickCanvas(canvas, { x: 60, y: 40 });
      clickCanvas(canvas, { x: 100, y: 40 });
      act(() => {
        fireEvent.keyDown(window, { key: 'Enter' });
      });

      expect(useEditorStore.getState().document!.selection).toBeNull();
      expect(useEditorStore.getState().history.undoStack.length).toBe(beforeUndoCount);
    },
  );
});

describe('Drawing with nothing selected', () => {
  it.each(['marquee', 'lasso'] as const)('%s in Subtract starts a new selection instead of an invisible empty one', (tool) => {
    const { canvas } = mountEditor(tool);
    act(() => useEditorStore.getState().updateToolOptions({ selectionMode: 'subtract' }));
    pointerEvent(canvas, 'pointerdown', { x: 10, y: 10 });
    pointerEvent(canvas, 'pointermove', { x: 50, y: 10 });
    pointerEvent(canvas, 'pointermove', { x: 50, y: 50 });
    pointerEvent(canvas, 'pointerup', { x: 50, y: 50 });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 40, h: 40 });
  });
});

describe('Combine mode shown in the options bar', () => {
  const held = () => screen.getByLabelText('Held mode').textContent;
  const key = (type: 'keyDown' | 'keyUp', modifiers: Pick<KeyboardEventInit, 'shiftKey' | 'altKey'>) => (
    act(() => { fireEvent[type](window, { key: 'Shift', ...modifiers }); }));

  it('follows Shift and Alt while there is a selection, and keeps the mode a drag began with', () => {
    const { canvas } = mountEditor('marquee');
    key('keyDown', { shiftKey: true });
    expect(held()).toBe('none');
    key('keyUp', {});

    pointerEvent(canvas, 'pointerdown', { x: 10, y: 10 });
    pointerEvent(canvas, 'pointermove', { x: 50, y: 50 });
    pointerEvent(canvas, 'pointerup', { x: 50, y: 50 });
    expect(held()).toBe('none');
    key('keyDown', { shiftKey: true });
    expect(held()).toBe('add');
    key('keyDown', { shiftKey: true, altKey: true });
    expect(held()).toBe('intersect');
    key('keyUp', { altKey: true });
    expect(held()).toBe('subtract');

    pointerEvent(canvas, 'pointerdown', { x: 30, y: 30 }, { altKey: true });
    key('keyUp', {});
    key('keyDown', { shiftKey: true });
    expect(held()).toBe('subtract');
    pointerEvent(canvas, 'pointerup', { x: 30, y: 30 });
    expect(held()).toBe('none');
    expect(useEditorStore.getState().toolOptions.selectionMode).toBe('replace');
  });
});

describe('Space while drawing', () => {
  it('carries a Lasso outline being drawn, then drawing goes on from there', () => {
    const { canvas } = mountEditor('lasso');
    const space = (type: 'keyDown' | 'keyUp') => act(() => { fireEvent[type](window, { key: ' ', code: 'Space' }); });
    pointerEvent(canvas, 'pointerdown', { x: 10, y: 10 });
    pointerEvent(canvas, 'pointermove', { x: 50, y: 10 });
    space('keyDown');
    pointerEvent(canvas, 'pointermove', { x: 80, y: 30 });
    space('keyUp');
    pointerEvent(canvas, 'pointermove', { x: 80, y: 60 });
    pointerEvent(canvas, 'pointerup', { x: 80, y: 60 });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 40, y: 30, w: 40, h: 30 });
  });
});

describe('Polygon Lasso keys', () => {
  function polygon() {
    const { canvas } = mountEditor('lasso');
    act(() => useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' }));
    return canvas;
  }
  const enter = () => act(() => { fireEvent.keyDown(window, { key: 'Enter' }); });

  it('Shift snaps a corner to 45° and does not turn the trace into Add', () => {
    const canvas = polygon();
    act(() => useEditorStore.getState().applySelection(rasterizeRectangle({ x: 150, y: 100, w: 20, h: 20 }, { width: 200, height: 150 }), 'replace'));
    clickCanvas(canvas, { x: 10, y: 10 });
    clickCanvas(canvas, { x: 60, y: 14 }, 1, { shiftKey: true });
    clickCanvas(canvas, { x: 60, y: 50 });
    enter();
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 50, h: 40 });
  });
});

describe('Enter on an unfinished trace', () => {
  it('keeps the corners placed so far until there are enough to close', () => {
    const { canvas } = mountEditor('lasso');
    act(() => useEditorStore.getState().updateToolOptions({ lassoMode: 'polygon' }));
    clickCanvas(canvas, { x: 10, y: 10 });
    clickCanvas(canvas, { x: 60, y: 10 });
    act(() => { fireEvent.keyDown(window, { key: 'Enter' }); });
    expect(useEditorStore.getState().document!.selection).toBeNull();
    clickCanvas(canvas, { x: 60, y: 50 });
    act(() => { fireEvent.keyDown(window, { key: 'Enter' }); });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 50, h: 40 });
  });
});

describe('Marquee combine-mode modifier gestures', () => {
  it('supports Shift (add), Alt (subtract), and Shift+Alt (intersect) marquee gestures with Undo after each', () => {
    const { canvas } = mountEditor('marquee');

    // Initial marquee [10..50) x [10..50).
    pointerEvent(canvas, 'pointerdown', { x: 10, y: 10 });
    pointerEvent(canvas, 'pointermove', { x: 50, y: 50 });
    pointerEvent(canvas, 'pointerup', { x: 50, y: 50 });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 40, h: 40 });

    // Shift-add [40..80) x [10..50) -> [10..80) x [10..50).
    pointerEvent(canvas, 'pointerdown', { x: 40, y: 10 }, { shiftKey: true });
    pointerEvent(canvas, 'pointermove', { x: 80, y: 50 }, { shiftKey: true });
    pointerEvent(canvas, 'pointerup', { x: 80, y: 50 }, { shiftKey: true });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 70, h: 40 });

    // Alt-subtract [60..90) x [10..50) -> [10..60) x [10..50).
    pointerEvent(canvas, 'pointerdown', { x: 60, y: 10 }, { altKey: true });
    pointerEvent(canvas, 'pointermove', { x: 90, y: 50 }, { altKey: true });
    pointerEvent(canvas, 'pointerup', { x: 90, y: 50 }, { altKey: true });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 50, h: 40 });

    // Shift+Alt intersect [25..75) x [20..40) -> [25..60) x [20..40).
    pointerEvent(canvas, 'pointerdown', { x: 25, y: 20 }, { shiftKey: true, altKey: true });
    pointerEvent(canvas, 'pointermove', { x: 75, y: 40 }, { shiftKey: true, altKey: true });
    pointerEvent(canvas, 'pointerup', { x: 75, y: 40 }, { shiftKey: true, altKey: true });
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 25, y: 20, w: 35, h: 20 });

    // Undo each step back to null.
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 50, h: 40 });
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 70, h: 40 });
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document!.selection?.bounds).toEqual({ x: 10, y: 10, w: 40, h: 40 });
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document!.selection).toBeNull();
  });
});

describe('Rectangular marquee pixel edges', () => {
  const drag = (canvas: HTMLElement, from: LocalPoint, to: LocalPoint) => {
    pointerEvent(canvas, 'pointerdown', from);
    pointerEvent(canvas, 'pointermove', to);
    pointerEvent(canvas, 'pointerup', to);
    return useEditorStore.getState().document!.selection!;
  };
  const isSoft = (value: number) => value > 0 && value < 1;

  it.each([
    ['a drag', {}, { x: 12.6, y: 18.4 }, { x: 62.9, y: 58.7 }, { x: 13, y: 18, w: 50, h: 40 }],
    ['a Fixed Size click', { marqueeStyle: 'fixed-size' }, { x: 12.6, y: 18.4 }, { x: 12.6, y: 18.4 }, { x: 13, y: 18, w: 40, h: 30 }],
    ['a Fixed Size box moved before release', { marqueeStyle: 'fixed-size' }, { x: 12.6, y: 18.4 }, { x: 20.9, y: 21.8 }, { x: 21, y: 21, w: 40, h: 30 }],
  ] as const)('selects whole pixels with hard edges from %s between pixels', (_name, options, from, to, bounds) => {
    const { canvas } = mountEditor('marquee');
    act(() => useEditorStore.getState().updateToolOptions({ marqueeFixedWidth: 40, marqueeFixedHeight: 30, ...options }));
    const selection = drag(canvas, from, to);
    expect(selection.bounds).toEqual(bounds);
    expect(selection.data.some(isSoft)).toBe(false);
  });

  it('keeps the smooth edge of an ellipse', () => {
    const { canvas } = mountEditor('marquee');
    act(() => useEditorStore.getState().updateToolOptions({ marqueeShape: 'ellipse' }));
    expect(drag(canvas, { x: 12.6, y: 18.4 }, { x: 62.9, y: 58.7 }).data.some(isSoft)).toBe(true);
  });
});
