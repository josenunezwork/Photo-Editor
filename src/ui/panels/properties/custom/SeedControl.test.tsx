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
  return { log, field: () => screen.getByRole('spinbutton', { name: 'Seed value' }), label: () => screen.getByRole('button', { name: 'Reset Seed' }), value: () => current, view, ui };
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
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('SeedControl', () => {
  it('renders a named group, a typeable field, dice and lock, and no track', () => {
    const { field } = setup();
    expect(screen.getByRole('group', { name: 'Seed' })).toBeTruthy();
    expect((field() as HTMLInputElement).value).toBe('100');
    expect(screen.getByRole('button', { name: 'Roll a new seed' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Lock seed' }).getAttribute('aria-pressed')).toBe('false');
    expect(screen.queryByRole('slider')).toBeNull();
    expect(screen.queryByTestId('seed-trail')).toBeNull();
  });

  it('PageUp/PageDown step by ten, clamped, one gesture each', () => {
    const { field, log, value } = setup({}, 995);
    fireEvent.keyDown(field(), { key: 'PageUp' }); expect(value()).toBe(1000);
    fireEvent.keyDown(field(), { key: 'PageUp' }); expect(value()).toBe(1000);
    fireEvent.keyDown(field(), { key: 'PageDown' }); expect(value()).toBe(990);
    expect([log.created, log.commits]).toEqual([2, 2]);
  });

  it('resets to the default on label double-click as one gesture, and spends none at the default', () => {
    const { label, log, value } = setup();
    fireEvent.doubleClick(label());
    expect(value()).toBe(7);
    expect([log.created, log.commits]).toEqual([1, 1]);
    fireEvent.doubleClick(label());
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

  it('lock stops rolling with a "Seed locked" tooltip, reports the toggle and tints the field', () => {
    const onLockedChange = vi.fn();
    const { log, field } = setup({ locked: true, onLockedChange });
    const dice = screen.getByRole('button', { name: 'Roll a new seed' });
    expect(dice.getAttribute('aria-disabled')).toBe('true');
    fireEvent.focus(dice);
    expect(screen.getByRole('tooltip').textContent).toBe('Seed locked');
    fireEvent.blur(dice);
    fireEvent.click(dice);
    expect(log.created).toBe(0);
    expect(field().closest('span.min-w-0')!.className).toContain('bg-accent-surface');
    const lock = screen.getByRole('button', { name: 'Lock seed' });
    expect(lock.getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(lock);
    expect(onLockedChange).toHaveBeenCalledWith(false);
  });

  it('dragging the label scrubs as one gesture: preview per move, one commit', () => {
    const { label, log, value } = setup();
    fireEvent.pointerDown(label(), { button: 0, clientX: 100, pointerId: 1 });
    expect(log.created).toBe(0);
    for (let i = 1; i <= 5; i++) fireEvent.pointerMove(label(), { clientX: 100 + i * 8, pointerId: 1 });
    fireEvent.pointerUp(label(), { button: 0, clientX: 140, pointerId: 1 });
    expect([log.created, log.commits, log.cancels]).toEqual([1, 1, 0]);
    expect(log.previews.length).toBe(5);
    expect(value()).toBe(110);
  });

  it('a press that never travels opens no gesture, and the wheel never changes the value', () => {
    const { label, field, log, value } = setup();
    fireEvent.pointerDown(label(), { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.pointerUp(label(), { button: 0, clientX: 50, pointerId: 1 });
    fireEvent.wheel(field(), { deltaY: -100 });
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

  it('draws a crisp 16px die with solid pips in the button colour', () => {
    setup();
    const die = screen.getByTestId('seed-dice').querySelector('svg[data-seed-die]')!;
    expect([die.getAttribute('width'), die.getAttribute('viewBox')]).toEqual(['16', '0 0 16 16']);
    expect(die.querySelector('rect')!.getAttribute('stroke-width')).toBe('1.5');
    const pips = die.querySelector('[data-seed-pips]')!;
    expect(pips.getAttribute('fill')).toBe('currentColor');
    expect(pips.querySelectorAll('circle')).toHaveLength(5);
    const roll = screen.getByRole('button', { name: 'Roll a new seed' });
    expect(roll.className).toContain('text-secondary');
    expect(roll.className).toContain('hover:text-primary');
    expect(roll.className).not.toContain('--ask');
    expect(screen.getByTestId('seed-dice').className).toContain('duration-[var(--motion-base)]');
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
  });
});
