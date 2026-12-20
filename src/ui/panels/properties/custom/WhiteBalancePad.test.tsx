// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { getOpDefinition } from '@/engine/ops/registry';
import { WHITE_BALANCE_PICK_COPY } from '@/lib/color/whiteBalancePick';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { TooltipProvider } from '@/ui/primitives';
import { ParamControlList } from '@/ui/panels/properties/ParamControl';
import { useEffectDraftGesture, type EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { WhiteBalancePad, type WhiteBalanceValue } from './WhiteBalancePad';

class PointerEventPolyfill extends MouseEvent {
  readonly pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) {
    super(type, init);
    this.pointerId = init.pointerId ?? 1;
  }
}
vi.stubGlobal('PointerEvent', PointerEventPolyfill);

const TEMP = { min: -100, max: 100, step: 1, defaultValue: 0 };
const TINT = { min: -100, max: 100, step: 1, defaultValue: 0 };

function setup(initial: WhiteBalanceValue = { temperature: 0, tint: 0 }) {
  const handles: Array<{ preview: ReturnType<typeof vi.fn>; commit: ReturnType<typeof vi.fn>; cancel: ReturnType<typeof vi.fn> }> = [];
  const createGesture = vi.fn((): EffectGesture<WhiteBalanceValue> => {
    const handle = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
    handles.push(handle);
    return handle;
  });
  const changes: WhiteBalanceValue[] = [];
  function Harness() {
    const [value, setValue] = useState(initial);
    return <WhiteBalancePad createGesture={createGesture} onChange={next => { changes.push(next); setValue(next); }}
      temperature={value.temperature} temperatureRange={TEMP} tint={value.tint} tintRange={TINT} />;
  }
  render(<Harness />);
  const field = screen.getByTestId('white-balance-field');
  field.getBoundingClientRect = () => ({ left: 0, top: 0, width: 200, height: 100, right: 200, bottom: 100, x: 0, y: 0, toJSON: () => ({}) });
  return { createGesture, handles, changes, field };
}

const temperature = () => screen.getByRole('slider', { name: 'Temperature' });
const tint = () => screen.getByRole('slider', { name: 'Tint' });

afterEach(() => {
  cleanup();
  const draft = useEditorStore.getState().effectDraft;
  if (draft) useEditorStore.getState().cancelEffectParamChange(draft.token);
  useEditorStore.getState().setResourceBridge(null);
  useEditorStore.getState().setDocument(null);
  document.getElementById('canvas-workspace')?.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.stubGlobal('PointerEvent', PointerEventPolyfill);
});

describe('WhiteBalancePad', () => {
  it('renders two named sliders with value, range and spoken text', () => {
    setup({ temperature: 20, tint: -10 });
    expect(screen.getByRole('group', { name: 'White balance' })).toBeTruthy();
    expect(temperature().getAttribute('aria-valuenow')).toBe('20');
    expect(temperature().getAttribute('aria-valuemin')).toBe('-100');
    expect(temperature().getAttribute('aria-valuemax')).toBe('100');
    expect(temperature().getAttribute('aria-valuetext')).toContain('warmer');
    expect(tint().getAttribute('aria-valuetext')).toContain('greener');
    expect(screen.getByLabelText('Temp value')).toBeTruthy();
    expect(screen.getByLabelText('Tint value')).toBeTruthy();
  });

  it('steps with arrows, pages, Home and End, and clamps at the range', () => {
    const { changes } = setup({ temperature: 98, tint: 0 });
    fireEvent.keyDown(temperature(), { key: 'ArrowRight' });
    fireEvent.keyUp(temperature(), { key: 'ArrowRight' });
    expect(changes.at(-1)).toEqual({ temperature: 99, tint: 0 });
    fireEvent.keyDown(temperature(), { key: 'PageUp' });
    fireEvent.keyUp(temperature(), { key: 'PageUp' });
    expect(changes.at(-1)).toEqual({ temperature: 100, tint: 0 });
    fireEvent.keyDown(tint(), { key: 'PageDown' });
    fireEvent.keyUp(tint(), { key: 'PageDown' });
    expect(changes.at(-1)).toEqual({ temperature: 100, tint: -10 });
    fireEvent.keyDown(tint(), { key: 'Home' });
    fireEvent.keyUp(tint(), { key: 'Home' });
    expect(changes.at(-1)?.tint).toBe(-100);
    fireEvent.keyDown(tint(), { key: 'End' });
    fireEvent.keyUp(tint(), { key: 'End' });
    expect(changes.at(-1)?.tint).toBe(100);
  });

  it('uses Shift for coarse and Alt for fine key steps', () => {
    const { changes } = setup();
    fireEvent.keyDown(temperature(), { key: 'ArrowRight', shiftKey: true });
    fireEvent.keyUp(temperature(), { key: 'ArrowRight' });
    expect(changes.at(-1)?.temperature).toBe(10);
  });

  it('opens one gesture for a held key and commits it on keyup', () => {
    const { createGesture, handles } = setup();
    fireEvent.keyDown(temperature(), { key: 'ArrowRight' });
    fireEvent.keyDown(temperature(), { key: 'ArrowRight', repeat: true });
    fireEvent.keyDown(temperature(), { key: 'ArrowRight', repeat: true });
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(handles[0]!.commit).not.toHaveBeenCalled();
    fireEvent.keyUp(temperature(), { key: 'ArrowRight' });
    expect(handles[0]!.preview).toHaveBeenCalledTimes(3);
    expect(handles[0]!.commit).toHaveBeenCalledTimes(1);
  });

  it('turns a drag into one gesture: many previews, one commit', () => {
    const { createGesture, handles, changes, field } = setup();
    fireEvent.pointerDown(field, { clientX: 100, clientY: 50, pointerId: 1, button: 0 });
    fireEvent.pointerMove(field, { clientX: 130, clientY: 40, pointerId: 1, buttons: 1 });
    fireEvent.pointerMove(field, { clientX: 150, clientY: 25, pointerId: 1, buttons: 1 });
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(handles[0]!.commit).not.toHaveBeenCalled();
    fireEvent.pointerUp(field, { clientX: 150, clientY: 25, pointerId: 1 });
    expect(handles[0]!.preview).toHaveBeenCalledTimes(2);
    expect(handles[0]!.commit).toHaveBeenCalledTimes(1);
    expect(handles[0]!.cancel).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ temperature: 50, tint: 50 });
  });

  it('does not open a gesture for a press that never travels', () => {
    const { createGesture, field } = setup();
    fireEvent.pointerDown(field, { clientX: 100, clientY: 50, pointerId: 1, button: 0 });
    fireEvent.pointerUp(field, { clientX: 100, clientY: 50, pointerId: 1 });
    expect(createGesture).not.toHaveBeenCalled();
  });

  it('locks to one axis while Shift is held', () => {
    const { changes, field } = setup();
    fireEvent.pointerDown(field, { clientX: 100, clientY: 50, pointerId: 1, button: 0 });
    fireEvent.pointerMove(field, { clientX: 150, clientY: 40, pointerId: 1, buttons: 1, shiftKey: true });
    expect(changes.at(-1)).toEqual({ temperature: 50, tint: 0 });
    fireEvent.pointerUp(field, { pointerId: 1 });
  });

  it('drags at a tenth of the speed with Alt', () => {
    const { changes, field } = setup();
    fireEvent.pointerDown(field, { clientX: 100, clientY: 50, pointerId: 1, button: 0, altKey: true });
    fireEvent.pointerMove(field, { clientX: 150, clientY: 50, pointerId: 1, buttons: 1, altKey: true });
    expect(changes.at(-1)).toEqual({ temperature: 5, tint: 0 });
    fireEvent.pointerUp(field, { pointerId: 1 });
  });

  it('cancels the drag on Escape and restores the start value', () => {
    const { handles, changes, field } = setup({ temperature: 10, tint: 10 });
    fireEvent.pointerDown(field, { clientX: 100, clientY: 50, pointerId: 1, button: 0 });
    fireEvent.pointerMove(field, { clientX: 180, clientY: 10, pointerId: 1, buttons: 1 });
    fireEvent.keyDown(temperature(), { key: 'Escape' });
    expect(handles[0]!.cancel).toHaveBeenCalledTimes(1);
    expect(handles[0]!.commit).not.toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ temperature: 10, tint: 10 });
  });

  it('resets both axes as one gesture on double-click', () => {
    const { createGesture, handles, changes, field } = setup({ temperature: 40, tint: -30 });
    fireEvent.doubleClick(field);
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(handles[0]!.commit).toHaveBeenCalledTimes(1);
    expect(changes.at(-1)).toEqual({ temperature: 0, tint: 0 });
  });

  it('spends no gesture when already neutral', () => {
    const { createGesture, field } = setup();
    fireEvent.doubleClick(field);
    expect(createGesture).not.toHaveBeenCalled();
  });

  it('commits a typed readout as one gesture', () => {
    const { createGesture, handles, changes } = setup();
    const input = screen.getByLabelText('Temp value');
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '25' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(changes.at(-1)).toEqual({ temperature: 25, tint: 0 });
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(handles[0]!.commit).toHaveBeenCalledTimes(1);
  });

  it('never reacts to the mouse wheel', () => {
    const { changes, field } = setup();
    fireEvent.wheel(field, { deltaY: -100 });
    fireEvent.wheel(temperature(), { deltaY: -100 });
    expect(changes).toHaveLength(0);
  });

  it('turns motion off when the user prefers reduced motion', () => {
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    setup({ temperature: 20, tint: 20 });
    expect(screen.getByRole('group', { name: 'White balance' }).getAttribute('data-motion')).toBe('reduced');
    expect(screen.getByTestId('white-balance-puck-layer').className).not.toContain('transition');
    act(() => {});
  });

  it('eases the puck with a transform transition by default', () => {
    setup({ temperature: 20, tint: 20 });
    expect(screen.getByRole('group', { name: 'White balance' }).getAttribute('data-motion')).toBe('full');
    expect(screen.getByTestId('white-balance-puck-layer').className).toContain('transition-transform');
    expect(screen.getByTestId('white-balance-puck-layer').style.transform).toContain('translate(');
  });

  it('wires the neutral photo picker toggle button only when photoPicker is provided', () => {
    const onToggle = vi.fn();
    const { rerender } = render(
      <TooltipProvider>
        <WhiteBalancePad onChange={() => {}} temperature={0} temperatureRange={TEMP} tint={0} tintRange={TINT} />
      </TooltipProvider>,
    );
    expect(document.querySelector('[data-white-balance-picker-toggle]')).toBeNull();

    rerender(
      <TooltipProvider>
        <WhiteBalancePad
          onChange={() => {}}
          photoPicker={{ active: false, available: false, onToggle }}
          temperature={0}
          temperatureRange={TEMP}
          tint={0}
          tintRange={TINT}
        />
      </TooltipProvider>,
    );
    const unavailable = document.querySelector<HTMLButtonElement>('[data-white-balance-picker-toggle]')!;
    expect(unavailable.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(unavailable);
    expect(onToggle).not.toHaveBeenCalled();

    rerender(
      <TooltipProvider>
        <WhiteBalancePad
          onChange={() => {}}
          photoPicker={{ active: false, available: true, onToggle }}
          temperature={0}
          temperatureRange={TEMP}
          tint={0}
          tintRange={TINT}
        />
      </TooltipProvider>,
    );
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-white-balance-picker-toggle]')!);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });
});

describe('Color Temperature neutral photo picker', () => {
  function mountColorTemperature(sampleData: Uint8Array, width = 10, height = 10) {
    const store = useEditorStore.getState();
    store.newDocument(40, 30, 'transparent');
    store.addEffectToActiveLayer('color-temperature');
    const layerId = useEditorStore.getState().activeLayerId!;
    const nodeId = useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects[0]!.id;
    store.clearHistory();
    const capture = vi.fn(() => ({ width, height, data: sampleData }));
    store.setResourceBridge({ captureCurveInput: capture } as unknown as LayerResourceBridge);
    store.setViewport({ zoom: 1, panX: 0, panY: 0 });
    const workspace = document.createElement('div');
    workspace.id = 'canvas-workspace';
    workspace.getBoundingClientRect = () => ({ left: 0, top: 0, width: 40, height: 30, right: 40, bottom: 30, x: 0, y: 0, toJSON: () => ({}) });
    document.body.append(workspace);

    function Harness() {
      const current = useEditorStore(state => state.document);
      const node = current!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!;
      const gestures = useEffectDraftGesture(layerId, nodeId);
      return (
        <ParamControlList
          createGesture={gestures.parameter}
          createGroupGesture={gestures.group}
          histogram={null}
          node={node}
          setParam={(name, value) => useEditorStore.getState().setEffectParam(layerId, nodeId, name, value)}
          specs={getOpDefinition('color-temperature').params}
        />
      );
    }

    render(<TooltipProvider><Harness /></TooltipProvider>);
    const params = () => useEditorStore.getState().document!.layers.find(layer => layer.id === layerId)!.effects.find(effect => effect.id === nodeId)!.params;
    const historySize = () => useEditorStore.getState().history.undoStack.length;
    return { params, historySize, capture };
  }

  function filledSample(r: number, g: number, b: number, a = 255, width = 10, height = 10): Uint8Array {
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      data[i * 4] = r;
      data[i * 4 + 1] = g;
      data[i * 4 + 2] = b;
      data[i * 4 + 3] = a;
    }
    return data;
  }

  it('sets both temperature and tint in one History entry and reverts both with one Undo', async () => {
    // Warm-green cast: R=158, G=145, B=117 -> expects negative temperature (cooler) and positive tint (magenta).
    const h = mountColorTemperature(filledSample(158, 145, 117));
    const toggle = document.querySelector<HTMLButtonElement>('[data-white-balance-picker-toggle]')!;
    await waitFor(() => expect(toggle.getAttribute('aria-disabled')).toBe('false'));

    fireEvent.click(toggle);
    const overlay = screen.getByRole('group', { name: WHITE_BALANCE_PICK_COPY.button });
    fireEvent.pointerDown(overlay, { pointerId: 3, button: 0, clientX: 20, clientY: 15 });

    expect(screen.queryByRole('group', { name: WHITE_BALANCE_PICK_COPY.button })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(h.historySize()).toBe(1);
    expect(Number(h.params().temperature)).toBeLessThan(-0.3);
    expect(Number(h.params().tint)).toBeGreaterThan(0.2);

    act(() => useEditorStore.getState().undo());
    expect(h.params().temperature).toBe(0);
    expect(h.params().tint).toBe(0);
    expect(h.historySize()).toBe(0);
  });

  it('refuses clipped spots with plain feedback and zero History, and exits cleanly on Escape', async () => {
    const h = mountColorTemperature(filledSample(255, 254, 255));
    const toggle = document.querySelector<HTMLButtonElement>('[data-white-balance-picker-toggle]')!;
    await waitFor(() => expect(toggle.getAttribute('aria-disabled')).toBe('false'));

    fireEvent.click(toggle);
    const overlay = screen.getByRole('group', { name: WHITE_BALANCE_PICK_COPY.button });
    fireEvent.pointerDown(overlay, { pointerId: 4, button: 0, clientX: 20, clientY: 15 });

    expect(screen.getByRole('status').textContent).toBe(WHITE_BALANCE_PICK_COPY.clipped);
    expect(h.historySize()).toBe(0);
    expect(h.params().temperature).toBe(0);
    expect(h.params().tint).toBe(0);

    fireEvent.keyDown(overlay, { key: 'Escape' });
    expect(screen.queryByRole('group', { name: WHITE_BALANCE_PICK_COPY.button })).toBeNull();
    expect(document.activeElement).toBe(toggle);
    expect(h.historySize()).toBe(0);
  });
});
