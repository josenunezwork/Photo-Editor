// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { shapePathFromRect } from '@/model/VectorContent';
import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts, type CanvasInteractionState,
} from './useCanvasInteraction';

let live: CanvasInteractionState;

function Canvas({ snap }: { snap: boolean }) {
  const state = useCanvasInteractionState();
  live = state;
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const gestures = useCanvasInteraction({
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: true, snapToGuides: snap,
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
  } satisfies CanvasInteractionPorts);
  return (
    <section
      aria-label="Canvas"
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={(event) => gestures.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

const raster = (id: string, x: number, y: number, size = 40, extra: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id, name: id, width: size, height: size, offset: { x, y } }), ...extra,
});

function open(layers: Layer[], active: string, { guides = [], snap = true, zoom = 1 }: { guides?: EditorDocument['guides']; snap?: boolean; zoom?: number } = {}) {
  useEditorStore.getState().setDocument({ ...createDocument({ name: 'align', width: 300, height: 300, layers }), guides });
  useEditorStore.getState().setLayerSelection([active], active);
  useEditorStore.getState().updateToolOptions({ moveAutoSelect: 'layer' });
  useEditorStore.setState({ activeTool: 'move', viewport: { zoom, panX: 0, panY: 0 }, hubOpen: false });
  render(<Canvas snap={snap} />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  const zoomed = zoom;
  const pointer = (type: 'pointerdown' | 'pointermove' | 'pointerup', point: LocalPoint, init: MouseEventInit = {}, buttons = type === 'pointerup' ? 0 : 1) => {
    fireEvent(canvas, Object.assign(new MouseEvent(type, {
      ...init, bubbles: true, cancelable: true, button: 0, buttons, clientX: point.x * zoomed, clientY: point.y * zoomed,
    }), { pointerId: 1, pointerType: 'mouse' }));
  };
  return { pointer };
}

const offsetOf = (id: string) => useEditorStore.getState().document?.layers.find((layer) => layer.id === id)?.offset;
const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
});

describe('Move tool alignment while dragging', () => {
  it('drops a logo dead centre, shows both centre lines and the distance, and undoes in one step', () => {
    const { pointer } = open([raster('photo', 0, 0, 300), raster('logo', 10, 10)], 'logo');

    pointer('pointerdown', { x: 30, y: 30 });
    pointer('pointermove', { x: 146, y: 154 });
    expect(live.moveRef.current?.marks).toMatchObject({ delta: { x: 120, y: 120 }, text: '→ 120 px · ↓ 120 px · Centered' });
    expect(live.moveRef.current?.marks?.lines.map(({ axis, position }) => [axis, position])).toEqual([['x', 150], ['y', 150]]);
    pointer('pointerup', { x: 146, y: 154 });

    expect(offsetOf('logo')).toEqual({ x: 130, y: 130 });
    expect(live.moveRef.current).toBeNull();
    expect(undoLabels()).toEqual(['Move layer']);
    useEditorStore.getState().undo();
    expect(offsetOf('logo')).toEqual({ x: 10, y: 10 });
  });

  it('lines a layer up with another layer edge, and Alt lets it go anywhere', () => {
    const { pointer } = open([raster('a', 33, 20), raster('b', 100, 200)], 'b');

    pointer('pointerdown', { x: 110, y: 210 });
    pointer('pointermove', { x: 46, y: 190 });
    expect(live.moveRef.current?.marks?.lines).toContainEqual({ axis: 'x', position: 33, from: 20, to: 220 });
    pointer('pointermove', { x: 46, y: 190 }, { altKey: true });
    expect(live.moveRef.current?.marks).toMatchObject({ delta: { x: -64, y: -20 }, lines: [] });
    pointer('pointerup', { x: 46, y: 190 }, { altKey: true });

    expect(offsetOf('b')).toEqual({ x: 36, y: 180 });
  });

  it('keeps Shift on one axis and shows only that distance', () => {
    const { pointer } = open([raster('a', 10, 127)], 'a');

    pointer('pointerdown', { x: 20, y: 140 });
    pointer('pointermove', { x: 80, y: 143 }, { shiftKey: true });

    expect(live.moveRef.current?.marks).toMatchObject({ delta: { x: 60, y: 0 }, text: '→ 60 px', lines: [] });
  });

  it('snaps by screen distance, so a zoomed-in drag can sit close to a line without being caught', () => {
    const { pointer } = open([raster('a', 100, 60)], 'a', { zoom: 4 });

    pointer('pointerdown', { x: 110, y: 70 });
    pointer('pointermove', { x: 137, y: 70 });

    expect(live.moveRef.current?.marks?.delta).toEqual({ x: 27, y: 0 });
  });

  it('leaves a nearer ruler guide in charge, and does nothing with snapping off', () => {
    const guided = open([raster('a', 10, 60)], 'a', { guides: [{ id: 'g', orientation: 'vertical', position: 147 }] });
    guided.pointer('pointerdown', { x: 20, y: 70 });
    guided.pointer('pointermove', { x: 137, y: 70 });
    // Centre at 147: on the guide already, 3 px from the canvas centre.
    expect(live.moveRef.current?.marks?.delta.x).toBe(117);
    cleanup();

    const free = open([raster('a', 10, 60)], 'a', { snap: false });
    free.pointer('pointerdown', { x: 20, y: 70 });
    free.pointer('pointermove', { x: 137, y: 70 });
    expect(live.moveRef.current?.marks).toMatchObject({ delta: { x: 117, y: 0 }, lines: [] });
  });

  it('does not move or snap a layer on a click that trembles', () => {
    const { pointer } = open([raster('a', 127, 127), raster('b', 10, 10)], 'b');

    pointer('pointerdown', { x: 140, y: 140 });
    pointer('pointermove', { x: 141, y: 141 });
    pointer('pointerup', { x: 141, y: 141 });

    expect(offsetOf('a')).toEqual({ x: 127, y: 127 });
    expect(useEditorStore.getState().document?.activeLayerId).toBe('a');
    expect(undoLabels()).toEqual([]);
  });
});

describe('Move tool layer picking', () => {
  const shape = (enabled: boolean) => raster('shape', 0, 0, 300, { vector: { shapes: [{
    id: 's', path: shapePathFromRect('rect', { x: 100, y: 100, w: 100, h: 100 }, 4),
    fill: { color: '#000000', alpha: 1, enabled }, stroke: { color: '#000000', alpha: 1, width: 4, enabled: true },
  }] } });

  it('names the layer under an idle pointer, and none with Auto-select off', () => {
    const { pointer } = open([raster('a', 0, 0), raster('b', 100, 100)], 'a');

    pointer('pointermove', { x: 110, y: 110 }, {}, 0);
    expect(live.moveHoverRef.current).toBe('b');
    pointer('pointermove', { x: 250, y: 250 }, {}, 0);
    expect(live.moveHoverRef.current).toBeNull();
  });

  it('reaches the layer beside a shape instead of the shape\'s document-sized layer', () => {
    const { pointer } = open([raster('a', 0, 0), shape(true)], 'a');

    pointer('pointermove', { x: 20, y: 20 }, {}, 0);
    expect(live.moveHoverRef.current).toBe('a');
    pointer('pointermove', { x: 150, y: 150 }, {}, 0);
    expect(live.moveHoverRef.current).toBe('shape');
  });

  it('reaches through the middle of an unfilled outline, but not through its line', () => {
    const { pointer } = open([raster('a', 0, 0, 300), shape(false)], 'a');

    pointer('pointermove', { x: 150, y: 150 }, {}, 0);
    expect(live.moveHoverRef.current).toBe('a');
    pointer('pointermove', { x: 101, y: 150 }, {}, 0);
    expect(live.moveHoverRef.current).toBe('shape');
  });
});
