// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { WaveScope, waveScopeGeometry, type WaveScopeAxis } from './WaveScope';

function gestureSpy() {
  const handle = { preview: vi.fn((_value: number) => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) };
  const factory = vi.fn(() => handle);
  return { handle, factory };
}

function stubMedia(reduce: boolean) {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: reduce, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}

beforeEach(() => {
  stubMedia(false);
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  vi.stubGlobal('requestAnimationFrame', vi.fn(() => 7));
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(options: { amplitude?: number; wavelength?: number } = {}) {
  const amp = gestureSpy();
  const len = gestureSpy();
  const onAmp = vi.fn();
  function Harness() {
    const [a, setA] = useState(options.amplitude ?? 40);
    const [w, setW] = useState(options.wavelength ?? 50);
    const amplitude: WaveScopeAxis = { label: 'Amplitude', value: a, min: 0, max: 100, step: 1, defaultValue: 10, createGesture: amp.factory, onChange: value => { onAmp(value); setA(value); } };
    const wavelength: WaveScopeAxis = { label: 'Wavelength', value: w, min: 10, max: 210, step: 2, defaultValue: 50, createGesture: len.factory, suffix: 'px', onChange: setW };
    return <TooltipProvider><WaveScope amplitude={amplitude} wavelength={wavelength} phase={90} /></TooltipProvider>;
  }
  const view = render(<Harness />);
  return { amp, len, onAmp, view, strip: () => view.container.querySelector('[data-wavescope-strip]')! };
}

describe('WaveScope', () => {
  it('renders one slider per axis with names, range and spoken values', () => {
    setup();
    const amplitude = screen.getByRole('slider', { name: 'Amplitude' });
    expect(amplitude.getAttribute('aria-valuenow')).toBe('40');
    expect(amplitude.getAttribute('aria-valuemin')).toBe('0');
    expect(amplitude.getAttribute('aria-valuemax')).toBe('100');
    expect(amplitude.getAttribute('aria-valuetext')).toBe('40');
    const wavelength = screen.getByRole('slider', { name: 'Wavelength' });
    expect(wavelength.getAttribute('aria-valuetext')).toBe('50 px');
    expect(screen.getByRole('group', { name: 'Wave preview' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Amplitude value' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset Wavelength' })).toBeTruthy();
  });

  it('steps with arrows, PageUp and Home/End, clamps, and commits once per key hold', () => {
    const { amp } = setup({ amplitude: 98 });
    const slider = screen.getByRole('slider', { name: 'Amplitude' });
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(amp.handle.preview).toHaveBeenLastCalledWith(99);
    fireEvent.keyDown(slider, { key: 'ArrowUp' });
    expect(amp.factory).toHaveBeenCalledTimes(1);
    fireEvent.keyUp(slider, { key: 'ArrowUp' });
    expect(amp.handle.commit).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(slider, { key: 'PageUp' });
    expect(amp.handle.preview).toHaveBeenLastCalledWith(100);
    fireEvent.keyUp(slider, { key: 'PageUp' });
    fireEvent.keyDown(slider, { key: 'Home' });
    expect(amp.handle.preview).toHaveBeenLastCalledWith(0);
    fireEvent.keyUp(slider, { key: 'Home' });
    fireEvent.keyDown(slider, { key: 'ArrowUp', shiftKey: true });
    expect(amp.handle.preview).toHaveBeenLastCalledWith(10);
    fireEvent.keyUp(slider, { key: 'ArrowUp' });
    fireEvent.keyDown(slider, { key: 'End' });
    expect(amp.handle.preview).toHaveBeenLastCalledWith(100);
  });

  it('does not open a gesture for a key that cannot move the value', () => {
    const { amp } = setup({ amplitude: 100 });
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Amplitude' }), { key: 'ArrowUp' });
    expect(amp.factory).not.toHaveBeenCalled();
  });

  it('resets a handle to its default on double-click, and spends nothing at the default', () => {
    const { len } = setup({ wavelength: 80 });
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Wavelength' }));
    expect(len.handle.preview).toHaveBeenCalledWith(50);
    expect(len.handle.commit).toHaveBeenCalledTimes(1);
    cleanup();
    const again = setup({ wavelength: 50 });
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Wavelength' }));
    expect(again.len.factory).not.toHaveBeenCalled();
  });

  it('turns one vertical drag into one amplitude gesture and one commit', () => {
    const { amp, len, strip } = setup({ amplitude: 40 });
    fireEvent.pointerDown(strip(), { button: 0, clientX: 100, clientY: 40, pointerId: 1 });
    for (let step = 1; step <= 6; step++) fireEvent.pointerMove(strip(), { clientX: 100, clientY: 40 - step * 2, pointerId: 1 });
    fireEvent.pointerUp(strip(), { button: 0, clientX: 100, clientY: 28, pointerId: 1 });
    expect(amp.factory).toHaveBeenCalledTimes(1);
    expect(amp.handle.preview.mock.calls.length).toBeGreaterThan(1);
    expect(amp.handle.preview.mock.calls.at(-1)![0]).toBeGreaterThan(40);
    expect(amp.handle.commit).toHaveBeenCalledTimes(1);
    expect(amp.handle.cancel).not.toHaveBeenCalled();
    expect(len.factory).not.toHaveBeenCalled();
  });

  it('turns a horizontal drag into a wavelength gesture only, and a still click into none', () => {
    const { amp, len, strip } = setup();
    fireEvent.pointerDown(strip(), { button: 0, clientX: 100, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(strip(), { clientX: 130, clientY: 31, pointerId: 1 });
    fireEvent.pointerMove(strip(), { clientX: 160, clientY: 31, pointerId: 1 });
    fireEvent.pointerUp(strip(), { button: 0, clientX: 160, clientY: 31, pointerId: 1 });
    expect(len.factory).toHaveBeenCalledTimes(1);
    expect(len.handle.commit).toHaveBeenCalledTimes(1);
    expect(amp.factory).not.toHaveBeenCalled();
    fireEvent.pointerDown(strip(), { button: 0, clientX: 100, clientY: 30, pointerId: 2 });
    fireEvent.pointerUp(strip(), { button: 0, clientX: 100, clientY: 30, pointerId: 2 });
    expect(len.factory).toHaveBeenCalledTimes(1);
  });

  it('keeps every dragged value inside the range and on the step grid', () => {
    const { len, strip } = setup({ wavelength: 50 });
    fireEvent.pointerDown(strip(), { button: 0, clientX: 0, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(strip(), { clientX: 5000, clientY: 30, pointerId: 1 });
    fireEvent.pointerMove(strip(), { clientX: -5000, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(strip(), { button: 0, pointerId: 1 });
    const sent = len.handle.preview.mock.calls.map(call => call[0] as number);
    expect(sent).toEqual([210, 10]);
    expect(sent.every(value => (value - 10) % 2 === 0)).toBe(true);
  });

  it('cancels the gesture on Escape and never commits it', () => {
    const { amp, strip } = setup();
    fireEvent.pointerDown(strip(), { button: 0, clientX: 100, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(strip(), { clientX: 100, clientY: 20, pointerId: 1 });
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.pointerUp(strip(), { button: 0, pointerId: 1 });
    expect(amp.handle.cancel).toHaveBeenCalledTimes(1);
    expect(amp.handle.commit).not.toHaveBeenCalled();
  });

  it('cancels a gesture still open when it unmounts', () => {
    const { amp, strip, view } = setup();
    fireEvent.pointerDown(strip(), { button: 0, clientX: 100, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(strip(), { clientX: 100, clientY: 20, pointerId: 1 });
    view.unmount();
    expect(amp.handle.cancel).toHaveBeenCalledTimes(1);
  });

  it('never takes the mouse wheel', () => {
    const { amp, len, strip } = setup();
    const notPrevented = fireEvent.wheel(strip(), { deltaY: -120 });
    expect(notPrevented).toBe(true);
    expect(amp.factory).not.toHaveBeenCalled();
    expect(len.factory).not.toHaveBeenCalled();
  });

  it('applies typed arithmetic as one gesture', () => {
    const { amp, onAmp } = setup({ amplitude: 40 });
    const field = screen.getByRole('spinbutton', { name: 'Amplitude value' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '*2' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(amp.handle.preview).toHaveBeenCalledWith(80);
    expect(amp.handle.commit).toHaveBeenCalledTimes(1);
    expect(onAmp).toHaveBeenCalledWith(80);
  });

  it('drifts when idle and stays still under reduced motion', () => {
    setup();
    expect(requestAnimationFrame).toHaveBeenCalled();
    cleanup();
    vi.mocked(requestAnimationFrame).mockClear();
    stubMedia(true);
    setup();
    expect(requestAnimationFrame).not.toHaveBeenCalled();
  });

  it('stops the drift while a drag owns the wave', () => {
    const { strip } = setup();
    vi.mocked(cancelAnimationFrame).mockClear();
    act(() => {
      fireEvent.pointerDown(strip(), { button: 0, clientX: 100, clientY: 40, pointerId: 1 });
      fireEvent.pointerMove(strip(), { clientX: 100, clientY: 20, pointerId: 1 });
    });
    expect(cancelAnimationFrame).toHaveBeenCalled();
  });
});

describe('waveScopeGeometry', () => {
  const axis = (value: number, min: number, max: number): WaveScopeAxis => ({ label: 'x', value, min, max, step: 1, defaultValue: 0, createGesture: () => null });
  it('stays finite for collapsed, empty and out-of-range axes', () => {
    for (const [a, w] of [[axis(5, 0, 0), axis(5, 3, 3)], [axis(Number.NaN, 0, 10), axis(1e9, 0, 10)], [axis(-50, -10, 10), axis(-1, 0, 10)]]) {
      const geometry = waveScopeGeometry(a!, w!);
      expect(Object.values(geometry).every(Number.isFinite)).toBe(true);
      expect(geometry.crest).toBeGreaterThanOrEqual(0);
      expect(geometry.crest).toBeLessThanOrEqual(1);
    }
  });
});
