import { describe, expect, it } from 'vitest';
import { assessSubjectMatte, consolidateSubjectMatte, localMethodWorkingSource, resampleAlphaArea } from './methodLocalSubject';
import {
  admitEdge, admittedAlpha, EASILY_WORSE, edgeCases, edgeCoverage, edgeError, edgeOutline, edgePhoto, edgePixels, EDGE_SCENES, EDGE_SHAPES, outOfFocus, plainEdge, softened,
} from './paidOutlineEdge.testFixture';
import { PAID_OUTLINE_ADMISSION } from './paidOutlineMatte';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

// A photo of 448 px outlined on 112 px has the edge of a 4096 px photo on a provider's canvas, at a cost a fast test can pay.
// The full 20 cases, and the time at 4 megapixels, are in the heavy file.
const SIZE = 448, CELLS = 112;
const dark = EDGE_SCENES['dark product, light grey sweep']!, blue = EDGE_SCENES['blue product, beige sweep']!;
/** The outline pixel over a photo pixel. */
const cellOf = (i: number) => (Math.floor(i / SIZE) >> 2) * CELLS + ((i % SIZE) >> 2);

/** Mean distance from the true coverage near the edge, 0..255. */
function matteError(alpha: Uint8Array, coverage: Float32Array, width: number, where: (x: number, y: number) => boolean = () => true) {
  const near = edgePixels(coverage, width).filter(i => where(i % width, Math.floor(i / width)));
  return near.reduce((sum, i) => sum + Math.abs(alpha[i]! - 255 * coverage[i]!), 0) / near.length;
}

describe('the edge of an admitted outline', () => {
  const coverage = edgeCoverage(EDGE_SHAPES.box!, SIZE), photo = edgePhoto(coverage, SIZE, dark), bluePhoto = edgePhoto(coverage, SIZE, blue);
  const outline = edgeOutline(coverage, SIZE, CELLS, CELLS);

  it('is taken from a photo larger than the canvas, and never ends worse than the enlarged outline', () => {
    const cases = edgeCases(SIZE, CELLS, name => name.startsWith('box') && (EASILY_WORSE.includes(name) || name.endsWith('light grey sweep, half a pixel off')));
    expect(cases.length).toBe(3);
    expect(cases.filter(c => EASILY_WORSE.includes(c.name)).length).toBe(2);
    for (const c of cases) expect(c.after, c.name).toBeLessThanOrEqual(EASILY_WORSE.includes(c.name) ? c.before : 0.4 * c.before);
  });

  it('leaves the product solid wherever the outline is, with no lighter line beside the edge, and no haze outside', () => {
    const partly = (alpha: Uint8Array, wanted: number[]) => wanted.filter(i => alpha[i]! < 250).length, hazy = (alpha: Uint8Array) => outside.filter(i => alpha[i]).length;
    const outside = [...coverage.keys()].filter(i => !coverage[i] && [-2, 2].every(d => !coverage[i + d] && !coverage[i + d * SIZE]));
    for (const [shown, drawn] of [[photo, outline], [bluePhoto, softened(softened(outline, CELLS), CELLS)]] as const) {
      // Product under an outline pixel drawn opaque: enlarged, the rim of such a pixel is only about 80% opaque.
      const inside = [...coverage.keys()].filter(i => coverage[i] === 1 && drawn[cellOf(i)]! >= PAID_OUTLINE_ADMISSION.opaqueAlpha);
      const alpha = admittedAlpha(admitEdge(shown, drawn, CELLS)), plain = plainEdge(drawn, CELLS, SIZE, SIZE);
      expect(partly(plain, inside)).toBeGreaterThan(1500);
      expect(partly(alpha, inside)).toBe(0);
      // Nor is a changed pixel left just short of solid: on a dark background a light product shows even that.
      expect([...alpha.keys()].filter(i => plain[i]! >= 128 && alpha[i] !== plain[i] && alpha[i]! >= 250 && alpha[i]! < 255).length).toBe(0);
      expect(hazy(plain)).toBeGreaterThan(1500);
      // A softened outline is hazy further out than the step reaches.
      if (drawn === outline) expect(hazy(alpha)).toBe(0);
    }
  });

  it('puts no loose bits beside the product and no pinholes in it', () => {
    // On the right, lines of the product's colour lie 3 px beside it; on the left, marks of the backdrop's are printed 2 px inside it.
    const { traceAlpha, opaqueAlpha } = PAID_OUTLINE_ADMISSION, row = (y: number) => Math.abs(y - SIZE / 2) < 140 && y % 8 < 2;
    const lines = (x: number, y: number) => x > SIZE / 2 && row(y) && !coverage[y * SIZE + x - 3];
    const marks = (i: number) => i % SIZE < SIZE / 2 && row(Math.floor(i / SIZE)) && coverage[i - 2] === 1 && coverage[i - 4]! < 1;
    for (const scene of [blue, EDGE_SCENES['pale product, pale sweep']!]) {
      const alpha = admittedAlpha(admitEdge(edgePhoto(coverage.map((a, i) => (marks(i) ? 0 : a)), SIZE, scene, lines), outline, CELLS));
      const pieces = (wanted: (a: number) => boolean) => labelComponents(Uint8Array.from(alpha, a => Number(wanted(a))), SIZE, SIZE, 8).components.length;
      // One piece each, and still one when what is too faint to see is left out.
      expect([1, traceAlpha].map(least => pieces(a => a >= least))).toEqual([1, 1]);
      expect([250, opaqueAlpha].map(most => pieces(a => a < most))).toEqual([1, 1]);
    }
  });

  it('settles by depth what the photo leaves open where the product hardly differs from what is behind it', () => {
    // The share of the enlarged outline's error that may be left. Left to the fits alone it is 0.14 to 0.30, and 0.71.
    for (const [name, cells, left] of [['pale product, pale sweep', CELLS, 0.13], ['mid-grey product, contact shadow', 299, 0.69]] as const) {
      const scene = EDGE_SCENES[name]!, shown = edgePhoto(coverage, SIZE, scene), drawn = softened(edgeOutline(coverage, SIZE, cells, cells), cells);
      const before = edgeError(shown, coverage, scene, plainEdge(drawn, cells, SIZE, SIZE));
      expect(edgeError(shown, coverage, scene, admittedAlpha(admitEdge(shown, drawn, cells))), name).toBeLessThan(left * before);
    }
  });

  it('is the enlarged outline, byte for byte, when the photo is up to 1.25 times the size of the canvas', () => {
    const size = 400, small = edgeCoverage(EDGE_SHAPES.box!, size), shown = edgePhoto(small, size, dark);
    for (const [cells, same] of [[320, true], [316, false]] as const) {
      const drawn = edgeOutline(small, size, cells, cells, 1), alpha = admittedAlpha(admitEdge(shown, drawn, cells)), plain = plainEdge(drawn, cells, size, size);
      if (same) expect(alpha).toEqual(plain);
      else expect(alpha).not.toEqual(plain);
    }
  });

  it('is the enlarged outline when Method would hold the photo for the new edge', () => {
    // A square drawn a quarter of a pixel too large on every side: just over the smallest size Method takes, and just under it as it is.
    const size = 585, cells = 460;
    const square = (half: number) => Float32Array.from({ length: size * size }, (_, i) =>
      Math.max(0, Math.min(1, half + 0.5 - Math.max(Math.abs(i % size - 271.5), Math.abs(Math.floor(i / size) - 271.5)))));
    const actual = square(28.9), small = edgePhoto(actual, size, dark), drawn = edgeOutline(square(29.15), size, cells, cells), working = localMethodWorkingSource(small);
    // What `resolveCatalogueSubject` does with a matte it is handed.
    const refusal = (alpha: Uint8Array) => {
      const matte = resampleAlphaArea(alpha, size, size, working.width, working.height);
      return assessSubjectMatte(working, matte, { pieces: consolidateSubjectMatte(matte, working.width, working.height).pieces }).reason;
    };
    expect(refusal(Uint8Array.from(actual, a => Math.round(255 * a)))).toBe('implausible-subject-size');
    expect(refusal(plainEdge(drawn, cells, size, size))).toBeNull();
    expect(refusal(admittedAlpha(admitEdge(small, drawn, cells)))).toBeNull();
  });

  it('keeps the enlarged outline where the product has a rim of the backdrop\'s colour, and only there', () => {
    // On the right the photo shows the product ending 2 px, half an outline pixel, inside its own edge.
    const box = (rim: number) => edgeCoverage((x, y) => x > -115 && x < 115 - rim && Math.abs(y) < 148.2, SIZE);
    const whole = box(0), drawn = edgeOutline(whole, SIZE, CELLS, CELLS), plain = plainEdge(drawn, CELLS, SIZE, SIZE);
    const alpha = admittedAlpha(admitEdge(edgePhoto(box(2), SIZE, dark), drawn, CELLS));
    const right = (x: number, y: number) => x > 320 && Math.abs(y - SIZE / 2) < 120, left = (x: number, y: number) => right(SIZE - 1 - x, y);
    expect(matteError(alpha, whole, SIZE, right)).toBeLessThanOrEqual(matteError(plain, whole, SIZE, right));
    expect(matteError(alpha, whole, SIZE, left)).toBeLessThan(0.1 * matteError(plain, whole, SIZE, left));
  });

  it('keeps the enlarged outline where the photo has no sharper edge to give: out of focus, or blown out to white', () => {
    // One outline pixel just inside the left edge is drawn partly clear, and stays so.
    const flecked = outline.slice();
    flecked[56 * CELLS + 29] = 200;
    expect(admittedAlpha(admitEdge(outOfFocus(photo, 3), flecked, CELLS))).toEqual(plainEdge(flecked, CELLS, SIZE, SIZE));
    const bright = { ...bluePhoto, rgba: bluePhoto.rgba.slice() }, drawn = softened(outline, CELLS), within = (x: number, y: number) => x < 174 && y < 94;
    for (let y = 0; y < 110; y++) bright.rgba.fill(255, y * SIZE * 4, (y * SIZE + 190) * 4);
    const corner = (alpha: Uint8Array) => alpha.filter((_, i) => within(i % SIZE, Math.floor(i / SIZE)));
    expect(corner(admittedAlpha(admitEdge(bright, drawn, CELLS)))).toEqual(corner(plainEdge(drawn, CELLS, SIZE, SIZE)));
  });

  it('changes nothing further than two outline pixels from the outline\'s edge, and one pixel deeper only makes the product solid', () => {
    // Slanted marks of the backdrop's colour are printed 6 to 16 px inside the product's left side, and the outline is soft there.
    const box = (marked: boolean) => edgeCoverage((x, y) => Math.abs(x) < 115 && Math.abs(y) < 148.2 && !(marked && x > -109 && x < -99 && (y + x / 2 + 600) % 20 < 10), SIZE);
    let drawn = edgeOutline(box(false), SIZE, CELLS, CELLS);
    for (let k = 0; k < 4; k++) drawn = softened(drawn, CELLS);
    const alpha = admittedAlpha(admitEdge(edgePhoto(box(true), SIZE, dark), drawn, CELLS)), plain = plainEdge(drawn, CELLS, SIZE, SIZE);
    const solid = drawn.map(a => Number(a >= PAID_OUTLINE_ADMISSION.solidAlpha));
    const besideOther = (cell: number, radius: number) => {
      for (let y = -radius; y <= radius; y++) for (let x = -radius; x <= radius; x++) if (solid[cell + y * CELLS + x] !== solid[cell]) return true;
      return false;
    };
    let changed = 0, softBeyond = 0, changedBeyond = 0;
    for (let i = 0; i < alpha.length; i++) {
      const cell = cellOf(i), within = besideOther(cell, 2) || (solid[cell] && besideOther(cell, 3) && alpha[i]! >= plain[i]!);
      if (within) changed += Number(alpha[i] !== plain[i]);
      else if (alpha[i] !== plain[i]) changedBeyond++;
      else if (plain[i]! > 5 && plain[i]! < 250) softBeyond++;
    }
    expect(changed).toBeGreaterThan(5000);
    expect(softBeyond).toBeGreaterThan(1000);
    expect(changedBeyond).toBe(0);
  });

  it('does not take in something of the same colour that touches the product, be it wide or narrow', () => {
    const plain = plainEdge(outline, CELLS, SIZE, SIZE);
    for (const [scene, wide] of [[blue, 48], [blue, 8], [dark, 8]] as const) {
      const beside = (x: number, y: number) => Math.abs(y - SIZE / 2) < 36 && coverage[y * SIZE + x] === 0 && coverage[y * SIZE + x - wide]! > 0;
      const alpha = admittedAlpha(admitEdge(edgePhoto(coverage, SIZE, scene, beside), outline, CELLS));
      expect(matteError(alpha, coverage, SIZE, beside)).toBeLessThan(1.5 * matteError(plain, coverage, SIZE, beside));
      expect(matteError(alpha, coverage, SIZE)).toBeLessThan(0.2 * matteError(plain, coverage, SIZE));
    }
  });

  it('follows a padded canvas, an unequal stretch and a reply moved by a pixel, and never reads the reply\'s colours', () => {
    const high = 104, drawn = edgeOutline(coverage, SIZE, CELLS, high), plain = plainEdge(drawn, CELLS, SIZE, SIZE);
    const woven = edgePhoto(coverage, SIZE, { ...dark, weave: 30 }), result = admitEdge(woven, drawn, CELLS, { pad: 12, move: 1 });
    const alpha = admittedAlpha(result);
    expect(result.measures.shiftPx).toBe(1);
    expect(matteError(alpha, coverage, SIZE)).toBeLessThan(0.5 * matteError(plain, coverage, SIZE));
    expect(admittedAlpha(admitEdge(woven, drawn, CELLS, { pad: 12, move: 1, tint: 5 }))).toEqual(alpha);
  });

  it('takes a canvas that is finer than the photo one way', () => {
    const drawn = edgeOutline(coverage, SIZE, CELLS, 560);
    expect(matteError(admittedAlpha(admitEdge(photo, drawn, CELLS)), coverage, SIZE)).toBeLessThan(0.2 * matteError(plainEdge(drawn, CELLS, SIZE, SIZE), coverage, SIZE));
  });

  it('keeps the enlarged outline when the photo\'s own edge would part a thin strap', () => {
    // Two blocks joined by a strap 1.5 px wide, which the provider drew one outline pixel (4 px) wide.
    const width = 1536, height = 160, cells = width / 4;
    const strapped = new Float32Array(width * height);
    for (let y = 24; y < 136; y++) for (let x = 300; x < 1220; x++) {
      if (x < 620 || x >= 900) strapped[y * width + x] = 1;
      else if (y === 79 || y === 80) strapped[y * width + x] = y === 79 ? 1 : 0.5;
    }
    const drawn = edgeOutline(strapped, width, cells, height / 4);
    for (let x = 155; x < 225; x++) { drawn[19 * cells + x] = 210; drawn[20 * cells + x] = 0; }
    const result = admitEdge(edgePhoto(strapped, width, dark), drawn, cells);
    expect(admittedAlpha(result)).toEqual(plainEdge(drawn, cells, width, height));
  });
});
