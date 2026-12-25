// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { layerContentBounds, layerContentCorners } from '@/lib/layer/layerContentBounds';
import { createVectorFill, createVectorStroke, shapePathFromRect } from '@/model/VectorContent';
import { createBlankDocument, createDocument, updateLayer } from '@/model/Document';
import { activeLayerOf, createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import {
  quadCentroid, rotateAround, transformCorners, transformRotateHandles, type LocalPoint,
} from '@/ui/canvas/geometry/rectTransform';
import { rotationAngleText } from '@/ui/canvas/photoReadoutText';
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
      data-rotation={state.interaction?.type === 'transform' ? String(state.interaction.rotation) : undefined}
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={(event) => gestures.endPointer(event)}
      onPointerCancel={(event) => gestures.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function openCanvas(overrides: Partial<Layer> = {}, activeTool: 'transform' | 'move' = 'transform') {
  const document = createBlankDocument(200, 200);
  const before = updateLayer(document, document.activeLayerId!, (layer) => ({ ...layer, ...overrides }));
  useEditorStore.getState().setDocument(before);
  useEditorStore.setState({ activeTool, viewport });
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

function expectOneCommandAndUndo(before: ReturnType<typeof createBlankDocument>) {
  const { history, undo } = useEditorStore.getState();
  expect(history.undoStack.map(({ label }) => label)).toEqual(['Free transform']);
  act(() => undo());
  expect(useEditorStore.getState().document).toEqual(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
}

describe('Free Transform pointer admission around the document edge', () => {
  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });

  it.each([
    { name: 'top left', index: 0 },
    { name: 'top right', index: 1 },
    { name: 'bottom right', index: 2 },
    { name: 'bottom left', index: 3 },
    { name: 'inside after scaling', index: 2, layer: { offset: { x: 30, y: 30 }, size: { w: 140, h: 140 } } },
    { name: 'outside a perspective quad', index: 2, layer: { quad: { corners: [
      { x: 10, y: 0 }, { x: 185, y: 10 }, { x: 225, y: 210 }, { x: -10, y: 190 },
    ] } } },
  ] satisfies Array<{ name: string; index: number; layer?: Partial<Layer> }>)(
    'rotates from $name and commits only on release',
    ({ index, layer: overrides }) => {
      const { canvas, before, layer } = openCanvas(overrides);
      const corners = transformCorners(layer);
      const start = transformRotateHandles(corners, viewport.zoom)[index]!;
      const angle = -Math.PI / 6;
      const end = rotateAround(start, quadCentroid(corners), angle);

      pointer(canvas, 'pointerdown', start);
      expect(canvas.dataset.transform).toBe('rotate');
      pointer(canvas, 'pointermove', end);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
      pointer(canvas, 'pointerup', end);

      expect(activeLayerOf(useEditorStore.getState().document)?.rotation).toBeCloseTo(angle);
      expectOneCommandAndUndo(before);
    },
  );

  it.each([
    { mode: 'corner', start: { x: 250, y: 200 } },
    { mode: 'edge', start: { x: 250, y: 100 } },
    { mode: 'quad-move', start: { x: 225, y: 100 } },
  ])('drags a $mode past the document edge', ({ mode, start }) => {
    const { canvas, before } = openCanvas({ offset: { x: 50, y: 0 } });
    const end = { x: start.x + 15, y: start.y + 10 };

    pointer(canvas, 'pointerdown', start);
    expect(canvas.dataset.transform).toBe(mode);
    pointer(canvas, 'pointermove', end);
    pointer(canvas, 'pointerup', end);

    expectOneCommandAndUndo(before);
  });

  it.each([
    { name: 'a locked layer', locked: true },
    { name: 'another tool', tool: 'move' },
    { name: 'a middle-button pan', button: 1 },
  ] as const)('keeps $name out of transform', ({ locked = false, tool, button = 0 }) => {
    const { canvas, before, layer } = openCanvas({ locked }, tool);
    const start = transformRotateHandles(transformCorners(layer), viewport.zoom)[2]!;
    const end = { x: start.x + 15, y: start.y + 10 };

    pointer(canvas, 'pointerdown', start, button);
    expect(canvas.dataset.transform).toBeUndefined();
    pointer(canvas, 'pointermove', end, button);
    pointer(canvas, 'pointerup', end, button);

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    if (button === 1) expect(useEditorStore.getState().viewport.panX).toBeGreaterThan(viewport.panX);
  });

  describe('a press outside the box, away from every handle', () => {
    // A placed photo smaller than the document, so there is document pixel
    // space outside its box and past every handle.
    const placed = { offset: { x: 70, y: 70 }, size: { w: 60, h: 60 } } satisfies Partial<Layer>;
    const expectUntouched = (before: ReturnType<typeof createBlankDocument>) => {
      expect(useEditorStore.getState().document).toBe(before);
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    };

    it.each([
      { name: 'below and right of', point: { x: 195, y: 195 } },
      { name: 'above and left of', point: { x: 5, y: 5 } },
    ])('leaves the layer as it was on a plain click $name it', ({ point }) => {
      const { canvas, before } = openCanvas(placed);

      pointer(canvas, 'pointerdown', point);
      pointer(canvas, 'pointerup', point);

      expectUntouched(before);
    });

    it('treats jitter under the drag threshold as a click', () => {
      const { canvas, before } = openCanvas(placed);
      const start = { x: 195, y: 195 };
      // Two document pixels at zoom 0.75 is 1.5 screen pixels of hand shake.
      const jitter = { x: start.x - 2, y: start.y - 2 };

      pointer(canvas, 'pointerdown', start);
      pointer(canvas, 'pointermove', jitter);
      pointer(canvas, 'pointerup', jitter);

      expectUntouched(before);
    });

    it.each([
      { name: 'whole-pixel', layer: placed },
      // Canvas rotate and resize can leave a layer on half pixels, which must not be rounded into a stray edit.
      { name: 'fractional', layer: { offset: { x: 70.5, y: 70.5 }, size: { w: 60.5, h: 60.5 } } },
    ] satisfies Array<{ name: string; layer: Partial<Layer> }>)(
      'commits nothing when Enter settles a press that never moved, $name geometry',
      ({ layer }) => {
        const { canvas, before } = openCanvas(layer);
        // The canvas key listener stands down while Project Hub owns the window.
        act(() => useEditorStore.setState({ hubOpen: false }));

        pointer(canvas, 'pointerdown', { x: 195, y: 195 });
        expect(canvas.dataset.transform).toBe('rotate');
        act(() => {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
        });

        expectUntouched(before);
        expect(canvas.dataset.transform).toBeUndefined();
      },
    );

    it('turns the layer from anywhere outside it, and keeps its size', () => {
      const { canvas, before, layer: start } = openCanvas(placed);
      const end = rotateAround({ x: 195, y: 195 }, { x: 100, y: 100 }, Math.PI / 4);

      pointer(canvas, 'pointerdown', { x: 195, y: 195 });
      pointer(canvas, 'pointermove', end);
      pointer(canvas, 'pointerup', end);

      const layer = activeLayerOf(useEditorStore.getState().document)!;
      expect(layer.rotation).toBeCloseTo(Math.PI / 4);
      expect(layer.size).toEqual(start.size);
      expect(layer.quad).toBeUndefined();
      expectOneCommandAndUndo(before);
    });
  });

  it('keeps a scaled layer a plain size, with no perspective stored', () => {
    const { canvas, before } = openCanvas({ offset: { x: 20, y: 20 }, size: { w: 100, h: 100 } });
    pointer(canvas, 'pointerdown', { x: 120, y: 120 });
    pointer(canvas, 'pointermove', { x: 70.3, y: 70.3 });
    pointer(canvas, 'pointerup', { x: 70.3, y: 70.3 });
    const layer = activeLayerOf(useEditorStore.getState().document)!;
    expect([layer.quad, layer.offset, layer.size]).toEqual([undefined, { x: 20, y: 20 }, { w: 50, h: 50 }]);
    expectOneCommandAndUndo(before);
  });

  it('treats a trembling click on a handle as a click', () => {
    const { canvas, before } = openCanvas();
    pointer(canvas, 'pointerdown', { x: 200, y: 200 });
    pointer(canvas, 'pointermove', { x: 202, y: 202 });
    pointer(canvas, 'pointerup', { x: 202, y: 202 });
    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  describe('keys with no drag running', () => {
    const press = (key: string, more: KeyboardEventInit = {}) => { fireEvent.keyDown(window, { key, ...more }); };

    it('nudges the layer, and a run of arrows is one Undo step', () => {
      const { before } = openCanvas({ offset: { x: 5, y: 5 } });
      act(() => useEditorStore.setState({ hubOpen: false }));
      press('ArrowRight');
      press('ArrowDown', { shiftKey: true });
      expect(activeLayerOf(useEditorStore.getState().document)!.offset).toEqual({ x: 6, y: 15 });
      expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
      act(() => useEditorStore.getState().undo());
      expect(useEditorStore.getState().document).toEqual(before);
    });

    it('leaves the layer alone while a drag holds it', () => {
      const { canvas, before } = openCanvas({ offset: { x: 5, y: 5 } });
      act(() => useEditorStore.setState({ hubOpen: false }));
      pointer(canvas, 'pointerdown', { x: 100, y: 100 });
      press('ArrowRight');
      expect(useEditorStore.getState().document).toBe(before);
    });

    it('goes back to the tool that was in hand on Enter', () => {
      openCanvas({}, 'move');
      act(() => useEditorStore.setState({ hubOpen: false, activeTool: 'brush' }));
      act(() => useEditorStore.setState({ activeTool: 'transform' }));
      press('Enter');
      expect(useEditorStore.getState().activeTool).toBe('brush');
      expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    });
  });

  it('discards an outside rotation on pointer cancellation', () => {
    const { canvas, before, layer } = openCanvas();
    const start = transformRotateHandles(transformCorners(layer), viewport.zoom)[2]!;
    const end = { x: start.x + 50, y: start.y - 40 };

    pointer(canvas, 'pointerdown', start);
    expect(canvas.dataset.transform).toBe('rotate');
    pointer(canvas, 'pointermove', end);
    pointer(canvas, 'pointercancel', end);

    expect(useEditorStore.getState().document).toBe(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  describe('text layer Free Transform corner scaling', () => {
    let restoreGetContext: (() => void) | null = null;

    afterEach(() => {
      restoreGetContext?.();
      restoreGetContext = null;
    });

    function openTextCanvas(fontSize = 36) {
      const original = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = (() => ({
        font: '',
        textAlign: 'left',
        textBaseline: 'top',
        measureText(value: string) {
          const parsedSize = Number(/([0-9.]+)px/.exec(this.font)?.[1] ?? fontSize);
          const width = value.length * (parsedSize / 3);
          return {
            width,
            actualBoundingBoxLeft: 0,
            actualBoundingBoxRight: width,
            actualBoundingBoxAscent: 0,
            actualBoundingBoxDescent: (parsedSize * 5) / 24,
          };
        },
        fillText() {},
        fillRect() {},
      })) as unknown as typeof HTMLCanvasElement.prototype.getContext;
      restoreGetContext = () => { HTMLCanvasElement.prototype.getContext = original; };

      const text = { ...createTextContent(60, 20), content: '50% OFF', fontSize, x: 2, y: 2 };
      return openCanvas({
        offset: { x: 40, y: 50 },
        size: { w: 60, h: 20 },
        sourceSize: { w: 60, h: 20 },
        text,
      });
    }

    it('keeps text proportions by default, scales fontSize crisply with quad undefined and size === sourceSize, and undoes in one step', () => {
      const { canvas, before, layer } = openTextCanvas(36);
      const [topLeft, , bottomRight] = layerContentCorners(layer);
      // Drag diagonally with non-square delta (dx => 3x the words' width, dy = +5 => would stretch without aspect lock).
      const end = { x: bottomRight.x + 2 * (bottomRight.x - topLeft.x), y: bottomRight.y + 5 };

      pointer(canvas, 'pointerdown', bottomRight);
      expect(canvas.dataset.transform).toBe('corner');
      pointer(canvas, 'pointermove', end);
      pointer(canvas, 'pointerup', end);

      const after = activeLayerOf(useEditorStore.getState().document)!;
      expect(after.quad).toBeUndefined();
      expect(after.text?.fontSize).toBe(108);
      expect(after.size).toEqual(after.sourceSize);
      expect(after.sourceSize.w).toBeGreaterThan(layer.sourceSize.w);
      expectOneCommandAndUndo(before);
    });

    it('stretches the drawn words when Shift frees the proportions', () => {
      const { canvas, before, layer } = openTextCanvas(36);
      const bottomRight = transformCorners(layer)[2]!;
      const end = { x: bottomRight.x + 120, y: bottomRight.y + 5 };

      pointer(canvas, 'pointerdown', bottomRight);
      pointer(canvas, 'pointermove', end, 0, { shiftKey: true });
      pointer(canvas, 'pointerup', end, 0, { shiftKey: true });

      const after = activeLayerOf(useEditorStore.getState().document)!;
      expect(after.quad).toBeUndefined();
      expect(after.size.w / layer.size.w).toBeGreaterThan(after.size.h / layer.size.h);
      expect(after.text?.fontSize).toBe(36);
      expectOneCommandAndUndo(before);
    });

    it('falls back to the perspective quad path in Distort mode', () => {
      const { canvas, before, layer } = openTextCanvas(36);
      const previousTransformMode = useEditorStore.getState().toolOptions.transformMode;
      act(() => {
        useEditorStore.setState((state) => ({
          toolOptions: { ...state.toolOptions, transformMode: 'distort' },
        }));
      });
      try {
        const bottomRight = transformCorners(layer)[2]!;
        const end = { x: bottomRight.x + 40, y: bottomRight.y + 20 };

        pointer(canvas, 'pointerdown', bottomRight);
        pointer(canvas, 'pointermove', end);
        pointer(canvas, 'pointerup', end);

        const after = activeLayerOf(useEditorStore.getState().document)!;
        expect(after.quad).toBeDefined();
        expect(after.text?.fontSize).toBe(36);
        expect(useEditorStore.getState().history.undoStack.map(({ label }) => label)).toEqual(['Perspective transform']);
        act(() => useEditorStore.getState().undo());
        expect(useEditorStore.getState().document).toEqual(before);
      } finally {
        act(() => {
          useEditorStore.setState((state) => ({
            toolOptions: { ...state.toolOptions, transformMode: previousTransformMode },
          }));
        });
      }
    });

    it('stretches the drawn words when uniform scaling exceeds MAX_TEXT_FONT_SIZE', () => {
      const { canvas, before, layer } = openTextCanvas(1000);
      const bottomRight = transformCorners(layer)[2]!;
      // 3x scale would require 3000px (> 2000px cap), so the drawn words are stretched instead.
      const end = { x: bottomRight.x + 120, y: bottomRight.y + 40 };

      pointer(canvas, 'pointerdown', bottomRight);
      pointer(canvas, 'pointermove', end);
      pointer(canvas, 'pointerup', end);

      const after = activeLayerOf(useEditorStore.getState().document)!;
      expect(after.quad).toBeUndefined();
      expect(after.size.w).toBeGreaterThan(layer.size.w);
      expect(after.text?.fontSize).toBe(1000);
      expectOneCommandAndUndo(before);
    });
  });

  describe('the rotate angle on a layer that already has a quad', () => {
    const deg = (value: number) => value * Math.PI / 180;
    function openQuad(rotation: number) {
      const base = activeLayerOf(createBlankDocument(200, 200))!;
      const axis = transformCorners({ ...base, offset: { x: 50, y: 50 }, size: { w: 100, h: 60 }, rotation: 0 });
      const center = quadCentroid(axis);
      const corners = axis.map((point) => rotateAround(point, center, rotation)) as unknown as typeof axis;
      return openCanvas({ offset: { x: 50, y: 50 }, size: { w: 100, h: 60 }, rotation, quad: { corners } });
    }
    function rotateBy(canvas: HTMLElement, layer: Layer, angle: number, shiftKey = false) {
      const corners = transformCorners(layer);
      const start = transformRotateHandles(corners, viewport.zoom)[0]!;
      const end = rotateAround(start, quadCentroid(corners), angle);
      pointer(canvas, 'pointerdown', start);
      expect(canvas.dataset.transform).toBe('rotate');
      pointer(canvas, 'pointermove', end, 0, { shiftKey });
      return end;
    }
    const liveAngle = (canvas: HTMLElement) => rotationAngleText(Number(canvas.dataset.rotation));

    it('tracks the live angle while dragging and matches the committed rotation', () => {
      const { canvas, layer } = openQuad(0);
      const end = rotateBy(canvas, layer, deg(37));
      expect(liveAngle(canvas)).toBe('37.0°');
      pointer(canvas, 'pointerup', end);
      expect(rotationAngleText(activeLayerOf(useEditorStore.getState().document)!.rotation)).toBe('37.0°');
    });

    it('steps the angle it ends at with Shift, whatever it started from', () => {
      const { canvas, layer } = openQuad(deg(10));
      rotateBy(canvas, layer, deg(40), true);
      expect(liveAngle(canvas)).toBe('45.0°');
    });

    it('crosses 180 degrees without a jump', () => {
      const { canvas, layer } = openQuad(deg(170));
      const end = rotateBy(canvas, layer, deg(20));
      expect(liveAngle(canvas)).toBe('-170.0°');
      expect(Math.abs(Number(canvas.dataset.rotation) - deg(190))).toBeLessThan(1e-6);
      pointer(canvas, 'pointerup', end);
      expect(activeLayerOf(useEditorStore.getState().document)!.rotation).toBeCloseTo(deg(190));
    });
  });
});

describe('Free Transform on a shape in a document-sized layer', () => {
  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });
  // A 40 x 30 shape at 60, 50 inside the 200 x 200 layer.
  const vector = { shapes: [{
    id: 'shape', path: shapePathFromRect('rect', { x: 60, y: 50, w: 40, h: 30 }), fill: createVectorFill(), stroke: createVectorStroke(),
  }] };
  const seen = () => layerContentBounds(activeLayerOf(useEditorStore.getState().document)!);

  it('scales from the corner of the shape and keeps the opposite corner still', () => {
    const { canvas, before } = openCanvas({ vector });
    pointer(canvas, 'pointerdown', { x: 100, y: 80 });
    expect(canvas.dataset.transform).toBe('corner');
    pointer(canvas, 'pointermove', { x: 140, y: 110 });
    pointer(canvas, 'pointerup', { x: 140, y: 110 });
    const box = seen();
    expect([box.x, box.y, box.w, box.h].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([60, 50, 80, 60]);
    expectOneCommandAndUndo(before);
  });

  it('turns the shape about its own middle', () => {
    const { canvas, before, layer } = openCanvas({ vector });
    const corners = layerContentCorners(layer);
    const start = transformRotateHandles(corners, viewport.zoom)[2]!;
    const end = rotateAround(start, quadCentroid(corners), Math.PI / 2);
    pointer(canvas, 'pointerdown', start);
    expect(canvas.dataset.transform).toBe('rotate');
    pointer(canvas, 'pointermove', end);
    pointer(canvas, 'pointerup', end);
    const box = seen();
    expect([box.x, box.y, box.w, box.h].map((value) => Math.round(value * 1e6) / 1e6)).toEqual([65, 45, 30, 40]);
    expectOneCommandAndUndo(before);
  });

  it('draws an evenly scaled shape again at its new size instead of stretching its pixels', () => {
    const { canvas, before } = openCanvas({ vector });
    pointer(canvas, 'pointerdown', { x: 100, y: 80 });
    pointer(canvas, 'pointermove', { x: 140, y: 110 });
    pointer(canvas, 'pointerup', { x: 140, y: 110 });
    const layer = activeLayerOf(useEditorStore.getState().document)!;
    expect([layer.size, layer.offset]).toEqual([before.layers[0]!.size, before.layers[0]!.offset]);
    expect(layer.vector!.shapes[0]!.path.subpaths[0]!.anchors[2]).toMatchObject({ x: 140, y: 110 });
  });

  it('records nothing for a corner drag that comes back to where it began', () => {
    const { canvas, before } = openCanvas({ vector });
    pointer(canvas, 'pointerdown', { x: 100, y: 80 });
    pointer(canvas, 'pointermove', { x: 120, y: 95 });
    pointer(canvas, 'pointermove', { x: 100, y: 80 });
    pointer(canvas, 'pointerup', { x: 100, y: 80 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    expect(useEditorStore.getState().document).toEqual(before);
  });
});

describe('Free Transform on a group', () => {
  afterEach(() => {
    cleanup();
    useEditorStore.getState().setDocument(null);
  });
  const part = (id: string, x: number, y: number, more: Partial<Layer> = {}): Layer => ({
    ...createRasterLayer({ id, name: id, width: 40, height: 40, offset: { x, y } }), parentId: 'set', ...more,
  });
  // The frame runs from 40, 40 to 160, 140; the locked layer is outside it.
  function openGroup() {
    const opened = openCanvas();
    const layers = [part('a', 40, 40), part('b', 120, 100), part('fixed', 0, 0, { locked: true }),
      createGroupLayer({ id: 'set', name: 'set', width: 200, height: 200 })];
    const before = createDocument({ id: 'set-photo', name: 'Set', width: 200, height: 200, layers, activeLayerId: 'set' });
    act(() => useEditorStore.getState().setDocument(before));
    act(() => useEditorStore.setState({ activeTool: 'transform', viewport }));
    return { canvas: opened.canvas, before: useEditorStore.getState().document! };
  }
  const places = () => useEditorStore.getState().document!.layers.slice(0, 3)
    .map(({ offset, size }) => [offset.x, offset.y, size.w, size.h].map((value) => Math.round(value * 1e6) / 1e6));

  it('scales every unlocked layer and the space between them from one corner, in one step', () => {
    const { canvas, before } = openGroup();
    pointer(canvas, 'pointerdown', { x: 160, y: 140 });
    expect(canvas.dataset.transform).toBe('corner');
    pointer(canvas, 'pointermove', { x: 100, y: 90 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
    pointer(canvas, 'pointerup', { x: 100, y: 90 });
    expect(places()).toEqual([[40, 40, 20, 20], [80, 70, 20, 20], [0, 0, 40, 40]]);
    expectOneCommandAndUndo(before);
  });

  it('frees the proportions while Shift is held, as for one layer', () => {
    const { canvas, before } = openGroup();
    pointer(canvas, 'pointerdown', { x: 160, y: 140 });
    pointer(canvas, 'pointermove', { x: 100, y: 140 }, 0, { shiftKey: true });
    pointer(canvas, 'pointerup', { x: 100, y: 140 }, 0, { shiftKey: true });
    expect(places()).toEqual([[40, 40, 20, 40], [80, 100, 20, 40], [0, 0, 40, 40]]);
    expectOneCommandAndUndo(before);
  });

  it('moves the group by whole pixels from anywhere inside its frame', () => {
    const { canvas, before } = openGroup();
    pointer(canvas, 'pointerdown', { x: 100, y: 80 });
    expect(canvas.dataset.transform).toBe('quad-move');
    pointer(canvas, 'pointermove', { x: 110.4, y: 85.2 });
    pointer(canvas, 'pointerup', { x: 110.4, y: 85.2 });
    expect(places()).toEqual([[50, 45, 40, 40], [130, 105, 40, 40], [0, 0, 40, 40]]);
    expectOneCommandAndUndo(before);
  });

  it('puts everything back on Escape and records nothing', () => {
    const { canvas, before } = openGroup();
    pointer(canvas, 'pointerdown', { x: 160, y: 140 });
    pointer(canvas, 'pointermove', { x: 100, y: 90 });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(canvas.dataset.transform).toBeUndefined();
    pointer(canvas, 'pointerup', { x: 100, y: 90 });
    expect(useEditorStore.getState().document).toEqual(before);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  });

  it('nudges what the frame holds, and leaves the locked layer', () => {
    const { before } = openGroup();
    act(() => useEditorStore.setState({ hubOpen: false }));
    fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(places()).toEqual([[51, 40, 40, 40], [131, 100, 40, 40], [0, 0, 40, 40]]);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
    act(() => useEditorStore.getState().undo());
    expect(useEditorStore.getState().document).toEqual(before);
  });

  it('gives several selected layers one frame too', () => {
    const { canvas } = openGroup();
    act(() => useEditorStore.getState().setLayerSelection(['a', 'b'], 'b'));
    pointer(canvas, 'pointerdown', { x: 160, y: 140 });
    pointer(canvas, 'pointermove', { x: 100, y: 90 });
    pointer(canvas, 'pointerup', { x: 100, y: 90 });
    expect(places()).toEqual([[40, 40, 20, 20], [80, 70, 20, 20], [0, 0, 40, 40]]);
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['a', 'b']);
  });
});
