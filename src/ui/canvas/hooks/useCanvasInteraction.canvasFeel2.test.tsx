// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createBlankDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import type { Guide } from '@/model/Guide';
import { rasterizeRectangle } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';
import { useZoomRegionGesture } from './useZoomRegionGesture';

const viewport = { zoom: 0.5, panX: 100, panY: 100 };
const showZoomReadout = vi.fn();
type Tool = 'crop' | 'marquee' | 'lasso' | 'zoom' | 'move' | 'hand';

function Canvas() {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const tabOperationBusyRef = useRef(false);
  const zoomRegion = useZoomRegionGesture({ enabled: editor.activeTool === 'zoom', containerRef, tabOperationBusyRef });
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef,
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: editor.showRulers, showGuides: editor.showGuides, snapToGuides: editor.snapToGuides,
    openImageInDocumentTab: async () => undefined, showToast: vi.fn(), setCursor: editor.setCursor,
    beginInlineTextEdit: () => false, commitInlineTextEdit: () => ({ kind: 'settled', status: 'inactive' }),
    inlineTextEdit: null, showZoomReadout, setViewport: editor.setViewport,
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
    zoomRegionGesture: zoomRegion.gesture,
  };
  const gestures = useCanvasInteraction(ports);
  const crop = state.interaction?.type === 'crop' ? state.interaction : null;
  return (
    <section
      aria-label="Canvas"
      className={gestures.cursorClass}
      data-crop={crop ? [crop.rect.x, crop.rect.y, crop.rect.w, crop.rect.h].map(Math.round).join(',') : 'none'}
      data-crop-drag={crop?.drag?.kind ?? 'none'}
      data-guide-draft={state.guideDraft ? state.guideDraft.position.toString() : 'none'}
      data-carried={state.selectionMoveRef.current ? 'yes' : 'no'}
      data-zoom-frame={zoomRegion.preview.rect ? 'yes' : 'no'}
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={(event) => gestures.endPointer(event)}
      onPointerCancel={(event) => gestures.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openCanvas(activeTool: Tool, guides: Guide[] = []) {
  const before = { ...createBlankDocument(400, 300), guides };
  useEditorStore.getState().setDocument(before);
  useEditorStore.setState({ activeTool, viewport, hubOpen: false, showRulers: false, showGuides: true, snapToGuides: true });
  render(<Canvas />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  let captured = false;
  canvas.setPointerCapture = vi.fn(() => { captured = true; });
  canvas.hasPointerCapture = () => captured;
  canvas.releasePointerCapture = vi.fn(() => { captured = false; });
  // jsdom lays nothing out; the zoom frame asks whether its surface is on screen.
  canvas.getClientRects = () => [{ width: 800, height: 600 }] as unknown as DOMRectList;
  return { canvas, before };
}

function pointer(
  canvas: HTMLElement,
  type: 'pointerdown' | 'pointermove' | 'pointerup',
  point: LocalPoint,
  modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {},
) {
  act(() => {
    fireEvent(canvas, Object.assign(new MouseEvent(type, {
      ...modifiers,
      bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
      clientX: point.x * viewport.zoom + viewport.panX,
      clientY: point.y * viewport.zoom + viewport.panY,
    }), { pointerId: 1, pointerType: 'mouse' }));
  });
}
const hover = (canvas: HTMLElement, point: LocalPoint, modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {}) => act(() => {
  fireEvent(canvas, Object.assign(new MouseEvent('pointermove', {
    ...modifiers, bubbles: true, cancelable: true, buttons: 0,
    clientX: point.x * viewport.zoom + viewport.panX, clientY: point.y * viewport.zoom + viewport.panY,
  }), { pointerId: 1, pointerType: 'mouse' }));
});
const escape = () => act(() => { fireEvent.keyDown(window, { key: 'Escape' }); });
const drag = (canvas: HTMLElement, from: LocalPoint, to: LocalPoint, modifiers: Pick<MouseEventInit, 'shiftKey' | 'altKey'> = {}) => {
  pointer(canvas, 'pointerdown', from, modifiers);
  pointer(canvas, 'pointermove', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, modifiers);
  pointer(canvas, 'pointermove', to, modifiers);
  pointer(canvas, 'pointerup', to, modifiers);
};
const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);
const selectionBounds = () => useEditorStore.getState().document?.selection?.bounds ?? null;
function select(rect: { x: number; y: number; w: number; h: number }) {
  act(() => {
    useEditorStore.getState().setSelectionDirect(rasterizeRectangle(rect, { width: 400, height: 300, antialias: false }), 'Marquee select');
  });
}

afterEach(() => {
  cleanup();
  showZoomReadout.mockClear();
  useEditorStore.getState().setDocument(null);
});

describe('Crop Escape', () => {
  it('cancels a handle drag and keeps the box; a second Escape discards the box', () => {
    const { canvas } = openCanvas('crop');
    drag(canvas, { x: 100, y: 60 }, { x: 300, y: 220 });
    expect(canvas.dataset.crop).toBe('100,60,200,160');

    pointer(canvas, 'pointerdown', { x: 300, y: 220 });
    pointer(canvas, 'pointermove', { x: 360, y: 260 });
    expect(canvas.dataset.cropDrag).toBe('se');
    expect(canvas.dataset.crop).toBe('100,60,260,200');

    escape();
    expect(canvas.dataset.crop).toBe('100,60,200,160');
    expect(canvas.dataset.cropDrag).toBe('none');
    // The button is still down: later moves and the release change nothing.
    pointer(canvas, 'pointermove', { x: 380, y: 280 });
    pointer(canvas, 'pointerup', { x: 380, y: 280 });
    expect(canvas.dataset.crop).toBe('100,60,200,160');

    escape();
    expect(canvas.dataset.crop).toBe('none');
  });

  it('cancels a move drag back to where the box was', () => {
    const { canvas } = openCanvas('crop');
    drag(canvas, { x: 100, y: 60 }, { x: 300, y: 220 });
    pointer(canvas, 'pointerdown', { x: 200, y: 140 });
    pointer(canvas, 'pointermove', { x: 240, y: 170 });
    expect(canvas.dataset.crop).toBe('140,90,200,160');
    escape();
    expect(canvas.dataset.crop).toBe('100,60,200,160');
  });

  it('drops a first box that Escape interrupts, since there is nothing to go back to', () => {
    const { canvas } = openCanvas('crop');
    pointer(canvas, 'pointerdown', { x: 100, y: 60 });
    pointer(canvas, 'pointermove', { x: 200, y: 160 });
    escape();
    expect(canvas.dataset.crop).toBe('none');
    pointer(canvas, 'pointerup', { x: 200, y: 160 });
    expect(canvas.dataset.crop).toBe('none');
  });
});

describe('Selection tools on an existing selection', () => {
  it.each(['marquee', 'lasso'] as const)('%s: a drag that starts inside carries the outline in one History step', (tool) => {
    const { canvas } = openCanvas(tool);
    select({ x: 100, y: 80, w: 120, h: 60 });
    const layerBefore = activeLayerOf(useEditorStore.getState().document!);

    hover(canvas, { x: 150, y: 100 });
    expect(canvas.className).toBe('cursor-crop-move');
    pointer(canvas, 'pointerdown', { x: 150, y: 100 });
    pointer(canvas, 'pointermove', { x: 190.4, y: 129.6 });
    // Nothing is published while the outline is carried.
    expect(selectionBounds()).toEqual({ x: 100, y: 80, w: 120, h: 60 });
    pointer(canvas, 'pointerup', { x: 190.4, y: 129.6 });

    expect(selectionBounds()).toEqual({ x: 140, y: 110, w: 120, h: 60 });
    expect(undoLabels()).toEqual(['Marquee select', 'Move selection']);
    // The outline moved; the layer did not.
    expect(activeLayerOf(useEditorStore.getState().document!)?.offset).toEqual(layerBefore?.offset);
    act(() => { useEditorStore.getState().undo(); });
    expect(selectionBounds()).toEqual({ x: 100, y: 80, w: 120, h: 60 });
  });

  it('keeps the carried outline inside the photo', () => {
    const { canvas } = openCanvas('marquee');
    select({ x: 100, y: 80, w: 120, h: 60 });
    drag(canvas, { x: 150, y: 100 }, { x: 390, y: -40 });
    expect(selectionBounds()).toEqual({ x: 280, y: 0, w: 120, h: 60 });
  });

  it('Escape drops a carry in flight and the release commits nothing', () => {
    const { canvas } = openCanvas('marquee');
    select({ x: 100, y: 80, w: 120, h: 60 });
    pointer(canvas, 'pointerdown', { x: 150, y: 100 });
    pointer(canvas, 'pointermove', { x: 200, y: 140 });
    escape();
    pointer(canvas, 'pointerup', { x: 200, y: 140 });
    expect(selectionBounds()).toEqual({ x: 100, y: 80, w: 120, h: 60 });
    expect(undoLabels()).toEqual(['Marquee select']);
  });

  it.each(['marquee', 'lasso'] as const)('%s: a plain click outside deselects in one step; a click inside keeps it', (tool) => {
    const { canvas } = openCanvas(tool);
    select({ x: 100, y: 80, w: 120, h: 60 });

    pointer(canvas, 'pointerdown', { x: 150, y: 100 });
    pointer(canvas, 'pointerup', { x: 150, y: 100 });
    expect(selectionBounds()).toEqual({ x: 100, y: 80, w: 120, h: 60 });
    expect(undoLabels()).toEqual(['Marquee select']);

    pointer(canvas, 'pointerdown', { x: 300, y: 250 });
    pointer(canvas, 'pointerup', { x: 300, y: 250 });
    expect(selectionBounds()).toBeNull();
    expect(undoLabels()).toEqual(['Marquee select', 'Select none']);
  });

  it('Shift or Alt inside the selection still starts a new shape', () => {
    const { canvas } = openCanvas('marquee');
    select({ x: 100, y: 80, w: 120, h: 60 });

    hover(canvas, { x: 150, y: 100 }, { shiftKey: true });
    expect(canvas.className).not.toBe('cursor-crop-move');
    drag(canvas, { x: 200, y: 100 }, { x: 300, y: 200 }, { shiftKey: true });
    expect(selectionBounds()).toEqual({ x: 100, y: 80, w: 200, h: 120 });

    drag(canvas, { x: 100, y: 80 }, { x: 160, y: 200 }, { altKey: true });
    expect(selectionBounds()).toEqual({ x: 160, y: 80, w: 140, h: 120 });
    expect(undoLabels()).toEqual(['Marquee select', 'Marquee select', 'Marquee select']);
  });

  it('a combining click that draws nothing leaves the selection alone', () => {
    const { canvas } = openCanvas('marquee');
    select({ x: 100, y: 80, w: 120, h: 60 });
    pointer(canvas, 'pointerdown', { x: 300, y: 250 }, { shiftKey: true });
    pointer(canvas, 'pointerup', { x: 300, y: 250 }, { shiftKey: true });
    expect(selectionBounds()).toEqual({ x: 100, y: 80, w: 120, h: 60 });
  });
});

describe('Zoom tool', () => {
  it('shows the zoom-out cursor while Alt is held', () => {
    const { canvas } = openCanvas('zoom');
    hover(canvas, { x: 100, y: 100 });
    expect(canvas.className).toBe('cursor-zoom-tool');
    hover(canvas, { x: 101, y: 100 }, { altKey: true });
    expect(canvas.className).toBe('cursor-zoom-tool-out');
    hover(canvas, { x: 102, y: 100 });
    expect(canvas.className).toBe('cursor-zoom-tool');
  });

  it('a click zooms in at the pointer on release, as before', () => {
    const { canvas } = openCanvas('zoom');
    pointer(canvas, 'pointerdown', { x: 100, y: 100 });
    expect(useEditorStore.getState().viewport.zoom).toBe(0.5);
    pointer(canvas, 'pointerup', { x: 100, y: 100 });
    const next = useEditorStore.getState().viewport;
    expect(next.zoom).toBeCloseTo(0.625, 9);
    // The document point under the pointer stays under it.
    expect((150 - next.panX) / next.zoom).toBeCloseTo(100, 6);
    expect(showZoomReadout).toHaveBeenCalledOnce();
  });

  it('an Alt-click zooms out at once', () => {
    const { canvas } = openCanvas('zoom');
    pointer(canvas, 'pointerdown', { x: 100, y: 100 }, { altKey: true });
    expect(useEditorStore.getState().viewport.zoom).toBeCloseTo(0.4, 9);
    pointer(canvas, 'pointerup', { x: 100, y: 100 }, { altKey: true });
    expect(useEditorStore.getState().viewport.zoom).toBeCloseTo(0.4, 9);
  });

  it('an Alt-click on the workspace outside the photo zooms out there too', () => {
    const { canvas } = openCanvas('zoom');
    // x = -100 is left of the photo, on the empty workspace.
    pointer(canvas, 'pointerdown', { x: -100, y: 100 }, { altKey: true });
    const next = useEditorStore.getState().viewport;
    expect(next.zoom).toBeCloseTo(0.4, 9);
    expect((50 - next.panX) / next.zoom).toBeCloseTo(-100, 6);
    expect(showZoomReadout).toHaveBeenCalledWith(next.zoom);
  });

  it('the readout shows the zoom the view really reached at the limit', () => {
    const { canvas } = openCanvas('zoom');
    act(() => { useEditorStore.getState().setViewport({ ...viewport, zoom: 0.02 }); });
    pointer(canvas, 'pointerdown', { x: 100, y: 100 }, { altKey: true });
    expect(useEditorStore.getState().viewport.zoom).toBe(0.02);
    expect(showZoomReadout).toHaveBeenCalledWith(0.02);
  });

  it('a plain drag frames the dragged area instead of click-zooming', () => {
    const { canvas } = openCanvas('zoom');
    act(() => { useEditorStore.getState().setCanvasSize({ width: 800, height: 600, dpr: 1 }); });
    act(() => { useEditorStore.getState().setViewport(viewport); });
    pointer(canvas, 'pointerdown', { x: 100, y: 100 });
    pointer(canvas, 'pointermove', { x: 200, y: 175 });
    expect(canvas.dataset.zoomFrame).toBe('yes');
    pointer(canvas, 'pointerup', { x: 200, y: 175 });

    const next = useEditorStore.getState().viewport;
    expect(canvas.dataset.zoomFrame).toBe('no');
    // A 100×75 area fills most of an 800×600 canvas: far past one 1.25× click.
    expect(next.zoom).toBeGreaterThan(3);
    const centre = { x: (400 - next.panX) / next.zoom, y: (300 - next.panY) / next.zoom };
    expect(centre.x).toBeCloseTo(150, 0);
    expect(centre.y).toBeCloseTo(137.5, 0);
  });

  it('Escape cancels a framing drag and its release does not zoom', () => {
    const { canvas } = openCanvas('zoom');
    act(() => { useEditorStore.getState().setCanvasSize({ width: 800, height: 600, dpr: 1 }); });
    act(() => { useEditorStore.getState().setViewport(viewport); });
    pointer(canvas, 'pointerdown', { x: 100, y: 100 });
    pointer(canvas, 'pointermove', { x: 200, y: 175 });
    escape();
    pointer(canvas, 'pointerup', { x: 200, y: 175 });
    expect(useEditorStore.getState().viewport.zoom).toBe(0.5);
  });
});

describe('Move drag preview', () => {
  it('draws on the canvas each frame and reaches the store only at rest or release', () => {
    vi.useFakeTimers();
    try {
      const { canvas, before } = openCanvas('move');
      pointer(canvas, 'pointerdown', { x: 100, y: 100 });
      pointer(canvas, 'pointermove', { x: 130, y: 110 });
      act(() => { vi.advanceTimersByTime(20); });
      // One frame later the store still holds the drag-start document…
      expect(useEditorStore.getState().document).toBe(before);
      pointer(canvas, 'pointermove', { x: 140, y: 120 });
      act(() => { vi.advanceTimersByTime(20); });
      expect(useEditorStore.getState().document).toBe(before);
      // …and gets the preview once the pointer rests.
      act(() => { vi.advanceTimersByTime(200); });
      expect(activeLayerOf(useEditorStore.getState().document!)?.offset).toEqual({ x: 40, y: 20 });
      expect(undoLabels()).toEqual([]);

      pointer(canvas, 'pointermove', { x: 160, y: 130 });
      pointer(canvas, 'pointerup', { x: 160, y: 130 });
      expect(activeLayerOf(useEditorStore.getState().document!)?.offset).toEqual({ x: 60, y: 30 });
      expect(undoLabels()).toEqual(['Move layer']);
    } finally {
      vi.useRealTimers();
    }
  });
});

const GUIDES: Guide[] = [
  { id: 'v', orientation: 'vertical', position: 200 },
  { id: 'h', orientation: 'horizontal', position: 150 },
];

describe('Panning keeps the photo in reach', () => {
  // The 400x300 photo is 200x150 px on screen at this zoom.
  function openMeasured(tool: Tool) {
    const opened = openCanvas(tool);
    act(() => { useEditorStore.getState().setCanvasSize({ width: 800, height: 600, dpr: 1 }); });
    act(() => { useEditorStore.getState().setViewport(viewport); });
    return opened;
  }

  it('stops a Hand drag with 64 px of the photo still showing', () => {
    const { canvas } = openMeasured('hand');
    drag(canvas, { x: 100, y: 100 }, { x: 140, y: 120 });
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 0.5, panX: 120, panY: 110 });
    drag(canvas, { x: 100, y: 100 }, { x: 5000, y: -5000 });
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 0.5, panX: 736, panY: -86 });
  });

  it('stops a Shift+wheel flick the same way', () => {
    const { canvas } = openMeasured('move');
    act(() => {
      canvas.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, shiftKey: true, deltaY: 50000 }));
    });
    expect(useEditorStore.getState().viewport).toEqual({ zoom: 0.5, panX: -136, panY: 100 });
  });

  it('stops a two-finger pan the same way', () => {
    const { canvas } = openMeasured('hand');
    const touch = (type: string, pointerId: number, clientX: number, clientY: number) => act(() => {
      fireEvent(canvas, Object.assign(new MouseEvent(type, {
        bubbles: true, cancelable: true, button: 0, buttons: 1, clientX, clientY,
      }), { pointerId, pointerType: 'touch' }));
    });
    touch('pointerdown', 1, 120, 120);
    touch('pointerdown', 2, 220, 120);
    touch('pointermove', 1, 5120, 120);
    touch('pointermove', 2, 5220, 120);
    const next = useEditorStore.getState().viewport;
    expect(next.zoom).toBeCloseTo(0.5, 9);
    expect(next.panX).toBeCloseTo(736, 6);
  });
});

describe('Crop and Marquee snap to guides', () => {
  it('Crop: both corners of a new box and a dragged handle land on guides within 6 screen px', () => {
    const { canvas } = openCanvas('crop', GUIDES);
    drag(canvas, { x: 206, y: 146 }, { x: 300, y: 220 });
    expect(canvas.dataset.crop).toBe('200,150,100,70');
    drag(canvas, { x: 300, y: 220 }, { x: 340, y: 260 });
    drag(canvas, { x: 200, y: 150 }, { x: 100, y: 60 });
    expect(canvas.dataset.crop).toBe('100,60,240,200');
    drag(canvas, { x: 340, y: 260 }, { x: 210, y: 141 });
    expect(canvas.dataset.crop).toBe('100,60,100,90');
  });

  it('Crop: moving the box snaps its nearest edge and stays inside the photo', () => {
    const { canvas } = openCanvas('crop', GUIDES);
    drag(canvas, { x: 40, y: 20 }, { x: 120, y: 80 });
    drag(canvas, { x: 80, y: 50 }, { x: 156, y: 116 });
    // Right edge 196 and bottom edge 146 are 2 screen px short of the guides.
    expect(canvas.dataset.crop).toBe('120,90,80,60');
  });

  it('Crop: a locked ratio survives the snap', () => {
    const { canvas } = openCanvas('crop', GUIDES);
    drag(canvas, { x: 100, y: 60 }, { x: 206, y: 100 }, { shiftKey: true });
    expect(canvas.dataset.crop).toBe('100,60,100,100');
  });

  it('Marquee: both corners land on guides', () => {
    const { canvas } = openCanvas('marquee', GUIDES);
    drag(canvas, { x: 100, y: 60 }, { x: 206, y: 146 });
    expect(selectionBounds()).toEqual({ x: 100, y: 60, w: 100, h: 90 });
    drag(canvas, { x: 206, y: 156 }, { x: 300, y: 220 });
    expect(selectionBounds()).toEqual({ x: 200, y: 150, w: 100, h: 70 });
  });

  it('Marquee: Space moves the snapped box by exactly the pointer movement', () => {
    const { canvas } = openCanvas('marquee', GUIDES);
    pointer(canvas, 'pointerdown', { x: 100, y: 60 });
    pointer(canvas, 'pointermove', { x: 206, y: 100 });
    act(() => { fireEvent.keyDown(window, { key: ' ', code: 'Space' }); });
    pointer(canvas, 'pointermove', { x: 226, y: 110 });
    pointer(canvas, 'pointerup', { x: 226, y: 110 });
    act(() => { fireEvent.keyUp(window, { key: ' ', code: 'Space' }); });
    expect(selectionBounds()).toEqual({ x: 120, y: 70, w: 100, h: 40 });
  });

  it('Marquee: pressing Shift without moving keeps the snap', () => {
    const { canvas } = openCanvas('marquee', GUIDES);
    pointer(canvas, 'pointerdown', { x: 100, y: 60 });
    pointer(canvas, 'pointermove', { x: 206, y: 100 });
    act(() => { fireEvent.keyDown(window, { key: 'Shift', shiftKey: true }); });
    pointer(canvas, 'pointerup', { x: 206, y: 100 }, { shiftKey: true });
    expect(selectionBounds()).toEqual({ x: 100, y: 60, w: 100, h: 100 });
  });

  it('Alt, Snap to Guides off, and hidden guides each leave the edge under the pointer', () => {
    const { canvas } = openCanvas('crop', GUIDES);
    drag(canvas, { x: 100, y: 60 }, { x: 300, y: 220 });
    drag(canvas, { x: 300, y: 220 }, { x: 206, y: 146 }, { altKey: true });
    expect(canvas.dataset.crop).toBe('100,60,106,86');
    act(() => { useEditorStore.setState({ snapToGuides: false }); });
    drag(canvas, { x: 206, y: 146 }, { x: 204, y: 146 });
    expect(canvas.dataset.crop).toBe('100,60,104,86');
    act(() => { useEditorStore.setState({ snapToGuides: true, showGuides: false }); });
    drag(canvas, { x: 204, y: 146 }, { x: 202, y: 146 });
    expect(canvas.dataset.crop).toBe('100,60,102,86');
  });
});

describe('Pulling a guide from a ruler', () => {
  const guides = () => useEditorStore.getState().document!.guides.map(({ orientation, position }) => ({ orientation, position }));
  // Client y 10 is on the top ruler; client (5, 5) is the corner box.
  const TOP_RULER = { x: 100, y: -180 };
  const CORNER = { x: -190, y: -190 };
  function openRulers(tool: Tool, existing: Guide[] = [], showGuides = false) {
    const opened = openCanvas(tool, existing);
    act(() => { useEditorStore.setState({ showRulers: true, showGuides }); });
    return opened;
  }

  it('turns hidden Guides on and adds the guide', () => {
    const { canvas } = openRulers('move');
    drag(canvas, TOP_RULER, { x: 100, y: 80 });
    expect(useEditorStore.getState().showGuides).toBe(true);
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 80 }]);
  });

  it('leaves Guides hidden for the corner box, a plain ruler click and a Hand pan', () => {
    const { canvas } = openRulers('move');
    drag(canvas, CORNER, { x: 100, y: 80 });
    // A zoomed-in photo runs under the ruler, so an unmoved press is over it.
    act(() => { useEditorStore.getState().setViewport({ zoom: 0.5, panX: 0, panY: 0 }); });
    pointer(canvas, 'pointerdown', TOP_RULER);
    pointer(canvas, 'pointerup', TOP_RULER);
    act(() => { useEditorStore.setState({ activeTool: 'hand' }); });
    drag(canvas, TOP_RULER, { x: 100, y: 80 });
    expect(useEditorStore.getState().viewport.panY).toBe(130);
    expect(useEditorStore.getState().showGuides).toBe(false);
    expect(guides()).toEqual([]);
  });

  it('Shift lands the guide on a ruler tick', () => {
    const { canvas } = openRulers('move', [], true);
    drag(canvas, TOP_RULER, { x: 100, y: 88 }, { shiftKey: true });
    // Ticks are 50 px apart at 50 % zoom.
    expect(guides()).toEqual([{ orientation: 'horizontal', position: 100 }]);
  });
});

describe('Nudging a guide with the arrow keys', () => {
  const position = (id: string) => useEditorStore.getState().document!.guides.find((guide) => guide.id === id)?.position;
  const press = (key: string, shiftKey = false) => act(() => { fireEvent.keyDown(window, { key, shiftKey }); });
  const pick = (canvas: HTMLElement, point: LocalPoint) => {
    pointer(canvas, 'pointerdown', point);
    pointer(canvas, 'pointerup', point);
  };

  it('folds a run into one Undo step, and a different guide starts its own', () => {
    const { canvas } = openCanvas('move', GUIDES);
    pick(canvas, { x: 200, y: 50 });
    for (let i = 0; i < 5; i += 1) press('ArrowRight');
    expect(position('v')).toBe(205);
    expect(undoLabels()).toEqual(['Move guide']);

    pick(canvas, { x: 50, y: 150 });
    press('ArrowDown');
    press('ArrowDown');
    expect(position('h')).toBe(152);
    expect(undoLabels()).toEqual(['Move guide', 'Move guide']);

    act(() => { useEditorStore.getState().undo(); });
    expect([position('v'), position('h')]).toEqual([205, 150]);
    act(() => { useEditorStore.getState().undo(); });
    expect(position('v')).toBe(200);
  });

  it('Undo and Redo carry a whole run, for a layer as for a guide', () => {
    openCanvas('move', GUIDES);
    const offset = () => activeLayerOf(useEditorStore.getState().document!)?.offset;
    for (let i = 0; i < 3; i += 1) press('ArrowRight');
    expect(offset()).toEqual({ x: 3, y: 0 });
    expect(undoLabels()).toHaveLength(1);
    act(() => { useEditorStore.getState().undo(); });
    expect(offset()).toEqual({ x: 0, y: 0 });
    act(() => { useEditorStore.getState().redo(); });
    expect(offset()).toEqual({ x: 3, y: 0 });
  });

  it('starts a new run after another edit, so Undo never jumps past it', () => {
    const { canvas } = openCanvas('move', GUIDES);
    pick(canvas, { x: 200, y: 50 });
    press('ArrowRight');
    act(() => { useEditorStore.getState().addGuide('vertical', 20); });
    press('ArrowRight');
    act(() => { useEditorStore.getState().undo(); });
    expect(position('v')).toBe(201);
    expect(useEditorStore.getState().document!.guides).toHaveLength(3);
  });

  it('Shift+Arrow near an edge reaches the edge, and pressing on adds no History', () => {
    const { canvas } = openCanvas('move', [{ id: 'v', orientation: 'vertical', position: 5 }]);
    pick(canvas, { x: 5, y: 50 });
    press('ArrowLeft', true);
    expect(position('v')).toBe(0);
    press('ArrowLeft', true);
    expect(undoLabels()).toEqual(['Move guide']);
    act(() => { useEditorStore.getState().undo(); });
    expect(position('v')).toBe(5);
  });
});
