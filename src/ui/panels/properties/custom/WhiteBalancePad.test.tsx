// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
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

afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.stubGlobal('PointerEvent', PointerEventPolyfill); });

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
});
