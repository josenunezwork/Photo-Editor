// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import type { EffectGesture } from '@/ui/panels/properties/useEffectDraftGesture';
import { SizePairPad, type SizePair, type SizePairPadProps } from './SizePairPad';

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: vi.fn() },
    hasPointerCapture: { configurable: true, value: vi.fn(() => true) },
    releasePointerCapture: { configurable: true, value: vi.fn() },
  });
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 112, height: 112, right: 112, bottom: 112, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

function gestureSpy() {
  const log = { created: 0, previews: [] as SizePair[], commits: 0, cancels: 0 };
  const createGesture = (): EffectGesture<SizePair> => {
    log.created += 1;
    return { preview: v => { log.previews.push(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => { log.cancels += 1; return true; } };
  };
  return { log, createGesture };
}

function Harness(props: Partial<SizePairPadProps> & { initial?: SizePair; seen?: SizePair[] }) {
  const [value, setValue] = useState(props.initial ?? { x: 10, y: 10 });
  return <TooltipProvider><SizePairPad defaultValue={{ x: 10, y: 10 }} label="Blur size" max={100} min={0} step={1} xLabel="Width" yLabel="Height"
    {...props} value={value} onChange={next => { props.seen?.push(next); setValue(next); }} /></TooltipProvider>;
}

const reduce = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({
  matches: matches && query === '(prefers-reduced-motion: reduce)', media: query,
  addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(), dispatchEvent: vi.fn(),
}));

describe('SizePairPad', () => {
  it('names the group, both sliders and the lock, and reports value, range and text', () => {
    render(<Harness suffix="px" />);
    expect(screen.getByRole('group', { name: 'Blur size' })).toBeTruthy();
    const x = screen.getByRole('slider', { name: 'Blur size Width' });
    const y = screen.getByRole('slider', { name: 'Blur size Height' });
    expect(x.getAttribute('aria-valuenow')).toBe('10');
    expect(x.getAttribute('aria-valuemin')).toBe('0');
    expect(x.getAttribute('aria-valuemax')).toBe('100');
    expect(y.getAttribute('aria-valuetext')).toBe('10 px');
    const lock = screen.getByRole('button', { name: 'Keep proportions' });
    expect(lock.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(lock);
    expect(lock.getAttribute('aria-pressed')).toBe('true');
  });

  it('steps with arrows, pages by ten, jumps with Home/End and clamps', () => {
    render(<Harness initial={{ x: 5, y: 95 }} />);
    const x = screen.getByRole('slider', { name: 'Blur size Width' });
    const y = screen.getByRole('slider', { name: 'Blur size Height' });
    fireEvent.keyDown(x, { key: 'ArrowRight' }); fireEvent.keyUp(x, { key: 'ArrowRight' });
    expect(x.getAttribute('aria-valuenow')).toBe('6');
    fireEvent.keyDown(x, { key: 'PageDown' }); fireEvent.keyUp(x, { key: 'PageDown' });
    expect(x.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.keyDown(y, { key: 'PageUp' }); fireEvent.keyUp(y, { key: 'PageUp' });
    expect(y.getAttribute('aria-valuenow')).toBe('100');
    fireEvent.keyDown(y, { key: 'Home' }); fireEvent.keyUp(y, { key: 'Home' });
    expect(y.getAttribute('aria-valuenow')).toBe('0');
    fireEvent.keyDown(y, { key: 'End' }); fireEvent.keyUp(y, { key: 'End' });
    expect(y.getAttribute('aria-valuenow')).toBe('100');
  });

  it('keeps the ratio when the lock is on and a key steps one axis', () => {
    render(<Harness initial={{ x: 20, y: 10 }} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep proportions' }));
    const x = screen.getByRole('slider', { name: 'Blur size Width' });
    fireEvent.keyDown(x, { key: 'ArrowRight', shiftKey: true }); fireEvent.keyUp(x, { key: 'ArrowRight' });
    expect(x.getAttribute('aria-valuenow')).toBe('30');
    expect(screen.getByRole('slider', { name: 'Blur size Height' }).getAttribute('aria-valuenow')).toBe('15');
  });

  it('resets both axes to the default with one gesture on double-click', () => {
    const { log, createGesture } = gestureSpy();
    render(<Harness createGesture={createGesture} initial={{ x: 40, y: 60 }} />);
    fireEvent.doubleClick(screen.getByTestId('size-pair-pad'));
    expect(log.created).toBe(1);
    expect(log.previews).toEqual([{ x: 10, y: 10 }]);
    expect(log.commits).toBe(1);
  });

  it('opens no gesture for a click that never travels', () => {
    const { log, createGesture } = gestureSpy();
    render(<Harness createGesture={createGesture} />);
    const pad = screen.getByTestId('size-pair-pad');
    fireEvent.pointerDown(pad, { button: 0, clientX: 80, clientY: 30, pointerId: 1 });
    fireEvent.pointerUp(pad, { button: 0, clientX: 80, clientY: 30, pointerId: 1 });
    expect(log.created).toBe(0);
    expect(log.commits).toBe(0);
  });

  it('turns one drag into one gesture: many previews, one commit', () => {
    const { log, createGesture } = gestureSpy();
    const seen: SizePair[] = [];
    render(<Harness createGesture={createGesture} seen={seen} />);
    const pad = screen.getByTestId('size-pair-pad');
    // Handle for 10/10 sits at about (CENTER + 11.2, CENTER - 11.2) = (67.2, 44.8).
    fireEvent.pointerDown(pad, { button: 0, clientX: 67, clientY: 45, pointerId: 1 });
    fireEvent.pointerMove(pad, { buttons: 1, clientX: 80, clientY: 35, pointerId: 1 });
    fireEvent.pointerMove(pad, { buttons: 1, clientX: 95, clientY: 15, pointerId: 1 });
    fireEvent.pointerUp(pad, { button: 0, clientX: 95, clientY: 15, pointerId: 1 });
    expect(log.created).toBe(1);
    expect(log.previews.length).toBeGreaterThanOrEqual(2);
    expect(log.commits).toBe(1);
    expect(log.cancels).toBe(0);
    const last = seen[seen.length - 1]!;
    expect(last.x).toBeGreaterThan(10);
    expect(last.y).toBeGreaterThan(10);
    expect(screen.getByRole('slider', { name: 'Blur size Width' }).getAttribute('aria-valuenow')).toBe(String(last.x));
  });

  it('keeps the start ratio while dragging with the lock on, and Escape restores the start', () => {
    const { log, createGesture } = gestureSpy();
    const seen: SizePair[] = [];
    render(<Harness createGesture={createGesture} initial={{ x: 20, y: 10 }} seen={seen} />);
    fireEvent.click(screen.getByRole('button', { name: 'Keep proportions' }));
    const pad = screen.getByTestId('size-pair-pad');
    fireEvent.pointerDown(pad, { button: 0, clientX: 80, clientY: 40, pointerId: 1 });
    fireEvent.pointerMove(pad, { buttons: 1, clientX: 95, clientY: 20, pointerId: 1 });
    const drag = seen[seen.length - 1]!;
    expect(Math.abs(drag.x / drag.y - 2)).toBeLessThan(0.15);
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Blur size Width' }), { key: 'Escape' });
    expect(log.cancels).toBe(1);
    expect(log.commits).toBe(0);
    expect(seen[seen.length - 1]).toEqual({ x: 20, y: 10 });
  });

  it('commits a held key once, on key up', () => {
    const { log, createGesture } = gestureSpy();
    render(<Harness createGesture={createGesture} />);
    const x = screen.getByRole('slider', { name: 'Blur size Width' });
    fireEvent.keyDown(x, { key: 'ArrowRight' }); fireEvent.keyDown(x, { key: 'ArrowRight', repeat: true }); fireEvent.keyDown(x, { key: 'ArrowRight', repeat: true });
    expect(log.commits).toBe(0);
    fireEvent.keyUp(x, { key: 'ArrowRight' });
    expect(log.created).toBe(1);
    expect(log.commits).toBe(1);
  });

  it('never takes the mouse wheel', () => {
    render(<Harness />);
    const notPrevented = fireEvent.wheel(screen.getByTestId('size-pair-pad'), { deltaY: -100 });
    expect(notPrevented).toBe(true);
    expect(screen.getByRole('slider', { name: 'Blur size Width' }).getAttribute('aria-valuenow')).toBe('10');
  });

  it('eases to new values normally and stands still under reduced motion', () => {
    reduce(false);
    const eased = render(<Harness />);
    expect(eased.container.querySelector('[data-motion]')?.getAttribute('data-motion')).toBe('eased');
    expect(eased.container.querySelector('ellipse')?.getAttribute('class') ?? '').not.toContain('transition-none');
    cleanup();
    reduce(true);
    const still = render(<Harness />);
    expect(still.container.querySelector('[data-motion]')?.getAttribute('data-motion')).toBe('still');
    expect(still.container.querySelector('ellipse')?.getAttribute('class')).toContain('transition-none');
    expect(screen.getByRole('slider', { name: 'Blur size Width' }).style.transition).toBe('none');
  });

  it('draws a wide-range default as a visible ellipse and lets the maximum reach the pad edge', () => {
    const offset = () => {
      const match = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(screen.getByTestId('size-pair-handle').getAttribute('style') ?? '');
      return { x: Number(match?.[1]) - 56, y: 56 - Number(match?.[2]) };
    };
    const { unmount } = render(<Harness defaultValue={{ x: 1.5, y: 1.5 }} initial={{ x: 1.5, y: 1.5 }} max={250} />);
    const rest = offset();
    expect(Math.hypot(rest.x, rest.y)).toBeGreaterThan(12);
    expect(rest.x).toBeGreaterThanOrEqual(12);
    expect(rest.x).toBeLessThanOrEqual(19.2);
    unmount();
    render(<Harness defaultValue={{ x: 1.5, y: 1.5 }} initial={{ x: 250, y: 250 }} max={250} />);
    expect(offset()).toEqual({ x: 48, y: 48 });
  });

  it('keeps keyboard and typed values exact on the perceptual scale', () => {
    render(<Harness defaultValue={{ x: 1.5, y: 1.5 }} initial={{ x: 1.5, y: 1.5 }} max={250} step={0.5} />);
    const x = screen.getByRole('slider', { name: 'Blur size Width' });
    fireEvent.keyDown(x, { key: 'ArrowRight' }); fireEvent.keyUp(x, { key: 'ArrowRight' });
    expect(x.getAttribute('aria-valuenow')).toBe('2');
  });

  it('keeps the top of a wide range steerable: a 4px drag moves 60 of 0..250 by under 15% of the range', () => {
    const seen: SizePair[] = [];
    render(<Harness defaultValue={{ x: 1.5, y: 1.5 }} initial={{ x: 60, y: 60 }} max={250} seen={seen} />);
    const handle = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(screen.getByTestId('size-pair-handle').getAttribute('style') ?? '');
    const hx = Number(handle?.[1]); const hy = Number(handle?.[2]);
    const reach = ((hx - 56) - 9) / 39;
    expect(reach).toBeGreaterThan(0.58);
    expect(reach).toBeLessThan(0.68);
    const pad = screen.getByTestId('size-pair-pad');
    fireEvent.pointerDown(pad, { button: 0, clientX: hx, clientY: hy, pointerId: 1 });
    fireEvent.pointerMove(pad, { buttons: 1, clientX: hx + 4, clientY: hy, pointerId: 1 });
    fireEvent.pointerUp(pad, { button: 0, clientX: hx + 4, clientY: hy, pointerId: 1 });
    expect(seen.length).toBeGreaterThan(0);
    const moved = seen[seen.length - 1]!.x - 60;
    expect(moved).toBeGreaterThan(0);
    expect(moved).toBeLessThan(250 * 0.15);
  });
});
