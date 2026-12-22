// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { GLIDE_TARGET_ATTRIBUTE, useGlidingMark } from './useGlidingMark';

afterEach(cleanup);

/** jsdom has no layout: give each target the box a column of 36px buttons would have. */
function layOut(container: HTMLElement) {
  container.querySelectorAll<HTMLElement>(`[${GLIDE_TARGET_ATTRIBUTE}]`).forEach((node, index) => {
    Object.defineProperties(node, {
      offsetParent: { configurable: true, get: () => container },
      offsetLeft: { configurable: true, get: () => 4 },
      offsetTop: { configurable: true, get: () => index * 40 },
      offsetWidth: { configurable: true, get: () => 36 },
      offsetHeight: { configurable: true, get: () => 36 },
    });
  });
}

function recordTransitionWrites(mark: HTMLElement): string[] {
  const writes: string[] = [];
  let value = mark.style.transition;
  Object.defineProperty(mark.style, 'transition', { configurable: true, get: () => value, set: (next: string) => { writes.push(next); value = next; } });
  return writes;
}

function Rail({ active, layout = '' }: { active: string | null; layout?: string }) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const markRef = useRef<HTMLSpanElement | null>(null);
  useGlidingMark(containerRef, markRef, active, layout);
  return (
    <div ref={(node) => { containerRef.current = node; if (node) layOut(node); }}>
      <span data-testid="mark" ref={markRef} />
      {['move', 'brush', 'eraser'].map((id) => <button key={id} type="button" {...{ [GLIDE_TARGET_ATTRIBUTE]: id }}>{id}</button>)}
    </div>
  );
}

describe('useGlidingMark', () => {
  it('seats the mark on the active control without a glide, then glides to the next one', () => {
    const view = render(<Rail active="move" />);
    const mark = view.getByTestId('mark');
    expect(mark.style.transform).toBe('translate(4px, 0px)');
    expect(mark.style.width).toBe('36px');
    expect(mark.style.opacity).toBe('1');
    // The first placement restores the stylesheet's transition after jumping.
    expect(mark.style.transition).toBe('');

    // A glide leaves the transition alone; a jump switches it off and back.
    const writes = recordTransitionWrites(mark);
    view.rerender(<Rail active="eraser" />);
    expect(mark.style.transform).toBe('translate(4px, 80px)');
    expect(writes).toEqual([]);
    view.rerender(<Rail active="eraser" layout="two-columns" />);
    expect(writes).toEqual(['none', '']);
  });

  it('hides when no control matches, and jumps rather than glides when it comes back', () => {
    const view = render(<Rail active="brush" />);
    const mark = view.getByTestId('mark');
    view.rerender(<Rail active={null} />);
    expect(mark.style.opacity).toBe('0');
    expect(mark.dataset.glidePlaced).toBe('false');
    view.rerender(<Rail active="eraser" />);
    expect(mark.style.opacity).toBe('1');
    expect(mark.style.transform).toBe('translate(4px, 80px)');
  });

  it('re-seats on the first size report when it was seated before the container had a layout', () => {
    const reports: (() => void)[] = [];
    vi.stubGlobal('ResizeObserver', class { constructor(report: () => void) { reports.push(report); } observe() { /* reports are fired by hand */ } disconnect() { /* nothing held */ } });
    try {
      const view = render(<Rail active="brush" />);
      const mark = view.getByTestId('mark');
      expect(mark.style.width).toBe('36px');
      // Seated right: the first report changes nothing (no second jump).
      const writes = recordTransitionWrites(mark);
      reports[0]!();
      expect(writes).toEqual([]);
      view.unmount();
      // Seated while closed: the control measured 24 px, and is 90 px once its disclosure opens and the observer first reports.
      const closed = render(<Rail active="brush" />);
      const stale = closed.getByTestId('mark');
      stale.style.width = '24px';
      Object.defineProperty(closed.getByText('brush'), 'offsetWidth', { configurable: true, get: () => 90 });
      reports[1]!();
      expect(stale.style.width).toBe('90px');
    } finally { vi.unstubAllGlobals(); }
  });

  it('re-seats when it comes into view, after a choice made while a closed disclosure hid it', () => {
    const views: ((entries: { isIntersecting: boolean }[]) => void)[] = [];
    vi.stubGlobal('IntersectionObserver', class { constructor(report: (typeof views)[number]) { views.push(report); } observe() { /* fired by hand */ } disconnect() { /* nothing held */ } });
    try {
      const view = render(<Rail active="move" />);
      const mark = view.getByTestId('mark');
      const writes = recordTransitionWrites(mark);
      views[0]!([{ isIntersecting: true }]);
      expect(writes).toEqual([]);
      view.rerender(<Rail active="brush" />);
      Object.defineProperty(view.getByText('brush'), 'offsetWidth', { configurable: true, get: () => 90 });
      views[0]!([{ isIntersecting: false }]);
      expect(mark.style.width).toBe('36px');
      views[0]!([{ isIntersecting: true }]);
      expect(mark.style.width).toBe('90px');
      expect(writes).toEqual(['none', '']);
    } finally { vi.unstubAllGlobals(); }
  });

  it('re-seats on a layout change', () => {
    const view = render(<Rail active="brush" layout="one" />);
    const mark = view.getByTestId('mark');
    mark.style.transform = 'stale';
    view.rerender(<Rail active="brush" layout="two" />);
    expect(mark.style.transform).toBe('translate(4px, 40px)');
  });
});
