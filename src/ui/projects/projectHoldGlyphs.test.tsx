// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_GRID_COPY, PROJECT_GRID_HOLD_REASONS, projectGridHoldReason } from './projectGridCopy';
import { ASK_BARE_TICK_PATH } from '@/ui/primitives/askGlyphs';
import { HOLD_GLYPH_FAMILIES, LINE_GLYPHS, ProjectHoldGlyph, ProjectLineGlyph } from './projectHoldGlyphs';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const draw = (family: typeof HOLD_GLYPH_FAMILIES[number], enter = false) =>
  render(<ProjectHoldGlyph family={family} enter={enter} />).container.querySelector('svg')!;

/** Every point a path names (ends and control points), in absolute commands and the relative `l`; an arc gives its end point. */
function pathPoints(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let x = 0;
  let y = 0;
  for (const [, command, rest] of d.matchAll(/([A-Za-z])([^A-Za-z]*)/g)) {
    const n = (rest!.match(/-?\d*\.?\d+/g) ?? []).map(Number);
    if (command === 'Z') continue;
    if (command === 'H') x = n[0]!;
    else if (command === 'V') y = n[0]!;
    else if (command === 'A') { x = n[5]!; y = n[6]!; }
    else if (command === 'l') {
      for (let i = 0; i < n.length; i += 2) { x += n[i]!; y += n[i + 1]!; points.push([x, y]); }
      continue;
    }
    else if (command === 'M' || command === 'L' || command === 'C') {
      for (let i = 0; i < n.length; i += 2) points.push([n[i]!, n[i + 1]!]);
      x = n[n.length - 2]!; y = n[n.length - 1]!;
    } else throw new Error(`unexpected path command ${command!}`);
    points.push([x, y]);
  }
  return points;
}

function strokeCentres(svg: SVGSVGElement): Array<[number, number]> {
  const num = (node: Element, name: string) => Number(node.getAttribute(name));
  return [
    ...[...svg.querySelectorAll('path')].flatMap(path => pathPoints(path.getAttribute('d')!)),
    ...[...svg.querySelectorAll('circle')].flatMap((c): Array<[number, number]> => [
      [num(c, 'cx') - num(c, 'r'), num(c, 'cy') - num(c, 'r')], [num(c, 'cx') + num(c, 'r'), num(c, 'cy') + num(c, 'r')]]),
    ...[...svg.querySelectorAll('rect')].flatMap((r): Array<[number, number]> => [
      [num(r, 'x'), num(r, 'y')], [num(r, 'x') + num(r, 'width'), num(r, 'y') + num(r, 'height')]]),
  ];
}

describe('ProjectHoldGlyph', () => {
  it('draws one distinct glyph per family, hidden from assistive tech, in the caller\'s colour', () => {
    const drawings = HOLD_GLYPH_FAMILIES.map(family => {
      const svg = draw(family);
      expect(svg.getAttribute('data-project-hold-glyph')).toBe(family);
      expect(svg.getAttribute('aria-hidden')).toBe('true');
      expect(svg.getAttribute('focusable')).toBe('false');
      expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
      expect(svg.getAttribute('width')).toBe('12');
      expect(svg.getAttribute('stroke')).toBe('currentColor');
      // 1.25 px on screen at 12 px.
      expect(Number(svg.getAttribute('stroke-width')) * 12 / 16).toBeCloseTo(1.25, 5);
      expect(svg.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|var\(/i);
      return svg.innerHTML;
    });
    expect(HOLD_GLYPH_FAMILIES).toHaveLength(9);
    expect(new Set(HOLD_GLYPH_FAMILIES).size).toBe(9);
    expect(new Set(drawings).size).toBe(9);
  });

  it('draws the size reason as the dashed frame and one arrow, with nothing else inside', () => {
    const svg = draw('size');
    expect(svg.querySelectorAll('rect[stroke-dasharray]')).toHaveLength(1);
    expect(svg.querySelectorAll('path')).toHaveLength(1);
    expect(svg.querySelector('[fill-opacity]')).toBeNull();
  });

  it('keeps every stroke centre on the family grid and tints at most one shape', () => {
    for (const family of HOLD_GLYPH_FAMILIES) {
      const svg = draw(family);
      const points = strokeCentres(svg);
      expect(points.length, family).toBeGreaterThan(1);
      for (const [x, y] of points) {
        expect(Math.min(x, y), `${family} ${x},${y}`).toBeGreaterThanOrEqual(2.25);
        expect(Math.max(x, y), `${family} ${x},${y}`).toBeLessThanOrEqual(13.75);
      }
      expect(svg.querySelectorAll('[fill-opacity]').length, family).toBeLessThanOrEqual(1);
    }
  });

  it('never draws the Ask spark: no curved four-point star in any family', () => {
    for (const family of HOLD_GLYPH_FAMILIES) {
      const paths = [...draw(family).querySelectorAll('path')].map(path => path.getAttribute('d')!);
      for (const d of paths) expect(d, family).not.toMatch(/Q/i);
      expect(paths, family).not.toContain('M8 2.25Q8.9 7.1 13.75 8Q8.9 8.9 8 13.75Q7.1 8.9 2.25 8Q7.1 7.1 8 2.25Z');
    }
  });

  it('enters once when asked, and mounts still under reduced motion', () => {
    const animate = vi.fn();
    const original = Element.prototype.animate;
    Element.prototype.animate = animate as unknown as typeof original;
    try {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
      draw('light');
      expect(animate).not.toHaveBeenCalled();
      draw('light', true);
      expect(animate).toHaveBeenCalledTimes(1);
      expect(animate.mock.calls[0]![1]).toMatchObject({ duration: 160 });
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
      const still = draw('outline', true);
      expect(animate).toHaveBeenCalledTimes(1);
      // The still form is the whole drawing, with its dashed half carrying the state.
      expect(still.querySelector('[stroke-dasharray]')).not.toBeNull();
      expect(still.querySelector('animate, animateTransform')).toBeNull();
    } finally { Element.prototype.animate = original; }
  });
});

const drawLine = (kind: typeof LINE_GLYPHS[number], enter = false) =>
  render(<ProjectLineGlyph kind={kind} enter={enter} />).container.querySelector('svg')!;

describe('ProjectLineGlyph', () => {
  it('draws each line mark with the hold glyphs\' svg attributes, whole inside the 16-unit box', () => {
    expect(LINE_GLYPHS).toEqual(['aside', 'alert', 'tick']);
    const hold = draw('edge');
    const drawings = LINE_GLYPHS.map(kind => {
      const svg = drawLine(kind);
      expect(svg.getAttribute('data-project-line-glyph')).toBe(kind);
      expect(svg.hasAttribute('data-project-hold-glyph')).toBe(false);
      for (const name of ['aria-hidden', 'focusable', 'viewBox', 'width', 'height', 'fill', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'class']) {
        expect(svg.getAttribute(name), `${kind} ${name}`).toBe(hold.getAttribute(name));
      }
      expect(svg.innerHTML).not.toMatch(/#[0-9a-f]{3,8}\b|rgb\(|var\(|stroke-width|fill-opacity/i);
      const reach = Number(svg.getAttribute('stroke-width')) / 2;
      const points = strokeCentres(svg);
      expect(points.length, kind).toBeGreaterThan(1);
      for (const [x, y] of points) {
        expect(Math.min(x, y) - reach, `${kind} ${x},${y}`).toBeGreaterThanOrEqual(0);
        expect(Math.max(x, y) + reach, `${kind} ${x},${y}`).toBeLessThanOrEqual(16);
        // The quarter grid the family is drawn on, bar the alert's dot (a 0.01 stub that the round cap turns into a point).
        if (!(kind === 'alert' && y === 11.01)) expect([x * 4 % 1, y * 4 % 1], `${kind} ${x},${y}`).toEqual([0, 0]);
      }
      return svg.innerHTML;
    });
    expect(new Set(drawings).size).toBe(LINE_GLYPHS.length);
  });

  it('draws the tick Ask draws and the band\'s attention mark, and stands the flag as tall as a hold frame', () => {
    const paths = (kind: typeof LINE_GLYPHS[number]) => [...drawLine(kind).querySelectorAll('path')].map(path => path.getAttribute('d'));
    expect(paths('tick')).toEqual([ASK_BARE_TICK_PATH]);
    const alert = drawLine('alert');
    expect(['cx', 'cy', 'r'].map(name => alert.querySelector('circle')!.getAttribute(name))).toEqual(['8', '8', '6.25']);
    expect(paths('alert')).toEqual(['M8 4.75V8.5M8 11V11.01']);
    const flag = strokeCentres(drawLine('aside'));
    const ys = flag.map(([, y]) => y);
    const frame = strokeCentres(draw('edge')).map(([, y]) => y);
    expect(Math.max(...ys)).toBe(Math.max(...frame));
    expect(Math.min(...ys) - Math.min(...frame)).toBeLessThanOrEqual(0.25);
    // The pole is the flag's left edge: nothing is drawn to the left of it.
    expect(Math.min(...flag.map(([x]) => x))).toBe(3.75);
  });

  it('stays out of the hold families, which a test ties to the hold reasons', () => {
    for (const kind of LINE_GLYPHS) expect(HOLD_GLYPH_FAMILIES as readonly string[]).not.toContain(kind);
  });

  it('enters exactly as a hold glyph does, and mounts still under reduced motion', () => {
    const animate = vi.fn();
    const original = Element.prototype.animate;
    Element.prototype.animate = animate as unknown as typeof original;
    try {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query }));
      drawLine('tick');
      expect(animate).not.toHaveBeenCalled();
      draw('light', true);
      drawLine('tick', true);
      expect(animate).toHaveBeenCalledTimes(2);
      expect(animate.mock.calls[1]).toEqual(animate.mock.calls[0]);
      expect(animate.mock.calls[1]![1]).toMatchObject({ duration: 160 });
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query }));
      drawLine('aside', true);
      expect(animate).toHaveBeenCalledTimes(2);
    } finally { Element.prototype.animate = original; }
  });
});

describe('hold reason families', () => {
  it('gives every reason a card can name one of the drawn families', () => {
    expect(PROJECT_GRID_HOLD_REASONS).toHaveLength(22);
    for (const reason of PROJECT_GRID_HOLD_REASONS) expect(HOLD_GLYPH_FAMILIES, reason.short).toContain(reason.family);
    expect(new Set(PROJECT_GRID_HOLD_REASONS.map(reason => reason.family))).toEqual(new Set(HOLD_GLYPH_FAMILIES));
  });

  it('draws a reason it cannot name as the shared needs-a-look', () => {
    const unnamed = projectGridHoldReason(['made-up-token'], null);
    expect(unnamed.short).toBe(PROJECT_GRID_COPY.openToCheck);
    expect(unnamed.family).toBe('changed');
    expect(projectGridHoldReason(['source-enlargement-required'], null).family).toBe('size');
    expect(projectGridHoldReason(['subject-fill:outside-method-threshold'], null).family).toBe('edge');
  });

  it('maps busy-scene not-separated, uncertain status, mask failures, and storage-full skip reasons accurately', () => {
    expect(projectGridHoldReason(['not-separated'], null, { subjectRoute: 'busy-scene' }).short).toBe('Busy background');
    expect(projectGridHoldReason(['not-separated'], null, { subjectRoute: 'plain-background' }).short).toBe('Product unclear');
    expect(projectGridHoldReason(['not-separated'], null).short).toBe('Product unclear');
    expect(projectGridHoldReason(['busy room backdrop'], null).short).toBe('Busy background');
    expect(projectGridHoldReason([], null, { itemStatus: 'uncertain' }).short).toBe('Interrupted');
    expect(projectGridHoldReason(['mask touches the frame'], null).short).toBe('Touches the edge');
    expect(projectGridHoldReason(['mask covers 96% of frame'], null).short).toBe('Product unclear');
    expect(projectGridHoldReason([], 'Not enough room for prepared results on this device. Results from other runs are using 120 MB.').short)
      .toBe('No room left');
  });

  it('makes every entry in PROJECT_GRID_HOLD_REASONS reachable from projectGridHoldReason', () => {
    const samples: Array<Parameters<typeof projectGridHoldReason>> = [
      [['source-enlargement-required'], null],
      [['cropped-at-source-frame'], null],
      [['more-than-one-product'], null],
      [['person-or-animal'], null],
      [['overlay-text'], null],
      [['margin-text'], null],
      [['mark-overlap'], null],
      [['low-contrast'], null],
      [['not-separated'], null, { subjectRoute: 'busy-scene' }],
      [['not-separated'], null, { subjectRoute: 'plain-background' }],
      [['no-subject'], null],
      [['shadow-policy-conflict'], null],
      [['background-residual:outside-method-threshold'], null],
      [['tone-clipping:outside-method-threshold'], null],
      [['subject-fill:outside-method-threshold'], null],
      [['output-size:outside-method-threshold'], null],
      [['product-body-altered'], null],
      [['capability-check'], null],
      [['stale-source'], null],
      [['source-unavailable'], null],
      [[], null, { itemStatus: 'uncertain' }],
      [[], 'Not enough room for prepared results on this device.'],
    ];
    const reached = new Set(samples.map(args => projectGridHoldReason(...args).short));
    for (const reason of PROJECT_GRID_HOLD_REASONS) {
      expect(reached.has(reason.short), `unreachable hold reason: ${reason.short}`).toBe(true);
    }
  });
});
