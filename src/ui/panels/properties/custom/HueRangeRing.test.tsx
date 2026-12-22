// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';
import { HueRangeRing, type HueRangeRingProps } from './HueRangeRing';

const ZERO = [0, 0, 0, 0, 0, 0, 0];

function harness(initial = ZERO, over: Partial<HueRangeRingProps> = {}) {
  const log = { created: 0, previews: [] as number[][], commits: 0, cancels: 0 };
  const createGesture: EffectGestureFactory<number[]> = () => {
    log.created += 1;
    return { preview: v => { log.previews.push(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => { log.cancels += 1; return true; } };
  };
  const ui = <TooltipProvider><HueRangeRing label="Hue shift" value={initial} min={-1} max={1} step={1} defaultValue={ZERO} createGesture={createGesture} {...over} /></TooltipProvider>;
  const view = render(ui);
  return { log, view, ui };
}

const node = (name: string) => screen.getByRole('slider', { name: 'Hue shift ' + name });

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
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 200, height: 200, right: 200, bottom: 200, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

// Pointer positions around the centre (100, 100): clockwise degrees from the top.
const at = (deg: number) => ({ clientX: 100 + 70 * Math.sin(deg * Math.PI / 180), clientY: 100 - 70 * Math.cos(deg * Math.PI / 180) });

describe('HueRangeRing', () => {
  it('names one slider per range with degree values', () => {
    harness([0, 0.25, 0, 0, 0, 0, 0]);
    expect(screen.getAllByRole('slider', { name: /^Hue shift / }).length).toBe(7);
    const reds = node('Reds');
    expect(reds.getAttribute('aria-valuenow')).toBe('45');
    expect(reds.getAttribute('aria-valuemin')).toBe('-180');
    expect(reds.getAttribute('aria-valuemax')).toBe('180');
    expect(reds.getAttribute('aria-valuetext')).toBe('45°');
    expect(screen.getByRole('slider', { name: 'Hue shift All colors' })).toBeTruthy();
  });

  it('steps with arrows, pages by ten, and clamps at the ends', () => {
    const { log } = harness();
    fireEvent.keyDown(node('Reds'), { key: 'ArrowRight' });
    expect(log.previews.at(-1)![1]).toBeCloseTo(1 / 180, 6);
    fireEvent.keyDown(node('Reds'), { key: 'PageUp' });
    expect(log.previews.at(-1)![1]).toBeCloseTo(10 / 180, 6);
    fireEvent.keyDown(node('Reds'), { key: 'End' });
    expect(log.previews.at(-1)![1]).toBe(1);
    fireEvent.keyDown(node('Reds'), { key: 'Home' });
    expect(log.previews.at(-1)![1]).toBe(-1);
    expect(log.commits).toBe(4);
  });

  it('turns by the pointer’s travel when a node is held off-centre', () => {
    const { log } = harness();
    fireEvent.pointerDown(node('Reds'), { button: 0, pointerId: 1, ...at(6) });
    fireEvent.pointerMove(node('Reds'), { pointerId: 1, ...at(6) });
    expect(log.previews).toHaveLength(0);
    fireEvent.pointerMove(node('Reds'), { pointerId: 1, ...at(16) });
    expect(log.previews.at(-1)![1]).toBeCloseTo(10 / 180, 6);
    fireEvent.pointerUp(node('Reds'), { pointerId: 1, ...at(16) });
  });

  it('does not spend a gesture when already at the limit', () => {
    const { log } = harness([0, 1, 0, 0, 0, 0, 0]);
    fireEvent.keyDown(node('Reds'), { key: 'ArrowUp' });
    expect(log.created).toBe(0);
  });

  it('resets to the default on double-click as one gesture', () => {
    const { log } = harness([0, 0.5, 0, 0, 0, 0, 0]);
    fireEvent.doubleClick(node('Reds'));
    expect(log.created).toBe(1);
    expect(log.previews[0]![1]).toBe(0);
    expect(log.commits).toBe(1);
  });

  it('one drag is one gesture: down, many moves, up', () => {
    const { log } = harness();
    const reds = node('Reds');
    fireEvent.pointerDown(reds, { button: 0, pointerId: 1, ...at(0) });
    fireEvent.pointerMove(reds, { pointerId: 1, ...at(20) });
    fireEvent.pointerMove(reds, { pointerId: 1, ...at(40) });
    fireEvent.pointerMove(reds, { pointerId: 1, ...at(60) });
    fireEvent.pointerUp(reds, { pointerId: 1 });
    expect(log.created).toBe(1);
    expect(log.previews.length).toBe(3);
    expect(log.previews.at(-1)![1] * 180).toBeCloseTo(60, 0);
    expect(log.commits).toBe(1);
    expect(log.cancels).toBe(0);
  });

  it('takes a node off-centre without a jump and ignores a one-pixel shake', () => {
    const { log } = harness();
    const reds = node('Reds');
    const start = at(8);
    fireEvent.pointerDown(reds, { button: 0, pointerId: 1, ...start });
    fireEvent.pointerMove(reds, { pointerId: 1, clientX: start.clientX + 1, clientY: start.clientY });
    expect(log.created).toBe(0);
    fireEvent.pointerMove(reds, { pointerId: 1, ...at(18) });
    expect(log.previews.at(-1)![1]! * 180).toBeCloseTo(10, 5);
    fireEvent.pointerUp(reds, { pointerId: 1 });
    expect(log.commits).toBe(1);
  });

  it('a press without movement opens no gesture', () => {
    const { log } = harness();
    const reds = node('Reds');
    fireEvent.pointerDown(reds, { button: 0, pointerId: 1, ...at(0) });
    fireEvent.pointerUp(reds, { pointerId: 1 });
    expect(log.created).toBe(0);
  });

  it('keeps the stored range and does not jump across the seam', () => {
    const { log } = harness();
    const yellows = node('Yellows');
    fireEvent.pointerDown(yellows, { button: 0, pointerId: 1, ...at(60) });
    fireEvent.pointerMove(yellows, { pointerId: 1, ...at(150) });
    fireEvent.pointerMove(yellows, { pointerId: 1, ...at(235) });
    fireEvent.pointerMove(yellows, { pointerId: 1, ...at(245) });
    fireEvent.pointerUp(yellows, { pointerId: 1 });
    const shifts = log.previews.map(v => v[2]!);
    expect(shifts.every(v => v >= -1 && v <= 1)).toBe(true);
    expect(shifts.at(-1)).toBeGreaterThan(0.9);
  });

  it('Escape cancels the drag', () => {
    const { log } = harness();
    const reds = node('Reds');
    fireEvent.pointerDown(reds, { button: 0, pointerId: 1, ...at(0) });
    fireEvent.pointerMove(reds, { pointerId: 1, ...at(30) });
    fireEvent.keyDown(reds, { key: 'Escape' });
    expect(log.cancels).toBe(1);
    expect(log.commits).toBe(0);
  });

  it('ignores the mouse wheel', () => {
    const { log } = harness();
    fireEvent.wheel(node('Reds'), { deltaY: -100 });
    expect(log.created).toBe(0);
  });

  it('shows the selected range name and value in the centre', () => {
    harness([0, 0, 0.5, 0, 0, 0, 0]);
    fireEvent.focus(node('Yellows'));
    expect(document.querySelector('[data-hue-name]')!.textContent).toBe('Yellows');
    expect((screen.getByLabelText('Hue shift Yellows value') as HTMLInputElement).value).toBe('90');
  });

  it('the centre names the node being dragged or focused', () => {
    harness([0, 0, 0, 0, 0, 0, 0.5]);
    const name = () => document.querySelector('[data-hue-name]')!.textContent;
    const blues = node('Blues');
    fireEvent.pointerDown(blues, { button: 0, pointerId: 1, ...at(240) });
    expect(name()).toBe('Blues');
    fireEvent.pointerMove(blues, { pointerId: 1, ...at(260) });
    expect(name()).toBe('Blues');
    fireEvent.pointerUp(blues, { pointerId: 1 });
    fireEvent.focus(node('Magentas'));
    expect(name()).toBe('Magentas');
    expect((screen.getByLabelText('Hue shift Magentas value') as HTMLInputElement).value).toBe('90');
  });

  it('writes a shifted value with a true minus and no gap', () => {
    harness([0, -0.25, 0, 0, 0, 0, 0]);
    expect(node('Reds').getAttribute('aria-valuetext')).toBe('−45°');
  });

  it('draws an arc only for shifted ranges', () => {
    harness([0, 0, 0.5, 0, 0, 0, 0]);
    expect(document.querySelectorAll('[data-hue-arc]').length).toBe(1);
  });

  it('eases motion normally and goes still under reduced motion', () => {
    const { view } = harness();
    expect(view.container.querySelector('[data-motion]')!.getAttribute('data-motion')).toBe('eased');
    expect(node('Reds').className).toContain('ease-pro');
    cleanup();
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    const still = harness();
    expect(still.view.container.querySelector('[data-motion]')!.getAttribute('data-motion')).toBe('still');
    expect(node('Reds').className).not.toContain('ease-pro');
  });

  it('reports a picked node and follows a controlled selection', () => {
    const picks: number[] = [];
    const { view, ui } = harness(ZERO, { selected: 0, onSelect: index => picks.push(index) });
    fireEvent.focus(node('Greens'));
    expect(picks).toEqual([3]);
    // Controlled: the ring does not move its own highlight until the parent says so.
    expect(node('Greens').getAttribute('data-selected')).toBeNull();
    expect(node('All colors').getAttribute('data-selected')).toBe('true');
    view.rerender(<TooltipProvider><HueRangeRing {...(ui.props.children.props as HueRangeRingProps)} selected={5} /></TooltipProvider>);
    expect(node('Blues').getAttribute('data-selected')).toBe('true');
    expect(node('All colors').getAttribute('data-selected')).toBeNull();
    expect(screen.getByRole('spinbutton', { name: 'Hue shift Blues value' })).toBeTruthy();
  });
});
