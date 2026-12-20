// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FillBar } from './FillBar';

function gestureSpy() {
  const log = { created: 0, previews: [] as number[], commits: 0, cancels: 0 };
  const createGesture = () => {
    log.created += 1;
    return { preview: (v: number) => { log.previews.push(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => { log.cancels += 1; return true; } };
  };
  return { log, createGesture };
}

function mockMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: reduce && query === '(prefers-reduced-motion: reduce)', media: query,
    addEventListener: () => undefined, removeEventListener: () => undefined,
  }));
}

// jsdom has no PointerEvent, so clientX and pointerId would be dropped from fireEvent.pointer*.
class TestPointerEvent extends MouseEvent {
  pointerId: number;
  constructor(type: string, init: MouseEventInit & { pointerId?: number } = {}) { super(type, init); this.pointerId = init.pointerId ?? 0; }
}

beforeEach(() => {
  vi.stubGlobal('PointerEvent', TestPointerEvent);
  mockMotion(false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
  Element.prototype.hasPointerCapture = vi.fn(() => true);
  Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 32, top: 0, left: 0, right: 200, bottom: 32, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup(props: Partial<Parameters<typeof FillBar>[0]> = {}) {
  const spy = gestureSpy();
  render(<FillBar createGesture={spy.createGesture} defaultValue={50} label="Strength" max={100} min={0} step={1} value={40} {...props} />);
  return { ...spy, bar: screen.getByRole('slider', { name: 'Strength' }) };
}

describe('FillBar', () => {
  it('exposes a named slider with value, range and text', () => {
    const { bar } = setup({ suffix: '%' });
    expect(bar.getAttribute('aria-valuenow')).toBe('40');
    expect(bar.getAttribute('aria-valuemin')).toBe('0');
    expect(bar.getAttribute('aria-valuemax')).toBe('100');
    expect(bar.getAttribute('aria-valuetext')).toBe('40%');
    expect(screen.getByText('Strength')).toBeTruthy();
    expect(screen.getAllByRole('slider')).toHaveLength(1);
  });

  it('shows a custom format in the bar and the value text, and leaves the default output unchanged without one', () => {
    const { bar } = setup({ min: 0, max: 1, step: 0.01, value: 0.5, format: v => `${String(Math.round(v * 100))}%` });
    expect(bar.getAttribute('aria-valuetext')).toBe('50%');
    expect(bar.textContent).toContain('50%');
    cleanup();
    const plain = setup({ min: 0, max: 1, step: 0.01, value: 0.5, suffix: ' px' });
    expect(plain.bar.getAttribute('aria-valuetext')).toBe('0.5 px');
  });

  it('types a percent bar in the percent it shows: seeds 50, takes 25, 75% and +10, and stores the 0..1 value', () => {
    const { bar, log } = setup({ min: 0, max: 1, step: 0.01, value: 0.5, displayScale: 100, format: v => `${String(Math.round(v * 100))}%` });
    const type = (text: string) => {
      fireEvent.keyDown(bar, { key: 'Enter' });
      const input = screen.getByRole('textbox', { name: 'Strength value' }) as HTMLInputElement;
      const seeded = input.value;
      fireEvent.change(input, { target: { value: text } });
      fireEvent.keyDown(input, { key: 'Enter' });
      return seeded;
    };
    expect(type('25')).toBe('50');
    type('75%');
    type('+10');
    type('250');
    expect(log.previews).toEqual([0.25, 0.75, 0.6, 1]);
    expect(log.commits).toBe(4);
  });

  it('keeps typing on a bar without a display scale as it was: the raw value, a stray % discarded', () => {
    const { bar, log } = setup({ min: 0, max: 1, step: 0.01, value: 0.5, suffix: ' px' });
    fireEvent.keyDown(bar, { key: 'Enter' });
    const input = screen.getByRole('textbox', { name: 'Strength value' }) as HTMLInputElement;
    expect(input.value).toBe('0.5');
    fireEvent.change(input, { target: { value: '0.3' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.keyDown(bar, { key: 'Enter' });
    const again = screen.getByRole('textbox', { name: 'Strength value' });
    fireEvent.change(again, { target: { value: '20%' } });
    fireEvent.keyDown(again, { key: 'Enter' });
    expect(log.previews).toEqual([0.3]);
  });

  it('steps with the arrows, pages by ten, jumps with Home and End, and clamps', () => {
    const { bar, log } = setup({ value: 99 });
    fireEvent.keyDown(bar, { key: 'ArrowUp' });
    fireEvent.keyDown(bar, { key: 'PageDown' });
    fireEvent.keyDown(bar, { key: 'End' });
    fireEvent.keyDown(bar, { key: 'Home' });
    fireEvent.keyDown(bar, { key: 'ArrowRight', shiftKey: true });
    expect(log.previews).toEqual([100, 89, 100, 0, 100]);
    expect(log.commits).toBe(5);
  });

  it('does nothing at the limit instead of opening an empty gesture', () => {
    const { bar, log } = setup({ value: 100 });
    fireEvent.keyDown(bar, { key: 'ArrowUp' });
    expect(log.created).toBe(0);
  });

  it('resets to the default on double-click as one gesture', () => {
    const { log } = setup();
    fireEvent.doubleClick(screen.getByRole('slider', { name: 'Strength' }));
    expect(log.previews).toEqual([50]);
    expect(log.commits).toBe(1);
  });

  it('makes one gesture per drag and moves relative to the start value', () => {
    const { bar, log } = setup();
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 120 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 140 });
    expect(log.created).toBe(1);
    expect(log.previews).toEqual([50, 60]);
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 140 });
    expect(log.commits).toBe(1);
    expect(log.cancels).toBe(0);
    expect(screen.queryByRole('textbox')).toBeNull();
  });

  it('cancels the drag on Escape', () => {
    const { bar, log } = setup();
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 100 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 140 });
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(log.cancels).toBe(1);
    expect(log.commits).toBe(0);
  });

  it('Shift snaps to ten steps and Alt moves finer', () => {
    const { bar, log } = setup({ value: 0 });
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 0 });
    fireEvent.pointerMove(bar, { pointerId: 1, clientX: 26, shiftKey: true });
    fireEvent.pointerUp(bar, { pointerId: 1 });
    expect(log.previews).toEqual([10]);
    cleanup();
    const fine = setup({ value: 0 });
    fireEvent.pointerDown(fine.bar, { pointerId: 2, button: 0, clientX: 0 });
    fireEvent.pointerMove(fine.bar, { pointerId: 2, clientX: 100, altKey: true });
    expect(fine.log.previews).toEqual([5]);
  });

  it('a click without travel opens a typed entry that accepts math and commits once', () => {
    const { bar, log } = setup();
    fireEvent.pointerDown(bar, { pointerId: 1, button: 0, clientX: 50 });
    fireEvent.pointerUp(bar, { pointerId: 1, clientX: 50 });
    expect(log.created).toBe(0);
    const input = screen.getByRole('textbox', { name: 'Strength value' });
    fireEvent.change(input, { target: { value: '30+25' } });
    fireEvent.keyDown(input, { key: 'Enter' });
    fireEvent.blur(input);
    expect(log.previews).toEqual([55]);
    expect(log.commits).toBe(1);
  });

  it('Escape in the typed entry discards it', () => {
    const { bar, log } = setup();
    fireEvent.keyDown(bar, { key: 'Enter' });
    const input = screen.getByRole('textbox', { name: 'Strength value' });
    fireEvent.change(input, { target: { value: '90' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    fireEvent.blur(input);
    expect(log.created).toBe(0);
  });

  it('fills from the centre for a range that straddles zero', () => {
    setup({ min: -100, max: 100, value: -50 });
    const negative = document.querySelector<HTMLElement>('[data-fill="negative"]');
    const positive = document.querySelector<HTMLElement>('[data-fill="positive"]');
    expect(negative?.style.transform).toBe('scaleX(0.5)');
    expect(positive?.style.transform).toBe('scaleX(0)');
    expect(negative?.style.width).toBe('50%');
  });

  it('fills from the minimum for a plain range and ignores the wheel', () => {
    const { bar, log } = setup();
    expect(document.querySelector('[data-fill="negative"]')).toBeNull();
    expect(document.querySelector<HTMLElement>('[data-fill="positive"]')?.style.transform).toBe('scaleX(0.4)');
    fireEvent.wheel(bar, { deltaY: -100 });
    expect(log.created).toBe(0);
  });

  it('drops its transitions under reduced motion', () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    setup();
    expect(document.querySelector('[data-fill="positive"]')?.className).toContain('transition-[transform]');
    cleanup();
    mockMotion(true);
    const { bar } = setup();
    expect(document.querySelector('[data-fill-bar]')?.hasAttribute('data-reduced-motion')).toBe(true);
    expect(document.querySelector('[data-fill="positive"]')?.className).not.toContain('transition');
    fireEvent.keyDown(bar, { key: 'ArrowUp' });
    expect(animate).not.toHaveBeenCalled();
  });

  it('shimmers once on commit when motion is allowed', () => {
    const animate = vi.fn();
    Element.prototype.animate = animate as never;
    const { bar } = setup();
    fireEvent.keyDown(bar, { key: 'ArrowUp' });
    expect(animate).toHaveBeenCalledTimes(1);
  });

  it('keeps the text above the fills, marks the value with an edge line and a faint zero tick, and draws one ring', () => {
    const { bar } = setup({ min: -100, max: 100, value: -100, defaultValue: 0 });
    expect(screen.getByText('Strength').className).toContain('z-10');
    expect(screen.getByText('-100').className).toContain('z-10');
    expect(document.querySelector('[data-centre-tick]')).not.toBeNull();
    expect(document.querySelector('[data-marker]')).toBeNull();
    fireEvent.keyDown(bar, { key: 'ArrowUp' });
    expect(bar.className).toContain('focus-ring');
    expect(bar.className).not.toContain('focus-visible:outline-none');
    expect(bar.className).not.toContain('focus-visible:shadow-[0_0_0_');
    cleanup();
    setup({ value: 40 });
    expect(document.querySelector<HTMLElement>('[data-marker]')?.style.transform).toBe('translateX(40%)');
    expect(document.querySelector('[data-centre-tick]')).toBeNull();
  });

  it('is inert when disabled', () => {
    const { bar, log } = setup({ disabled: true });
    fireEvent.keyDown(bar, { key: 'ArrowUp' });
    fireEvent.doubleClick(bar);
    expect(log.created).toBe(0);
    expect(bar.getAttribute('aria-disabled')).toBe('true');
  });

  it('keeps the accent fill and marker by default, and paints a given tint on both (channel amounts)', () => {
    setup();
    const fill = document.querySelector<HTMLElement>('[data-fill="positive"]')!;
    expect(fill.style.background).toContain('var(--accent)');
    expect(document.querySelector('[data-fill-bar]')?.hasAttribute('data-tint')).toBe(false);
    expect(document.querySelector('[data-marker] > div')?.className).toContain('bg-accent');
    cleanup();
    setup({ tint: '#e5484d' });
    expect(document.querySelector<HTMLElement>('[data-fill="positive"]')!.style.background).toContain('#e5484d');
    expect(document.querySelector('[data-fill-bar]')?.getAttribute('data-tint')).toBe('#e5484d');
    expect((document.querySelector('[data-marker] > div') as HTMLElement).style.background).toContain('229, 72, 77');
  });

  it('paints the part below zero with its own tint', () => {
    setup({ min: -100, max: 100, value: -50, tint: '#e5484d', negativeTint: '#4d7bfa' });
    expect(document.querySelector<HTMLElement>('[data-fill="negative"]')!.style.background).toContain('#4d7bfa');
    expect(document.querySelector<HTMLElement>('[data-fill="positive"]')!.style.background).toContain('#e5484d');
  });
});
