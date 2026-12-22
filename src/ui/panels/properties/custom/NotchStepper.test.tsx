// @vitest-environment jsdom
/** NotchStepper: filled notches equal the value, one gesture per drag, keyboard and reset contract, reduced motion. */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { TooltipProvider } from '@/ui/primitives';

import { NotchStepper } from './NotchStepper';

function stubMatchMedia(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
}

beforeEach(() => {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} unobserve() {} });
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) { super(type, init); this.pointerId = init.pointerId ?? 1; }
  });
  Object.defineProperties(HTMLElement.prototype, {
    setPointerCapture: { configurable: true, value: () => {} },
    hasPointerCapture: { configurable: true, value: () => true },
    releasePointerCapture: { configurable: true, value: () => {} },
  });
  stubMatchMedia(false);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function makeGesture() {
  const log = { created: 0, previews: [] as number[], commits: 0, cancels: 0, refuse: false };
  const createGesture = () => {
    log.created += 1;
    if (log.refuse) return null;
    return { preview: (v: number) => { log.previews.push(v); return true; }, commit: () => { log.commits += 1; return true; }, cancel: () => { log.cancels += 1; return true; } };
  };
  return { log, createGesture };
}

function Harness({ start = 4, createGesture, onSet = () => {}, tones = true }: { start?: number; tones?: boolean; createGesture: ReturnType<typeof makeGesture>['createGesture']; onSet?: (v: number) => void }) {
  const [value, setValue] = useState(start);
  return <TooltipProvider><NotchStepper label="Levels" min={2} max={17} step={1} defaultValue={6} suffix="levels" tones={tones} value={value}
    createGesture={() => {
      const gesture = createGesture();
      return gesture ? { preview: v => { setValue(v); return gesture.preview(v); }, commit: gesture.commit, cancel: gesture.cancel } : null;
    }}
    onSet={next => { setValue(next); onSet(next); }} />
  </TooltipProvider>;
}

function setup(start = 4) {
  const g = makeGesture();
  render(<Harness start={start} createGesture={g.createGesture} />);
  const slider = screen.getByRole('slider', { name: 'Levels' });
  // 16 notches over 160px: each notch is 10px wide, so x = 10 * index + 5 lands on that notch.
  slider.getBoundingClientRect = () => ({ left: 0, top: 0, right: 160, bottom: 24, width: 160, height: 24, x: 0, y: 0, toJSON: () => ({}) });
  return { ...g, slider };
}

const at = (index: number) => ({ clientX: index * 10 + 5, pointerId: 1, button: 0 });

describe('NotchStepper render', () => {
  it('fills as many notches as the value and previews that many bands', () => {
    const { slider } = setup(4);
    expect(slider.querySelectorAll('[data-notch]').length).toBe(16);
    expect(slider.querySelectorAll('[data-filled]').length).toBe(3);
    expect(document.querySelector('[data-notch-preview]')!.children.length).toBe(4);
  });

  it('draws no tonal bands for a count that is not tones, such as segments', () => {
    render(<Harness createGesture={makeGesture().createGesture} tones={false} />);
    expect(screen.getByRole('slider', { name: 'Levels' })).toBeTruthy();
    expect(document.querySelector('[data-notch-preview]')).toBeNull();
  });

  it('exposes one named slider with value, range and spoken text', () => {
    const { slider } = setup(4);
    expect(slider.getAttribute('aria-valuenow')).toBe('4');
    expect(slider.getAttribute('aria-valuemin')).toBe('2');
    expect(slider.getAttribute('aria-valuemax')).toBe('17');
    expect(slider.getAttribute('aria-valuetext')).toBe('4 levels');
    expect(screen.getByRole('button', { name: 'Decrease Levels' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Increase Levels' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Reset Levels' })).toBeTruthy();
    expect(screen.getByRole('spinbutton', { name: 'Levels value' })).toBeTruthy();
  });
});

describe('NotchStepper pointer', () => {
  it('a click on a notch jumps there as one gesture', () => {
    const { slider, log } = setup(4);
    fireEvent.pointerDown(slider, at(9)); fireEvent.pointerUp(slider, at(9));
    expect(log.previews).toEqual([11]);
    expect(log).toMatchObject({ created: 1, commits: 1, cancels: 0 });
    expect(slider.getAttribute('aria-valuenow')).toBe('11');
  });

  it('one drag across many notches is one commit', () => {
    const { slider, log } = setup(4);
    fireEvent.pointerDown(slider, at(3));
    fireEvent.pointerMove(slider, at(6)); fireEvent.pointerMove(slider, at(10)); fireEvent.pointerMove(slider, at(14));
    fireEvent.pointerUp(slider, at(14));
    expect(log.previews).toEqual([5, 8, 12, 16]);
    expect(log).toMatchObject({ created: 1, commits: 1, cancels: 0 });
  });

  it('Escape mid-drag cancels the gesture', () => {
    const { slider, log } = setup(4);
    fireEvent.pointerDown(slider, at(8)); fireEvent.pointerMove(slider, at(12));
    fireEvent.keyDown(slider, { key: 'Escape' });
    expect(log).toMatchObject({ created: 1, commits: 0, cancels: 1 });
  });

  it('Shift snaps to every fourth notch', () => {
    const { slider, log } = setup(4);
    fireEvent.pointerDown(slider, { ...at(5), shiftKey: true });
    expect(log.previews).toEqual([6]);
    fireEvent.pointerUp(slider, at(5));
  });

  it('Alt moves at a quarter of the pointer travel', () => {
    const { slider, log } = setup(4);
    fireEvent.pointerDown(slider, { ...at(1), altKey: true });
    fireEvent.pointerMove(slider, { ...at(9), altKey: true });
    expect(log.previews).toEqual([6]);
  });

  it('a refused gesture changes nothing and does not stick', () => {
    const { slider, log } = setup(4);
    log.refuse = true;
    fireEvent.pointerDown(slider, at(9)); fireEvent.pointerMove(slider, at(12)); fireEvent.pointerUp(slider, at(12));
    expect(log.previews).toEqual([]);
    expect(log.commits).toBe(0);
    expect(slider.getAttribute('aria-valuenow')).toBe('4');
  });

  it('never moves on the mouse wheel', () => {
    const { slider, log } = setup(4);
    fireEvent.wheel(slider, { deltaY: -100 });
    expect(log.created).toBe(0);
    expect(slider.getAttribute('aria-valuenow')).toBe('4');
  });
});

describe('NotchStepper unmount', () => {
  it('cancels an open drag instead of leaving a draft behind', () => {
    const { slider, log } = setup(4);
    fireEvent.pointerDown(slider, at(8));
    cleanup();
    expect(log).toMatchObject({ created: 1, commits: 0, cancels: 1 });
  });
});

describe('NotchStepper keyboard and reset', () => {
  it('arrows step, PageUp/PageDown move ten, Home/End jump, and everything clamps', async () => {
    const { slider, log } = setup(4);
    const user = userEvent.setup();
    slider.focus();
    await user.keyboard('{ArrowRight}');
    expect(slider.getAttribute('aria-valuenow')).toBe('5');
    await user.keyboard('{ArrowLeft}{ArrowLeft}');
    expect(slider.getAttribute('aria-valuenow')).toBe('3');
    await user.keyboard('{PageUp}');
    expect(slider.getAttribute('aria-valuenow')).toBe('13');
    await user.keyboard('{PageDown}{PageDown}');
    expect(slider.getAttribute('aria-valuenow')).toBe('2');
    await user.keyboard('{ArrowLeft}');
    expect(slider.getAttribute('aria-valuenow')).toBe('2');
    await user.keyboard('{End}');
    expect(slider.getAttribute('aria-valuenow')).toBe('17');
    await user.keyboard('{PageUp}{ArrowRight}');
    expect(slider.getAttribute('aria-valuenow')).toBe('17');
    await user.keyboard('{Home}');
    expect(slider.getAttribute('aria-valuenow')).toBe('2');
    expect(log.commits).toBe(log.created);
  });

  it('a held key is one gesture, committed on release', () => {
    const { slider, log } = setup(4);
    slider.focus();
    fireEvent.keyDown(slider, { key: 'ArrowRight' }); fireEvent.keyDown(slider, { key: 'ArrowRight', repeat: true });
    expect(log).toMatchObject({ created: 1, commits: 0 });
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    expect(log).toMatchObject({ created: 1, commits: 1 });
    expect(log.previews).toEqual([5, 6]);
  });

  it('double-click resets to the default as one gesture, and the label does too', () => {
    const { slider, log } = setup(4);
    fireEvent.doubleClick(slider);
    expect(log.previews).toEqual([6]);
    expect(log.commits).toBe(1);
    fireEvent.doubleClick(screen.getByRole('button', { name: 'Reset Levels' }));
    expect(log.created).toBe(1);
  });

  it('the plus and minus buttons step one gesture each and disable at the ends', () => {
    const { log } = setup(17);
    expect((screen.getByRole('button', { name: 'Increase Levels' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Decrease Levels' }));
    expect(log.previews).toEqual([16]);
    expect(log.commits).toBe(1);
  });

  it('typing a value in the readout commits it through onSet', async () => {
    const onSet = vi.fn();
    const g = makeGesture();
    render(<Harness createGesture={g.createGesture} onSet={onSet} />);
    const user = userEvent.setup();
    const field = screen.getByRole('spinbutton', { name: 'Levels value' });
    await user.tripleClick(field);
    await user.keyboard('9{Enter}');
    expect(onSet).toHaveBeenCalledWith(9);
  });
});

describe('NotchStepper motion', () => {
  it('moves with transitions by default and none under prefers-reduced-motion', () => {
    const { slider } = setup(4);
    expect(document.querySelector('[data-notch-stepper]')!.getAttribute('data-motion')).toBe('live');
    expect(slider.querySelector('[data-notch] > span')!.className).toContain('duration-150');
    cleanup();
    stubMatchMedia(true);
    const still = setup(4);
    expect(document.querySelector('[data-notch-stepper]')!.getAttribute('data-motion')).toBe('still');
    expect(still.slider.querySelector('[data-notch] > span')!.className).not.toContain('transition');
    expect(still.slider.querySelector('[data-notch-trail]')!.className).not.toContain('transition');
  });
});
