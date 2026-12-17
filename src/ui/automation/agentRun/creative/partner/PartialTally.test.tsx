// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PartialTally } from './PartialTally';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (SVGElement.prototype as Partial<{ animate: unknown }>).animate;
});

function segments(container: HTMLElement, state: 'done' | 'open'): Element[] {
  return [...container.querySelectorAll(`[data-ask-partial-tally] [data-tally-segment="${state}"]`)];
}

function stubMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query,
    addEventListener: () => undefined, removeEventListener: () => undefined }));
  const animate = vi.fn(() => ({ onfinish: null, oncancel: null }));
  (SVGElement.prototype as unknown as { animate: typeof animate }).animate = animate;
  return animate;
}

describe('PartialTally', () => {
  it('cuts the ring into one segment per part, done parts solid and the rest dotted', () => {
    const { container } = render(<PartialTally done={1} total={2} />);
    expect(segments(container, 'done')).toHaveLength(1);
    expect(segments(container, 'open')).toHaveLength(1);
    expect(segments(container, 'open')[0]!.getAttribute('stroke-dasharray')).not.toBeNull();
    expect(segments(container, 'done')[0]!.getAttribute('stroke-dasharray')).toBeNull();
    expect(container.querySelector('[data-ask-partial-tally]')!.getAttribute('aria-hidden')).toBe('true');
  });

  it('draws up to eight segments, and one proportional arc past that', () => {
    const eight = render(<PartialTally done={3} total={8} />);
    expect(segments(eight.container, 'done')).toHaveLength(3);
    expect(segments(eight.container, 'open')).toHaveLength(5);
    eight.unmount();
    const many = render(<PartialTally done={3} total={12} />);
    expect(segments(many.container, 'done')).toHaveLength(1);
    expect(segments(many.container, 'open')).toHaveLength(1);
  });

  it('is one whole ring for a single part or when every part shares a state past eight', () => {
    const one = render(<PartialTally done={0} total={1} />);
    expect(one.container.querySelectorAll('[data-ask-partial-tally] circle')).toHaveLength(1);
    expect(segments(one.container, 'open')).toHaveLength(1);
    one.unmount();
    const all = render(<PartialTally done={10} total={10} />);
    expect(segments(all.container, 'done')).toHaveLength(1);
    expect(segments(all.container, 'open')).toHaveLength(0);
  });

  it('keeps every segment gap open: no arc of an eight-way ring runs into the next', () => {
    const { container } = render(<PartialTally done={4} total={8} />);
    for (const path of container.querySelectorAll('path')) {
      const [, x1, y1, x2, y2] = /^M([\d.]+) ([\d.]+)A.* ([\d.]+) ([\d.]+)$/u.exec(path.getAttribute('d')!)!.map(Number);
      // Each drawn arc leaves room for the 12 degree gap plus both round caps (about 7.5 degrees each at r 5.75).
      expect(Math.hypot(x2! - x1!, y2! - y1!)).toBeLessThan(2 * 5.75 * Math.sin((45 - 12 - 14) / 2 * Math.PI / 180));
    }
  });

  it('draws done segments once on mount, and nothing more when the count stays', () => {
    const animate = stubMotion(false);
    const rendered = render(<PartialTally done={2} total={3} />);
    expect(animate).toHaveBeenCalledTimes(2);
    rendered.rerender(<PartialTally done={2} total={3} />);
    expect(animate).toHaveBeenCalledTimes(2);
    rendered.rerender(<PartialTally done={3} total={3} />);
    expect(animate).toHaveBeenCalledTimes(3);
  });

  it('mounts in its final shape under reduced motion', () => {
    const animate = stubMotion(true);
    const { container } = render(<PartialTally done={2} total={3} />);
    expect(animate).not.toHaveBeenCalled();
    expect(segments(container, 'done')).toHaveLength(2);
    expect(container.querySelector('animate, animateTransform')).toBeNull();
  });

  it('closes into the family ring and tick, in the heading\'s own colour, once every part is done', () => {
    const { container } = render(<PartialTally done={2} total={2} />);
    const ring = container.querySelector('circle[data-tally-segment="done"]')!;
    expect(ring.getAttribute('r')).toBe('5.75');
    expect(container.querySelectorAll('[data-tally-segment]')).toHaveLength(1);
    expect(container.querySelector('[data-tally-tick]')!.getAttribute('d')).toBe('M5.2 8.3l2 2 3.6-4');
    // No success green and no gaps: two half arcs read as a refresh icon.
    expect(container.innerHTML).not.toContain('text-success');
    expect(render(<PartialTally done={1} total={2} />).container.querySelector('[data-tally-tick]')).toBeNull();
  });
});
