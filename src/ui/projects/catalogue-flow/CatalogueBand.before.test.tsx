// @vitest-environment jsdom
import { useState } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/ui/primitives/Tooltip';
import { BEFORE_CLICK_MS, CatalogueBeforeButton } from './CatalogueBand';
import { RESULT_GRID_COPY } from './catalogueBandCopy';

// Before on the band and on the Ask drafts bar: a click latches the originals, a longer press holds them.
let now = 0;
const holds: boolean[] = [];
function Host() {
  const [held, setHeld] = useState(false);
  return <TooltipProvider><CatalogueBeforeButton before={{ held, onHold: next => { holds.push(next); setHeld(next); } }} /></TooltipProvider>;
}
const button = () => screen.getByRole('button', { name: RESULT_GRID_COPY.before });
const pressed = () => button().getAttribute('aria-pressed');
const click = (ms: number) => { fireEvent.pointerDown(button(), { button: 0 }); now += ms; fireEvent.pointerUp(button()); };

beforeEach(() => {
  now = 1000; holds.length = 0;
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  // jsdom has no PointerEvent; a MouseEvent carries the button the handler reads.
  vi.stubGlobal('PointerEvent', MouseEvent);
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

it('a click turns Before on and leaves it on; the next click turns it off', () => {
  render(<Host />);
  click(80);
  expect(pressed()).toBe('true');
  // Moving the pointer away does not end a clicked Before.
  fireEvent.pointerLeave(button());
  fireEvent.blur(button());
  expect(pressed()).toBe('true');
  click(80);
  expect(pressed()).toBe('false');
  expect(holds).toEqual([true, false]);
  // And on again: the off click never counts as a new on.
  click(80);
  expect(pressed()).toBe('true');
});

it('a longer press is a hold: on while down, off on lift, leave or cancel', () => {
  render(<Host />);
  click(BEFORE_CLICK_MS + 50);
  expect(holds).toEqual([true, false]);
  expect(pressed()).toBe('false');
  fireEvent.pointerDown(button(), { button: 0 });
  expect(pressed()).toBe('true');
  fireEvent.pointerLeave(button());
  expect(pressed()).toBe('false');
  fireEvent.pointerDown(button(), { button: 0 });
  fireEvent.pointerCancel(button());
  expect(pressed()).toBe('false');
});

it('Space and Enter do the same: a tap latches, a second tap releases', () => {
  render(<Host />);
  fireEvent.keyDown(button(), { key: 'Enter' });
  now += 60;
  fireEvent.keyUp(button(), { key: 'Enter' });
  expect(pressed()).toBe('true');
  fireEvent.keyDown(button(), { key: ' ' });
  fireEvent.keyUp(button(), { key: ' ' });
  expect(pressed()).toBe('false');
});

it('says so in its hint', () => {
  expect(RESULT_GRID_COPY.beforeHint).toBe('Click to see the originals, click again for the results (or hold B)');
});
