// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { EffectGestureFactory } from '@/ui/panels/properties/useEffectDraftGesture';
import { SeedControl, type SeedControlProps } from './SeedControl';

function setup(props: Partial<SeedControlProps> = {}, initial = 100) {
  const log = { created: 0, previews: [] as number[], commits: 0, cancels: 0 };
  let current = initial;
  const createGesture: EffectGestureFactory<number> = () => {
    log.created++;
    return {
      preview: next => { current = next; log.previews.push(next); view.rerender(ui()); return true; },
      commit: () => { log.commits++; return true; },
      cancel: () => { log.cancels++; return true; },
    };
  };
  const ui = () => <SeedControl label="Seed" value={current} min={0} max={1000} step={1} defaultValue={7} createGesture={createGesture} {...props} />;
  const view = render(ui());
  return { log, slider: () => screen.getByRole('slider', { name: 'Seed' }), value: () => current, view, ui };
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
  Element.prototype.getBoundingClientRect = () => ({ width: 200, height: 12, top: 0, left: 0, right: 200, bottom: 12, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('SeedControl', () => {
  it('renders named controls with slider values', () => {
    const { slider } = setup();
    expect(screen.getByRole('group', { name: 'Seed' })).toBeTruthy();
    expect(slider().getAttribute('aria-valuenow')).toBe('100');
    expect(slider().getAttribute('aria-valuemin')).toBe('0');
    expect(slider().getAttribute('aria-valuemax')).toBe('1000');
    expect(slider().getAttribute('aria-valuetext')).toBe('100');
    expect(screen.getByRole('button', { name: 'Roll a new seed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lock seed' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.getByLabelText('Seed value')).toBeTruthy();
  });

  it('steps with arrows, PageUp/PageDown and Home/End, clamped, one gesture each', () => {
    const { slider, log, value } = setup();
    fireEvent.keyDown(slider(), { key: 'ArrowRight' }); expect(value()).toBe(101);
    fireEvent.keyDown(slider(), { key: 'ArrowLeft', shiftKey: true }); expect(value()).toBe(91);
    fireEvent.keyDown(slider(), { key: 'PageUp' }); expect(value()).toBe(101);
    fireEvent.keyDown(slider(), { key: 'PageDown' }); expect(value()).toBe(91);
    fireEvent.keyDown(slider(), { key: 'End' }); expect(value()).toBe(1000);
    fireEvent.keyDown(slider(), { key: 'ArrowUp' }); expect(value()).toBe(1000);
    fireEvent.keyDown(slider(), { key: 'Home' }); expect(value()).toBe(0);
    fireEvent.keyDown(slider(), { key: 'ArrowDown' }); expect(value()).toBe(0);
    expect(log.created).toBe(log.commits);
    expect(log.created).toBe(6);
  });

  it('resets to the default on double-click as one gesture, and spends none at the default', () => {
    const { slider, log, value } = setup();
    fireEvent.doubleClick(slider());
    expect(value()).toBe(7);
    expect([log.created, log.commits]).toEqual([1, 1]);
    fireEvent.doubleClick(slider());
    expect(log.created).toBe(1);
  });

  it('a roll is one gesture and lands on the step grid inside the range', () => {
    const { log, value } = setup({ rollSeed: () => 4321.4 });
    fireEvent.click(screen.getByRole('button', { name: 'Roll a new seed' }));
    expect(value()).toBe(1000);
    expect([log.created, log.previews.length, log.commits]).toEqual([1, 1, 1]);
  });

  it('a random roll changes the value', () => {
    const { value } = setup();
    for (let i = 0; i < 5; i++) { const before = value(); fireEvent.click(screen.getByRole('button', { name: 'Roll a new seed' })); expect(value()).not.toBe(before); }
  });

  it('lock stops rolling, reports the toggle, and leaves keyboard edits working', () => {
    const onLockedChange = vi.fn();
    const { log, slider, value } = setup({ locked: true, onLockedChange });
    const dice = screen.getByRole('button', { name: 'Roll a new seed' }) as HTMLButtonElement;
    expect(dice.disabled).toBe(true);
    fireEvent.click(dice);
    expect(log.created).toBe(0);
    const lock = screen.getByRole('button', { name: 'Lock seed' });
    expect(lock.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(lock);
    expect(onLockedChange).toHaveBeenCalledWith(false);
    fireEvent.keyDown(slider(), { key: 'ArrowRight' });
    expect(value()).toBe(101);
  });

  it('one pointer drag is one gesture: preview per move, one commit', () => {
    const { slider, log, value } = setup();
    fireEvent.pointerDown(slider(), { button: 0, clientX: 100, pointerId: 1 });
    expect(log.created).toBe(0);
    for (let i = 1; i <= 5; i++) fireEvent.pointerMove(slider(), { clientX: 100 + i * 10, pointerId: 1 });
    expect(slider().hasAttribute('data-dragging')).toBe(true);
    fireEvent.pointerUp(slider(), { button: 0, clientX: 150, pointerId: 1 });
    expect([log.created, log.commits, log.cancels]).toEqual([1, 1, 0]);
    expect(log.previews.length).toBe(5);
    expect(value()).toBe(350);
    expect(slider().hasAttribute('data-dragging')).toBe(false);
  });

  it('Alt drags finer and Escape cancels the drag without a commit', () => {
    const { slider, log, value } = setup();
    fireEvent.pointerDown(slider(), { button: 0, clientX: 0, pointerId: 1 });
    fireEvent.pointerMove(slider(), { clientX: 20, pointerId: 1, altKey: true });
    expect(value()).toBe(110);
    fireEvent.keyDown(slider(), { key: 'Escape' });
    fireEvent.pointerUp(slider(), { button: 0, clientX: 20, pointerId: 1 });
    expect([log.commits, log.cancels]).toEqual([0, 1]);
  });

  it('a press that never travels opens no gesture, and the wheel never changes the value', () => {
    const { slider, log, value } = setup();
    fireEvent.pointerDown(slider(), { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.pointerUp(slider(), { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.wheel(slider(), { deltaY: -100 });
    expect(log.created).toBe(0);
    expect(value()).toBe(100);
  });

  it('a typed figure commits once through the gesture', () => {
    const { log, value } = setup();
    const field = screen.getByLabelText('Seed value') as HTMLInputElement;
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: '555' } });
    fireEvent.keyDown(field, { key: 'Enter' });
    fireEvent.blur(field);
    expect(value()).toBe(555);
    expect([log.created, log.commits]).toEqual([1, 1]);
  });

  describe('motion', () => {
    const media = (matches: boolean) => vi.stubGlobal('matchMedia', (query: string) => ({ matches, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn() }));

    it('tumbles the dice on a roll', () => {
      media(false);
      setup({ rollSeed: () => 500 });
      expect(screen.getByRole('group').getAttribute('data-motion')).toBe('on');
      const dice = screen.getByTestId('seed-dice');
      expect(dice.style.transform).toBe('rotate(0deg)');
      fireEvent.click(screen.getByRole('button', { name: 'Roll a new seed' }));
      expect(dice.style.transform).toBe('rotate(180deg)');
    });

    it('skips the tumble under reduced motion but still rolls', () => {
      media(true);
      const { value } = setup({ rollSeed: () => 500 });
      expect(screen.getByRole('group').getAttribute('data-motion')).toBe('off');
      fireEvent.click(screen.getByRole('button', { name: 'Roll a new seed' }));
      expect(value()).toBe(500);
      expect(screen.getByTestId('seed-dice').style.transform).toBe('rotate(0deg)');
      expect(screen.getByTestId('seed-dice').className).toContain('motion-reduce:transition-none');
    });

    it('moves the needle and trail by transform only', () => {
      media(false);
      setup({}, 500);
      expect(screen.getByTestId('seed-trail').style.transform).toBe('scaleX(0.5)');
      expect(screen.getByTestId('seed-needle').style.transform).toBe('translateX(-50%)');
    });
  });
});
