import { describe, expect, it } from 'vitest';
import { coverCropStudioRgba8V1 } from '@/lib/automation/studio/coverCrop';
import { applyRoundedCornerAlphaV2, fitStudioRgba8V2 } from './imageFitV2';
import { fixtureRgba8V2 } from './__fixtures__/designSpecV2';

const BUDGET = 96 * 1024 * 1024;

/**
 * A source whose red channel rises strictly with the column and whose green
 * rises strictly with the row. The shared fixture wraps its channels modulo 256,
 * which is fine for identity comparisons and useless for direction ones: a
 * focal-point test has to read "sampled further right" off the bytes.
 */
function rampRgba8(width: number, height: number): { width: number; height: number; pixels: Uint8Array } {
  const pixels = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = ((y * width) + x) * 4;
      pixels[index] = Math.round((x * 255) / Math.max(1, width - 1));
      pixels[index + 1] = Math.round((y * 255) / Math.max(1, height - 1));
      pixels[index + 2] = 0;
      pixels[index + 3] = 255;
    }
  }
  return { width, height, pixels };
}

describe('Design Spec V2 image fit', () => {
  it('is byte-identical to V1 cover crop at a centred focal, on every aspect', () => {
    // The V2 path exists to add a focal point and a contain fit, not to resample
    // differently. "Slightly different bytes" is the kind of drift nobody finds
    // until a golden render moves, so this asserts identity rather than
    // similarity.
    const cases: readonly (readonly [number, number, number, number])[] = [
      [40, 40, 20, 20], [64, 40, 32, 32], [40, 64, 32, 32],
      [17, 23, 9, 31], [64, 40, 128, 40], [8, 8, 33, 17],
    ];
    for (const [sw, sh, width, height] of cases) {
      const source = fixtureRgba8V2(sw, sh, 3);
      const v1 = coverCropStudioRgba8V1(source, width, height, BUDGET);
      const centred = fitStudioRgba8V2(source, width, height, { fit: 'cover', focal: { x: 5_000, y: 5_000 } }, BUDGET);
      const absent = fitStudioRgba8V2(source, width, height, { fit: 'cover', focal: null }, BUDGET);
      const label = `${sw}x${sh} -> ${width}x${height}`;
      expect(v1, label).not.toBeNull();
      expect(Array.from(centred!), label).toEqual(Array.from(v1!));
      expect(Array.from(absent!), label).toEqual(Array.from(v1!));
    }
  });

  it('moves the cover window toward the focal point', () => {
    // A 64x32 source into a 16x32 frame crops horizontally, so a left focal must
    // sample lower source columns than a right one, in both the first and the
    // last output column. Direction is what a focal point is for, so it is
    // measured off the bytes rather than eyeballed.
    const source = rampRgba8(64, 32);
    const left = fitStudioRgba8V2(source, 16, 32, { fit: 'cover', focal: { x: 0, y: 5_000 } }, BUDGET)!;
    const centre = fitStudioRgba8V2(source, 16, 32, { fit: 'cover', focal: { x: 5_000, y: 5_000 } }, BUDGET)!;
    const right = fitStudioRgba8V2(source, 16, 32, { fit: 'cover', focal: { x: 10_000, y: 5_000 } }, BUDGET)!;
    expect(Array.from(left)).not.toEqual(Array.from(right));
    for (const column of [0, 8, 15]) {
      const red = (pixels: Uint8Array) => pixels[column * 4]!;
      expect(red(left), `column ${column}`).toBeLessThan(red(centre));
      expect(red(centre), `column ${column}`).toBeLessThan(red(right));
    }
    // The left focal must start at the source's own left edge, not inside it.
    expect(left[0]).toBe(0);
    expect(right[15 * 4]).toBe(255);
  });

  it('letterboxes a contain fit and leaves the surround fully transparent', () => {
    // No fill colour: a background is a spec element in V2, and inventing one
    // here would hide a specification that forgot to declare one.
    const source = fixtureRgba8V2(32, 16, 7);
    const pixels = fitStudioRgba8V2(source, 32, 32, { fit: 'contain', focal: null }, BUDGET)!;
    const alphaAt = (x: number, y: number) => pixels[((y * 32) + x) * 4 + 3]!;
    expect(alphaAt(16, 0)).toBe(0);
    expect(alphaAt(16, 31)).toBe(0);
    expect(alphaAt(16, 16)).toBe(255);
    let opaqueRows = 0;
    for (let y = 0; y < 32; y += 1) if (alphaAt(16, y) !== 0) opaqueRows += 1;
    expect(opaqueRows).toBe(16);
  });

  it('honours the focal point in a contain fit by choosing where the letterbox sits', () => {
    const source = fixtureRgba8V2(32, 16, 7);
    const top = fitStudioRgba8V2(source, 32, 32, { fit: 'contain', focal: { x: 5_000, y: 0 } }, BUDGET)!;
    const bottom = fitStudioRgba8V2(source, 32, 32, { fit: 'contain', focal: { x: 5_000, y: 10_000 } }, BUDGET)!;
    const alphaAt = (pixels: Uint8Array, x: number, y: number) => pixels[((y * 32) + x) * 4 + 3]!;
    expect(alphaAt(top, 16, 0)).toBe(255);
    expect(alphaAt(top, 16, 31)).toBe(0);
    expect(alphaAt(bottom, 16, 0)).toBe(0);
    expect(alphaAt(bottom, 16, 31)).toBe(255);
  });

  it('refuses rather than returning a partial buffer', () => {
    const source = fixtureRgba8V2(8, 8, 1);
    expect(fitStudioRgba8V2(source, 16, 16, { fit: 'cover', focal: null }, 16)).toBeNull();
    expect(fitStudioRgba8V2(source, 0, 16, { fit: 'cover', focal: null }, BUDGET)).toBeNull();
    expect(fitStudioRgba8V2({ width: 8, height: 8, pixels: new Uint8Array(4) }, 4, 4, { fit: 'cover', focal: null }, BUDGET)).toBeNull();
  });

  it('is the identity at a one-to-one fit, whichever fit and focal are asked for', () => {
    // Scale 1 puts every destination centre exactly on a source centre, so the
    // resampler must reproduce the source byte for byte. A sampler that is off
    // by half a pixel passes every "looks similar" check and fails this one.
    const source = fixtureRgba8V2(23, 19, 2);
    for (const fit of ['cover', 'contain'] as const) {
      for (const focal of [null, { x: 0, y: 10_000 }, { x: 5_000, y: 5_000 }]) {
        const output = fitStudioRgba8V2(source, 23, 19, { fit, focal }, BUDGET)!;
        expect(Array.from(output), `${fit} ${JSON.stringify(focal)}`).toEqual(Array.from(source.pixels));
      }
    }
  });
});

describe('Design Spec V2 rounded-corner masking', () => {
  it('clears the corners, keeps the middle, and never applies twice', () => {
    const opaque = (width: number, height: number) => {
      const pixels = new Uint8Array(width * height * 4);
      pixels.fill(255);
      return pixels;
    };
    const pixels = opaque(32, 32);
    applyRoundedCornerAlphaV2(pixels, 32, 32, 8);
    const alphaAt = (x: number, y: number) => pixels[((y * 32) + x) * 4 + 3]!;
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(31, 0)).toBe(0);
    expect(alphaAt(0, 31)).toBe(0);
    expect(alphaAt(31, 31)).toBe(0);
    expect(alphaAt(16, 16)).toBe(255);
    expect(alphaAt(16, 0)).toBe(255);
    expect(alphaAt(0, 16)).toBe(255);
  });

  it('turns a square into a disc at the maximum radius without a doubled seam', () => {
    // The corner bands are cut so they cannot overlap. Applying the mask to one
    // pixel twice would square its coverage and leave a darker dip somewhere
    // along the edge, so the top row is checked for monotonicity into the
    // centre and for mirror symmetry — a dip cannot survive either.
    const edge = 24;
    const pixels = new Uint8Array(edge * edge * 4);
    pixels.fill(255);
    applyRoundedCornerAlphaV2(pixels, edge, edge, 12);
    const alphaAt = (x: number, y: number) => pixels[((y * edge) + x) * 4 + 3]!;
    expect(alphaAt(0, 0)).toBe(0);
    expect(alphaAt(12, 12)).toBe(255);
    // Antialiased, so the topmost pixel of a disc is near-opaque, not opaque.
    expect(alphaAt(12, 0)).toBeGreaterThan(248);
    for (let x = 1; x < edge / 2; x += 1) {
      expect(alphaAt(x, 0), `top row rises at ${x}`).toBeGreaterThanOrEqual(alphaAt(x - 1, 0));
      expect(alphaAt(x, 0), `top row mirrors at ${x}`).toBe(alphaAt(edge - 1 - x, 0));
    }
  });

  it('does nothing at all at radius zero, which is the common case', () => {
    const pixels = new Uint8Array(8 * 8 * 4);
    pixels.fill(200);
    const before = Array.from(pixels);
    applyRoundedCornerAlphaV2(pixels, 8, 8, 0);
    expect(Array.from(pixels)).toEqual(before);
  });

  it('leaves an unmasked interior byte-identical whatever the corner radius', () => {
    // Guards the band cut from the other side: a band that crept into the middle
    // rows would touch pixels no corner can reach.
    const edge = 40;
    const masked = new Uint8Array(edge * edge * 4);
    masked.fill(255);
    applyRoundedCornerAlphaV2(masked, edge, edge, 6);
    for (let y = 8; y < edge - 8; y += 1) {
      for (let x = 8; x < edge - 8; x += 1) expect(masked[((y * edge) + x) * 4 + 3], `${x},${y}`).toBe(255);
    }
  });
});
