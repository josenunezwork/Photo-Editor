import { describe, expect, it } from 'vitest';
import { countSubjectComponents, countSubjectProducts } from './roleProgram';

// Synthetic masks only: stacked products and products cut by one frame edge are told apart from one product's parts.
type Rect = readonly [number, number, number, number];
const S = 1000;
function mask(rects: readonly Rect[]): Uint8Array {
  const out = new Uint8Array(S * S);
  for (const [x0, y0, x1, y1] of rects) for (let y = y0; y < y1; y++) out.fill(255, y * S + x0, y * S + x1);
  return out;
}
const count = (rects: readonly Rect[]) => countSubjectComponents(mask(rects), S, S);

describe('countSubjectComponents: stacked and edge-cut products', () => {
  it('two boxes stacked vertically with a clear gap are two', () => {
    expect(count([[350, 50, 650, 350], [350, 650, 650, 950]])).toBe(2);
  });
  it('two boxes both cut by the bottom edge with a gap are two', () => {
    expect(count([[100, 700, 400, 1000], [600, 700, 900, 1000]])).toBe(2);
  });
  it('a borderline stacked gap is held, not guessed as one', () => {
    expect(count([[350, 50, 650, 400], [350, 590, 650, 940]])).toBeGreaterThan(1);
  });
  it('one tall product with a thin lid/body seam is one', () => {
    expect(count([[350, 100, 650, 500], [350, 506, 650, 900]])).toBe(1);
  });
  it('a lid and body of matching width with a moderate gap are one', () => {
    expect(count([[350, 100, 650, 300], [350, 420, 650, 900]])).toBe(1);
  });
  it('one product cut by an edge is one', () => {
    expect(count([[300, 600, 700, 1000]])).toBe(1);
  });
  it('one product plus dust is one', () => {
    const rects: Rect[] = [[300, 300, 700, 700]];
    for (let i = 0; i < 40; i++) rects.push([50 + ((i * 97) % 900), 900 + ((i * 13) % 80), 51 + ((i * 97) % 900), 901 + ((i * 13) % 80)]);
    expect(count(rects)).toBe(1);
  });
});

// Three outcomes: 1 (one product), 2 (clearly separate products) or 'ambiguous' (held for review). Review round 1 cases.
type Outcome = 1 | 2 | 'ambiguous';
const outcome = (rects: readonly Rect[]): Outcome => {
  const { count: n, ambiguous } = countSubjectProducts(mask(rects), S, S);
  return ambiguous ? 'ambiguous' : n > 1 ? 2 : 1;
};
const CASES: ReadonlyArray<readonly [string, readonly Rect[], readonly Outcome[]]> = [
  // Lane's own and pinned single products: always 1.
  ['lid and body of matching width, gap 120', [[350, 100, 650, 300], [350, 420, 650, 900]], [1]],
  ['glass: only cap + label (pinned SINGLE)', [[420, 100, 580, 200], [400, 500, 600, 750]], [1]],
  ['U-shape, base out of frame (pinned SINGLE)', [[200, 400, 350, 1000], [650, 400, 800, 1000]], [1]],
  // Opus: two products, never 1.
  ['opus A: big box over quarter-area box, gap 300', [[300, 50, 700, 450], [400, 750, 600, 950]], [2, 'ambiguous']],
  ['opus B: two tall bottles cut by the bottom edge, gap 400', [[150, 400, 300, 1000], [700, 400, 850, 1000]], [2, 'ambiguous']],
  ['opus C: big and smaller product cut by the bottom edge, gap 300', [[50, 500, 450, 1000], [750, 750, 950, 1000]], [2, 'ambiguous']],
  ['two boxes stacked, gap 300', [[350, 50, 650, 350], [350, 650, 650, 950]], [2]],
  ['two boxes cut by the bottom edge, gap 200', [[100, 700, 400, 1000], [600, 700, 900, 1000]], [2]],
  // Fable: one product in parts, never counted as clearly two (held as ambiguous at worst).
  ['fable: cap 160x100 + label 200x150', [[420, 100, 580, 200], [400, 500, 600, 650]], [1, 'ambiguous']],
  ['fable: foil neck 100x300 + label 260x200, gap 150', [[450, 100, 550, 400], [370, 550, 630, 750]], [1, 'ambiguous']],
  ['fable: jar lid 300x120 + label 300x200, gap 250', [[350, 150, 650, 270], [350, 520, 650, 720]], [1, 'ambiguous']],
  ['fable: lid 300x250 lifted 200px above body 300x400', [[350, 60, 650, 310], [350, 510, 650, 910]], [1, 'ambiguous']],
  ['fable: narrow tall lid 140x300 over body 300x250, gap 110', [[430, 100, 570, 400], [350, 510, 650, 760]], [1, 'ambiguous']],
  ['fable: box 300x300 + reflection 300x200, gap 180', [[350, 200, 650, 500], [350, 680, 650, 880]], [1, 'ambiguous']],
  ['fable: U-shape, base out of frame, legs 250x450', [[150, 550, 400, 1000], [600, 550, 850, 1000]], [1, 'ambiguous']],
  // Review round 2: wide 'sure' joins let clear pairs run as one; they must be held (ambiguous) or counted two.
  ['fable F1: small box 200x200 above big box 400x400, gap 300', [[400, 50, 600, 250], [300, 550, 700, 950]], [2, 'ambiguous']],
  ['fable F2: two tall bottles cut by the bottom edge, gap 350', [[150, 400, 300, 1000], [650, 400, 800, 1000]], [2, 'ambiguous']],
  ['opus A mirror: quarter-area box above big box, gap 350', [[400, 50, 600, 250], [300, 600, 700, 1000]], [2, 'ambiguous']],
  ['opus B at gap 350: two tall bottles cut by the bottom edge', [[150, 400, 300, 1000], [650, 400, 800, 1000]], [2, 'ambiguous']],
  // Beyond the four-bridge maybe limit nothing joins, so cap and label 400px apart read as two (like opus B at 400).
  ['fable F3a: cap 160x100 400px above label 200x250', [[420, 20, 580, 120], [400, 520, 600, 770]], [2]],
  // A wide shadow or base under a narrow product (widths differ over 2x) could be one product: held, not two.
  ['fable F3b: bottle 150x450 over shadow 700x100, gap 110', [[425, 100, 575, 550], [150, 660, 850, 760]], ['ambiguous']],
];

describe('countSubjectProducts: one, two or ambiguous', () => {
  for (const [name, rects, allowed] of CASES) it(name, () => expect(allowed).toContain(outcome(rects)));
  it('an ambiguous count is still more than one for the plain count', () => {
    expect(count([[350, 60, 650, 310], [350, 510, 650, 910]])).toBeGreaterThan(1);
  });
});
