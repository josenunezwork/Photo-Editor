// @vitest-environment jsdom
//
// Written with `createElement` rather than JSX because this suite is named
// `.test.ts` to sit beside `ScrubValue.tsx` in the lane's owned-file list, and
// esbuild does not parse JSX out of a `.ts` file. Nothing else about it differs
// from the repo's `.test.tsx` component suites.
import { createElement } from 'react';

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { ScrubValue } from './ScrubValue';
import { TooltipProvider } from './Tooltip';

interface Harness {
  begin: ReturnType<typeof vi.fn>;
  commit: ReturnType<typeof vi.fn>;
  order: string[];
  preview: ReturnType<typeof vi.fn>;
  readout: HTMLElement;
}

function renderScrub(overrides: Partial<Parameters<typeof ScrubValue>[0]> = {}): Harness {
  const order: string[] = [];
  const begin = vi.fn(() => void order.push('begin'));
  const preview = vi.fn(() => void order.push('preview'));
  const commit = vi.fn(() => void order.push('commit'));

  render(
    createElement(
      TooltipProvider,
      null,
      createElement(ScrubValue, {
        begin,
        commit,
        label: 'Brush size',
        max: 100,
        min: 0,
        preview,
        step: 1,
        value: 48,
        ...overrides,
      }),
    ),
  );

  const readout = document.querySelector<HTMLElement>('[data-scrub-readout="Brush size"]');
  expect(readout).not.toBeNull();

  // jsdom does not implement pointer capture, and the drag handlers call it on
  // every press. Stubbing on the node keeps the gesture assertions about the
  // scrub maths rather than about jsdom's coverage.
  Object.assign(readout as HTMLElement, {
    hasPointerCapture: () => true,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
  });

  return { begin, commit, order, preview, readout: readout as HTMLElement };
}

beforeEach(() => {
  // jsdom ships no PointerEvent, so fireEvent would fall back to a bare Event and
  // drop `clientX` -- the scrub gesture would never start. Same stub the
  // histogram-readback suite uses.
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    readonly pointerId: number;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
    }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('ScrubValue keyboard identity', () => {
  it('publishes a slider identity by default', () => {
    const { begin, commit, order, preview, readout } = renderScrub();

    expect(screen.getByRole('slider', { name: 'Brush size value' })).toBe(readout);
    expect(readout.tabIndex).toBe(0);
    expect(readout.getAttribute('aria-valuenow')).toBe('48');
    expect(readout.getAttribute('aria-valuemin')).toBe('0');
    expect(readout.getAttribute('aria-valuemax')).toBe('100');
    expect(readout.getAttribute('aria-hidden')).toBeNull();

    fireEvent.keyDown(readout, { key: 'ArrowUp' });
    expect(order).toEqual(['begin', 'preview', 'commit']);
    expect(preview).toHaveBeenCalledWith(49);
    expect(begin).toHaveBeenCalledTimes(1);
    expect(commit).toHaveBeenCalledTimes(1);
  });

  it('drops the duplicate slider identity when pointerOnly is set', () => {
    const { begin, preview, readout } = renderScrub({ pointerOnly: true });

    expect(screen.queryByRole('slider')).toBeNull();
    expect(readout.getAttribute('aria-hidden')).toBe('true');
    expect(readout.tabIndex).toBe(-1);
    expect(readout.getAttribute('role')).toBeNull();
    expect(readout.getAttribute('aria-label')).toBeNull();
    for (const attribute of ['aria-valuemax', 'aria-valuemin', 'aria-valuenow', 'aria-valuetext']) {
      expect(readout.getAttribute(attribute)).toBeNull();
    }

    fireEvent.keyDown(readout, { key: 'ArrowUp' });
    expect(begin).not.toHaveBeenCalled();
    expect(preview).not.toHaveBeenCalled();
  });

  it('keeps the pointer scrub and the double-click reset under pointerOnly', () => {
    const { order, preview, readout } = renderScrub({ defaultValue: 48, pointerOnly: true, value: 60 });

    fireEvent.pointerDown(readout, { button: 0, clientX: 100, pointerId: 1 });
    // Under the 3px threshold: still a click, not a scrub.
    fireEvent.pointerMove(readout, { clientX: 102, pointerId: 1 });
    expect(order).toEqual([]);

    fireEvent.pointerMove(readout, { clientX: 140, pointerId: 1 });
    fireEvent.pointerUp(readout, { clientX: 140, pointerId: 1 });
    expect(order).toEqual(['begin', 'preview', 'commit']);
    expect(preview).toHaveBeenLastCalledWith(70);

    fireEvent.doubleClick(readout);
    expect(preview).toHaveBeenLastCalledWith(48);
  });
});

describe('ScrubValue display', () => {
  it('renders the formatted number by default', () => {
    const { readout } = renderScrub({ suffix: '%' });

    expect(readout.textContent).toBe('48.0%');
    expect(readout.getAttribute('aria-valuetext')).toBe('48.0%');
  });

  it('replaces only the visible child when display is given', () => {
    const { readout } = renderScrub({ display: 'Thr' });

    expect(readout.textContent).toBe('Thr');
    expect(readout.getAttribute('aria-label')).toBe('Brush size value');
    expect(readout.getAttribute('aria-valuenow')).toBe('48');
    expect(readout.getAttribute('aria-valuetext')).toBe('48.0');
  });
});

describe('ScrubValue arrow-key modifiers', () => {
  it('steps by 1x, Shift 10x and Alt 0.1x, like a drag', () => {
    const { preview, readout } = renderScrub({ step: 1, value: 48 });

    fireEvent.keyDown(readout, { key: 'ArrowUp' });
    expect(preview).toHaveBeenLastCalledWith(49);
    fireEvent.keyDown(readout, { key: 'ArrowUp', shiftKey: true });
    expect(preview).toHaveBeenLastCalledWith(58);
    fireEvent.keyDown(readout, { altKey: true, key: 'ArrowUp' });
    expect(preview).toHaveBeenLastCalledWith(48.1);
    fireEvent.keyDown(readout, { altKey: true, key: 'ArrowDown' });
    expect(preview).toHaveBeenLastCalledWith(47.9);
  });

  it('tints the readout with the accent wash while a scrub is in progress', () => {
    const { readout } = renderScrub({ value: 60 });

    expect(readout.className).not.toContain('bg-accent-surface');
    fireEvent.pointerDown(readout, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(readout, { clientX: 140, pointerId: 1 });
    expect(readout.className).toContain('bg-accent-surface');
    fireEvent.pointerUp(readout, { clientX: 140, pointerId: 1 });
    expect(readout.className).not.toContain('bg-accent-surface');
  });
});
