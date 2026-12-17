// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PROJECT_GRID_COPY, PROJECT_GRID_HOLD_REASONS, projectGridHoldReason } from './projectGridCopy';
import { HOLD_GLYPH_FAMILIES, ProjectHoldGlyph } from './projectHoldGlyphs';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const draw = (family: typeof HOLD_GLYPH_FAMILIES[number], enter = false) =>
  render(<ProjectHoldGlyph family={family} enter={enter} />).container.querySelector('svg')!;

/** Every point a path names (ends and control points), in absolute commands only; an arc gives its end point. */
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

describe('hold reason families', () => {
  it('gives every reason a card can name one of the drawn families', () => {
    expect(PROJECT_GRID_HOLD_REASONS).toHaveLength(20);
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
});
