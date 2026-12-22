// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_ENGINE_PROBLEM_KINDS, type GeneralImageEngineProblemKind } from '@/lib/automation/generalImage/engineProblem';
import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';
import { ENGINE_STATE_MARK_KINDS, EngineStateMark, engineStateMarkAbsent, engineStateMarkKind, type EngineStateMarkKind } from './EngineStateMark';

type MarkView = Parameters<typeof engineStateMarkKind>[0];
const view = (overrides: Partial<MarkView> = {}): MarkView => ({ phase: 'failed', terminalReason: null, engineProblem: null, candidates: [], steps: [], ...overrides });
const one = [{}] as unknown as GeneralImageTaskView['candidates'];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete (SVGElement.prototype as { animate?: unknown }).animate;
});

function reduceMotion(reduce: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: reduce && query.includes('reduce'), media: query, addEventListener() {}, removeEventListener() {} }));
}
function fakeAnimate() {
  const made: { onfinish: (() => void) | null; cancel: () => void }[] = [];
  const animate = vi.fn(() => { const animation = { onfinish: null, cancel: vi.fn() }; made.push(animation); return animation; });
  (SVGElement.prototype as { animate?: unknown }).animate = animate;
  return { animate, made };
}

describe('engineStateMarkKind', () => {
  const expected: Record<GeneralImageEngineProblemKind, EngineStateMarkKind> = {
    'cli-signed-out': 'signed-out', 'cli-missing': 'tool-missing', 'cli-updated': 'unknown', 'cli-not-accepted': 'unknown', 'usage-limit': 'usage-limit', 'key-missing': 'key', 'key-refused': 'key',
    'sandbox-down': 'sandbox', offline: 'offline', 'provider-refused': 'refused', 'timed-out': 'timed-out',
  };
  it.each(GENERAL_IMAGE_ENGINE_PROBLEM_KINDS)('maps the engine problem %s on the stop it was set with', kind => {
    for (const phase of ['failed', 'partial'] as const) expect(engineStateMarkKind(view({ phase, terminalReason: 'provider-unavailable', engineProblem: { kind } }))).toBe(expected[kind]);
    // A problem left on the view from an earlier stop is not this end's cause.
    expect(engineStateMarkKind(view({ terminalReason: 'internal', engineProblem: { kind } }))).toBe('unknown');
  });

  it('dashes the key only when it was never added', () => {
    expect(engineStateMarkAbsent(view({ terminalReason: 'provider-unavailable', engineProblem: { kind: 'key-missing' } }))).toBe(true);
    expect(engineStateMarkAbsent(view({ terminalReason: 'provider-unavailable', engineProblem: { kind: 'key-refused' } }))).toBe(false);
    expect(engineStateMarkAbsent(view({ terminalReason: 'internal', engineProblem: { kind: 'key-missing' } }))).toBe(false);
  });

  it('maps each terminal phase', () => {
    expect(engineStateMarkKind(view({ phase: 'stopped' }))).toBe('stopped');
    expect(engineStateMarkKind(view({ phase: 'failed', terminalReason: 'stopped' }))).toBe('stopped');
    expect(engineStateMarkKind(view({ phase: 'expired' }))).toBe('timed-out');
    expect(engineStateMarkKind(view({ phase: 'failed', terminalReason: 'expired' }))).toBe('timed-out');
    expect(engineStateMarkKind(view({ phase: 'failed', terminalReason: 'deadline-none' }))).toBe('timed-out');
    expect(engineStateMarkKind(view({ phase: 'partial', candidates: one }))).toBe('partial');
    expect(engineStateMarkKind(view({ phase: 'partial', steps: one as unknown as GeneralImageTaskView['steps'] }))).toBe('partial');
    expect(engineStateMarkKind(view({ phase: 'failed', terminalReason: 'variants-partial' }))).toBe('partial');
    // Partial with nothing delivered reads as a request that could not finish.
    expect(engineStateMarkKind(view({ phase: 'partial' }))).toBe('unknown');
    expect(engineStateMarkKind(view({ phase: 'partial', terminalReason: 'variants-partial' }))).toBe('unknown');
    expect(engineStateMarkKind(view({ phase: 'failed', terminalReason: 'internal' }))).toBe('unknown');
    expect(engineStateMarkKind(view({ phase: 'unsupported' }))).toBe('unknown');
    expect(engineStateMarkKind(view({ phase: 'failed' }))).toBe('unknown');
  });
});

/** Every on-curve point of an absolute M/L/H/V/A/Z path. */
function pathPoints(d: string): [number, number][] {
  const points: [number, number][] = [];
  let x = 0; let y = 0;
  for (const [, command, rest] of d.matchAll(/([MLHVAZ])([^MLHVAZ]*)/gu)) {
    const n = (rest ?? '').trim().split(/[\s,]+/u).filter(Boolean).map(Number);
    if (command === 'M' || command === 'L') { x = n[0]!; y = n[1]!; }
    else if (command === 'H') x = n[0]!;
    else if (command === 'V') y = n[0]!;
    else if (command === 'A') { x = n[5]!; y = n[6]!; }
    else continue;
    points.push([x, y]);
  }
  return points;
}

describe('EngineStateMark', () => {
  const cases = [...ENGINE_STATE_MARK_KINDS.map(kind => [kind, false] as const), ['key', true] as const];

  it.each(cases)('draws %s (absent %s) as a decorative svg on the grid', (kind, absent) => {
    const svg = render(<EngineStateMark kind={kind} absent={absent} />).container.querySelector('svg')!;
    expect(svg.getAttribute('data-engine-state-mark')).toBe(kind);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(svg.getAttribute('class')).toContain('text-secondary');
    expect(svg.outerHTML).not.toMatch(/danger|var\(--ask\)|#[0-9a-f]{3,8}\b/iu);
    expect(svg.children.length).toBeGreaterThan(0);
    const points: [number, number][] = [];
    for (const path of svg.querySelectorAll('path')) {
      const d = path.getAttribute('d')!;
      expect(d).toMatch(/^[MLHVAZ\d.\s-]+$/u);
      points.push(...pathPoints(d));
    }
    const num = (element: Element, name: string) => Number(element.getAttribute(name));
    for (const circle of svg.querySelectorAll('circle')) {
      const r = num(circle, 'r');
      points.push([num(circle, 'cx') - r, num(circle, 'cy') - r], [num(circle, 'cx') + r, num(circle, 'cy') + r]);
    }
    for (const rect of svg.querySelectorAll('rect')) points.push([num(rect, 'x'), num(rect, 'y')], [num(rect, 'x') + num(rect, 'width'), num(rect, 'y') + num(rect, 'height')]);
    expect(points.length).toBeGreaterThan(1);
    for (const point of points) for (const value of point) {
      expect(value).toBeGreaterThanOrEqual(2.25);
      expect(value).toBeLessThanOrEqual(13.75);
    }
    // At most one tinted shape per glyph.
    expect(svg.querySelectorAll('[fill-opacity]').length).toBeLessThanOrEqual(1);
  });

  it('carries "absent" by dashes, not colour: only the missing key has a dashed bow', () => {
    const bow = (absent: boolean) => render(<EngineStateMark kind="key" absent={absent} />).container.querySelector('circle')!;
    expect(bow(true).getAttribute('stroke-dasharray')).toBe('1.6 2.2');
    expect(bow(false).hasAttribute('stroke-dasharray')).toBe(false);
    for (const kind of ['signed-out', 'tool-missing', 'timed-out'] as const) {
      expect(render(<EngineStateMark kind={kind} />).container.querySelectorAll('[stroke-dasharray="1.6 2.2"]')).toHaveLength(1);
    }
  });

  it('opens up at 12 px: a wider key head, two offline arcs, and a no-entry sign for a refusal at every size', () => {
    const at = (kind: 'key' | 'offline' | 'refused', size: 12 | 16) => render(<EngineStateMark kind={kind} size={size} />).container.querySelector('svg')!;
    expect(at('key', 12).querySelector('circle')!.getAttribute('r')).toBe('3');
    expect(at('key', 16).querySelector('circle')!.getAttribute('r')).toBe('2.5');
    expect(at('offline', 12).querySelectorAll('g path')).toHaveLength(2);
    expect(at('offline', 16).querySelectorAll('g path')).toHaveLength(3);
    // Ring and bar, not a turned-back arrow (which read as Redo).
    for (const size of [12, 16] as const) {
      expect(at('refused', size).querySelectorAll('circle')).toHaveLength(1);
      expect(at('refused', size).querySelector('path')!.getAttribute('d')).toBe('M5.5 8H10.5');
    }
  });

  it('keeps a true 1.5 px stroke at 16 and 20, and takes the caller colour', () => {
    const at = (size: 16 | 20) => render(<EngineStateMark kind="sandbox" size={size} className="text-warn" />).container.querySelector('svg')!;
    expect(Number(at(20).getAttribute('stroke-width')) * 20 / 16).toBeCloseTo(1.5);
    expect(at(20).getAttribute('width')).toBe('20');
    const small = at(16);
    expect(Number(small.getAttribute('stroke-width'))).toBeCloseTo(1.5);
    expect(small.getAttribute('class')).toContain('text-warn');
    expect(small.getAttribute('class')).not.toContain('text-secondary');
  });

  it.each(cases)('is still under reduced motion: %s (absent %s) mounts in its final geometry', (kind, absent) => {
    reduceMotion(true);
    const { animate } = fakeAnimate();
    const { container } = render(<EngineStateMark kind={kind} absent={absent} />);
    expect(animate).not.toHaveBeenCalled();
    expect(container.querySelector('animate, animateTransform, animateMotion, set')).toBeNull();
    expect(container.querySelector('[pathLength], [style]')).toBeNull();
  });

  it('is the same finished mark where the host cannot animate', () => {
    reduceMotion(false);
    const { container } = render(<EngineStateMark kind="sandbox" />);
    expect(container.querySelector('[pathLength], [style]')).toBeNull();
    expect(container.querySelector('animate')).toBeNull();
  });

  it('draws its solid strokes on once, in turn, and leaves nothing behind', () => {
    reduceMotion(false);
    const { animate, made } = fakeAnimate();
    const { container, rerender } = render(<EngineStateMark kind="unknown" />);
    // The ring and the bar draw; the dot fades in after them.
    expect(animate).toHaveBeenCalledTimes(3);
    const timings = animate.mock.calls.map(call => (call as unknown as [unknown, { duration: number; delay?: number }])[1]);
    expect(timings.map(timing => timing.duration)).toEqual([320, 320, 240]);
    expect(timings.map(timing => timing.delay)).toEqual([0, 40, 80]);
    expect(container.querySelectorAll('[pathLength="1"]')).toHaveLength(2);
    for (const animation of made) animation.onfinish?.();
    expect(container.querySelector('[pathLength]')).toBeNull();
    expect(container.querySelector('animate')).toBeNull();
    rerender(<EngineStateMark kind="unknown" className="text-warn" />);
    expect(animate).toHaveBeenCalledTimes(3);
  });

  it('fades a dashed mark in whole instead of drawing its dashes', () => {
    reduceMotion(false);
    const { animate } = fakeAnimate();
    const { container } = render(<EngineStateMark kind="signed-out" />);
    expect(animate).toHaveBeenCalledTimes(1);
    expect((animate.mock.calls[0] as unknown as [unknown, { duration: number }])[1].duration).toBe(240);
    expect(container.querySelector('[pathLength]')).toBeNull();
  });
});
