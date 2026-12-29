import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { layerContentCorners } from '@/lib/layer/layerContentBounds';
import { frameCenter } from '@/lib/layer/layerSetTransform';
import { createBlankDocument, updateLayer } from '@/model/Document';
import { activeLayerOf, createTextContent, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives/Tooltip';

import { LayerTransformFields } from './LayerTransformFields';
import { transformGeometryCopy as copy } from '@/lib/shell/transformGeometryCopy';

const baseline = useEditorStore.getState();
beforeEach(() => {
  useEditorStore.setState(baseline, true);
  useEditorStore.getState().setDocument(createBlankDocument(100, 80, 'Geometry'));
  useEditorStore.setState({ hubOpen: false });
});
afterEach(cleanup);
function fields(inline = false) {
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  function LiveFields() {
    const current = useEditorStore((state) => activeLayerOf(state.document))!;
    return inline ? <LayerTransformFields inline layer={current} /> : <LayerTransformFields layer={current} showPosition />;
  }
  render(<CanvasActionsProvider><TooltipProvider><LiveFields /></TooltipProvider></CanvasActionsProvider>);
  return layer;
}
function enter(name: string, value: string) {
  const input = screen.getByRole('spinbutton', { name });
  input.focus();
  fireEvent.change(input, { target: { value } });
  fireEvent.keyDown(input, { key: 'Enter' });
}
it('commits linked dimensions once, with exact undo; Escape cancels', () => {
  const layer = fields();
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  enter(copy.width, '200');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 200, h: 160 });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document).toEqual(before);
  const input = screen.getByRole('spinbutton', { name: copy.height });
  input.focus();
  fireEvent.change(input, { target: { value: '220' } });
  fireEvent.keyDown(input, { key: 'Escape' });
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual(layer.size);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
});
it('sizes a turned layer around its middle in the Free Transform row, in one Undo step', () => {
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  act(() => useEditorStore.getState().setLayerRotation(layer.id, 0.5));
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  const middle = () => frameCenter(layerContentCorners(activeLayerOf(useEditorStore.getState().document)!));
  const was = middle();
  fields(true);
  enter(copy.scalePercent, '50');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 50, h: 40 });
  expect(middle().x).toBeCloseTo(was.x, 6);
  expect(middle().y).toBeCloseTo(was.y, 6);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document).toEqual(before);
});
it('offers a source-relative scale percentage and independent pixel dimensions', () => {
  fields();
  enter(copy.scalePercent, '50');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 50, h: 40 });
  fireEvent.click(screen.getByRole('button', { name: copy.linked }));
  enter(copy.height, '60');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 50, h: 60 });
});
it('retires a numeric draft when another document edit wins', () => {
  const layer = fields();
  const input = screen.getByRole('spinbutton', { name: copy.width });
  input.focus();
  fireEvent.change(input, { target: { value: '200' } });
  act(() => useEditorStore.getState().setLayerOffset(layer.id, { x: 1, y: 0 }));
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
});
it('reads the visible quad position and moves only the edited axis with exact undo', () => {
  const state = useEditorStore.getState();
  const document = state.document!;
  const layer = activeLayerOf(document)!;
  const corners = [
    { x: 125, y: 50.25 }, { x: 220.75, y: 52 },
    { x: 215, y: 130 }, { x: 120.75, y: 125 },
  ] as const;
  const before = updateLayer(document, layer.id, (current) => ({ ...current, quad: { corners } }));
  act(() => state.previewDocument(before));
  fields();
  const position = (name: string) => (screen.getByRole('spinbutton', { name }) as HTMLInputElement).value;
  expect(position(copy.x)).toBe('120.8');
  expect(position(copy.y)).toBe('50.3');

  const depth = useEditorStore.getState().history.undoStack.length;
  enter(copy.x, '120.8');
  expect(useEditorStore.getState().document).toBe(before);
  enter(copy.x, '100');
  const moved = activeLayerOf(useEditorStore.getState().document)!;
  expect(position(copy.x)).toBe('100');
  expect(position(copy.y)).toBe('50.3');
  expect(moved.quad?.corners).toEqual(corners.map((corner) => ({ x: corner.x - 20.75, y: corner.y })));
  expect(moved.sourceSize).toBe(layer.sourceSize);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  expect(useEditorStore.getState().history.undoStack.at(-1)?.label).toBe('Move layer');
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document).toEqual(before);
});

it('exposes all four corner coordinates after perspective, even in scale mode', () => {
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  act(() => useEditorStore.getState().setLayerCorner(layer.id, 0, { x: 5, y: 0 }));
  fields();
  fireEvent.click(screen.getByText(copy.cornerDisclosure));
  for (const corner of copy.corners) {
    expect(screen.getByRole('spinbutton', { name: corner + ' X' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: corner + ' Y' })).toBeTruthy();
  }
  enter(copy.corners[0] + ' X', '10');
  expect(activeLayerOf(useEditorStore.getState().document)?.quad?.corners[0].x).toBe(10);
});

it('rounds only the readout and accumulates arrow steps from the shown figure into one blur commit', () => {
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  act(() => useEditorStore.getState().setLayerSize(layer.id, { w: 100.12345, h: 80.54321 }));
  fields();
  const width = screen.getByRole('spinbutton', { name: copy.width });
  expect((width as HTMLInputElement).value).toBe('100.1');
  width.focus();
  fireEvent.change(width, { target: { value: '100.1' } });
  fireEvent.keyDown(width, { key: 'Enter' });
  expect(activeLayerOf(useEditorStore.getState().document)?.size.w).toBe(100.12345);
  const depth = useEditorStore.getState().history.undoStack.length;
  width.focus();
  fireEvent.keyDown(width, { key: 'ArrowUp' });
  fireEvent.keyDown(width, { key: 'ArrowUp', shiftKey: true });
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  fireEvent.blur(width);
  // Arrows step from the shown 100.1, so the field and the commit agree on 111.1.
  expect(activeLayerOf(useEditorStore.getState().document)?.size.w).toBe(111.1);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
});
it('commits corner Y and Inspector angle once each and preserves exact undo', () => {
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  act(() => useEditorStore.getState().setLayerCorner(layer.id, 0, { x: 5.12345, y: 2.12345 }));
  fields();
  fireEvent.click(screen.getByText(copy.cornerDisclosure));
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  enter(copy.corners[0] + ' Y', '3.98765');
  expect(activeLayerOf(useEditorStore.getState().document)?.quad?.corners[0].y).toBe(3.98765);
  enter(copy.angle, '30');
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 2);
  act(() => useEditorStore.getState().undo());
  act(() => useEditorStore.getState().undo());
  expect(useEditorStore.getState().document).toEqual(before);
});

it('sets text again at its new size, so it stays sharp and editable', () => {
  const document = useEditorStore.getState().document!;
  const layer = activeLayerOf(document)!;
  layer.text = { ...createTextContent(100, 80), content: 'Editable text' };
  fields();
  const { fontSize } = layer.text;
  enter(copy.width, '125.6789');
  const resized = activeLayerOf(useEditorStore.getState().document)!;
  // Its layer is whole pixels, and drawn one to one.
  expect(resized.size).toEqual({ w: 126, h: 101 });
  expect(resized.sourceSize).toEqual(resized.size);
  expect(resized.text?.content).toBe('Editable text');
  expect(resized.text!.fontSize / fontSize).toBeCloseTo(1.2568, 1);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(1);
});
it('scrubs a dimension by its label into one History step, and Escape leaves none', () => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  try {
    const layer = fields();
    const depth = useEditorStore.getState().history.undoStack.length;
    const grip = [...document.querySelectorAll<HTMLElement>('[data-scrub-label]')].find((node) => node.textContent === 'W')!;
    expect(grip).toBeTruthy();
    fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 1 });
    for (let x = 104; x <= 180; x += 4) fireEvent.pointerMove(grip, { clientX: x, pointerId: 1 });
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
    fireEvent.pointerUp(grip, { clientX: 180, pointerId: 1 });
    expect(activeLayerOf(useEditorStore.getState().document)?.size.w).toBe(layer.size.w + 20);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);

    const sized = useEditorStore.getState().document;
    fireEvent.pointerDown(grip, { button: 0, clientX: 100, pointerId: 2 });
    fireEvent.pointerMove(grip, { clientX: 160, pointerId: 2 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(grip, { clientX: 160, pointerId: 2 });
    expect(useEditorStore.getState().document).toBe(sized);
    expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  } finally {
    vi.unstubAllGlobals();
  }
});

function patchActive(patch: Partial<Layer>) {
  const document = useEditorStore.getState().document!;
  const layer = activeLayerOf(document)!;
  act(() => useEditorStore.getState().previewDocument(updateLayer(document, layer.id, (current) => ({ ...current, ...patch }))));
}
function status() {
  return screen.getByRole('status').textContent;
}
function expectRefused(name: string, value: string, reason: string) {
  const before = useEditorStore.getState().document;
  const depth = useEditorStore.getState().history.undoStack.length;
  const input = screen.getByRole('spinbutton', { name }) as HTMLInputElement;
  const shown = input.value;
  enter(name, value);
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth);
  expect((screen.getByRole('spinbutton', { name }) as HTMLInputElement).value).toBe(shown);
  expect(status()).toBe(reason);
}
it('says why a locked layer refuses size changes, as a note in the Inspector and on the field', () => {
  patchActive({ locked: true });
  fields();
  expect(screen.getByText(copy.lockedReason)).toBeTruthy();
  const width = screen.getByRole('spinbutton', { name: new RegExp('^' + copy.width) });
  expect(width.getAttribute('aria-disabled')).toBe('true');
  act(() => width.focus());
  const tip = screen.getByRole('tooltip');
  expect(tip.textContent).toContain(copy.lockedReason);
  expect(width.getAttribute('aria-describedby')).toBe(tip.id);
});
it('keeps the old width below the minimum and says why', () => {
  fields();
  // Linked on 100×80: keeping H >= 1 px requires W >= 1.25 px (shown as 1.3 px).
  expectRefused(copy.width, '0', copy.belowMin(copy.widthName, 1.3, 'px'));
  expect(status()).toBe('Width must be at least 1.3 px.');
  expectRefused(copy.height, '0.5', 'Height must be at least 1 px.');
  fireEvent.click(screen.getByRole('button', { name: copy.linked }));
  expectRefused(copy.width, '0', 'Width must be at least 1 px.');
});
it('keeps the old value while another edit is open and says why', () => {
  fields();
  useEditorStore.setState({ opacityDraft: { layerId: 'x', opacity: 0.5 } as never });
  expectRefused(copy.width, '200', copy.finishEditFirst);
  expect(status()).toBe('Finish the current edit first.');
  useEditorStore.setState({ opacityDraft: null as never, effectDraft: {} as never });
  expectRefused(copy.x, '12', copy.finishEditFirst);
});
it('says the layer changed when another edit wins mid-typing, and a valid commit clears the line', () => {
  const layer = fields();
  const input = screen.getByRole('spinbutton', { name: copy.width });
  input.focus();
  fireEvent.change(input, { target: { value: '200' } });
  act(() => useEditorStore.getState().setLayerOffset(layer.id, { x: 1, y: 0 }));
  fireEvent.keyDown(input, { key: 'Enter' });
  expect(status()).toBe(copy.layerChanged);
  enter(copy.width, '200');
  expect(activeLayerOf(useEditorStore.getState().document)?.size.w).toBe(200);
  expect(status()).toBe('');
});

it('marks a refused size field invalid, points it at the reason, and puts the real value back', () => {
  fields(true);
  const width = screen.getByRole('spinbutton', { name: copy.width }) as HTMLInputElement;
  expect(width.getAttribute('aria-invalid')).toBeNull();
  expectRefused(copy.width, '0', 'Width must be at least 1.3 px.');
  const refused = screen.getByRole('spinbutton', { name: copy.width });
  expect(refused.getAttribute('aria-invalid')).toBe('true');
  expect(refused.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
  expect((refused as HTMLInputElement).value).toBe('100');
  const scale = screen.getByRole('spinbutton', { name: copy.scalePercent }) as HTMLInputElement;
  expectRefused(copy.scalePercent, '0', copy.belowMin(copy.scaleName, 1.3, '%'));
  expect(scale.value).toBe('100');
  expect(scale.getAttribute('aria-invalid')).toBe('true');
  expect(screen.getByRole('spinbutton', { name: copy.width }).getAttribute('aria-invalid')).toBeNull();
});

it('re-syncs the size fields and clears the reason after undo and redo', () => {
  fields(true);
  enter(copy.width, '200');
  const width = () => (screen.getByRole('spinbutton', { name: copy.width }) as HTMLInputElement).value;
  const scale = () => (screen.getByRole('spinbutton', { name: copy.scalePercent }) as HTMLInputElement).value;
  expect(width()).toBe('200');
  expectRefused(copy.width, '0', 'Width must be at least 1.3 px.');
  act(() => useEditorStore.getState().undo());
  expect(width()).toBe('100');
  expect(scale()).toBe('100');
  expect(status()).toBe('');
  expect(screen.getByRole('spinbutton', { name: copy.width }).getAttribute('aria-invalid')).toBeNull();
  act(() => useEditorStore.getState().redo());
  expect(width()).toBe('200');
  expect(scale()).toBe('200');
});

it('accepts an Inspector angle modulo 360 and shows the normalised value', () => {
  fields();
  enter(copy.angle, '400');
  const layer = activeLayerOf(useEditorStore.getState().document)!;
  expect(layer.rotation * 180 / Math.PI).toBeCloseTo(40);
  expect((screen.getByRole('spinbutton', { name: copy.angle }) as HTMLInputElement).value).toBe('40');
  enter(copy.angle, '-200');
  expect((screen.getByRole('spinbutton', { name: copy.angle }) as HTMLInputElement).value).toBe('160');
});

it('normalises degrees into (-180, 180]', async () => {
  const { normalizedDegrees } = await import('./LayerTransformFields');
  expect([400, 360, 180, 181, -180, -30, 720.5, Number.NaN].map(normalizedDegrees)).toEqual([40, 0, 180, -179, 180, -30, 0.5, 0]);
});

it('refuses a linked dimension whose companion would drop below 1 px and allows exact boundary values', () => {
  useEditorStore.getState().setDocument(createBlankDocument(2000, 1000, 'Wide'));
  fields();
  expectRefused(copy.width, '1', 'Width must be at least 2 px.');
  const width = screen.getByRole('spinbutton', { name: copy.width });
  expect(width.getAttribute('aria-invalid')).toBe('true');
  expect(width.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 2000, h: 1000 });

  // Unlinking drops the companion constraint back to 1 px.
  fireEvent.click(screen.getByRole('button', { name: copy.linked }));
  enter(copy.width, '1');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 1, h: 1000 });
  expect(status()).toBe('');

  // Portrait linked height enforces the companion minimum too.
  cleanup();
  useEditorStore.getState().setDocument(createBlankDocument(1000, 2000, 'Tall'));
  fields();
  expectRefused(copy.height, '1', 'Height must be at least 2 px.');
  expect(screen.getByRole('spinbutton', { name: copy.height }).getAttribute('aria-invalid')).toBe('true');

  // Exact IEEE-754 boundary (29×10 -> W = 2.9 gives H = 1) must not silently drop.
  cleanup();
  useEditorStore.getState().setDocument(createBlankDocument(29, 10, 'Edge'));
  fields();
  enter(copy.width, '2.9');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 2.9, h: 1 });
});

it('refuses a self-intersecting or degenerate corner edit with aria-invalid and a status reason', () => {
  useEditorStore.setState((state) => ({ toolOptions: { ...state.toolOptions, transformMode: 'distort' } }));
  fields();
  fireEvent.click(screen.getByText(copy.cornerDisclosure));

  const topLeftXName = copy.corners[0] + ' X';
  expectRefused(topLeftXName, '150', copy.invalidCorner);
  const topLeftX = screen.getByRole('spinbutton', { name: topLeftXName });
  expect(topLeftX.getAttribute('aria-invalid')).toBe('true');
  expect(topLeftX.getAttribute('aria-describedby')).toBe(screen.getByRole('status').id);
  expect(status()).toBe('Corners must form a valid four-sided shape.');

  // A subsequent valid corner edit clears the invalid state and commits.
  enter(topLeftXName, '10');
  expect(activeLayerOf(useEditorStore.getState().document)?.quad?.corners[0].x).toBe(10);
  expect(screen.getByRole('spinbutton', { name: topLeftXName }).getAttribute('aria-invalid')).toBeNull();
  expect(status()).toBe('');
});
it('shows and sets the visible position of a rotated layer', () => {
  const state = useEditorStore.getState();
  const document = state.document!;
  const layer = activeLayerOf(document)!;
  const before = updateLayer(document, layer.id, (current) => ({
    ...current, size: { w: 200, h: 100 }, offset: { x: 100, y: 100 }, rotation: Math.PI / 2,
  }));
  act(() => state.previewDocument(before));
  fields();
  const position = (name: string) => (screen.getByRole('spinbutton', { name }) as HTMLInputElement).value;
  expect(position(copy.x)).toBe('150');
  expect(position(copy.y)).toBe('50');
  enter(copy.x, '0');
  const moved = activeLayerOf(useEditorStore.getState().document)!;
  expect(position(copy.x)).toBe('0');
  expect(moved.offset.x).toBeCloseTo(-50, 9);
  expect(moved.offset.y).toBe(100);
  expect(moved.rotation).toBe(Math.PI / 2);
});

it('turns and flips the layer from the options bar, one History entry each', () => {
  const layer = fields(true);
  const depth = useEditorStore.getState().history.undoStack.length;
  fireEvent.click(screen.getByRole('button', { name: copy.rotateRight.label }));
  expect(activeLayerOf(useEditorStore.getState().document)!.rotation).toBeCloseTo(Math.PI / 2);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  fireEvent.click(screen.getByRole('button', { name: copy.rotateLeft.label }));
  expect(activeLayerOf(useEditorStore.getState().document)!.rotation).toBeCloseTo(0);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 2);

  const flipLayer = vi.fn();
  act(() => useEditorStore.setState({ flipLayer }));
  fireEvent.click(screen.getByRole('button', { name: copy.flipHorizontal.label }));
  fireEvent.click(screen.getByRole('button', { name: copy.flipVertical.label }));
  expect(flipLayer.mock.calls).toEqual([[layer.id, 'horizontal'], [layer.id, 'vertical']]);
});

it('leaves a locked layer alone when its turn buttons are pressed', () => {
  const state = useEditorStore.getState();
  act(() => state.previewDocument(updateLayer(state.document!, activeLayerOf(state.document)!.id, (current) => ({ ...current, locked: true }))));
  fields(true);
  const before = useEditorStore.getState().document;
  const rotate = screen.getByRole('button', { name: copy.rotateRight.label });
  expect(rotate.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(rotate);
  expect(useEditorStore.getState().document).toBe(before);
});

it('takes a figure typed with its own unit, and says why any other text is refused', () => {
  fields();
  enter(copy.width, '200px');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 200, h: 160 });
  enter(copy.angle, '45°');
  expect(activeLayerOf(useEditorStore.getState().document)!.rotation).toBeCloseTo(Math.PI / 4);
  enter(copy.scalePercent, '50%');
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 50, h: 40 });
  expectRefused(copy.width, '50%', copy.notNumber);
  expectRefused(copy.x, 'left', copy.notNumber);
  expect(screen.getByRole('spinbutton', { name: copy.x }).getAttribute('aria-invalid')).toBe('true');
});

it('steps by a tenth with Alt, like every other number field', () => {
  fields();
  const x = screen.getByRole('spinbutton', { name: copy.x }) as HTMLInputElement;
  x.focus();
  fireEvent.keyDown(x, { key: 'ArrowUp', altKey: true });
  expect(x.value).toBe('0.1');
});

it('double-clicking a name resets that figure in one History step, and the name is bright only while off its default', () => {
  fields();
  const name = (text: string) => [...document.querySelectorAll<HTMLElement>('[data-scrub-label]')].find((node) => node.textContent === text)!;
  expect(document.querySelectorAll('[data-scrub-label][data-edited]')).toHaveLength(0);
  enter(copy.angle, '30');
  enter(copy.width, '200');
  expect(name('Angle').hasAttribute('data-edited')).toBe(true);
  const depth = useEditorStore.getState().history.undoStack.length;
  fireEvent.doubleClick(name('Angle'));
  expect(activeLayerOf(useEditorStore.getState().document)!.rotation).toBeCloseTo(0);
  expect(name('Angle').hasAttribute('data-edited')).toBe(false);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 1);
  // Keeping proportions, W back at its source width brings H with it.
  fireEvent.doubleClick(name('W'));
  expect(activeLayerOf(useEditorStore.getState().document)?.size).toEqual({ w: 100, h: 80 });
  fireEvent.doubleClick(name('W'));
  expect(useEditorStore.getState().history.undoStack).toHaveLength(depth + 2);
});

it('takes a new figure in the field a reset left focused', () => {
  fields();
  enter(copy.width, '200');
  const width = screen.getByRole('spinbutton', { name: copy.width });
  width.focus();
  fireEvent.doubleClick([...document.querySelectorAll('[data-scrub-label]')].find((node) => node.textContent === 'W')!);
  fireEvent.change(width, { target: { value: '150' } });
  fireEvent.keyDown(width, { key: 'Enter' });
  expect(activeLayerOf(useEditorStore.getState().document)?.size.w).toBe(150);
  expect(status()).toBe('');
});

it('says a locked group is why its layer refuses, instead of dropping the figure', () => {
  const state = useEditorStore.getState();
  act(() => state.groupActiveLayer());
  const grouped = useEditorStore.getState().document!;
  const child = grouped.layers.find((layer) => layer.type === 'raster' && layer.parentId)!;
  act(() => useEditorStore.getState().previewDocument({
    ...grouped,
    activeLayerId: child.id,
    layers: grouped.layers.map((layer) => layer.id === child.parentId ? { ...layer, locked: true } : layer),
  }));
  fields();
  expect(screen.getByText(copy.groupLockedReason)).toBeTruthy();
  expect(screen.getByRole('spinbutton', { name: new RegExp('^' + copy.width) }).getAttribute('aria-disabled')).toBe('true');
});
