// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AskCompareGlyph, AskFollowEditGlyph, AskLatestRequestGlyph, AskMarkAreaGlyph, AskOptionsGlyph, AskReviewedAreasGlyph,
  AskStopGlyph } from './askOptionGlyphs';

afterEach(cleanup);

/** Absolute end points of a path's M/L/H/V/A commands (the only ones these glyphs draw with). */
function pathPoints(d: string): Array<[number, number]> {
  const points: Array<[number, number]> = [];
  let x = 0; let y = 0;
  for (const [, command, args] of d.matchAll(/([MLHVAZ])([^MLHVAZ]*)/gu)) {
    const n = (args!.match(/-?\d*\.?\d+/gu) ?? []).map(Number);
    if (command === 'M' || command === 'L') for (let i = 0; i < n.length; i += 2) { x = n[i]!; y = n[i + 1]!; points.push([x, y]); }
    else if (command === 'H') { x = n[0]!; points.push([x, y]); }
    else if (command === 'V') { y = n[0]!; points.push([x, y]); }
    else if (command === 'A') for (let i = 0; i < n.length; i += 7) { x = n[i + 5]!; y = n[i + 6]!; points.push([x, y]); }
  }
  return points;
}

const glyphs = {
  'latest-request': <AskLatestRequestGlyph />, 'mark-area': <AskMarkAreaGlyph />, 'reviewed-areas': <AskReviewedAreasGlyph />,
  'follow-edit': <AskFollowEditGlyph />, compare: <AskCompareGlyph />, stop: <AskStopGlyph />, 'more-options': <AskOptionsGlyph open />,
};

describe('More Options glyphs', () => {
  it.each(Object.entries(glyphs))('%s is decorative and stays on the family grid', (name, glyph) => {
    const { container } = render(glyph);
    const svg = container.querySelector('svg')!;
    expect(svg.getAttribute('data-ask-option-glyph')).toBe(name);
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.getAttribute('focusable')).toBe('false');
    expect(svg.getAttribute('viewBox')).toBe('0 0 16 16');
    expect(svg.getAttribute('stroke')).toBe('currentColor');
    expect(Number(svg.getAttribute('stroke-width')) * Number(svg.getAttribute('width')) / 16).toBeCloseTo(1.5);
    const inStroke = (v: number) => v >= 2.25 - 1e-9 && v <= 13.75 + 1e-9;
    for (const path of svg.querySelectorAll('path')) for (const [x, y] of pathPoints(path.getAttribute('d')!)) {
      expect(inStroke(x) && inStroke(y), `${name} ${x},${y}`).toBe(true);
    }
    for (const rect of svg.querySelectorAll('rect')) {
      const [x, y, w, h] = ['x', 'y', 'width', 'height'].map(a => Number(rect.getAttribute(a)));
      expect(inStroke(x!) && inStroke(y!) && inStroke(x! + w!) && inStroke(y! + h!)).toBe(true);
    }
    for (const circle of svg.querySelectorAll('circle')) {
      const [cx, cy, r] = ['cx', 'cy', 'r'].map(a => Number(circle.getAttribute(a)));
      const reach = r! + 1.5 / 2;
      expect(cx! - reach >= 1.5 && cx! + reach <= 14.5 && cy! - reach >= 1.5 && cy! + reach <= 14.5).toBe(true);
    }
    // At most one tinted shape.
    expect(svg.querySelectorAll('[fill-opacity]').length).toBeLessThanOrEqual(1);
  });

  it('the summary mark slides its knobs toward each other when open', () => {
    const knobs = (open: boolean) => {
      const { container, unmount } = render(<AskOptionsGlyph open={open} />);
      const at = [...container.querySelectorAll<SVGCircleElement>('[data-ask-option-knob]')].map(knob => knob.style.transform);
      unmount();
      return at;
    };
    expect(knobs(false)).toEqual(['translateX(0px)', 'translateX(0px)']);
    expect(knobs(true)).toEqual(['translateX(2px)', 'translateX(-2px)']);
  });
});
