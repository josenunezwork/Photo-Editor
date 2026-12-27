// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getOpDefinition, type ParamSpec } from '@/engine/ops/registry';
import type { AdjustmentParamValue } from '@/model/AdjustmentNode';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import { useEditorStore } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { colorPickerCopy } from '@/ui/primitives/ColorPickerPopover';
import { ParamControl, ParamControlList } from './ParamControl';
import { useEffectDraftGesture } from './useEffectDraftGesture';
import { ADJUSTMENT_CONTROL_COPY } from './adjustmentControlCopy';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => false) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  useEditorStore.getState().setDocument(null);
});
afterEach(() => { cleanup(); vi.useRealTimers(); useEditorStore.getState().setDocument(null); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function fixture(type: 'exposure' | 'color-balance' | 'gradient-map' | 'photo-filter' | 'comic' = 'exposure') {
  const store = useEditorStore.getState();
  store.newDocument(40, 30, 'transparent');
  useEditorStore.getState().addEffectToActiveLayer(type);
  const document = useEditorStore.getState().document!;
  const layerId = document.activeLayerId!;
  const nodeId = document.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
  const spec = type === 'exposure' ? getOpDefinition(type).params.find(parameter => parameter.name === 'exposure')!
    : getOpDefinition(type).params[0]!;
  if (type === 'exposure') useEditorStore.getState().setEffectParam(layerId, nodeId, spec.name, 0.25);
  useEditorStore.getState().clearHistory();
  const begin = vi.fn();
  const commit = vi.fn();
  function Control({ parameter }: { parameter: ParamSpec }) {
    const current = useEditorStore(state => state.document);
    const node = current!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!;
    const gestures = useEffectDraftGesture(layerId, nodeId);
    return <ParamControl createGesture={name => () => {
      begin();
      const handle = gestures.parameter(name)();
      return handle ? { ...handle, commit: () => { commit(); return handle.commit(); } } : null;
    }} histogram={null} node={node} spec={parameter}
      setParam={(name, value) => useEditorStore.getState().setEffectParam(layerId, nodeId, name, value)} />;
  }
  render(<TooltipProvider><Control parameter={spec} /><button type="button" aria-label="Outside" /></TooltipProvider>);
  const value = (): AdjustmentParamValue => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!.params[spec.name]!;
  const slider = () => type === 'exposure' ? screen.getByRole('slider', { name: spec.label })
    : screen.getAllByRole('slider').find(element => element.getAttribute('aria-label')?.startsWith(spec.label + ' '))!;
  return { begin, commit, value, slider, spec };
}
const historySize = () => useEditorStore.getState().history.undoStack.length;

describe('property slider native history gestures', () => {
  it('records the Exposure keyboard nudge as one undoable command with the original value', async () => {
    const control = fixture(); const user = userEvent.setup(); control.slider().focus();
    await user.keyboard('{ArrowRight}');
    expect(control.value()).toBe(0.3); expect(historySize()).toBe(1);
    expect(control.begin).toHaveBeenCalledOnce(); expect(control.commit).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
    act(() => useEditorStore.getState().redo()); expect(control.value()).toBe(0.3);
  });
  it('makes a held key and the taps after it one step, and a pause starts the next', () => {
    vi.useFakeTimers();
    const control = fixture(); control.slider().focus();
    for (let index = 0; index < 3; index++) fireEvent.keyDown(control.slider(), { key: 'ArrowRight', repeat: index > 0 });
    expect(control.value()).toBe(0.4); expect(historySize()).toBe(0); expect(control.begin).toHaveBeenCalledOnce();
    fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    expect(historySize()).toBe(1); expect(control.commit).toHaveBeenCalledOnce();
    fireEvent.keyDown(control.slider(), { key: 'ArrowLeft' }); fireEvent.keyUp(control.slider(), { key: 'ArrowLeft' });
    expect(control.value()).toBe(0.35); expect(historySize()).toBe(1);
    act(() => { vi.advanceTimersByTime(1100); });
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight' }); fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    expect(historySize()).toBe(2);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.35);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
    act(() => useEditorStore.getState().redo()); expect(control.value()).toBe(0.35);
  });
  it('leaves no step when the taps come back to where they began', () => {
    const control = fixture(); control.slider().focus();
    const tap = (key: string) => { fireEvent.keyDown(control.slider(), { key }); fireEvent.keyUp(control.slider(), { key }); };
    tap('ArrowRight'); tap('ArrowLeft');
    expect(control.value()).toBe(0.25); expect(historySize()).toBe(0); expect(useEditorStore.getState().effectDraft).toBeNull();
    tap('ArrowLeft'); expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
  });
  it('settles a changed keyboard gesture on focus loss but does not begin one on focus or navigation', async () => {
    const control = fixture(); const user = userEvent.setup(); control.slider().focus();
    await user.tab(); expect(control.begin).not.toHaveBeenCalled(); expect(historySize()).toBe(0);
    control.slider().focus(); fireEvent.keyDown(control.slider(), { key: 'ArrowRight' });
    fireEvent.blur(control.slider());
    expect(historySize()).toBe(1); expect(useEditorStore.getState().effectDraft).toBeNull();
    fireEvent.keyUp(control.slider(), { key: 'ArrowRight' }); expect(control.commit).toHaveBeenCalledOnce();
  });
  it('keeps Home and End as steps of their own, and an end stop that changes nothing as none', () => {
    const control = fixture(); control.slider().focus();
    fireEvent.keyDown(control.slider(), { key: 'PageUp' }); fireEvent.keyUp(control.slider(), { key: 'PageUp' });
    expect(control.value()).toBe(0.75); expect(historySize()).toBe(1);
    // Page keys only step further, so a tap beside one is the same run.
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight' }); fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    expect(control.value()).toBe(0.8); expect(historySize()).toBe(1);
    fireEvent.keyDown(control.slider(), { key: 'End' }); fireEvent.keyUp(control.slider(), { key: 'End' });
    expect(control.value()).toBe(8); expect(historySize()).toBe(2);
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight' }); fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    expect(historySize()).toBe(2); expect(control.begin).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(control.slider(), { key: 'Home' }); fireEvent.keyUp(control.slider(), { key: 'Home' });
    expect(control.value()).toBe(-8); expect(historySize()).toBe(3);
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight' }); fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    expect(historySize()).toBe(4);
    for (const value of [-8, 8, 0.8, 0.25]) { act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(value); }
  });
  it('groups pointer track jump and drag together without overwriting the original undo value', () => {
    const control = fixture();
    const root = control.slider().closest('span.relative.flex') as HTMLElement;
    expect(root).toBeTruthy();
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON() {} });
    let captured = false;
    Object.defineProperties(root, { setPointerCapture: { value: () => { captured = true; } },
      hasPointerCapture: { value: () => captured }, releasePointerCapture: { value: () => { captured = false; } } });
    fireEvent.pointerDown(root, { pointerId: 1, clientX: 50, button: 0 });
    fireEvent.pointerMove(root, { pointerId: 1, clientX: 60 });
    // The track spans Exposure's softer ±4 EV (ParameterSliderControls UI_SLIDER_SPANS), so 10% of it is 0.8 EV.
    expect(control.value()).toBe(0.8); expect(historySize()).toBe(0); expect(control.begin).toHaveBeenCalledOnce();
    fireEvent.pointerUp(root, { pointerId: 1, clientX: 60 }); fireEvent.lostPointerCapture(root, { pointerId: 1 });
    expect(historySize()).toBe(1); expect(control.commit).toHaveBeenCalledOnce();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
    act(() => useEditorStore.getState().redo()); expect(control.value()).toBe(0.8);
  });
  it('settles a cancelled pointer gesture once and ignores the subsequent release', () => {
    const control = fixture(); const root = control.slider().closest('span.relative.flex') as HTMLElement;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON() {} });
    let captured = false;
    Object.defineProperties(root, { setPointerCapture: { value: () => { captured = true; } },
      hasPointerCapture: { value: () => captured }, releasePointerCapture: { value: () => { captured = false; } } });
    fireEvent.pointerDown(root, { pointerId: 1, clientX: 60, button: 0 });
    fireEvent.pointerCancel(root, { pointerId: 1 }); fireEvent.pointerUp(root, { pointerId: 1 });
    expect(historySize()).toBe(1); expect(control.commit).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
  });
  it('keeps a pointer takeover intact when the replaced key releases late', () => {
    const control = fixture(); const root = control.slider().closest('span.relative.flex') as HTMLElement;
    vi.spyOn(root, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 100, height: 20, right: 100, bottom: 20, x: 0, y: 0, toJSON() {} });
    let captured = false;
    Object.defineProperties(root, { setPointerCapture: { value: () => { captured = true; } },
      hasPointerCapture: { value: () => captured }, releasePointerCapture: { value: () => { captured = false; } } });
    control.slider().focus();
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight' });
    fireEvent.pointerDown(root, { pointerId: 1, clientX: 50, button: 0 });
    fireEvent.pointerMove(root, { pointerId: 1, clientX: 60 });
    expect(historySize()).toBe(1);
    fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    fireEvent.pointerMove(root, { pointerId: 1, clientX: 70 });
    expect(historySize()).toBe(1);
    fireEvent.pointerUp(root, { pointerId: 1, clientX: 70 });
    expect(historySize()).toBe(2); expect(useEditorStore.getState().effectDraft).toBeNull();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.3);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
  });
  it('clears pointer ownership after a no-move thumb press before an endpoint no-op', () => {
    const control = fixture();
    const slider = control.slider();
    slider.focus();
    fireEvent.keyDown(slider, { key: 'End' }); fireEvent.keyUp(slider, { key: 'End' });
    expect(control.value()).toBe(8);
    useEditorStore.getState().clearHistory();
    control.begin.mockClear(); control.commit.mockClear();
    let captured = false;
    Object.defineProperties(slider, {
      setPointerCapture: { value: () => { captured = true; } },
      hasPointerCapture: { value: () => captured },
      releasePointerCapture: { value: () => { captured = false; } },
    });

    fireEvent.pointerDown(slider, { pointerId: 1, button: 0 });
    fireEvent.pointerUp(slider, { pointerId: 1 });
    fireEvent.lostPointerCapture(slider, { pointerId: 1 });
    expect(historySize()).toBe(0); expect(useEditorStore.getState().effectDraft).toBeNull();

    fireEvent.keyDown(slider, { key: 'ArrowRight' }); fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(historySize()).toBe(0); expect(control.begin).not.toHaveBeenCalled();
    expect(useEditorStore.getState().effectDraft).toBeNull();

    fireEvent.keyDown(slider, { key: 'ArrowLeft' });
    expect(control.value()).toBe(7.95); expect(useEditorStore.getState().effectDraft).not.toBeNull();
    fireEvent.keyUp(slider, { key: 'ArrowLeft' });
    expect(historySize()).toBe(1); expect(control.commit).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(8);
  });
  it('leaves the adjacent numeric field on its discrete command path without a stray draft', async () => {
    const control = fixture(); const user = userEvent.setup();
    const input = screen.getByRole('spinbutton'); await user.click(input);
    expect(control.begin).not.toHaveBeenCalled();
    fireEvent.change(input, { target: { value: '0.5' } });
    fireEvent.blur(input);
    expect(control.value()).toBe(0.5); expect(historySize()).toBe(1); expect(useEditorStore.getState().effectDraft).toBeNull();
  });
  it('spends one history entry on a multi-keystroke numeric entry instead of one per keystroke', () => {
    const control = fixture();
    const input = screen.getByRole('spinbutton', { name: control.spec.label + ' value' });
    fireEvent.change(input, { target: { value: '2' } });
    fireEvent.change(input, { target: { value: '2.5' } });
    expect(control.value()).toBe(0.25); expect(historySize()).toBe(0);
    fireEvent.blur(input);
    expect(control.value()).toBe(2.5); expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(0.25);
  });
  it('reverts an Escaped numeric draft to the committed value without a command', () => {
    const control = fixture();
    const input = screen.getByRole('spinbutton', { name: control.spec.label + ' value' });
    fireEvent.change(input, { target: { value: '2.5' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(control.value()).toBe(0.25); expect(historySize()).toBe(0);
    expect((input as HTMLInputElement).value).toBe('0.25');
  });
  it('leaves the parameter alone while the field is cleared or holds only a sign', () => {
    const control = fixture();
    const input = screen.getByRole('spinbutton', { name: control.spec.label + ' value' });
    fireEvent.change(input, { target: { value: '' } });
    expect(control.value()).toBe(0.25); expect(historySize()).toBe(0);
    fireEvent.change(input, { target: { value: '-' } });
    expect(control.value()).toBe(0.25); expect(historySize()).toBe(0);
    fireEvent.blur(input);
    expect(control.value()).toBe(0.25); expect(historySize()).toBe(0);
  });
  it('holds an array parameter entry until blur and names the field after its range', () => {
    const control = fixture('color-balance');
    const input = screen.getByRole('spinbutton', { name: control.spec.label + ' Shadows value' });
    fireEvent.change(input, { target: { value: '40' } });
    expect(control.value()).toEqual([0, 0, 0]); expect(historySize()).toBe(0);
    fireEvent.blur(input);
    expect(control.value()).toEqual([0.4, 0, 0]); expect(historySize()).toBe(1);
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    expect(control.value()).toEqual([0.4, 0, 0]); expect(historySize()).toBe(1);
  });
  it('gives array parameter keyboard edits the same single-command undo semantics', async () => {
    const control = fixture('color-balance'); const user = userEvent.setup(); control.slider().focus();
    await user.keyboard('{ArrowRight}');
    expect(control.value()).toEqual([0.01, 0, 0]); expect(historySize()).toBe(1);
    expect(control.begin).toHaveBeenCalledOnce(); expect(control.commit).toHaveBeenCalledOnce();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toEqual([0, 0, 0]);
    act(() => useEditorStore.getState().redo()); expect(control.value()).toEqual([0.01, 0, 0]);
  });
});


describe('adjustment label and numeric gestures', () => {
  it('resets a double-clicked label once and restores the exact value with Undo', () => {
    const control = fixture();
    fireEvent.doubleClick(screen.getByRole('button', { name: ADJUSTMENT_CONTROL_COPY.resetLabel(control.spec.label) }));
    expect(control.value()).toBe(0);
    expect(historySize()).toBe(1);
    expect(control.commit).toHaveBeenCalledOnce();
    fireEvent.doubleClick(screen.getByRole('button', { name: ADJUSTMENT_CONTROL_COPY.resetLabel(control.spec.label) }));
    expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(control.value()).toBe(0.25);
  });

  it('resets a range entry without resetting the other ranges', () => {
    const control = fixture('color-balance');
    control.slider().focus();
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight' });
    fireEvent.keyUp(control.slider(), { key: 'ArrowRight' });
    const changed = control.value();
    expect(changed).not.toEqual([0, 0, 0]);
    const label = screen.getAllByRole('button').find(button => button.getAttribute('aria-label') === ADJUSTMENT_CONTROL_COPY.resetLabel('Shadows'))!;
    fireEvent.doubleClick(label);
    expect(control.value()).toEqual([0, 0, 0]);
    act(() => useEditorStore.getState().undo());
    expect(control.value()).toEqual(changed);
  });

  it('uses Shift for a coarse nudge and groups auto-repeat until key release', () => {
    const control = fixture(); control.slider().focus();
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyDown(control.slider(), { key: 'ArrowRight', shiftKey: true, repeat: true });
    expect(control.value()).toBe(1.25);
    expect(historySize()).toBe(0);
    fireEvent.keyUp(control.slider(), { key: 'ArrowRight', shiftKey: true });
    expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(control.value()).toBe(0.25);
  });

  it('scrubs a numeric field through one preview transaction and leaves typing available', () => {
    const control = fixture();
    const input = screen.getByRole('spinbutton', { name: control.spec.label + ' value' });
    let captured = false;
    Object.defineProperties(input, {
      setPointerCapture: { value: () => { captured = true; } },
      hasPointerCapture: { value: () => captured },
      releasePointerCapture: { value: () => { captured = false; } },
    });
    fireEvent.pointerDown(input, { pointerId: 1, clientX: 50, button: 0 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 60, buttons: 1 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 70, buttons: 1 });
    expect(control.value()).not.toBe(0.25);
    expect(historySize()).toBe(0);
    expect(control.begin).toHaveBeenCalledOnce();
    fireEvent.pointerUp(input, { pointerId: 1 });
    fireEvent.lostPointerCapture(input, { pointerId: 1 });
    expect(historySize()).toBe(1);
    expect(control.commit).toHaveBeenCalledOnce();
    act(() => useEditorStore.getState().undo());
    expect(control.value()).toBe(0.25);
    fireEvent.change(input, { target: { value: '1.75' } });
    expect(historySize()).toBe(0);
    fireEvent.blur(input);
    expect(control.value()).toBe(1.75);
    expect(historySize()).toBe(1);
  });
});


describe('gradient numeric scrubbing', () => {
  it('commits one gradient-stop gesture and restores its original ramp with Undo', () => {
    const control = fixture('gradient-map');
    const before = control.value();
    const input = screen.getByRole('spinbutton', { name: 'Gradient stop 1 position' });
    fireEvent.pointerDown(input, { pointerId: 1, clientX: 50, button: 0 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 70, buttons: 1 });
    fireEvent.pointerMove(input, { pointerId: 1, clientX: 90, buttons: 1 });
    expect(historySize()).toBe(0);
    expect(control.value()).not.toEqual(before);
    fireEvent.pointerUp(input, { pointerId: 1 });
    expect(historySize()).toBe(1);
    act(() => useEditorStore.getState().undo());
    expect(control.value()).toEqual(before);
  });
});

describe('effect colour picker history', () => {
  // The in-app picker: each hex entry stands in for one drag tick; clicking the open swatch closes the picker (the settle).
  const pick = (swatch: HTMLElement, colors: string[]) => {
    if (swatch.getAttribute('aria-expanded') !== 'true') fireEvent.click(swatch);
    const hex = screen.getByRole<HTMLInputElement>('textbox', { name: 'Hex' });
    for (const color of colors) { fireEvent.change(hex, { target: { value: color } }); fireEvent.keyDown(hex, { key: 'Enter' }); }
  };
  const closePicker = (swatch: HTMLElement) => { if (swatch.getAttribute('aria-expanded') === 'true') fireEvent.click(swatch); };
  it('records three picker ticks and the settling change as one entry with the final colour', () => {
    const control = fixture('photo-filter');
    const before = control.value();
    const input = screen.getByLabelText(control.spec.label);
    pick(input, ['#110000', '#220000', '#330000']);
    expect(control.value()).toBe('#330000'); expect(historySize()).toBe(0);
    expect(control.begin).toHaveBeenCalledOnce();
    closePicker(input);
    expect(historySize()).toBe(1); expect(control.commit).toHaveBeenCalledOnce();
    expect(useEditorStore.getState().effectDraft).toBeNull();
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(before);
    act(() => useEditorStore.getState().redo()); expect(control.value()).toBe('#330000');
  });
  it('leaves no entry when Escape cancels the pick or it ends on the color it started from', () => {
    const control = fixture('photo-filter');
    const before = control.value() as string;
    const input = screen.getByLabelText(control.spec.label);
    // Tried on the square, not typed and entered: Enter would confirm it.
    fireEvent.click(input);
    const square = screen.getByRole('slider', { name: colorPickerCopy.square });
    fireEvent.keyDown(square, { key: 'PageDown' });
    fireEvent.keyDown(square, { key: 'PageDown' });
    expect(control.value()).not.toBe(before);
    fireEvent.keyDown(square, { key: 'Escape' });
    expect(screen.queryByRole('textbox', { name: 'Hex' })).toBeNull();
    expect(control.value()).toBe(before);
    pick(input, ['#110000', before]); closePicker(input);
    expect(control.value()).toBe(before);
    expect(historySize()).toBe(0); expect(useEditorStore.getState().effectDraft).toBeNull();
  });
  it('makes a second entry for a second pick', () => {
    const control = fixture('photo-filter');
    const before = control.value();
    const input = screen.getByLabelText(control.spec.label);
    pick(input, ['#110000', '#220000']); closePicker(input);
    pick(input, ['#002200', '#004400']); closePicker(input);
    expect(historySize()).toBe(2); expect(control.begin).toHaveBeenCalledTimes(2);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe('#220000');
    act(() => useEditorStore.getState().undo()); expect(control.value()).toBe(before);
  });
  it('settles when the picker closes, and a single pick still makes one entry', () => {
    const control = fixture('photo-filter');
    const input = screen.getByLabelText(control.spec.label);
    pick(input, ['#123456', '#234567']); closePicker(input);
    expect(historySize()).toBe(1); expect(control.value()).toBe('#234567');
    pick(input, ['#abcdef']); closePicker(input);
    expect(historySize()).toBe(2); expect(control.value()).toBe('#abcdef');
    expect(useEditorStore.getState().effectDraft).toBeNull();
  });
  it('falls back to one direct write on change when no gesture can start', () => {
    const store = useEditorStore.getState();
    store.newDocument(40, 30, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('photo-filter');
    const node = useEditorStore.getState().document!.layers.find(entry => entry.id === useEditorStore.getState().document!.activeLayerId)!.effects[0]!;
    const setParam = vi.fn();
    render(<TooltipProvider><ParamControl createGesture={() => () => null} histogram={null} node={node}
      setParam={setParam} spec={getOpDefinition('photo-filter').params[0]!} /></TooltipProvider>);
    const input = screen.getByLabelText('Color');
    pick(input, ['#110000', '#220000', '#330000']);
    expect(setParam).not.toHaveBeenCalled();
    closePicker(input);
    expect(setParam).toHaveBeenCalledTimes(1); expect(setParam).toHaveBeenCalledWith('color', '#330000');
  });
  it('gives a gradient stop colour pick one entry and restores the ramp with Undo', () => {
    const control = fixture('gradient-map');
    const before = control.value();
    const input = screen.getByLabelText('Gradient stop 1 color');
    pick(input, ['#110000', '#220000', '#330000']);
    expect(historySize()).toBe(0); expect(control.begin).toHaveBeenCalledOnce();
    closePicker(input);
    expect(historySize()).toBe(1);
    const after = control.value() as { stops: { color: string }[] };
    expect(after.stops.some(stop => stop.color === '#330000')).toBe(true);
    act(() => useEditorStore.getState().undo()); expect(control.value()).toEqual(before);
  });
});

it('makes one History step per press on a small count, and none for a press at its end', () => {
  const control = fixture('comic');
  const press = (end: string) => {
    const target = document.querySelector(`[data-stepper-end="${end}"]`)!;
    fireEvent.pointerDown(target, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(target, { button: 0, pointerId: 1 });
  };
  press('more');
  expect([control.value(), historySize()]).toEqual([7, 1]);
  press('more');
  press('more');
  expect([control.value(), historySize()]).toEqual([8, 2]);
  act(() => { useEditorStore.getState().undo(); });
  expect(control.value()).toBe(7);
});

describe('Lens Correction Auto', () => {
  function bentSample(main: number) {
    const w = 320, h = 220, data = new Uint8Array(w * h * 4);
    const norm = 4 / (w * w + h * h), k1 = main / 200, cx = w / 2, cy = h / 2, sn = Math.sqrt(norm);
    for (let py = 0; py < h; py += 1) for (let px = 0; px < w; px += 1) {
      const dx = px + 0.5 - cx, dy = py + 0.5 - cy; let ux = dx, uy = dy;
      if (k1) {
        const rs = Math.hypot(dx, dy) * sn;
        if (rs > 1e-9) { let rd = rs; for (let i = 0; i < 6; i += 1) rd -= (rd * (1 + k1 * rd * rd) - rs) / (1 + 3 * k1 * rd * rd); ux = dx * rd / rs; uy = dy * rd / rs; }
      }
      const x = ux + cx, y = uy + cy;
      const shade = y < h * 0.16 || y > h * 0.84 ? 40 : x < w * 0.14 || x > w * 0.86 ? 70 : 220;
      const at = (py * w + px) * 4;
      data[at] = shade; data[at + 1] = shade; data[at + 2] = shade; data[at + 3] = 255;
    }
    return { width: w, height: h, data };
  }

  function mountLens(
    bridge: Partial<LayerResourceBridge>,
    initialParams?: Record<string, number>,
  ) {
    const store = useEditorStore.getState();
    store.newDocument(320, 220, 'transparent');
    useEditorStore.getState().addEffectToActiveLayer('lens-correction');
    const doc = useEditorStore.getState().document!;
    const layerId = doc.activeLayerId!;
    const nodeId = doc.layers.find(entry => entry.id === layerId)!.effects[0]!.id;
    for (const [k, v] of Object.entries(initialParams ?? {})) useEditorStore.getState().setEffectParam(layerId, nodeId, k, v);
    useEditorStore.getState().clearHistory();
    useEditorStore.getState().setResourceBridge(bridge as unknown as LayerResourceBridge);
    function Host({ activeNodeId }: { activeNodeId: string }) {
      const live = useEditorStore(state => state.document);
      const node = live!.layers.find(entry => entry.id === layerId)!.effects.find(effect => effect.id === activeNodeId)!;
      const gestures = useEffectDraftGesture(layerId, activeNodeId);
      return <ParamControlList createGesture={gestures.parameter} createGroupGesture={gestures.group} histogram={null} node={node}
        setParam={(name, value) => useEditorStore.getState().setEffectParam(layerId, activeNodeId, name, value)}
        specs={getOpDefinition('lens-correction').params} />;
    }
    const view = render(<TooltipProvider><Host activeNodeId={nodeId} /></TooltipProvider>);
    const params = (id = nodeId) => useEditorStore.getState().document!.layers.find(entry => entry.id === layerId)!.effects.find(effect => effect.id === id)!.params;
    return { layerId, nodeId, params, rerenderFor: (id: string) => view.rerender(<TooltipProvider><Host activeNodeId={id} /></TooltipProvider>) };
  }

  it('sets Curvature in one Undo step when a bend is found and Undo puts it back', async () => {
    const sample = bentSample(-22);
    const { params } = mountLens({ captureCurveInput: () => sample });
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
    await waitFor(() => expect(Number(params().main)).toBeLessThan(-18));
    expect(params().zoom).toBe(0);
    expect(historySize()).toBe(1);
    act(() => { useEditorStore.getState().undo(); });
    expect(params().main).toBe(0);
    expect(params().edge).toBe(0);
  });

  it('sets zoom and resets optical shift on pincushion in one Undo step', async () => {
    const sample = bentSample(18);
    const { params } = mountLens({ captureCurveInput: () => sample }, { xShift: 15, yShift: -10 });
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
    await waitFor(() => expect(Number(params().main)).toBeGreaterThan(14));
    expect(Number(params().zoom)).toBeGreaterThan(0);
    expect(params().xShift).toBe(0);
    expect(params().yShift).toBe(0);
    expect(historySize()).toBe(1);
    act(() => { useEditorStore.getState().undo(); });
    expect(params().main).toBe(0);
    expect(params().zoom).toBe(0);
    expect(params().xShift).toBe(15);
    expect(params().yShift).toBe(-10);
  });

  it('reports No bend found on a straight photo without adding a History step', async () => {
    const sample = bentSample(0);
    const { params } = mountLens({ captureCurveInput: () => sample });
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
    await waitFor(() => expect(screen.getByRole('status').textContent).toBe('No bend found.'));
    expect(params().main).toBe(0);
    expect(historySize()).toBe(0);
  });

  it('aborts an in-flight readback and clears busy when switching nodes', async () => {
    let seenSignal: AbortSignal | undefined;
    let resolveRead!: (value: { width: number; height: number; data: Uint8Array } | null) => void;
    const { layerId, nodeId, params, rerenderFor } = mountLens({
      captureCurveInputAsync: (_l, _n, signal) => {
        seenSignal = signal;
        return new Promise(resolve => { resolveRead = resolve; });
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
    await waitFor(() => expect(seenSignal).toBeDefined());
    expect(screen.getByRole('button', { name: 'Auto' }).getAttribute('aria-busy')).toBe('true');

    act(() => { useEditorStore.getState().addEffectToActiveLayer('lens-correction'); });
    const secondId = useEditorStore.getState().document!.layers.find(entry => entry.id === layerId)!.effects[1]!.id;
    useEditorStore.getState().clearHistory();
    rerenderFor(secondId);

    expect(seenSignal!.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Auto' }).getAttribute('aria-busy')).toBeNull();
    await act(async () => { resolveRead(bentSample(-22)); await Promise.resolve(); });
    expect(params(nodeId).main).toBe(0);
    expect(params(secondId).main).toBe(0);
    expect(historySize()).toBe(0);
  });

  it('cancels an in-flight readback on Escape without changing parameters or History', async () => {
    let seenSignal: AbortSignal | undefined;
    let resolveRead!: (value: { width: number; height: number; data: Uint8Array } | null) => void;
    const { params } = mountLens({
      captureCurveInputAsync: (_l, _n, signal) => {
        seenSignal = signal;
        return new Promise(resolve => { resolveRead = resolve; });
      },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Auto' }));
    await waitFor(() => expect(seenSignal).toBeDefined());
    expect(screen.getByRole('button', { name: 'Auto' }).getAttribute('aria-busy')).toBe('true');

    fireEvent.keyDown(window, { key: 'Escape' });
    expect(seenSignal!.aborted).toBe(true);
    expect(screen.getByRole('button', { name: 'Auto' }).getAttribute('aria-busy')).toBeNull();
    await act(async () => { resolveRead(bentSample(-22)); await Promise.resolve(); });
    expect(params().main).toBe(0);
    expect(historySize()).toBe(0);
  });
});
