// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { BUSY_MARK_STROKE_PX, BusyMark, type BusyMarkSize } from './BusyMark';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
const mark = (view: { container: HTMLElement }) => view.container.querySelector('[data-busy-mark]') as HTMLElement;

describe('BusyMark', () => {
  it('is a ring with no spark, no energy mark and no border spinner', () => {
    const view = render(<BusyMark />);
    expect(view.container.querySelector('[data-energy-mark]')).toBeNull();
    expect(view.container.querySelector('.animate-spin')).toBeNull();
    expect(view.container.querySelectorAll('path')).toHaveLength(0);
    expect(view.container.querySelectorAll('circle')).toHaveLength(2);
    expect(mark(view).getAttribute('aria-hidden')).toBe('true');
    expect(view.container.querySelector('[data-busy-mark-svg]')?.getAttribute('viewBox')).toBe('0 0 16 16');
  });

  it('turns a 90 degree arc when the fraction is unknown', () => {
    const view = render(<BusyMark />);
    expect(mark(view).getAttribute('data-busy-mark')).toBe('unknown');
    expect(view.container.querySelector('[data-busy-mark-arc]')?.getAttribute('stroke-dasharray')).toBe('25 100');
    expect(view.container.querySelector('animateTransform')?.getAttribute('dur')).toBe('1.2s');
  });

  it('is a still quarter arc under reduced motion', () => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: true, media: query, addEventListener: () => {}, removeEventListener: () => {} }));
    const view = render(<BusyMark />);
    expect(view.container.querySelector('animateTransform')).toBeNull();
    expect(view.container.querySelector('[data-busy-mark-arc]')?.getAttribute('stroke-dasharray')).toBe('25 100');
  });

  it('fills the arc to the fraction and takes the size asked for', () => {
    const view = render(<BusyMark size={24} progress={0.4} />);
    expect(mark(view).getAttribute('data-busy-mark')).toBe('known');
    expect(view.container.querySelector('[data-busy-mark-arc]')?.getAttribute('stroke-dasharray')).toBe('40 100');
    expect(mark(view).style.width).toBe('24px');
    expect(view.container.querySelector('animateTransform')).toBeNull();
  });

  it('uses the accent, and the button text colour on a filled action button', () => {
    expect(mark(render(<BusyMark />)).style.color).toBe('var(--accent)');
    cleanup();
    expect(mark(render(<BusyMark onFill />)).style.color).toBe('var(--on-action)');
  });

  it('draws 1.25 px at 12, 1.5 px at 14 and 16, 2 px at 24, and defaults to 14', () => {
    for (const size of [12, 14, 16, 24] as BusyMarkSize[]) {
      const view = render(<BusyMark size={size} />);
      const circle = view.container.querySelector('[data-busy-mark-arc]') as SVGElement;
      expect(mark(view).style.width).toBe(`${String(size)}px`);
      expect(Number(circle.getAttribute('stroke-width')) * size / 16).toBeCloseTo(BUSY_MARK_STROKE_PX[size]);
      cleanup();
    }
    expect([BUSY_MARK_STROKE_PX[12], BUSY_MARK_STROKE_PX[14], BUSY_MARK_STROKE_PX[16], BUSY_MARK_STROKE_PX[24]]).toEqual([1.25, 1.5, 1.5, 2]);
    expect(mark(render(<BusyMark />)).style.width).toBe('14px');
  });
});
