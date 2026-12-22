// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ASK_AREA_GLYPH_STROKE_PX, BrushGlyph, PointGlyph, type AskAreaGlyphSize } from './askAreaGlyphs';

const SIZES: readonly AskAreaGlyphSize[] = [12, 14, 16];
const GLYPHS = [['point', PointGlyph], ['brush', BrushGlyph]] as const;

/** Every coordinate in a path: for these shapes (lines and quadratic curves) the control points bound the stroke centre. */
function pathNumbers(d: string): number[] {
  return (d.match(/-?\d+(?:\.\d+)?/gu) ?? []).map(Number);
}

/** Lowest and highest stroke-centre coordinate, and the same for ink at the family's nominal 1.5-unit stroke. */
function extents(svg: SVGSVGElement): { centre: [number, number]; ink: [number, number] } {
  const centre: number[] = [];
  const ink: number[] = [];
  svg.querySelectorAll('path').forEach((path) => {
    const half = Number(path.getAttribute('stroke-width') ?? 1.5) / 2;
    const points = pathNumbers(path.getAttribute('d') ?? '');
    const quadratic = /[QT]/u.test(path.getAttribute('d') ?? '');
    // `T` reflects the previous control point about the join; add it so the hull is complete.
    if (quadratic) points.push(10, 10.5);
    centre.push(...points);
    // A curve's ink is bounded by its end points, not its control points; lines by every point.
    const inkPoints = quadratic ? [4, 10.75, 12, 5.75] : points;
    ink.push(...inkPoints.flatMap(value => [value - half, value + half]));
  });
  svg.querySelectorAll('circle').forEach((circle) => {
    const [c, r] = [Number(circle.getAttribute('cx')), Number(circle.getAttribute('r'))];
    centre.push(c - r, c + r);
    ink.push(c - r, c + r);
  });
  return { centre: [Math.min(...centre), Math.max(...centre)], ink: [Math.min(...ink), Math.max(...ink)] };
}

function stubReducedMotion(reduced: boolean): void {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduced && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
}

/** jsdom has no Web Animations API; this stands in for it and counts the calls. */
function stubAnimate() {
  const animate = vi.fn((_keyframes: unknown, _options?: unknown) => ({}));
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value: animate });
  return animate;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
});

describe('Ask area glyphs', () => {
  for (const [kind, Glyph] of GLYPHS) {
    for (const size of SIZES) {
      it(`${kind} at ${String(size)} px sits on the 16 grid, in bounds, with the family stroke`, () => {
        const { container } = render(<Glyph size={size} className="text-secondary" />);
        const svg = container.querySelector<SVGSVGElement>(`svg[data-ask-area-glyph="${kind}"]`);
        if (!svg) throw new Error('glyph root missing');
        expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
        expect(svg.getAttribute('width')).toBe(String(size));
        expect(svg.getAttribute('height')).toBe(String(size));
        expect(svg.getAttribute('aria-hidden')).toBe('true');
        expect(svg.getAttribute('focusable')).toBe('false');
        expect(svg.getAttribute('fill')).toBe('none');
        expect(svg.getAttribute('stroke')).toBe('currentColor');
        expect(svg.getAttribute('stroke-linecap')).toBe('round');
        expect(svg.getAttribute('stroke-linejoin')).toBe('round');
        expect(svg.getAttribute('class')).toBe('shrink-0 text-secondary');
        // Screen stroke: 1.25 px at 12, 1.5 px at 14 and 16.
        expect((Number(svg.getAttribute('stroke-width')) * size) / 16).toBeCloseTo(ASK_AREA_GLYPH_STROKE_PX[size], 6);
        expect(ASK_AREA_GLYPH_STROKE_PX[size]).toBe(size === 12 ? 1.25 : 1.5);
        const { centre, ink } = extents(svg);
        expect(centre[0]).toBeGreaterThanOrEqual(2.25);
        expect(centre[1]).toBeLessThanOrEqual(13.75);
        expect(ink[0]).toBeGreaterThanOrEqual(1.5);
        expect(ink[1]).toBeLessThanOrEqual(14.5);
        // Still by default: no SMIL node, no dash left on the line.
        expect(svg.querySelector('animate, animateTransform, animateMotion')).toBeNull();
        expect(svg.querySelector('[stroke-dasharray]')).toBeNull();
      });
    }
  }

  it('draws a point in a reticle and a line through a soft band', () => {
    const point = render(<PointGlyph />).container;
    expect(Array.from(point.querySelectorAll('[data-ask-area-glyph-tick]'), tick => tick.getAttribute('d')).join(''))
      .toBe('M8 2.25V4.75M8 11.25V13.75M2.25 8H4.75M11.25 8H13.75');
    const dot = point.querySelector('[data-ask-area-glyph-dot]');
    expect([dot?.getAttribute('cx'), dot?.getAttribute('cy'), dot?.getAttribute('r'), dot?.getAttribute('fill'), dot?.getAttribute('stroke')])
      .toEqual(['8', '8', '1.5', 'currentColor', 'none']);
    const brush = render(<BrushGlyph />).container;
    const band = brush.querySelector('[data-ask-area-glyph-band]');
    const line = brush.querySelector('[data-ask-area-glyph-line]');
    expect(band?.getAttribute('d')).toBe('M2.75 11Q5.5 4.5 8 8T13.25 5');
    expect(line?.getAttribute('d')).toBe(band?.getAttribute('d'));
    expect(band?.getAttribute('stroke-width')).toBe('3.5');
    expect(band?.getAttribute('stroke-opacity')).toBe('0.16');
    expect(band?.compareDocumentPosition(line as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it('moves once each time it is armed, and not while it stays armed or is let go', () => {
    stubReducedMotion(false);
    const animate = stubAnimate();
    const point = render(<PointGlyph armed={false} />);
    expect(animate).not.toHaveBeenCalled();
    point.rerender(<PointGlyph armed />);
    // Four ticks and the dot, 320 ms each, with no iteration count (so once).
    expect(animate).toHaveBeenCalledTimes(5);
    expect(animate.mock.calls.every(call => JSON.stringify(call[1]) === JSON.stringify({ duration: 320, easing: 'cubic-bezier(0.2, 0, 0, 1)' }))).toBe(true);
    point.rerender(<PointGlyph armed className="text-accent" />);
    point.rerender(<PointGlyph armed={false} />);
    expect(animate).toHaveBeenCalledTimes(5);
    point.rerender(<PointGlyph armed />);
    expect(animate).toHaveBeenCalledTimes(10);

    animate.mockClear();
    render(<BrushGlyph armed />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate.mock.contexts[0]).toBe(document.querySelector('[data-ask-area-glyph="brush"] [data-ask-area-glyph-line]'));
  });

  it('stays still under reduced motion: the final drawing, no animation started, no animation node', () => {
    stubReducedMotion(true);
    const animate = stubAnimate();
    const { container } = render(<><PointGlyph armed /><BrushGlyph armed /></>);
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector('animate, animateTransform, animateMotion')).toBeNull();
    expect(container.querySelectorAll('[data-ask-area-glyph-tick]')).toHaveLength(4);
    expect(container.querySelector('[data-ask-area-glyph-line]')?.getAttribute('stroke-dasharray')).toBeNull();
  });

  it('stays still in a hidden tab', () => {
    stubReducedMotion(false);
    const animate = stubAnimate();
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    render(<PointGlyph armed />);
    expect(animate).not.toHaveBeenCalled();
    visibility.mockRestore();
  });

  it('is safe for editor chrome: no stock icons and nothing from the Ask chunk', () => {
    const source = readFileSync('src/ui/primitives/askAreaGlyphs.tsx', 'utf8');
    const imports = Array.from(source.matchAll(/from\s+'([^']+)'/gu), match => match[1]);
    expect(imports).toEqual(['react', './motion']);
    expect(source).not.toMatch(/import\s*\(/u);
  });
});
