import { describe, expect, it } from 'vitest';
import {
  admitEdge, admittedAlpha, EASILY_WORSE, edgeCases, edgeCoverage, edgeOutline, edgePhoto, edgePixels, EDGE_SCENES, EDGE_SHAPES, median, plainEdge,
} from './paidOutlineEdge.testFixture';

// A photo of 448 px outlined on 112 px has the edge of a 4096 px photo on a provider's canvas, at a cost a fast test can pay.
// The full 20 cases, and the time at 4 megapixels, are in the heavy file.
const SIZE = 448, CELLS = 112;
const dark = EDGE_SCENES['dark product, light grey sweep']!;

/** Mean distance from the true coverage near the edge, 0..255. */
function matteError(alpha: Uint8Array, coverage: Float32Array, width: number) {
  const near = edgePixels(coverage, width);
  return near.reduce((sum, i) => sum + Math.abs(alpha[i]! - 255 * coverage[i]!), 0) / near.length;
}

describe('the edge of an admitted outline', () => {
  const coverage = edgeCoverage(EDGE_SHAPES.box!, SIZE), photo = edgePhoto(coverage, SIZE, dark);
  const outline = edgeOutline(coverage, SIZE, CELLS, CELLS);

  it('is taken from a photo larger than the canvas, and never ends worse than the enlarged outline', () => {
    // At this size the plain edge of the pale box, half a pixel off, is refused before its edge matters.
    const cases = edgeCases(SIZE, CELLS, name => name.startsWith('box') && name !== 'box, pale product, pale sweep, half a pixel off');
    expect(cases.length).toBe(9);
    expect(cases.filter(c => EASILY_WORSE.includes(c.name)).length).toBe(2);
    for (const c of cases) expect(c.after, c.name).toBeLessThanOrEqual(c.before);
    expect(median(cases.map(c => c.after))).toBeLessThan(0.6 * median(cases.map(c => c.before)));
  });

  it('is the enlarged outline, byte for byte, when the photo is about the size of the canvas or smaller', () => {
    for (const cells of [SIZE, Math.round(SIZE / 1.2)]) {
      const large = edgeOutline(coverage, SIZE, cells, cells, 1);
      expect(admittedAlpha(admitEdge(photo, large, cells))).toEqual(plainEdge(large, cells, SIZE, SIZE));
    }
  });

  it('does not reach into another object of the same colour that touches the product', () => {
    const beside = (x: number, y: number) => coverage[y * SIZE + x] === 0 && x > SIZE / 2 && x < 0.86 * SIZE && y > 0.42 * SIZE && y < 0.58 * SIZE;
    const alpha = admittedAlpha(admitEdge(edgePhoto(coverage, SIZE, dark, beside), outline, CELLS)), plain = plainEdge(outline, CELLS, SIZE, SIZE);
    let gained = 0;
    for (let i = 0; i < alpha.length; i++) if (beside(i % SIZE, Math.floor(i / SIZE)) && alpha[i]! > plain[i]!) gained++;
    expect(gained).toBe(0);
    expect(matteError(alpha, coverage, SIZE)).toBeLessThan(0.6 * matteError(plain, coverage, SIZE));
  });

  it('follows a padded canvas, an unequal stretch and a reply moved by a pixel, and never reads the reply\'s colours', () => {
    const high = 104, drawn = edgeOutline(coverage, SIZE, CELLS, high), plain = plainEdge(drawn, CELLS, SIZE, SIZE);
    const woven = edgePhoto(coverage, SIZE, { ...dark, weave: 30 }), result = admitEdge(woven, drawn, CELLS, { pad: 12, move: 1 });
    const alpha = admittedAlpha(result);
    expect(result.measures.shiftPx).toBe(1);
    expect(matteError(alpha, coverage, SIZE)).toBeLessThan(0.5 * matteError(plain, coverage, SIZE));
    expect(admittedAlpha(admitEdge(woven, drawn, CELLS, { pad: 12, move: 1, tint: 5 }))).toEqual(alpha);
  });

  it('keeps the enlarged outline when the photo\'s own edge would part a thin strap', () => {
    // Two blocks joined by a strap 1.5 px wide, which the provider drew one outline pixel (4 px) wide.
    const width = 1536, height = 512, cells = width / 4;
    const strapped = new Float32Array(width * height);
    for (let y = 100; y < 420; y++) for (let x = 300; x < 1220; x++) {
      if (x < 620 || x >= 900) strapped[y * width + x] = 1;
      else if (y === 259 || y === 260) strapped[y * width + x] = y === 259 ? 1 : 0.5;
    }
    const drawn = edgeOutline(strapped, width, cells, height / 4);
    for (let x = 155; x < 225; x++) { drawn[64 * cells + x] = 210; drawn[65 * cells + x] = 0; }
    const result = admitEdge(edgePhoto(strapped, width, dark), drawn, cells);
    expect(admittedAlpha(result)).toEqual(plainEdge(drawn, cells, width, height));
  });
});
