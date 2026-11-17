import { describe, expect, it } from 'vitest';
import { binomialBlur, GENERAL_IMAGE_DETAIL_TILE, measureGeneralImageDetailRetention, measureGeneralImageDetailTiles, summarizeGeneralImageDetailTiles } from './detailRetention';

const W = 64, H = 32;
function texture(): Uint8Array {
  const bytes = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const v = Math.round(128 + 40 * Math.sin(1.4 * x + 0.6 * y)); bytes.set([v, v, v, 255], (y * W + x) * 4); }
  return bytes;
}

describe('general image detail retention', () => {
  it('measures only changed textured tiles and reports damped detail as loss', () => {
    const source = texture(), candidate = new Uint8Array(source);
    // Halve the detail amplitude in the left 32 columns (two tiles wide, two tall); the right half stays identical.
    for (let y = 0; y < H; y++) for (let x = 0; x < 32; x++) { const offset = (y * W + x) * 4, v = Math.round(128 + 0.4 * (source[offset]! - 128)); candidate.set([v, v, v, 255], offset); }
    const tiles = measureGeneralImageDetailTiles(source, candidate, W, H);
    expect(tiles.tile).toBe(GENERAL_IMAGE_DETAIL_TILE);
    expect(Array.from(tiles.measured)).toEqual([1, 1, 0, 0, 1, 1, 0, 0]);
    expect(tiles.ratio[0]).toBeLessThan(0.25);
    expect(tiles.correlation[0]).toBeGreaterThan(0.95);
    expect(measureGeneralImageDetailRetention(source, candidate, W, H)).toEqual({ tilesMeasured: 4, retainedPercent: expect.any(Number), lossTiles: 4 });
    expect(measureGeneralImageDetailRetention(source, candidate, W, H).retainedPercent).toBeLessThan(25);
  });
  it('ignores flat, transparent and unchanged areas and does not credit invented texture', () => {
    const flat = new Uint8Array(W * H * 4).fill(200), changedFlat = new Uint8Array(W * H * 4).fill(180);
    expect(measureGeneralImageDetailRetention(flat, changedFlat, W, H)).toEqual({ tilesMeasured: 0, retainedPercent: 100, lossTiles: 0 });
    const source = texture(), transparent = new Uint8Array(source);
    for (let i = 3; i < transparent.length; i += 4) transparent[i] = 0;
    expect(measureGeneralImageDetailRetention(transparent, texture().map((v, i) => i % 4 === 3 ? 0 : 255 - v), W, H).tilesMeasured).toBe(0);
    const sharpened = source.map((v, i) => i % 4 === 3 ? v : Math.max(0, Math.min(255, Math.round(128 + 1.5 * (v - 128)))));
    expect(measureGeneralImageDetailRetention(source, sharpened, W, H)).toMatchObject({ tilesMeasured: 8, retainedPercent: 100, lossTiles: 0 });
    expect(() => measureGeneralImageDetailTiles(source, source.subarray(4), W, H)).toThrow();
  });
  it('matches full-buffer binomialBlur tile energies bit-for-bit across odd and small boundary dimensions', () => {
    for (const [w, h] of [[1, 1], [3, 4], [19, 21], [53, 37]] as const) {
      const ref = Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? (i % 12 === 3 ? 0 : 255) : (i * 41 + 17) & 255);
      const cand = Uint8Array.from({ length: w * h * 4 }, (_, i) => i % 4 === 3 ? ref[i]! : (ref[i]! ^ 0x1f) & 255);
      const tiles = measureGeneralImageDetailTiles(ref, cand, w, h);
      const lumaArr = (bytes: Uint8Array) => Float64Array.from({ length: w * h }, (_, idx) => (0.2126 * bytes[idx * 4]! + 0.7152 * bytes[idx * 4 + 1]! + 0.0722 * bytes[idx * 4 + 2]!) / 255);
      const refL = lumaArr(ref), candL = lumaArr(cand);
      const refBlur = binomialBlur(refL, w, h), candBlur = binomialBlur(candL, w, h);
      const gw = Math.ceil(w / GENERAL_IMAGE_DETAIL_TILE), gh = Math.ceil(h / GENERAL_IMAGE_DETAIL_TILE);
      const expectedRefE = new Float64Array(gw * gh), expectedCandE = new Float64Array(gw * gh);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const idx = y * w + x;
          if (ref[idx * 4 + 3] === 0) continue;
          const cell = Math.floor(y / GENERAL_IMAGE_DETAIL_TILE) * gw + Math.floor(x / GENERAL_IMAGE_DETAIL_TILE);
          const rb = refL[idx]! - refBlur[idx]!, cb = candL[idx]! - candBlur[idx]!;
          expectedRefE[cell] += rb * rb;
          expectedCandE[cell] += cb * cb;
        }
      }
      expect(Array.from(tiles.referenceEnergy)).toEqual(Array.from(expectedRefE));
      expect(Array.from(tiles.candidateEnergy)).toEqual(Array.from(expectedCandE));
      expect(measureGeneralImageDetailRetention(ref, cand, w, h)).toEqual(summarizeGeneralImageDetailTiles(tiles));
    }
  });
});
