import { describe, expect, it } from 'vitest';
import { countSubjectComponents } from './roleProgram';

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
  it('a borderline stacked gap is held as two, not guessed as one', () => {
    expect(count([[350, 50, 650, 400], [350, 590, 650, 940]])).toBe(2);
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
