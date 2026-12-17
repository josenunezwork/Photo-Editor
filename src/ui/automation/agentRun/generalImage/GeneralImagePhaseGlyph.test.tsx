// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MOTION_MS } from '@/ui/primitives/motion';
import { GeneralImagePhaseGlyph, GeneralImageRailHeartbeat } from './GeneralImagePhaseGlyph';
import { GENERAL_IMAGE_RAIL_STEPS } from './generalImageStageTiming';

afterEach(cleanup);

const ANIMATION_NODES = 'animate, animateTransform, animateMotion, set';
const glyph = (root: HTMLElement) => root.querySelector<SVGSVGElement>('svg[data-general-image-rail-glyph]')!;

/** Every absolute coordinate pair of a path drawn with M, L, Q, T and Z only (the only commands these glyphs use). */
function pathPoints(d: string): readonly (readonly [number, number])[] {
  expect(d).toMatch(/^[MLQTZ0-9. ]+$/);
  const numbers = (d.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
  expect(numbers.length % 2).toBe(0);
  return numbers.flatMap((value, index) => (index % 2 === 0 ? [[value, numbers[index + 1]!] as const] : []));
}

/** The centre-line extent of one drawn element and the half-width of its stroke, in grid units. */
function extent(element: Element): Readonly<{ points: readonly (readonly [number, number])[]; half: number; stroked: boolean }> {
  const stroked = element.getAttribute('stroke') !== 'none';
  const half = stroked ? Number(element.getAttribute('stroke-width') ?? 1.5) / 2 : 0;
  if (element.tagName === 'circle') {
    const [cx, cy, r] = ['cx', 'cy', 'r'].map(name => Number(element.getAttribute(name))) as [number, number, number];
    return { points: [[cx - r, cy - r], [cx + r, cy + r]], half, stroked };
  }
  return { points: pathPoints(element.getAttribute('d')!), half, stroked };
}

describe('GeneralImagePhaseGlyph', () => {
  it('draws one distinct glyph per step on the 16 grid, in bounds, with at most one spark', () => {
    const drawings = new Set<string>();
    for (const step of GENERAL_IMAGE_RAIL_STEPS) {
      const svg = glyph(render(<GeneralImagePhaseGlyph step={step} status="todo" paused={false} still={false} />).container);
      expect(svg.getAttribute('data-general-image-rail-glyph')).toBe(step);
      expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(svg.getAttribute('width')).toBe('16');
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      expect(svg.getAttribute('stroke-width')).toBe('1.5');
      const sparks = svg.querySelectorAll('[data-general-image-rail-glyph-spark]');
      expect(sparks.length).toBeLessThanOrEqual(1);
      const shapes = [...svg.querySelectorAll('path, circle')];
      expect(shapes.length).toBeGreaterThan(1);
      for (const shape of shapes) {
        const isSpark = shape.hasAttribute('data-general-image-rail-glyph-spark');
        const { points, half, stroked } = extent(shape);
        for (const point of points) for (const value of point) {
          // Stroke centres stay within 2.25..13.75 and ink within 1.5..14.5; the spark's own points reach 1.5.
          if (stroked && !isSpark) { expect(value).toBeGreaterThanOrEqual(2.25); expect(value).toBeLessThanOrEqual(13.75); }
          const ink = isSpark ? 0 : half;
          expect(value - ink).toBeGreaterThanOrEqual(1.5);
          expect(value + ink).toBeLessThanOrEqual(14.5);
        }
        // Beside a corner spark no stroke centre enters the spark's quarter.
        if (sparks.length && !isSpark && shape.tagName === 'path') for (const [x, y] of points) expect(x > 8.25 && y < 7.75).toBe(false);
      }
      drawings.add(svg.innerHTML);
      cleanup();
    }
    expect(drawings.size).toBe(GENERAL_IMAGE_RAIL_STEPS.length);
  });

  it('gives the spark to Drafting alone and draws Planning as a list with no diagonal stroke', () => {
    for (const step of GENERAL_IMAGE_RAIL_STEPS) {
      const svg = glyph(render(<GeneralImagePhaseGlyph step={step} status="todo" paused={false} still={false} />).container);
      expect(svg.querySelectorAll('[data-general-image-rail-glyph-spark]')).toHaveLength(step === 'painting' ? 1 : 0);
      cleanup();
    }
    const plan = glyph(render(<GeneralImagePhaseGlyph step="planning" status="todo" paused={false} still={false} />).container);
    const lines = [...plan.querySelectorAll('path')].map(path => pathPoints(path.getAttribute('d')!));
    expect(lines).toHaveLength(3);
    for (const [from, to] of lines) expect(from![1]).toBe(to![1]);
    expect(plan.querySelectorAll('circle')).toHaveLength(3);
  });

  it('moves only on the live step, each glyph in its own way at the one tempo', () => {
    for (const step of GENERAL_IMAGE_RAIL_STEPS) {
      const todo = glyph(render(<GeneralImagePhaseGlyph step={step} status="todo" paused={false} still={false} />).container);
      expect(todo.querySelector(ANIMATION_NODES)).toBeNull();
      expect(todo.style.color).toBe('var(--text-secondary)');
      expect(todo.style.opacity).toBe('0.7');
      cleanup();
      const live = glyph(render(<GeneralImagePhaseGlyph step={step} status="live" paused={false} still={false} />).container);
      const nodes = [...live.querySelectorAll(ANIMATION_NODES)];
      expect(nodes.length).toBeGreaterThan(0);
      for (const node of nodes) {
        expect(node.getAttribute('dur')).toBe('2400ms');
        expect(node.getAttribute('repeatCount')).toBe('indefinite');
        expect(node.getAttribute('values')!.split(';')).toHaveLength(node.getAttribute('keyTimes')!.split(';').length);
        const splines = node.getAttribute('keySplines');
        if (splines) expect(splines.split(';')).toHaveLength(node.getAttribute('keyTimes')!.split(';').length - 1);
      }
      expect(live.style.color).toBe('var(--ask)');
      expect(live.getAttribute('data-general-image-rail-glyph-status')).toBe('live');
      cleanup();
    }
  });

  it('crossfades todo to live on the same element, a beat after the previous tick', () => {
    const rendered = render(<GeneralImagePhaseGlyph step="planning" status="todo" paused={false} still={false} />);
    const before = glyph(rendered.container);
    expect(before.style.transition).toBe('color 160ms var(--ease-out) 0ms, opacity 160ms var(--ease-out) 0ms');
    rendered.rerender(<GeneralImagePhaseGlyph step="planning" status="live" paused={false} still={false} />);
    expect(glyph(rendered.container)).toBe(before);
    expect(before.style.transition).toBe('color 160ms var(--ease-out) 120ms, opacity 160ms var(--ease-out) 120ms');
    expect(before.style.opacity).toBe('1');
  });

  it('is still under reduced motion: the live glyph keeps its full drawing and hue with no animation node or transition', () => {
    for (const step of GENERAL_IMAGE_RAIL_STEPS) {
      const todo = glyph(render(<GeneralImagePhaseGlyph step={step} status="todo" paused={false} still={false} />).container).innerHTML;
      cleanup();
      const live = glyph(render(<GeneralImagePhaseGlyph step={step} status="live" paused={false} still />).container);
      expect(live.querySelector(ANIMATION_NODES)).toBeNull();
      expect(live.querySelector('[stroke-dasharray], [stroke-dashoffset]')).toBeNull();
      expect(live.innerHTML).toBe(todo);
      expect(live.style.color).toBe('var(--ask)');
      expect(live.style.transition).toBe('none');
      cleanup();
    }
  });

  it('has no animation nodes while paused and takes the quiet control tone', () => {
    for (const step of GENERAL_IMAGE_RAIL_STEPS) {
      const paused = glyph(render(<GeneralImagePhaseGlyph step={step} status="live" paused still={false} />).container);
      expect(paused.querySelector(ANIMATION_NODES)).toBeNull();
      expect(paused.style.color).toBe('var(--border-control)');
      expect(paused.getAttribute('data-general-image-rail-glyph-status')).toBe('paused');
      cleanup();
    }
  });
});

describe('GeneralImageRailHeartbeat', () => {
  it('rests out of sight above its segment where animations do not run, and is hidden from assistive technology', () => {
    const light = render(<GeneralImageRailHeartbeat />).container.querySelector<HTMLElement>('[data-general-image-rail-heartbeat]')!;
    expect(light.getAttribute('aria-hidden')).toBe('true');
    expect(light.style.transform).toBe('translateY(-100%)');
    expect(light.querySelector<HTMLElement>('span')!.style.height).toBe('6px');
  });

  it('travels on the loop tempo and pauses while the tab is hidden', () => {
    const realAnimate = HTMLElement.prototype.animate;
    const loop = { playState: 'running', pause: vi.fn(), play: vi.fn(), cancel: vi.fn(), addEventListener: vi.fn() };
    const animate = vi.fn(() => loop);
    HTMLElement.prototype.animate = animate as unknown as typeof HTMLElement.prototype.animate;
    const view = render(<GeneralImageRailHeartbeat />);
    expect(animate).toHaveBeenCalledWith(expect.any(Array), expect.objectContaining({ duration: MOTION_MS.tempo, iterations: Infinity }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    expect(loop.pause).toHaveBeenCalled();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    view.unmount();
    expect(loop.cancel).toHaveBeenCalled();
    HTMLElement.prototype.animate = realAnimate;
  });
});
