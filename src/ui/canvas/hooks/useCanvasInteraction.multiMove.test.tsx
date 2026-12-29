// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createDocument, type Document as EditorDocument } from '@/model/Document';
import { activeLayerOf, createAdjustmentLayer, createGroupLayer, createRasterLayer, createTextContent, type Layer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import {
  useCanvasInteraction, useCanvasInteractionState, type CanvasInteractionPorts,
} from './useCanvasInteraction';

const viewport = { zoom: 1, panX: 0, panY: 0 };
const showToast = vi.fn();

function Canvas({ guides }: { guides: boolean }) {
  const state = useCanvasInteractionState();
  const editor = useEditorStore();
  const containerRef = useRef<HTMLElement | null>(null);
  const ports: CanvasInteractionPorts = {
    state, containerRef,
    compositorRef: useRef(null), dirtyRef: useRef(false), tabOperationBusyRef: useRef(false),
    document: editor.document, viewport: editor.viewport, activeTool: editor.activeTool,
    activeEditTarget: editor.activeEditTarget, toolOptions: editor.toolOptions,
    foregroundColor: editor.foregroundColor, backgroundColor: editor.backgroundColor,
    showRulers: false, showGuides: guides, snapToGuides: guides,
    openImageInDocumentTab: async () => undefined, showToast, setCursor: editor.setCursor,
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
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={(event) => gestures.endPointer(event)}
      onPointerCancel={(event) => gestures.endPointer(event)}
      ref={containerRef}
      tabIndex={-1}
    />
  );
}

function open(layers: Layer[], selected: string[], active: string, options: { guides?: EditorDocument['guides']; autoSelect?: 'layer' | 'group' } = {}) {
  const document = createDocument({ name: 'multi', width: 300, height: 300, layers });
  useEditorStore.getState().setDocument({ ...document, guides: options.guides ?? [] });
  useEditorStore.getState().setLayerSelection(selected, active);
  useEditorStore.getState().updateToolOptions({ moveAutoSelect: options.autoSelect ?? 'layer' });
  useEditorStore.setState({ activeTool: 'move', viewport, hubOpen: false });
  render(<Canvas guides={Boolean(options.guides)} />);
  const canvas = screen.getByRole('region', { name: 'Canvas' });
  canvas.setPointerCapture = vi.fn();
  canvas.hasPointerCapture = () => true;
  canvas.releasePointerCapture = vi.fn();
  return { canvas, before: useEditorStore.getState().document! };
}

function pointer(canvas: HTMLElement, type: 'pointerdown' | 'pointermove' | 'pointerup', point: LocalPoint, init: MouseEventInit = {}) {
  fireEvent(canvas, Object.assign(new MouseEvent(type, {
    ...init,
    bubbles: true, cancelable: true, button: 0, buttons: type === 'pointerup' ? 0 : 1,
    clientX: point.x * viewport.zoom + viewport.panX,
    clientY: point.y * viewport.zoom + viewport.panY,
  }), { pointerId: 1, pointerType: 'mouse' }));
}

function drag(canvas: HTMLElement, from: LocalPoint, to: LocalPoint, init: MouseEventInit = {}) {
  pointer(canvas, 'pointerdown', from, init);
  pointer(canvas, 'pointermove', to, init);
  pointer(canvas, 'pointerup', to, init);
}

const offsetOf = (id: string) => useEditorStore.getState().document?.layers.find((layer) => layer.id === id)?.offset;
const undoLabels = () => useEditorStore.getState().history.undoStack.map(({ label }) => label);
const raster = (id: string, x: number, y: number, extra: Partial<Layer> = {}): Layer => ({
  ...createRasterLayer({ id, name: id, width: 40, height: 40, offset: { x, y } }), ...extra,
});

afterEach(() => {
  cleanup();
  showToast.mockReset();
  useEditorStore.getState().setDocument(null);
});

describe('Move tool with several layers selected', () => {
  it('drags every selected layer together as one History entry and keeps the selection', () => {
    const { canvas, before } = open([raster('a', 10, 10), raster('b', 100, 100), raster('c', 200, 200)], ['a', 'b'], 'a');

    // The press lands on b, which is selected but not active.
    drag(canvas, { x: 110, y: 110 }, { x: 130, y: 115 });

    expect(offsetOf('a')).toEqual({ x: 30, y: 15 });
    expect(offsetOf('b')).toEqual({ x: 120, y: 105 });
    expect(offsetOf('c')).toEqual({ x: 200, y: 200 });
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['a', 'b']);
    expect(undoLabels()).toEqual(['Move layers']);

    useEditorStore.getState().undo();
    expect(useEditorStore.getState().document?.layers.map((layer) => layer.offset)).toEqual(before.layers.map((layer) => layer.offset));
  });

  it('leaves the layers and moves copies when Option is held: one Undo step, and none after Escape', () => {
    const { canvas, before } = open([raster('a', 10, 10), raster('b', 100, 100), raster('c', 200, 200)], ['a', 'b'], 'a');
    const places = () => useEditorStore.getState().document?.layers.map(({ offset }) => offset);

    pointer(canvas, 'pointerdown', { x: 110, y: 110 }, { altKey: true });
    pointer(canvas, 'pointermove', { x: 130, y: 115 }, { altKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    pointer(canvas, 'pointerup', { x: 130, y: 115 }, { altKey: true });
    expect(places()).toEqual(before.layers.map(({ offset }) => offset));
    expect(undoLabels()).toEqual([]);

    drag(canvas, { x: 110, y: 110 }, { x: 130, y: 115 }, { altKey: true });
    expect(offsetOf('a')).toEqual({ x: 10, y: 10 });
    expect(offsetOf('b')).toEqual({ x: 100, y: 100 });
    expect(places()).toHaveLength(5);
    expect(places()).toEqual(expect.arrayContaining([{ x: 30, y: 15 }, { x: 120, y: 105 }]));
    expect(undoLabels()).toHaveLength(1);

    useEditorStore.getState().undo();
    expect(places()).toEqual(before.layers.map(({ offset }) => offset));
  });

  it('nudges every selected layer with the Arrow keys as one History run', () => {
    open([raster('a', 10, 10), raster('b', 100, 100), raster('c', 200, 200)], ['a', 'b'], 'a');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.keyDown(window, { key: 'ArrowDown', shiftKey: true });

    expect(offsetOf('a')).toEqual({ x: 11, y: 20 });
    expect(offsetOf('b')).toEqual({ x: 101, y: 110 });
    expect(offsetOf('c')).toEqual({ x: 200, y: 200 });
    expect(undoLabels()).toEqual(['Nudge layers']);
  });

  it('nudges the pictures chosen with an adjustment also when the adjustment was chosen last', () => {
    const tone = createAdjustmentLayer({ effects: [], height: 300, id: 'tone', name: 'tone', width: 300 });
    open([raster('a', 10, 10), raster('b', 100, 100), tone], ['a', 'tone'], 'tone');
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect([offsetOf('a'), offsetOf('b')]).toEqual([{ x: 11, y: 10 }, { x: 100, y: 100 }]);
    expect(undoLabels()).toHaveLength(1);
  });

  it('refuses the whole drag and nudge when a selected layer is locked', () => {
    const { canvas, before } = open([raster('a', 10, 10), raster('b', 100, 100, { locked: true })], ['a', 'b'], 'a');

    drag(canvas, { x: 20, y: 20 }, { x: 40, y: 30 });
    fireEvent.keyDown(window, { key: 'ArrowRight' });

    expect(useEditorStore.getState().document?.layers).toEqual(before.layers);
    expect(undoLabels()).toEqual([]);
    expect(showToast).toHaveBeenCalledTimes(2);
    // Each refusal names the locked one, and its button lets the next try move them all.
    const [message, , action] = showToast.mock.lastCall as unknown as [string, string, { run: () => void }];
    expect(message).toContain('“b” is locked');
    act(() => action.run());
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(undoLabels()).toEqual(['Unlock layer', 'Nudge layers']);
  });

  it('still moves only the pressed layer when it is outside the selection', () => {
    open([raster('a', 10, 10), raster('b', 100, 100), raster('c', 200, 200)], ['a', 'b'], 'a');

    drag(canvas(), { x: 210, y: 210 }, { x: 215, y: 210 });

    expect(offsetOf('a')).toEqual({ x: 10, y: 10 });
    expect(offsetOf('c')).toEqual({ x: 205, y: 200 });
    expect(undoLabels()).toEqual(['Move layer']);
  });

  it('keeps only the layer a click lands on, so Delete takes that one', () => {
    const { canvas } = open([raster('a', 10, 10), raster('b', 100, 100), raster('c', 200, 200)], ['a', 'b'], 'a');
    const click = (init: MouseEventInit = {}) => {
      pointer(canvas, 'pointerdown', { x: 110, y: 110 }, init);
      pointer(canvas, 'pointerup', { x: 110, y: 110 }, init);
    };

    click({ shiftKey: true });
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['a', 'b']);
    click();
    expect(useEditorStore.getState().selectedLayerIds).toEqual(['b']);
    expect(undoLabels()).toEqual([]);
  });

  it('leaves the photo under a mark in place when a drag misses the mark, until a click picks the photo', () => {
    const photo = createRasterLayer({ id: 'photo', name: 'photo', width: 300, height: 300 });
    const { canvas } = open([photo, raster('mark', 10, 10)], ['mark'], 'mark');

    drag(canvas, { x: 60, y: 20 }, { x: 120, y: 90 });
    expect(offsetOf('photo')).toEqual({ x: 0, y: 0 });
    expect(useEditorStore.getState().document?.activeLayerId).toBe('mark');
    expect(showToast).toHaveBeenCalledOnce();

    pointer(canvas, 'pointerdown', { x: 200, y: 200 });
    pointer(canvas, 'pointerup', { x: 200, y: 200 });
    drag(canvas, { x: 200, y: 200 }, { x: 220, y: 210 });
    expect(offsetOf('photo')).toEqual({ x: 20, y: 10 });
    expect(undoLabels()).toEqual(['Move layer']);
  });
});

describe('Move tool guide snapping by the visible box', () => {
  const vertical = (position: number) => [{ id: 'g', orientation: 'vertical' as const, position }];

  it('snaps a dragged group by the union box of its layers', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 300, height: 300 });
    const { canvas } = open(
      [group, raster('a', 10, 10, { parentId: 'group' }), raster('b', 100, 100, { parentId: 'group' })],
      ['group'], 'group', { guides: vertical(150), autoSelect: 'group' },
    );

    // Union box is x 10..140; dragging 8 px right puts its right edge at 148, 2 px from the guide.
    drag(canvas, { x: 20, y: 20 }, { x: 28, y: 20 });

    expect(offsetOf('a')).toEqual({ x: 20, y: 10 });
    expect(offsetOf('b')).toEqual({ x: 110, y: 100 });
  });

  it('snaps a free-transformed layer by its quad, not its stale offset box', () => {
    const quad = { corners: [{ x: 50, y: 50 }, { x: 150, y: 50 }, { x: 150, y: 150 }, { x: 50, y: 150 }] as const };
    const { canvas } = open([raster('a', 0, 0, { quad })], ['a'], 'a', { guides: vertical(205) });

    // Visible right edge 150 + 53 = 203, 2 px from the guide; the stale box (0..40) is far from it.
    drag(canvas, { x: 100, y: 100 }, { x: 153, y: 100 });

    expect(offsetOf('a')).toEqual({ x: 55, y: 0 });
  });

  it('keeps an odd-sized layer on whole pixels when its centre snaps', () => {
    const { canvas } = open([raster('a', 0, 0, { size: { w: 41, h: 41 } })], ['a'], 'a', { guides: vertical(100) });

    // Centre 20.5 + 78 = 98.5, 1.5 px from the guide; landing exactly would put the layer at 79.5.
    drag(canvas, { x: 20, y: 20 }, { x: 98, y: 20 });

    expect(offsetOf('a')).toEqual({ x: 80, y: 0 });
  });

  it('still snaps a plain layer by its own box', () => {
    const { canvas } = open([raster('a', 0, 0)], ['a'], 'a', { guides: vertical(50) });

    drag(canvas, { x: 20, y: 20 }, { x: 28, y: 20 });

    expect(offsetOf('a')).toEqual({ x: 10, y: 0 });
  });
});

function canvas() {
  return screen.getByRole('region', { name: 'Canvas' });
}

describe('Move press on something locked, with Auto-select on', () => {
  const text = (extra: Partial<Layer> = {}): Layer => raster('words', 100, 100, {
    text: { ...createTextContent(40, 40), x: 0, y: 0, boxWidth: 40, boxHeight: 40 }, ...extra,
  });
  const photo = () => createRasterLayer({ id: 'photo', name: 'photo', width: 300, height: 300 });
  const group = () => createGroupLayer({ id: 'group', name: 'Group', width: 300, height: 300, locked: true });

  it.each([
    ['locked text', () => [photo(), text({ locked: true })], 'words', /“words” is locked/],
    ['text in a locked group', () => [photo(), text({ parentId: 'group' }), group()], 'words', /“words” is in a locked group/],
    ['a locked picture', () => [photo(), raster('logo', 100, 100, { locked: true })], 'logo', /“logo” is locked/],
  ] as const)('stops at %s, moves nothing and says why each time', (_name, layers, active, message) => {
    const { canvas, before } = open(layers(), [active], active);
    for (let time = 1; time <= 2; time += 1) {
      drag(canvas, { x: 120, y: 120 }, { x: 160, y: 140 });
      expect(showToast).toHaveBeenCalledTimes(time);
    }
    expect(showToast).toHaveBeenLastCalledWith(expect.stringMatching(message), 'refused', expect.anything());
    expect(useEditorStore.getState().document).toBe(before);
    expect(undoLabels()).toEqual([]);
    // Beside it the photo still moves.
    drag(canvas, { x: 20, y: 20 }, { x: 50, y: 20 });
    expect(offsetOf('photo')).toEqual({ x: 30, y: 0 });
  });

  it('still reaches through it to the layer picked in the Layers panel', () => {
    const { canvas } = open([photo(), text({ locked: true })], ['photo'], 'photo');
    drag(canvas, { x: 120, y: 120 }, { x: 150, y: 120 });
    expect(offsetOf('photo')).toEqual({ x: 30, y: 0 });
    expect(showToast).not.toHaveBeenCalled();
  });

  describe('where the locked layer is see-through', () => {
    // A 300 px locked layer whose pixels are strong only in a 40 px frame around its edge, and faint at 200..220 across.
    const alphaAt = (x: number, y: number) => (Math.min(x, y, 299 - x, 299 - y) < 40 ? 1 : x >= 200 && x < 220 ? 0.1 : 0);
    const locked = (extra: Partial<Layer> = {}): Layer => ({ ...createRasterLayer({ id: 'logo', name: 'logo', width: 300, height: 300, locked: true }), ...extra });
    const readPixels = (alpha: (x: number, y: number) => number) => act(() => useEditorStore.getState().setResourceBridge({
      readLayerPixelBounds: (layer) => (layer.id === 'logo' ? { x: 0, y: 0, w: 300, h: 300 } : null),
      readLayerAlphaNear: (layer, { x, y }, reach) => layer.id !== 'logo' ? 1 : Math.max(alpha(x, y), alpha(x - reach, y), alpha(x + reach, y)),
    } satisfies Partial<LayerResourceBridge> as unknown as LayerResourceBridge));
    afterEach(() => act(() => useEditorStore.getState().setResourceBridge(null)));

    it.each([
      ['the clear middle of a frame', alphaAt, { x: 150, y: 150 }],
      ['the faint tail of a shadow', alphaAt, { x: 210, y: 150 }],
      ['an empty layer', () => 0, { x: 150, y: 150 }],
    ] as const)('lets a press through %s move the photo', (_name, alpha, from) => {
      const { canvas } = open([photo(), locked()], ['logo'], 'logo');
      readPixels(alpha);
      drag(canvas, from, { x: from.x + 30, y: from.y });
      expect(offsetOf('photo')).toEqual({ x: 30, y: 0 });
      expect(showToast).not.toHaveBeenCalled();
    });

    it('still stops on its visible part and a few pixels beside it, unless the layer itself is nearly clear', () => {
      const { canvas, before } = open([photo(), locked()], ['logo'], 'logo');
      readPixels(alphaAt);
      drag(canvas, { x: 20, y: 150 }, { x: 60, y: 150 });
      drag(canvas, { x: 42, y: 150 }, { x: 80, y: 150 });
      expect(useEditorStore.getState().document).toBe(before);
      expect(showToast).toHaveBeenCalledTimes(2);
      act(() => useEditorStore.setState({ document: { ...before, layers: [before.layers[0]!, { ...before.layers[1]!, opacity: 0.2 }] } }));
      drag(canvas, { x: 20, y: 150 }, { x: 50, y: 150 });
      expect(offsetOf('photo')).toEqual({ x: 30, y: 0 });
    });

    it('stops at a visible locked layer under a see-through one', () => {
      const { canvas, before } = open([photo(), text({ locked: true }), locked()], ['logo'], 'logo');
      act(() => useEditorStore.getState().setResourceBridge({
        readLayerAlphaNear: (layer) => (layer.id === 'words' ? 1 : 0),
      } satisfies Partial<LayerResourceBridge> as unknown as LayerResourceBridge));
      drag(canvas, { x: 120, y: 120 }, { x: 160, y: 120 });
      expect(useEditorStore.getState().document).toBe(before);
      expect(showToast).toHaveBeenLastCalledWith(expect.stringMatching(/“words” is locked/), 'refused', expect.anything());
    });
  });
});
