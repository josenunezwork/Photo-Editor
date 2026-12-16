// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';
import { AngleDial, dialValueFromAngle, isFullCircle } from './AngleDial';

interface Log { previews: number[]; commits: number; cancels: number; opened: number }

function harness(initial: number, range: { min: number; max: number } = { min: 0, max: 360 }, extra: { refuse?: boolean; defaultValue?: number } = {}) {
  const log: Log = { previews: [], commits: 0, cancels: 0, opened: 0 };
  const typed: number[] = [];
  let current = initial;
  const createGesture: EffectGestureFactory<number> = () => {
    if (extra.refuse) return null;
    log.opened += 1;
    return { preview: v => { log.previews.push(v); current = v; setter?.(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => { log.cancels += 1; return true; } };
  };
  let setter: ((v: number) => void) | null = null;
  function Host() {
    const [value, setValue] = useState(initial);
    setter = setValue;
    return <TooltipProvider><AngleDial createGesture={createGesture} defaultValue={extra.defaultValue ?? 0} label="Angle" max={range.max} min={range.min} step={1}
      value={value} onSet={v => { typed.push(v); setValue(v); }} /></TooltipProvider>;
  }
  return { Host, log, typed, current: () => current };
}

const dial = () => screen.getByRole('slider', { name: 'Angle' });
const rect = { left: 0, top: 0, width: 96, height: 96, right: 96, bottom: 96, x: 0, y: 0, toJSON: () => ({}) };

function pointerAt(angleDegrees: number) {
  const radians = (angleDegrees * Math.PI) / 180;
  return { clientX: 48 + 30 * Math.cos(radians), clientY: 48 - 30 * Math.sin(radians), pointerId: 1, button: 0 };
}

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
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function mount(h: ReturnType<typeof harness>) {
  render(<h.Host />);
  vi.spyOn(dial(), 'getBoundingClientRect').mockReturnValue(rect as DOMRect);
}

describe('AngleDial value math', () => {
  it('wraps a full circle and clamps a partial one', () => {
    expect(isFullCircle(0, 360)).toBe(true);
    expect(isFullCircle(-180, 180)).toBe(true);
    expect(isFullCircle(0, 180)).toBe(false);
    expect(dialValueFromAngle(270, -180, 180, 1)).toBe(-90);
    expect(dialValueFromAngle(270, 0, 360, 1)).toBe(270);
    expect(dialValueFromAngle(225, 0, 180, 1)).toBe(180);
    expect(dialValueFromAngle(300, 0, 180, 1)).toBe(0);
    expect(dialValueFromAngle(100.4, 0, 180, 1, { shift: true })).toBe(105);
    expect(dialValueFromAngle(100.44, 0, 360, 1, { alt: true })).toBe(100.4);
  });
});

describe('AngleDial', () => {
  it('has accessible names and value attributes', () => {
    mount(harness(90));
    expect(dial().getAttribute('aria-valuenow')).toBe('90');
    expect(dial().getAttribute('aria-valuemin')).toBe('0');
    expect(dial().getAttribute('aria-valuemax')).toBe('360');
    expect(dial().getAttribute('aria-valuetext')).toBe('90 degrees');
    expect(screen.getByLabelText('Angle value')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Angle/ })).toBeTruthy();
    expect(screen.getByText('°')).toBeTruthy();
    expect(document.querySelector('[data-tick="zero"]')).toBeTruthy();
    expect(document.querySelectorAll('[data-tick]').length).toBe(8);
  });

  it('draws only the allowed ticks on a partial range', () => {
    mount(harness(90, { min: 0, max: 180 }));
    expect(document.querySelectorAll('[data-tick]').length).toBe(5);
  });

  it('steps with the keyboard, clamps and wraps', () => {
    const h = harness(359, { min: 0, max: 360 });
    mount(h);
    fireEvent.keyDown(dial(), { key: 'ArrowRight' }); fireEvent.keyUp(dial(), { key: 'ArrowRight' });
    expect(dial().getAttribute('aria-valuenow')).toBe('360');
    fireEvent.keyDown(dial(), { key: 'ArrowUp' }); fireEvent.keyUp(dial(), { key: 'ArrowUp' });
    expect(dial().getAttribute('aria-valuenow')).toBe('1');
    fireEvent.keyDown(dial(), { key: 'PageUp' }); fireEvent.keyUp(dial(), { key: 'PageUp' });
    expect(dial().getAttribute('aria-valuenow')).toBe('11');
    fireEvent.keyDown(dial(), { key: 'End' }); fireEvent.keyUp(dial(), { key: 'End' });
    expect(dial().getAttribute('aria-valuenow')).toBe('360');
    fireEvent.keyDown(dial(), { key: 'Home' }); fireEvent.keyUp(dial(), { key: 'Home' });
    expect(dial().getAttribute('aria-valuenow')).toBe('0');
    expect(h.log.commits).toBe(5);
  });

  it('clamps on a partial range', () => {
    const h = harness(179, { min: 0, max: 180 });
    mount(h);
    fireEvent.keyDown(dial(), { key: 'PageUp' }); fireEvent.keyUp(dial(), { key: 'PageUp' });
    expect(dial().getAttribute('aria-valuenow')).toBe('180');
    fireEvent.keyDown(dial(), { key: 'ArrowUp' }); fireEvent.keyUp(dial(), { key: 'ArrowUp' });
    expect(h.log.opened).toBe(1);
  });

  it('commits a held key once', () => {
    const h = harness(10);
    mount(h);
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(dial(), { key: 'ArrowRight', repeat: i > 0 });
    expect(h.log.commits).toBe(0);
    fireEvent.keyUp(dial(), { key: 'ArrowRight' });
    expect(h.log.previews).toEqual([11, 12, 13]);
    expect(h.log.opened).toBe(1);
    expect(h.log.commits).toBe(1);
  });

  it('resets to the default on double-click', () => {
    const h = harness(120, { min: 0, max: 360 }, { defaultValue: 45 });
    mount(h);
    fireEvent.doubleClick(dial());
    expect(h.log.previews).toEqual([45]);
    expect(h.log.commits).toBe(1);
    expect(dial().getAttribute('aria-valuenow')).toBe('45');
  });

  it('turns one drag into one gesture and points at the cursor', () => {
    const h = harness(0);
    mount(h);
    fireEvent.pointerDown(dial(), pointerAt(10));
    fireEvent.pointerMove(dial(), pointerAt(40));
    fireEvent.pointerMove(dial(), pointerAt(90));
    fireEvent.pointerUp(dial(), pointerAt(90));
    expect(h.log.opened).toBe(1);
    expect(h.log.commits).toBe(1);
    expect(h.log.cancels).toBe(0);
    expect(h.log.previews).toEqual([10, 40, 90]);
  });

  it('snaps to 15 degrees with Shift and wraps across the seam', () => {
    const h = harness(0, { min: -180, max: 180 });
    mount(h);
    fireEvent.pointerDown(dial(), { ...pointerAt(100), shiftKey: true });
    fireEvent.pointerMove(dial(), { ...pointerAt(-170), shiftKey: true });
    fireEvent.pointerUp(dial(), pointerAt(-170));
    expect(h.log.previews).toEqual([105, -165]);
    const needle = document.querySelector('[data-needle]') as HTMLElement;
    expect(needle.style.transform).toBe('rotate(-195deg)');
  });

  it('stays inside a partial range while dragging', () => {
    const h = harness(0, { min: 0, max: 180 });
    mount(h);
    fireEvent.pointerDown(dial(), pointerAt(90));
    fireEvent.pointerMove(dial(), pointerAt(250));
    fireEvent.pointerUp(dial(), pointerAt(250));
    expect(h.log.previews).toEqual([90, 180]);
  });

  it('cancels with Escape and on unmount', () => {
    const h = harness(0);
    mount(h);
    fireEvent.pointerDown(dial(), pointerAt(30));
    fireEvent.keyDown(dial(), { key: 'Escape' });
    expect(h.log.cancels).toBe(1);
    expect(h.log.commits).toBe(0);
    fireEvent.pointerDown(dial(), pointerAt(60));
    cleanup();
    expect(h.log.cancels).toBe(2);
  });

  it('stays inert when the gesture is refused', () => {
    const h = harness(0, { min: 0, max: 360 }, { refuse: true });
    mount(h);
    fireEvent.pointerDown(dial(), pointerAt(30));
    fireEvent.pointerUp(dial(), pointerAt(30));
    expect(h.log.previews).toEqual([]);
  });

  it('leaves the mouse wheel alone', () => {
    const h = harness(50);
    mount(h);
    fireEvent.wheel(dial(), { deltaY: -100 });
    expect(h.log.opened).toBe(0);
    expect(dial().getAttribute('aria-valuenow')).toBe('50');
  });

  it('accepts a typed value with arithmetic', () => {
    const h = harness(50);
    mount(h);
    const field = screen.getByLabelText('Angle value') as HTMLInputElement;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '30+60' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    expect(h.typed).toEqual([90]);
  });

  it('eases the needle normally and not under reduced motion', () => {
    mount(harness(50));
    expect(dial().getAttribute('data-motion')).toBe('eased');
    expect((document.querySelector('[data-needle]') as HTMLElement).className).toContain('transition-transform');
    cleanup();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
    mount(harness(50));
    expect(dial().getAttribute('data-motion')).toBe('still');
    expect((document.querySelector('[data-needle]') as HTMLElement).className).not.toContain('transition');
    expect(dial().className).not.toContain('transition');
  });

  it('shows the drag halo only while dragging', () => {
    const h = harness(0);
    mount(h);
    fireEvent.pointerDown(dial(), pointerAt(45));
    expect(dial().hasAttribute('data-dragging')).toBe(true);
    expect(document.querySelector('[data-trail]')?.getAttribute('opacity')).toBe('0.16');
    act(() => { fireEvent.pointerUp(dial(), pointerAt(45)); });
    expect(dial().hasAttribute('data-dragging')).toBe(false);
  });
});
