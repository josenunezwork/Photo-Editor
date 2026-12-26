// @vitest-environment jsdom
/**
 * A vector colour pick is one gesture, not one History row per picker tick.
 *
 * The native colour input fires `input` on every tick of a drag. Each tick used to dispatch
 * its own `updateVectorContent`, so one drag left dozens of rows and Undo walked back through
 * the drag. A pick now opens a coalesced gesture on its first tick (with the pre-pick document
 * as the undo target) and ends it on the closing `change` or blur. It also ends early when
 * anything else has touched History, so a stale pre-pick document never becomes an undo target.
 */
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { useEditorStore } from '@/state/editorStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { AdjustPanel } from '@/ui/panels/AdjustPanel';
import { TooltipProvider } from '@/ui/primitives';
import { colorPickerCopy } from '@/ui/primitives/ColorPickerPopover';

import { undoColorPick } from './undoColorPick';
import { VECTOR_STYLE_COPY as COPY } from './vectorSectionCopy';

vi.stubGlobal('Path2D', class {
  moveTo() {}
  lineTo() {}
  bezierCurveTo() {}
  closePath() {}
});

function stubCanvas2D(): () => void {
  const original = HTMLCanvasElement.prototype.getContext;
  const context = {
    canvas: { width: 1, height: 1 }, globalAlpha: 1, fillStyle: '#000000', strokeStyle: '#000000',
    lineWidth: 1, lineJoin: '', lineCap: '', miterLimit: 10, lineDashOffset: 0,
    globalCompositeOperation: 'source-over',
    clearRect: () => {}, save: () => {}, restore: () => {}, clip: () => {}, setLineDash: () => {},
    drawImage: () => {}, fill: () => {}, stroke: () => {},
    createLinearGradient: () => ({ addColorStop: () => {} }),
    createRadialGradient: () => ({ addColorStop: () => {} }),
    getImageData: (_x: number, _y: number, width: number, height: number) => ({
      data: new Uint8ClampedArray(Math.max(4, width * height * 4)),
    }),
  };
  HTMLCanvasElement.prototype.getContext = (() => context) as unknown as typeof HTMLCanvasElement.prototype.getContext;
  return () => { HTMLCanvasElement.prototype.getContext = original; };
}

let restoreCanvas: (() => void) | null = null;

/** The controls of shapes load with the first shape and stand at once for every later one. */
beforeAll(async () => {
  const restore = stubCanvas2D();
  renderShapeInspector();
  await screen.findByRole('button', { name: /^Gradient/u });
  cleanup();
  restore();
});

beforeEach(() => {
  restoreCanvas = stubCanvas2D();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
});

afterEach(() => {
  cleanup();
  useEditorStore.getState().setDocument(null);
  useEditorStore.getState().setVectorSelection(null);
  restoreCanvas?.();
  restoreCanvas = null;
});

function renderShapeInspector(gradient = false): string {
  const state = useEditorStore.getState();
  state.newDocument(80, 60, 'transparent');
  state.setHubOpen(false);
  state.addShapeLayer('rect', { x: 10, y: 10, w: 20, h: 20 }, {
    fill: createVectorFill({ color: '#ff0000' }),
    stroke: createVectorStroke({ color: '#00ff00', width: 2, enabled: true }),
  });
  render(
    <CanvasActionsProvider>
      <TooltipProvider>
        <AdjustPanel />
      </TooltipProvider>
    </CanvasActionsProvider>,
  );
  if (gradient) {
    act(() => { fireEvent.click(screen.getByRole('button', { name: /^Gradient/u })); });
  }
  return useEditorStore.getState().document!.activeLayerId!;
}

function shape() {
  const s = useEditorStore.getState();
  return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.vector!.shapes[0]!;
}

function layerOpacity(): number {
  const s = useEditorStore.getState();
  return s.document!.layers.find((l) => l.id === s.document!.activeLayerId)!.opacity;
}

function labels(): string[] {
  return useEditorStore.getState().history.undoStack.map((entry) => entry.label);
}

function input(label: string): HTMLElement {
  return screen.getByRole('button', { name: label });
}

/** The in-app picker reports every tick of a drag; the hex field stands in for the drag. Opens the picker if needed. */
function pickTicks(element: HTMLElement, values: readonly string[]): void {
  if (element.getAttribute('aria-expanded') !== 'true') act(() => { fireEvent.click(element); });
  const picker = screen.getByRole('dialog', { name: `${element.getAttribute('aria-label')} picker` });
  const hex = within(picker).getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
  for (const value of values) {
    act(() => { fireEvent.change(hex, { target: { value } }); });
    act(() => { fireEvent.keyDown(hex, { key: 'Enter' }); });
  }
}

/** Closing the picker is what ends a pick (the old native `change` or blur). */
function closePick(element: HTMLElement): void {
  if (element.getAttribute('aria-expanded') === 'true') act(() => { fireEvent.click(element); });
}

describe('Vector colour pick history', () => {
  it('leaves no entry when Escape cancels the pick, and the control is ready for the next one', () => {
    renderShapeInspector();
    const before = labels();
    // Tried on the square, not typed and entered: Enter would confirm it.
    act(() => { fireEvent.click(input(COPY.fillColor)); });
    const square = screen.getByRole('slider', { name: colorPickerCopy.square });
    act(() => { fireEvent.keyDown(square, { key: 'PageDown' }); });
    act(() => { fireEvent.keyDown(square, { key: 'PageDown' }); });
    expect(shape().fill.color).not.toBe('#ff0000');
    act(() => { fireEvent.keyDown(square, { key: 'Escape' }); });
    expect(screen.queryByRole('textbox', { name: 'Hex' })).toBeNull();
    expect(shape().fill.color).toBe('#ff0000');
    expect(labels()).toEqual(before);
    expect(screen.queryByText(COPY.stale)).toBeNull();

    pickTicks(input(COPY.fillColor), ['#330000']);
    closePick(input(COPY.fillColor));
    expect(shape().fill.color).toBe('#330000');
    expect(labels()).toHaveLength(before.length + 1);
  });

  it('never undoes newer work when a cancelled pick is no longer the last change', () => {
    renderShapeInspector();
    const state = useEditorStore.getState();
    const opacity = (value: number, key: string) => act(() => state.setLayerOpacity(state.document!.activeLayerId!, value, { coalesceKey: key }));
    opacity(0.8, 'pick');
    const pick = { key: 'pick', document: useEditorStore.getState().document };
    opacity(0.5, 'newer');
    const after = labels();
    act(() => undoColorPick(pick));
    expect(layerOpacity()).toBe(0.5);
    expect(labels()).toEqual(after);
    act(() => useEditorStore.getState().undo());
    act(() => undoColorPick(pick));
    expect(layerOpacity()).toBe(1);
  });

  it('three fill ticks then change make one entry whose undo restores the original colour', () => {
    renderShapeInspector();
    const before = labels().length;
    const fill = input(COPY.fillColor);
    pickTicks(fill, ['#110000', '#220000', '#330000']);
    closePick(fill);
    expect(shape().fill.color).toBe('#330000');
    expect(labels().length).toBe(before + 1);
    expect(labels().at(-1)).toBe(COPY.editFillColor);
    expect(screen.queryByText(COPY.stale)).toBeNull();

    act(() => useEditorStore.getState().undo());
    expect(shape().fill.color).toBe('#ff0000');
    expect(labels().length).toBe(before);
  });

  it('stroke ticks coalesce too, and two picks stay two entries', () => {
    renderShapeInspector();
    const before = labels().length;
    const stroke = input(COPY.strokeColor);
    pickTicks(stroke, ['#000011', '#000022']);
    closePick(stroke);
    pickTicks(stroke, ['#000033', '#000044']);
    closePick(stroke);
    expect(labels().length).toBe(before + 2);
    act(() => useEditorStore.getState().undo());
    expect(shape().stroke.color).toBe('#000022');
    act(() => useEditorStore.getState().undo());
    expect(shape().stroke.color).toBe('#00ff00');
  });

  it('gradient stop ticks coalesce into one entry per pick', () => {
    renderShapeInspector(true);
    const before = labels().length;
    const startColor = shape().fill.gradient!.stops[0]!.color;
    const start = input(COPY.gradientStart);
    pickTicks(start, ['#123456', '#234567', '#345678']);
    closePick(start);
    const end = input(COPY.gradientEnd);
    pickTicks(end, ['#010101', '#020202']);
    closePick(end);
    expect(labels().length).toBe(before + 2);
    expect(labels().slice(-2)).toEqual([COPY.editGradientStart, COPY.editGradientEnd]);
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    expect(shape().fill.gradient!.stops[0]!.color).toBe(startColor);
  });

  it('an interleaved edit mid-pick is not reverted by undo', () => {
    const layerId = renderShapeInspector();
    const before = labels().length;
    pickTicks(input(COPY.fillColor), ['#110000', '#220000']);
    act(() => useEditorStore.getState().setLayerOpacity(layerId, 0.25));
    const afterInterleaved = labels().length;
    expect(afterInterleaved).toBe(before + 2);
    // The interleaved edit closes the picker with its gesture; the layer's one shape stays editable.
    const fill = input(COPY.fillColor);
    expect(fill.getAttribute('aria-expanded')).toBe('false');
    expect(screen.queryByText(COPY.stale)).toBeNull();

    // A fresh pick starts from the current document, not the old pre-pick one.
    pickTicks(fill, ['#440000', '#550000']);
    closePick(fill);
    expect(labels().length).toBe(afterInterleaved + 1);
    act(() => useEditorStore.getState().undo());
    expect(layerOpacity()).toBe(0.25);
    expect(shape().fill.color).toBe('#220000');
    act(() => useEditorStore.getState().undo());
    act(() => useEditorStore.getState().undo());
    expect(layerOpacity()).toBe(1);
    expect(shape().fill.color).toBe('#ff0000');
    expect(labels().length).toBe(before);
  });

  it('an undo keeps the chosen one of several shapes, and asks once that shape is gone', () => {
    const layerId = renderShapeInspector();
    const only = shape();
    act(() => useEditorStore.getState().updateVectorContent(layerId, { shapes: [only, { ...only, id: 'second' }] }, 'Two shapes'));
    fireEvent.click(screen.getByRole('button', { name: COPY.next }));
    const fill = input(COPY.fillColor);
    pickTicks(fill, ['#110000']);
    closePick(fill);
    act(() => useEditorStore.getState().undo());
    pickTicks(input(COPY.fillColor), ['#220000']);
    const shapes = () => useEditorStore.getState().document!.layers.find(({ id }) => id === layerId)!.vector!.shapes;
    expect(shapes().map(({ fill: { color } }) => color)).toEqual([only.fill.color, '#220000']);
    act(() => useEditorStore.getState().updateVectorContent(layerId, { shapes: [only, { ...only, id: 'third' }] }, 'Another second shape'));
    expect(screen.queryByRole('button', { name: COPY.fillColor })).toBeNull();
    expect(screen.getByRole('button', { name: COPY.chooseFirst })).toBeTruthy();
  });

  it('undo mid-pick then a new pick does not resurrect the undone ticks', () => {
    renderShapeInspector();
    const before = labels().length;
    pickTicks(input(COPY.fillColor), ['#110000']);
    act(() => useEditorStore.getState().undo());
    expect(shape().fill.color).toBe('#ff0000');
    expect(labels().length).toBe(before);

    const fill = input(COPY.fillColor);
    expect(fill.getAttribute('aria-expanded')).toBe('false');
    pickTicks(fill, ['#440000']);
    closePick(fill);
    expect(labels().length).toBe(before + 1);
    act(() => useEditorStore.getState().undo());
    expect(shape().fill.color).toBe('#ff0000');
    expect(labels().length).toBe(before);
  });
  it('a stroke tick during an unended fill pick keeps the stroke edit through the next fill tick and undo', () => {
    renderShapeInspector();
    const before = labels().length;
    const fill = input(COPY.fillColor);
    pickTicks(fill, ['#110000', '#220000']);
    // A sibling field succeeds mid-pick; the fill field stays mounted and its pick is still open.
    pickTicks(input(COPY.strokeColor), ['#000099']);
    expect(shape().stroke.color).toBe('#000099');
    expect(input(COPY.fillColor)).toBe(fill);
    expect(labels().length).toBe(before + 2);

    // The next fill tick must start a new entry instead of replacing a stale row.
    pickTicks(fill, ['#330000']);
    expect(shape().fill.color).toBe('#330000');
    expect(shape().stroke.color).toBe('#000099');
    expect(labels().length).toBe(before + 3);

    act(() => useEditorStore.getState().undo());
    expect(shape().fill.color).toBe('#220000');
    expect(shape().stroke.color).toBe('#000099');
    act(() => useEditorStore.getState().undo());
    expect(shape().stroke.color).toBe('#00ff00');
    expect(shape().fill.color).toBe('#220000');
    act(() => useEditorStore.getState().undo());
    expect(shape().fill.color).toBe('#ff0000');
    expect(labels().length).toBe(before);
  });
});

it('makes taps on the gradient dial one step, and none when they come back, without losing the dial', () => {
  renderShapeInspector(true);
  const dial = () => screen.getByRole('slider', { name: COPY.gradientAngle + ' dial' });
  const tap = (key: string) => { fireEvent.keyDown(dial(), { key }); fireEvent.keyUp(dial(), { key }); };
  const angle = () => { const gradient = shape().fill.gradient; return gradient?.kind === 'linear' ? gradient.angleDeg : null; };
  const start = angle()!;
  const depth = useEditorStore.getState().history.undoStack.length;
  const added = () => useEditorStore.getState().history.undoStack.length - depth;
  act(() => { dial().focus(); });
  const element = dial();
  tap('ArrowRight'); tap('ArrowRight');
  expect([angle(), added()]).toEqual([start + 2, 1]);
  tap('ArrowLeft'); tap('ArrowLeft');
  expect([angle(), added()]).toEqual([start, 0]);
  // A rebuilt dial would drop the focus, and the next arrow would nudge the layer.
  expect(document.activeElement).toBe(element);
  tap('ArrowRight');
  expect([angle(), added()]).toEqual([start + 1, 1]);
});
