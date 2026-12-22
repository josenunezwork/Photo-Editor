// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { RadiusGlyph, blurDotShape, type RadiusGlyphProps } from './RadiusGlyph';

function harness(overrides: Partial<RadiusGlyphProps> = {}) {
  const gesture = { preview: vi.fn(() => true), commit: vi.fn(() => true), cancel: vi.fn(() => true) } satisfies EffectGesture<number>;
  const createGesture = vi.fn(() => gesture);
  const onSet = vi.fn();
  const onChange = vi.fn();
  const props: RadiusGlyphProps = { createGesture, label: 'Radius', value: 10, min: 0, max: 100, step: 1, defaultValue: 5, suffix: 'px', onSet, onChange, ...overrides };
  const view = render(<TooltipProvider><RadiusGlyph {...props} /></TooltipProvider>);
  const glyph = () => screen.getByRole('slider', { name: 'Radius' });
  return { gesture, createGesture, onSet, onChange, glyph, view, props };
}

function stubMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({ matches: reduce && query.includes('reduced-motion'), addEventListener: vi.fn(), removeEventListener: vi.fn() })));
}

beforeEach(() => {
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  stubMotion(false);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('RadiusGlyph', () => {
  it('exposes one named slider with range and spoken value', () => {
    const { glyph } = harness();
    const el = glyph();
    expect(el.getAttribute('aria-valuenow')).toBe('10');
    expect(el.getAttribute('aria-valuemin')).toBe('0');
    expect(el.getAttribute('aria-valuemax')).toBe('100');
    expect(el.getAttribute('aria-valuetext')).toBe('10 px');
    expect(el.tabIndex).toBe(0);
    expect(el.className).toContain('[@media(pointer:coarse)]:h-11');
    expect(screen.getByRole('button', { name: /radius/i })).toBeTruthy();
  });

  it.each(['blur', 'radius', 'size'] as const)('renders the %s variant and grows with the value', variant => {
    const small = harness({ variant, value: 0 });
    const body = () => small.view.container.querySelector<SVGElement>('[data-glyph-body]')!;
    const low = body().style.transform;
    small.view.rerender(<TooltipProvider><RadiusGlyph {...small.props} value={100} variant={variant} /></TooltipProvider>);
    expect(small.view.container.querySelector('[data-radius-glyph]')?.getAttribute('data-radius-glyph')).toBe(variant);
    expect(body().style.transform).not.toBe(low);
    expect(body().style.transform).toBe('scale(1.000)');
  });

  it('steps with arrows, pages by ten, jumps with Home/End and clamps, one gesture per key hold', () => {
    const { glyph, createGesture, gesture, onChange } = harness({ value: 98 });
    fireEvent.keyDown(glyph(), { key: 'ArrowUp' });
    expect(gesture.preview).toHaveBeenLastCalledWith(99);
    fireEvent.keyDown(glyph(), { key: 'ArrowUp' });
    fireEvent.keyDown(glyph(), { key: 'ArrowUp' });
    expect(gesture.preview).toHaveBeenLastCalledWith(100);
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(gesture.commit).not.toHaveBeenCalled();
    fireEvent.keyUp(glyph(), { key: 'ArrowUp' });
    expect(gesture.commit).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith(100);
    fireEvent.keyDown(glyph(), { key: 'PageDown' });
    expect(gesture.preview).toHaveBeenLastCalledWith(88);
    fireEvent.keyUp(glyph(), { key: 'PageDown' });
    fireEvent.keyDown(glyph(), { key: 'Home' });
    expect(gesture.preview).toHaveBeenLastCalledWith(0);
    fireEvent.keyUp(glyph(), { key: 'Home' });
    fireEvent.keyDown(glyph(), { key: 'End' });
    expect(gesture.preview).toHaveBeenLastCalledWith(100);
    fireEvent.keyUp(glyph(), { key: 'End' });
    fireEvent.keyDown(glyph(), { key: 'PageUp' });
    expect(gesture.preview).toHaveBeenLastCalledWith(100);
    fireEvent.keyUp(glyph(), { key: 'PageUp' });
    expect(createGesture).toHaveBeenCalledTimes(5);
  });

  it('opens no gesture when a key cannot move the value (already at the end)', () => {
    const { glyph, createGesture } = harness({ value: 100 });
    fireEvent.keyDown(glyph(), { key: 'ArrowRight' });
    expect(createGesture).not.toHaveBeenCalled();
  });

  it('Alt steps a tenth, Shift ten steps; Escape cancels a held key gesture', () => {
    const { glyph, gesture } = harness({ step: 1 });
    fireEvent.keyDown(glyph(), { key: 'ArrowUp', altKey: true });
    expect(gesture.preview).toHaveBeenLastCalledWith(10.1);
    fireEvent.keyDown(glyph(), { key: 'Escape' });
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    fireEvent.keyDown(glyph(), { key: 'ArrowUp', shiftKey: true });
    expect(gesture.preview).toHaveBeenLastCalledWith(20);
  });

  it('double-click resets to the default as one gesture, and is inert at the default', () => {
    const { glyph, createGesture, gesture } = harness();
    fireEvent.doubleClick(glyph());
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(gesture.preview).toHaveBeenCalledWith(5);
    expect(gesture.commit).toHaveBeenCalledTimes(1);
    cleanup();
    const atDefault = harness({ value: 5 });
    fireEvent.doubleClick(atDefault.glyph());
    expect(atDefault.createGesture).not.toHaveBeenCalled();
  });

  it('one pointer drag away from the centre is one gesture and one commit, relative to the press', () => {
    const { glyph, createGesture, gesture, onChange } = harness({ value: 10, defaultValue: 50 });
    const el = glyph();
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 10, clientY: 0 });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 11, clientY: 0 });
    expect(createGesture).not.toHaveBeenCalled();
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 34, clientY: 0 });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 58, clientY: 0 });
    expect(createGesture).toHaveBeenCalledTimes(1);
    expect(gesture.preview).toHaveBeenNthCalledWith(1, 60);
    expect(gesture.preview).toHaveBeenLastCalledWith(100);
    expect(onChange).toHaveBeenLastCalledWith(100);
    expect(el.hasAttribute('data-dragging')).toBe(true);
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 58, clientY: 0 });
    expect(gesture.commit).toHaveBeenCalledTimes(1);
    expect(gesture.cancel).not.toHaveBeenCalled();
    expect(el.hasAttribute('data-dragging')).toBe(false);
  });

  it('gives the low end of a wide range most of the sweep when the default is small', () => {
    const { glyph, gesture } = harness({ value: 0, max: 40, step: 0.1, defaultValue: 3 });
    const el = glyph();
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 10, clientY: 0 });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 22, clientY: 0 });
    expect(gesture.preview).toHaveBeenLastCalledWith(2.5);
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 58, clientY: 0 });
    expect(gesture.preview).toHaveBeenLastCalledWith(40);
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 58, clientY: 0 });
  });

  it('a click without travel opens no gesture, and Shift snaps to tenths of the range', () => {
    const { glyph, createGesture, gesture } = harness({ value: 10, defaultValue: 50 });
    const el = glyph();
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 10, clientY: 0 });
    fireEvent.pointerUp(el, { pointerId: 1, clientX: 10, clientY: 0 });
    expect(createGesture).not.toHaveBeenCalled();
    fireEvent.pointerDown(el, { pointerId: 2, button: 0, clientX: 10, clientY: 0 });
    fireEvent.pointerMove(el, { pointerId: 2, clientX: 25, clientY: 0, shiftKey: true });
    expect(gesture.preview).toHaveBeenLastCalledWith(40);
    fireEvent.pointerUp(el, { pointerId: 2 });
  });

  it('Escape during a drag cancels it, and a refused gesture stays inert', () => {
    const { glyph, gesture } = harness();
    const el = glyph();
    fireEvent.pointerDown(el, { pointerId: 1, button: 0, clientX: 10, clientY: 0 });
    fireEvent.pointerMove(el, { pointerId: 1, clientX: 30, clientY: 0 });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
    fireEvent.pointerUp(el, { pointerId: 1 });
    expect(gesture.commit).not.toHaveBeenCalled();
    cleanup();
    const refused = harness({ createGesture: vi.fn(() => null) });
    fireEvent.pointerDown(refused.glyph(), { pointerId: 1, button: 0, clientX: 10, clientY: 0 });
    fireEvent.pointerMove(refused.glyph(), { pointerId: 1, clientX: 40, clientY: 0 });
    expect(refused.glyph().hasAttribute('data-dragging')).toBe(false);
  });

  it('never moves the value on the mouse wheel', () => {
    const { glyph, createGesture, onSet } = harness();
    fireEvent.wheel(glyph(), { deltaY: -120 });
    expect(createGesture).not.toHaveBeenCalled();
    expect(onSet).not.toHaveBeenCalled();
  });

  it('cancels an open key gesture when it unmounts', () => {
    const { glyph, gesture, view } = harness();
    fireEvent.keyDown(glyph(), { key: 'ArrowUp' });
    view.unmount();
    expect(gesture.cancel).toHaveBeenCalledTimes(1);
  });

  it('eases under normal motion and holds still under prefers-reduced-motion', () => {
    const eased = harness();
    expect(eased.glyph().getAttribute('data-motion')).toBe('eased');
    expect(eased.glyph().className).toContain('duration-150');
    expect(eased.view.container.querySelector<SVGElement>('[data-glyph-body]')!.style.transition).toContain('transform var(--motion-base) var(--ease-out)');
    cleanup();
    stubMotion(true);
    const still = harness();
    expect(still.glyph().getAttribute('data-motion')).toBe('still');
    expect(still.glyph().className).not.toContain('transition');
    expect(still.view.container.querySelector<SVGElement>('[data-glyph-body]')!.style.transition).toBe('');
    expect(still.view.container.querySelector('[data-glyph-halo]')!.getAttribute('style') ?? '').not.toContain('transition');
  });

  it('shows the readout and takes a typed value through onSet', async () => {
    const { onSet } = harness();
    const field = screen.getByLabelText('Radius value') as HTMLInputElement;
    expect(field.value).toBe('10');
    const user = userEvent.setup();
    await user.tripleClick(field);
    await user.keyboard('40{Enter}');
    expect(onSet).toHaveBeenCalledWith(40);
  });

  it('spreads the blur dot visibly at mid values: a blur of 30 of 300 no longer reads like 0', () => {
    expect(blurDotShape(0).scale).toBeCloseTo(0.35);
    expect(blurDotShape(1)).toEqual({ scale: 1, core: 0 });
    // Both the size and the hard core move clearly within the first tenth of the range, and keep moving after it.
    expect(blurDotShape(0.1).scale - blurDotShape(0).scale).toBeGreaterThan(0.05);
    expect(blurDotShape(0).core - blurDotShape(0.1).core).toBeGreaterThan(0.2);
    const samples = [0, 0.1, 0.25, 0.5, 0.75, 1].map(blurDotShape);
    for (let index = 1; index < samples.length; index += 1) {
      expect(samples[index]!.scale).toBeGreaterThan(samples[index - 1]!.scale);
      expect(samples[index]!.core).toBeLessThan(samples[index - 1]!.core);
    }
    const view = harness({ variant: 'blur', value: 30, min: 0, max: 300, step: 0.1 });
    const stops = () => [...view.view.container.querySelectorAll('radialGradient stop')].map(stop => stop.getAttribute('offset'));
    const atThirty = stops();
    view.view.rerender(<TooltipProvider><RadiusGlyph {...view.props} value={150} variant="blur" /></TooltipProvider>);
    expect(stops()).not.toEqual(atThirty);
    expect(view.view.container.querySelector<SVGElement>('[data-glyph-body]')!.style.transform).toBe('scale(' + blurDotShape(0.5).scale.toFixed(3) + ')');
  });

  it('treats a non-finite value as the minimum instead of returning NaN', () => {
    for (const bad of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY]) expect(blurDotShape(bad)).toEqual(blurDotShape(0));
  });
});

describe('RadiusGlyph as a percentage', () => {
  it('shows, speaks and takes whole percents while it stores the fraction', () => {
    const onSet = vi.fn();
    render(<TooltipProvider><RadiusGlyph createGesture={() => null} label="Feather" max={1} min={0} onSet={onSet} percent step={0.01} value={0.4} variant="blur" /></TooltipProvider>);
    expect(screen.getByRole('slider', { name: 'Feather' }).getAttribute('aria-valuetext')).toBe('40%');
    const field = screen.getByRole('spinbutton', { name: 'Feather value' }) as HTMLInputElement;
    expect(field.value).toBe('40');
    fireEvent.change(field, { target: { value: '55' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    expect(onSet).toHaveBeenCalledWith(0.55);
  });
});
