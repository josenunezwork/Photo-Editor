// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASK_DRAFT_BAR_PATHS, AskDraftBeforeGlyph, AskDraftDiscardGlyph, AskDraftKeepGlyph, AskDraftLiveDot, AskKeepReadySheen } from './AskDraftBarGlyphs';
import { AskTurnGlyph } from './AskTurnGlyph';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function reduceMotion(reduced: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), addEventListener() {}, removeEventListener() {} }));
}

/** Every point a path's pen visits (arc and line ends), walking absolute and relative commands. */
function penPoints(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let x = 0, y = 0;
  for (const [, command, rest] of d.matchAll(/([MLHVAZmlhvaz])([^MLHVAZmlhvaz]*)/g)) {
    const numbers = (rest!.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    const relative = command === command!.toLowerCase();
    const step = { m: 2, l: 2, h: 1, v: 1, a: 7, z: 0 }[command!.toLowerCase()]!;
    for (let index = 0; step > 0 && index + step <= numbers.length; index += step) {
      const args = numbers.slice(index, index + step);
      if (step === 1 && command!.toLowerCase() === 'h') x = relative ? x + args[0]! : args[0]!;
      else if (step === 1) y = relative ? y + args[0]! : args[0]!;
      else {
        const [nx, ny] = args.slice(-2) as [number, number];
        x = relative ? x + nx : nx; y = relative ? y + ny : ny;
      }
      points.push([x, y]);
    }
  }
  return points;
}

describe('draft bar glyphs', () => {
  it.each([
    ['before', <AskDraftBeforeGlyph key="b" />],
    ['discard', <AskDraftDiscardGlyph key="d" />],
    ['keep', <AskDraftKeepGlyph key="k" />],
  ] as const)('%s is a hidden 14 px drawing in the family stroke', (name, glyph) => {
    const { container } = render(glyph);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-ask-draft-bar-glyph')).toBe(name);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('width')).toBe('14');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('stroke-linecap')).toBe('round');
    // 1.5 screen px at 14 px.
    expect(Number(svg.getAttribute('stroke-width')) * 14 / 16).toBeCloseTo(1.5, 5);
    expect(container.querySelector('animate, animateTransform, animateMotion')).toBeNull();
    expect(container.textContent).toBe('');
  });

  it('keeps every stroke centre on the grid', () => {
    for (const d of Object.values(ASK_DRAFT_BAR_PATHS).flatMap(shape => (typeof shape === 'string' ? [shape as string] : []))) {
      const points = penPoints(d);
      expect(points.length).toBeGreaterThan(1);
      for (const [x, y] of points) {
        expect(x).toBeGreaterThanOrEqual(2.25); expect(x).toBeLessThanOrEqual(13.75);
        expect(y).toBeGreaterThanOrEqual(2.25); expect(y).toBeLessThanOrEqual(13.75);
      }
    }
    const { container } = render(<AskDraftBeforeGlyph />);
    const frame = container.querySelector('rect')!;
    expect(['x', 'y', 'width', 'height', 'rx'].map(name => frame.getAttribute(name))).toEqual(['2.25', '2.25', '11.5', '11.5', '2.75']);
  });

  it('draws Discard as the thread\'s discarded mark, ring and bar, and Keep as the full-size tick', () => {
    // A tick with no ring round it spans the box: the ring's own tick is a third of it and blobs at 14 px.
    expect(ASK_DRAFT_BAR_PATHS.tick).toBe('M3.25 8.5l3 3 6.5-7');
    const xs = penPoints(ASK_DRAFT_BAR_PATHS.tick).map(([x]) => x);
    expect(Math.max(...xs) - Math.min(...xs)).toBeGreaterThanOrEqual(9);
    const turn = render(<AskTurnGlyph kind="discarded" size={14} />).container;
    const bar = render(<AskDraftDiscardGlyph />).container;
    expect(bar.querySelector('path')!.getAttribute('d')).toBe(turn.querySelector('path')!.getAttribute('d'));
    const ring = (root: Element) => ['cx', 'cy', 'r'].map(name => root.querySelector('circle')!.getAttribute(name));
    expect(ring(bar)).toEqual(['8', '8', '5.75']);
    expect(ring(bar)).toEqual(ring(turn));
  });

  it('tints the photo as it was, and fills that half while Before is held', () => {
    const { container, rerender } = render(<AskDraftBeforeGlyph />);
    const half = () => container.querySelector('path[fill="currentColor"]')!;
    expect(container.querySelectorAll('[fill="currentColor"]')).toHaveLength(1);
    expect(half().getAttribute('fill-opacity')).toBe('0.22');
    expect(half().getAttribute('stroke')).toBe('none');
    rerender(<AskDraftBeforeGlyph holding />);
    expect(half().getAttribute('fill-opacity')).toBe('1');
    expect(container.querySelector('svg')!.getAttribute('data-ask-draft-bar-glyph-held')).toBe('true');
  });

  it('draws the tick once per beat and leaves it whole at rest', () => {
    reduceMotion(false);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(SVGElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      const { container, rerender } = render(<AskDraftKeepGlyph />);
      const tick = container.querySelector('path')!;
      expect(tick.getAttribute('stroke-dasharray')).toBeNull();
      expect(animate).not.toHaveBeenCalled();
      rerender(<AskDraftKeepGlyph beat={1} />);
      rerender(<AskDraftKeepGlyph beat={1} />);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]).toEqual([[{ strokeDasharray: '1', strokeDashoffset: '1' }, { strokeDasharray: '1', strokeDashoffset: '0' }],
        { duration: 220, easing: 'cubic-bezier(0.2, 0, 0, 1)' }]);
    } finally { delete (SVGElement.prototype as { animate?: unknown }).animate; }
  });
});

describe('the Keep ready sheen', () => {
  it('sweeps once per beat by transform alone, invisible and untouchable at rest', () => {
    reduceMotion(false);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(84);
    try {
      const { container, rerender } = render(<button type="button"><AskKeepReadySheen /></button>);
      const sheen = container.querySelector<HTMLElement>('[data-ask-keep-sheen]')!;
      expect(sheen.getAttribute('aria-hidden')).toBe('true');
      for (const token of ['pointer-events-none', 'absolute', 'opacity-0', 'w-3']) expect(sheen.className).toContain(token);
      expect(animate).not.toHaveBeenCalled();
      rerender(<button type="button"><AskKeepReadySheen beat={1} /></button>);
      rerender(<button type="button"><AskKeepReadySheen beat={1} /></button>);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]).toEqual([[{ opacity: 0.35, transform: 'translateX(-12px)' }, { opacity: 0.35, transform: 'translateX(84px)' }],
        { duration: 520, easing: 'cubic-bezier(0.32, 0.72, 0, 1)' }]);
    } finally { delete (HTMLElement.prototype as { animate?: unknown }).animate; }
  });

  it('is absent under reduced motion, and the tick is simply there', () => {
    reduceMotion(true);
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    Object.defineProperty(HTMLElement.prototype, 'animate', { configurable: true, value: animate });
    Object.defineProperty(SVGElement.prototype, 'animate', { configurable: true, value: animate });
    try {
      const { container } = render(<button type="button"><AskKeepReadySheen beat={1} /><AskDraftKeepGlyph beat={1} /></button>);
      expect(container.querySelector('[data-ask-keep-sheen]')).toBeNull();
      expect(container.querySelector('[data-ask-draft-bar-glyph="keep"] path')!.getAttribute('d')).toBe(ASK_DRAFT_BAR_PATHS.tick);
      expect(animate).not.toHaveBeenCalled();
    } finally {
      delete (HTMLElement.prototype as { animate?: unknown }).animate;
      delete (SVGElement.prototype as { animate?: unknown }).animate;
    }
  });
});

it('marks an unkept draft with a 6 px dot in the Ask hue', () => {
  const { container } = render(<AskDraftLiveDot />);
  const dot = container.querySelector<HTMLElement>('[data-ask-draft-live-dot]')!;
  expect(dot.getAttribute('aria-hidden')).toBe('true');
  expect(dot.className).toContain('h-1.5'); expect(dot.className).toContain('w-1.5');
  expect(dot.style.background).toBe('var(--ask)');
});
