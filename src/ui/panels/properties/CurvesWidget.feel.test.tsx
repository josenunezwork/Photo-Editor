// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { bakeCurve } from '@/engine/ops/curveMath';
import { defaultCurveMap } from '@/engine/ops/registry';
import { useGlobalKeymap } from '@/lib/shell/keymap';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { CurvesWidget } from './ToneWidgets';
import { CURVE_EDIT_COPY, CURVE_PRESETS } from './toneWidgetsCopy';
import { useEffectDraftGesture } from './useEffectDraftGesture';
import { curveSampleTone } from './CurvePhotoPicker';

const dialogs = {
  toggleCommandPalette: vi.fn(),
  toggleShortcuts: vi.fn(),
  openNewDocument: vi.fn(),
  openNewLayer: vi.fn(),
  openExport: vi.fn(),
  openMergeDown: vi.fn(),
  copyEditorHandoffPack: vi.fn(),
};
const initialHubOpen = useEditorStore.getState().hubOpen;

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { disconnect() {} observe() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  for (const prototype of [HTMLElement.prototype, SVGElement.prototype]) {
    Object.defineProperties(prototype, {
      scrollIntoView: { configurable: true, value: vi.fn() },
      setPointerCapture: { configurable: true, value: vi.fn() },
      hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
      releasePointerCapture: { configurable: true, value: vi.fn() },
    });
  }
});
afterEach(() => {
  cleanup();
  const draft = useEditorStore.getState().effectDraft;
  if (draft) useEditorStore.getState().cancelEffectParamChange(draft.token);
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setHubOpen(initialHubOpen);
  useEditorStore.getState().setDocument(null);
  document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks(); vi.unstubAllGlobals();
});
function fixture(withInput = false) {
  const store = useEditorStore.getState();
  store.newDocument(40, 30, 'transparent');
  store.setHubOpen(false);
  store.addEffectToActiveLayer('curves');
  const layerId = useEditorStore.getState().activeLayerId!;
  const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  const curves = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.params.curves as ReturnType<typeof defaultCurveMap>;
  const original = curves();
  store.clearHistory();
  const begin = vi.fn();
  const capture = vi.fn(() => ({ width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) }));
  let workspace: HTMLElement | null = null;
  if (withInput) {
    store.setResourceBridge({ captureCurveInput: capture } as unknown as LayerResourceBridge);
    workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    document.body.append(workspace);
    store.setViewport({ zoom: 1, panX: 0, panY: 0 });
  }
  function Widget() {
    useGlobalKeymap(null, dialogs);
    useEditorStore(state => state.document);
    const gestures = useEffectDraftGesture(layerId, nodeId);
    return <CurvesWidget nodeId={withInput ? nodeId : undefined} createGesture={() => { begin(); return gestures.parameter('curves')(); }} curves={curves()} histogram={null} />;
  }
  const view = render(<TooltipProvider><Widget /></TooltipProvider>);
  const graph = screen.getByRole('group', { name: CURVE_EDIT_COPY.editor });
  vi.spyOn(graph, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 256, height: 178, right: 256, bottom: 178, x: 0, y: 0, toJSON() {} });
  const history = () => useEditorStore.getState().history.undoStack.length;
  const add = () => {
    fireEvent.pointerDown(graph, { pointerId: 1, button: 0, clientX: 128, clientY: 89 });
    fireEvent.pointerUp(graph, { pointerId: 1, clientX: 128, clientY: 89 });
  };
  return { ...view, curves, original, begin, graph, history, add, capture, workspace };
}

const picker = () => document.querySelector<HTMLButtonElement>('[data-curve-picker-toggle]')!;

describe('photographic curve gestures', () => {
  it('clicks to add and previews a continuous new-point drag without history until release', () => {
    const h = fixture();
    fireEvent.pointerDown(h.graph, { pointerId: 1, button: 0, clientX: 128, clientY: 89 });
    expect(h.curves().value).toHaveLength(3);
    expect(h.history()).toBe(0);
    fireEvent.pointerMove(h.graph, { pointerId: 1, clientX: 140, clientY: 60 });
    fireEvent.pointerMove(h.graph, { pointerId: 1, clientX: 150, clientY: 50 });
    expect(h.curves().value[1]!.y).toBeCloseTo(1 - 50 / 178);
    expect(h.history()).toBe(0);
    fireEvent.pointerUp(h.graph, { pointerId: 1, clientX: 150, clientY: 50 });
    fireEvent.lostPointerCapture(h.graph, { pointerId: 1 });
    expect(h.begin).toHaveBeenCalledOnce(); expect(h.history()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(h.curves()).toEqual(h.original);
  });
  it('removes an interior point off-graph in the same move and restores its exact coordinates with Undo', () => {
    const h = fixture(); h.add();
    const before = h.curves();
    fireEvent.pointerDown(screen.getByLabelText(/Curve point 2,/), { pointerId: 2, button: 0 });
    fireEvent.pointerMove(h.graph, { pointerId: 2, clientX: 128, clientY: -20 });
    expect(h.history()).toBe(1);
    fireEvent.pointerUp(h.graph, { pointerId: 2, clientX: 128, clientY: -20 });
    expect(h.curves().value).toHaveLength(2); expect(h.history()).toBe(2);
    act(() => useEditorStore.getState().undo()); expect(h.curves()).toEqual(before);
  });
  it.each(['double-click', 'Delete'])('removes an interior point with %s and retains endpoints', (action) => {
    const h = fixture(); h.add();
    const point = screen.getByLabelText(/Curve point 2,/);
    if (action === 'double-click') fireEvent.doubleClick(point);
    else fireEvent.keyDown(point, { key: 'Delete' });
    expect(h.curves().value).toHaveLength(2); expect(h.history()).toBe(2);
    fireEvent.keyDown(screen.getByLabelText(/Curve point 1,/), { key: 'Delete' });
    expect(h.curves().value).toHaveLength(2); expect(h.history()).toBe(2);
  });
  it('cancels pointer work on Escape and pointercancel without history', () => {
    const h = fixture();
    fireEvent.pointerDown(h.graph, { pointerId: 1, button: 0, clientX: 128, clientY: 89 });
    fireEvent.keyDown(h.graph, { key: 'Escape' });
    expect(h.curves()).toEqual(h.original); expect(h.history()).toBe(0);
    fireEvent.pointerDown(h.graph, { pointerId: 2, button: 0, clientX: 128, clientY: 89 });
    fireEvent.pointerCancel(h.graph, { pointerId: 2 });
    expect(h.curves()).toEqual(h.original); expect(h.history()).toBe(0);
  });
  it('nudges 1 or 10 tone steps, groups held arrows and tabs through point controls', async () => {
    const h = fixture(); h.add();
    const point = screen.getByLabelText(/Curve point 2,/);
    point.focus();
    fireEvent.keyDown(point, { key: 'ArrowUp' });
    fireEvent.keyDown(point, { key: 'ArrowUp', repeat: true, shiftKey: true });
    expect(h.curves().value[1]!.y).toBeCloseTo(0.5 + 11 / 255); expect(h.history()).toBe(1);
    fireEvent.keyUp(point, { key: 'ArrowUp' }); expect(h.history()).toBe(2);
    await userEvent.setup().tab(); expect(document.activeElement).toBe(screen.getByLabelText(/Curve point 3,/));
  });
  it.each([
    ['Cmd', { metaKey: true }, { key: 'Z', metaKey: true, shiftKey: true }],
    ['Ctrl', { ctrlKey: true }, { key: 'y', ctrlKey: true }],
  ] as const)('undoes exactly one nudge and redoes it while the graph point keeps %s shortcut focus', (_modifier, undo, redo) => {
    const h = fixture();
    fireEvent.click(screen.getByRole('button', { name: CURVE_EDIT_COPY.add }));
    const point = screen.getByLabelText(/Curve point 2,/);
    point.focus();
    const nudge = () => {
      fireEvent.keyDown(point, { key: 'ArrowUp', shiftKey: true });
      fireEvent.keyUp(point, { key: 'ArrowUp', shiftKey: true });
    };
    nudge();
    const previous = h.curves();
    nudge();
    const latest = h.curves();
    expect(latest.value[1]!.y).toBeCloseTo(0.5 + 20 / 255);
    expect(h.history()).toBe(3);

    fireEvent.keyDown(point, { key: 'z', ...undo });
    expect(h.curves()).toEqual(previous);
    expect(h.history()).toBe(2);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(1);
    expect(document.activeElement).toBe(point);

    fireEvent.keyDown(point, redo);
    expect(h.curves()).toEqual(latest);
    expect(h.history()).toBe(3);
    expect(useEditorStore.getState().history.redoStack).toHaveLength(0);
  });
  it('edits numeric 0-255 coordinates in one draft and restores exactly with Undo', () => {
    const h = fixture(); h.add();
    const before = h.curves();
    fireEvent.focus(screen.getByLabelText(CURVE_EDIT_COPY.outputLabel));
    // The field speaks 0-255 levels; the stored point stays 0-1.
    fireEvent.change(screen.getByLabelText(CURVE_EDIT_COPY.outputLabel), { target: { value: '140' } });
    expect(h.curves().value[1]!.y).toBe(140 / 255); expect(h.history()).toBe(1);
    fireEvent.keyDown(screen.getByLabelText(CURVE_EDIT_COPY.outputLabel), { key: 'Enter' });
    expect(h.history()).toBe(2);
    act(() => useEditorStore.getState().undo()); expect(h.curves()).toEqual(before);
  });
  it.each(CURVE_PRESETS)('applies $label to the selected channel as one undoable edit', async preset => {
    const h = fixture();
    const user = userEvent.setup();
    await user.click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.channel }));
    await user.click(screen.getByRole('option', { name: 'Red' }));
    await user.click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.presets }));
    await user.click(screen.getByRole('option', { name: preset.label }));
    expect(h.curves().red.map(({ x, y }) => ({ x, y }))).toEqual(preset.points);
    expect(h.curves().value).toEqual(h.original.value);
    expect(h.history()).toBe(1);
    act(() => useEditorStore.getState().undo()); expect(h.curves()).toEqual(h.original);
    expect(h.container.querySelectorAll('[data-curve-reference]')).toHaveLength(4);
  });
  it('draws the same LUT on the active curve and its channel reference', async () => {
    const h = fixture();
    const user = userEvent.setup();
    const lighten = CURVE_PRESETS.find(preset => preset.value === 'lighten')!;
    await user.click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.presets }));
    await user.click(screen.getByRole('option', { name: lighten.label }));

    const activePath = h.graph.querySelector('path[stroke-linecap="round"]')?.getAttribute('d');
    const lut = bakeCurve(h.curves().value);
    expect(activePath?.split(' ')[48]).toBe(`L${(24 * 256 / 255).toFixed(2)}`);
    expect(activePath?.split(' ')[49]).toBe(((1 - lut[24]!) * 178).toFixed(2));

    await user.click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.channel }));
    await user.click(screen.getByRole('option', { name: 'Red' }));
    expect(h.graph.querySelector('[data-curve-reference="value"]')?.getAttribute('d')).toBe(activePath);
  });
  it('picks a photo tone and drags its output in one draft with no tool bubble-through', async () => {
    const h = fixture(true);
    await waitFor(() => expect(picker().getAttribute('aria-disabled')).toBe('false'));
    const beforeCalls = h.capture.mock.calls.length;
    const toolPointer = vi.fn();
    document.body.addEventListener('pointerdown', toolPointer);
    fireEvent.click(screen.getByRole('button', { name: CURVE_EDIT_COPY.picker }));
    const overlay = screen.getByRole('group', { name: CURVE_EDIT_COPY.picker });
    fireEvent.pointerDown(overlay, { pointerId: 7, button: 0, clientX: 20, clientY: 15 });
    fireEvent.pointerMove(overlay, { pointerId: 7, clientX: 20, clientY: -10 });
    expect(h.curves().value[1]!.x).toBeCloseTo(128 / 255);
    expect(h.curves().value[1]!.y).toBeCloseTo(153 / 255);
    expect(h.history()).toBe(0); expect(h.capture).toHaveBeenCalledTimes(beforeCalls);
    expect(toolPointer).not.toHaveBeenCalled();
    document.body.removeEventListener('pointerdown', toolPointer);
    fireEvent.pointerUp(overlay, { pointerId: 7 });
    expect(h.history()).toBe(1); expect(h.begin).toHaveBeenCalledOnce();
    expect(screen.queryByRole('group', { name: CURVE_EDIT_COPY.picker })).toBeNull();
    act(() => useEditorStore.getState().undo()); expect(h.curves()).toEqual(h.original);
  });
  it('cancels an on-photo draft with Escape and returns focus to the picker button', async () => {
    const h = fixture(true);
    const button = picker();
    await waitFor(() => expect(button.getAttribute('aria-disabled')).toBe('false'));
    fireEvent.click(button);
    const overlay = screen.getByRole('group', { name: CURVE_EDIT_COPY.picker });
    fireEvent.pointerDown(overlay, { pointerId: 7, button: 0, clientX: 20, clientY: 15 });
    fireEvent.pointerMove(overlay, { pointerId: 7, clientX: 20, clientY: 0 });
    fireEvent.keyDown(overlay, { key: 'Escape' });
    expect(h.curves()).toEqual(h.original); expect(h.history()).toBe(0);
    expect(document.activeElement).toBe(button);
  });
  it('keeps an unavailable picker focusable and says why, without starting a pick', async () => {
    const h = fixture(true);
    h.capture.mockReturnValue(null as never);
    await act(async () => { await new Promise(resolve => requestAnimationFrame(() => resolve(null))); });
    const button = picker();
    expect(h.capture).toHaveBeenCalled();
    expect(button.hasAttribute('disabled')).toBe(false);
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.getAttribute('aria-label')).toBe(`${CURVE_EDIT_COPY.picker} · ${CURVE_EDIT_COPY.pickerUnavailable}`);
    expect(screen.getByRole('button', { name: `${CURVE_EDIT_COPY.picker} · ${CURVE_EDIT_COPY.pickerUnavailable}` })).toBe(button);
    button.focus();
    expect(document.activeElement).toBe(button);
    fireEvent.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('group', { name: CURVE_EDIT_COPY.picker })).toBeNull();
  });
  it('resets only the active channel', () => {
    const h = fixture(); h.add();
    fireEvent.click(screen.getByRole('button', { name: CURVE_EDIT_COPY.resetChannel }));
    expect(h.curves().value.map(({ x, y }) => ({ x, y }))).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    expect(h.curves().red).toEqual(h.original.red); expect(h.history()).toBe(2);
  });
});

describe('precise point editing', () => {
  const pointNamed = (name: RegExp) => screen.getByLabelText(name);
  const readout = () => document.querySelector('[data-curve-readout]')?.textContent ?? null;

  it('keeps the point where it was when it is taken off-centre, and moves it by the travel', () => {
    const h = fixture(); h.add();
    const before = h.curves().value[1]!;
    const point = pointNamed(/Curve point 2,/);
    fireEvent.pointerDown(point, { pointerId: 2, button: 0, clientX: 136, clientY: 95 });
    // A click that shakes by a pixel moves nothing and leaves no Undo step.
    fireEvent.pointerMove(point, { pointerId: 2, clientX: 137, clientY: 95 });
    expect(h.curves().value[1]).toEqual(before);
    fireEvent.pointerMove(point, { pointerId: 2, clientX: 136, clientY: 85 });
    expect(h.curves().value[1]!.x).toBe(before.x);
    expect(h.curves().value[1]!.y).toBeCloseTo(before.y + 10 / 178, 2);
    expect(Number.isInteger(Math.round(h.curves().value[1]!.y * 255 * 1e6) / 1e6)).toBe(true);
    fireEvent.pointerUp(point, { pointerId: 2, clientX: 136, clientY: 85 });
    expect(h.history()).toBe(2);
    act(() => useEditorStore.getState().undo());
    expect(h.curves().value[1]).toEqual(before);
  });

  it('gives every point a 24-unit target, takes the nearest of two that overlap, and marks the selected one', () => {
    const h = fixture(); h.add();
    fireEvent.pointerDown(h.graph, { pointerId: 1, button: 0, clientX: 143, clientY: 78 });
    fireEvent.pointerUp(h.graph, { pointerId: 1, clientX: 143, clientY: 78 });
    expect(h.curves().value).toHaveLength(4);
    for (const target of h.graph.querySelectorAll('[data-curve-point-id]')) expect(Number(target.getAttribute('r'))).toBeGreaterThanOrEqual(12);
    // Pressed on point 3's target, but closer to point 2.
    fireEvent.pointerDown(pointNamed(/Curve point 3,/), { pointerId: 3, button: 0, clientX: 132, clientY: 88 });
    expect(document.activeElement).toBe(pointNamed(/Curve point 2,/));
    fireEvent.pointerUp(h.graph, { pointerId: 3, clientX: 132, clientY: 88 });
    const dots = [...h.graph.querySelectorAll('[data-curve-point-dot]')].map(dot => dot.getAttribute('data-curve-point-dot'));
    expect(dots).toEqual(['idle', 'selected', 'idle', 'idle']);
    expect(h.graph.querySelector('[data-curve-guides]')).not.toBeNull();
  });

  it('stops a dragged point at its neighbour instead of passing it', () => {
    const h = fixture(); h.add();
    const point = pointNamed(/Curve point 2,/);
    const id = point.getAttribute('data-curve-point-id');
    fireEvent.pointerDown(h.graph, { pointerId: 1, button: 0, clientX: 192, clientY: 44 });
    fireEvent.pointerUp(h.graph, { pointerId: 1, clientX: 192, clientY: 44 });
    fireEvent.pointerDown(point, { pointerId: 2, button: 0, clientX: 128, clientY: 89 });
    fireEvent.pointerMove(point, { pointerId: 2, clientX: 240, clientY: 89 });
    expect(h.curves().value[1]!.id).toBe(id);
    expect(h.curves().value[1]!.x).toBeLessThan(h.curves().value[2]!.x);
    fireEvent.pointerUp(point, { pointerId: 2, clientX: 240, clientY: 89 });
  });

  it('adds a point on the line when the click is close to it', () => {
    const h = fixture();
    fireEvent.click(screen.getByRole('button', { name: CURVE_EDIT_COPY.add }));
    const point = pointNamed(/Curve point 2,/);
    fireEvent.keyDown(point, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyUp(point, { key: 'ArrowUp' });
    const line = bakeCurve(h.curves().value);
    fireEvent.pointerDown(h.graph, { pointerId: 1, button: 0, clientX: 64, clientY: (1 - line[64]!) * 178 + 4 });
    fireEvent.pointerUp(h.graph, { pointerId: 1, clientX: 64, clientY: (1 - line[64]!) * 178 + 4 });
    expect(Math.abs(h.curves().value[1]!.y - line[64]!)).toBeLessThanOrEqual(0.51 / 255);
  });

  it('keeps the point a double-click on empty graph just added', () => {
    const h = fixture(); h.add();
    const point = pointNamed(/Curve point 2,/);
    fireEvent.pointerDown(point, { pointerId: 1, button: 0, clientX: 128, clientY: 89 });
    fireEvent.pointerUp(point, { pointerId: 1, clientX: 128, clientY: 89 });
    fireEvent.doubleClick(point);
    expect(h.curves().value).toHaveLength(3); expect(h.history()).toBe(1);
    // A later double-click on it removes it, as on any other point.
    for (let press = 0; press < 2; press += 1) {
      fireEvent.pointerDown(point, { pointerId: 1, button: 0, clientX: 128, clientY: 89 });
      fireEvent.pointerUp(point, { pointerId: 1, clientX: 128, clientY: 89 });
    }
    fireEvent.doubleClick(point);
    expect(h.curves().value).toHaveLength(2); expect(h.history()).toBe(2);
  });

  it('puts an end point back in its corner on double-click, in one Undo step', () => {
    const h = fixture();
    const low = pointNamed(/Curve point 1,/);
    fireEvent.keyDown(low, { key: 'ArrowUp', shiftKey: true });
    fireEvent.keyUp(low, { key: 'ArrowUp' });
    expect(h.curves().value[0]!.y).toBeCloseTo(10 / 255); expect(h.history()).toBe(1);
    fireEvent.doubleClick(low);
    expect(h.curves().value.map(({ x, y }) => ({ x, y }))).toEqual([{ x: 0, y: 0 }, { x: 1, y: 1 }]);
    expect(h.history()).toBe(2);
    fireEvent.doubleClick(low);
    expect(h.history()).toBe(2);
  });

  it('fades a point that letting go would remove, and brings it back when the pointer returns', () => {
    const h = fixture(); h.add();
    const point = pointNamed(/Curve point 2,/);
    fireEvent.pointerDown(point, { pointerId: 2, button: 0, clientX: 128, clientY: 89 });
    fireEvent.pointerMove(point, { pointerId: 2, clientX: 128, clientY: -30 });
    expect(h.graph.querySelector('[data-leaving]')).not.toBeNull();
    fireEvent.pointerMove(point, { pointerId: 2, clientX: 128, clientY: 60 });
    expect(h.graph.querySelector('[data-leaving]')).toBeNull();
    fireEvent.pointerUp(point, { pointerId: 2, clientX: 128, clientY: 60 });
    expect(h.curves().value).toHaveLength(3);
  });

  it('reads input → output under the pointer, and the point count otherwise', () => {
    const h = fixture();
    expect(readout()).toBeNull();
    fireEvent.pointerMove(h.graph, { clientX: 64, clientY: 20 });
    expect(readout()).toBe('64 → 64');
    fireEvent.pointerMove(h.graph, { clientX: 250, clientY: 4 });
    expect(readout()).toBe('255 → 255');
    fireEvent(h.graph, new Event('pointerleave'));
    expect(readout()).toBeNull();
    expect(screen.getByText('2 points').className).not.toContain('sr-only');
  });

  it('steps the Output field with the arrow keys as one edit, and fixes an end point\'s Input', () => {
    const h = fixture(); h.add();
    const y = h.curves().value[1]!.y;
    const output = screen.getByLabelText<HTMLInputElement>(CURVE_EDIT_COPY.outputLabel);
    act(() => output.focus());
    fireEvent.keyDown(output, { key: 'ArrowUp' });
    fireEvent.keyDown(output, { key: 'ArrowUp', shiftKey: true });
    expect(h.curves().value[1]!.y).toBeCloseTo(y + 11 / 255, 5); expect(h.history()).toBe(1);
    fireEvent.keyDown(output, { key: 'Enter' });
    expect(h.history()).toBe(2);
    fireEvent.click(pointNamed(/Curve point 1,/));
    expect(screen.getByLabelText<HTMLInputElement>(CURVE_EDIT_COPY.inputLabel).readOnly).toBe(true);
    expect(screen.getByLabelText<HTMLInputElement>(CURVE_EDIT_COPY.outputLabel).readOnly).toBe(false);
  });

  it('marks an edited channel in the picker and rests Reset channel at the default', async () => {
    const h = fixture();
    const reset = screen.getByRole('button', { name: CURVE_EDIT_COPY.resetChannel });
    expect(reset.getAttribute('aria-disabled')).toBe('true');
    h.add();
    expect(reset.getAttribute('aria-disabled')).toBe('false');
    await userEvent.setup().click(screen.getByRole('combobox', { name: CURVE_EDIT_COPY.channel }));
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual(['RGB · edited', 'Red', 'Green', 'Blue', 'Alpha']);
  });
});

describe('flat curve layout (E2-2)', () => {
  it('raises only the graph, shares one row for Channel and preset, and keeps the instructions as the graph description', () => {
    const h = fixture();
    // At most one border between the panel edge and the curve: the graph's own.
    for (let node = h.graph.parentElement; node && node !== document.body; node = node.parentElement) {
      expect(node.className).not.toMatch(/(^|\s)border(\s|$)/);
    }
    expect(h.graph.getAttribute('class')).toContain('bg-control-fill');
    const channel = screen.getByRole('combobox', { name: CURVE_EDIT_COPY.channel });
    const preset = screen.getByRole('combobox', { name: CURVE_EDIT_COPY.presets });
    expect(channel.closest('[data-curve-controls-row]')).toBe(preset.closest('[data-curve-controls-row]'));
    expect(channel.closest('[data-curve-controls-row]')).not.toBeNull();
    // Keyboard instructions stay reachable through aria-describedby, off screen until there is feedback.
    const description = document.getElementById(h.graph.getAttribute('aria-describedby')!)!;
    expect(description.textContent).toBe(CURVE_EDIT_COPY.help);
    expect(description.className).toContain('sr-only');
    const help = screen.getByRole('button', { name: CURVE_EDIT_COPY.helpLabel });
    expect(help.getAttribute('aria-describedby')).toBe(description.id);
    // The picker is a ghost toggle beside the selects, clear of the graph so it never covers a corner point.
    const toggle = picker();
    expect(toggle.closest('[data-curve-controls-row]')).toBe(channel.closest('[data-curve-controls-row]'));
    expect(toggle.className).not.toContain('absolute');
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    expect(toggle.className).not.toContain('w-full');
  });

  it('gives the input histogram role="img" and links curve points to help via aria-describedby', () => {
    const h = fixture();
    const histogramGroup = h.graph.querySelector(`[aria-label="${CURVE_EDIT_COPY.inputHistogram}"]`);
    expect(histogramGroup).not.toBeNull();
    expect(histogramGroup?.getAttribute('role')).toBe('img');

    const point = screen.getByLabelText(/Curve point 1,/);
    expect(point.hasAttribute('aria-description')).toBe(false);
    const helpId = point.getAttribute('aria-describedby');
    expect(helpId).toBeTruthy();
    const helpNode = document.getElementById(helpId!);
    expect(helpNode?.className).toContain('sr-only');
    expect(helpNode?.textContent).toBe(CURVE_EDIT_COPY.pointHelp);
  });
});

describe('photo tone sampling', () => {
  const sample = { width: 2, height: 2, data: new Uint8Array([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 128, 128, 128, 0]) };
  it('addresses top-left pixels and the selected channel, rejects empty space', () => {
    expect(curveSampleTone(sample, 0, 0, 'red', defaultCurveMap(), false)).toBe(1);
    expect(curveSampleTone(sample, 0, 0.6, 'blue', defaultCurveMap(), false)).toBe(1);
    expect(curveSampleTone(sample, 0.6, 0.6, 'red', defaultCurveMap(), false)).toBeNull();
    expect(curveSampleTone(sample, -0.1, 0, 'red', defaultCurveMap(), false)).toBeNull();
  });
  it('samples combined RGB after individual channel maps, in the selected working space', () => {
    const curves = defaultCurveMap();
    curves.red = [{ x: 0, y: 0 }, { x: 1, y: 0.5 }];
    expect(curveSampleTone(sample, 0, 0, 'value', curves, false)).toBeCloseTo(0.2126 * 0.5);
    const gray = { width: 1, height: 1, data: new Uint8Array([128, 128, 128, 255]) };
    expect(curveSampleTone(gray, 0, 0, 'red', curves, true)).toBeCloseTo(0.21586);
  });
});
