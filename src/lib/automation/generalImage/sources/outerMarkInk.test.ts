import { describe, expect, it } from 'vitest';
import type { Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import {
  measureOuterMarkInk,
  RING_CONTAMINATION_FLUX_CEILING,
  traceOuterMarkInk,
} from './outerMarkInk';

const WIDTH = 80;
const HEIGHT = 80;

function makeBoxMatte(x0: number, y0: number, w: number, h: number, bandPx = 3): ResolvedMatte {
  const rx = x0 - bandPx;
  const ry = y0 - bandPx;
  const rw = w + 2 * bandPx;
  const rh = h + 2 * bandPx;
  const alpha = new Uint8Array(rw * rh);
  const band = new Uint8Array(rw * rh);
  for (let y = 0; y < rh; y += 1) {
    for (let x = 0; x < rw; x += 1) {
      const i = y * rw + x;
      const inside = x >= bandPx && x < bandPx + w && y >= bandPx && y < bandPx + h;
      alpha[i] = inside ? 255 : 0;
      band[i] = inside ? 0 : 255;
    }
  }
  return {
    roi: { x: rx, y: ry, width: rw, height: rh },
    alpha,
    band,
    reliable: true,
  };
}

function makeRaster(fill: (x: number, y: number) => readonly [number, number, number]): Raster {
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y += 1) {
    for (let x = 0; x < WIDTH; x += 1) {
      const [r, g, b] = fill(x, y);
      const o = (y * WIDTH + x) * 4;
      data[o] = r;
      data[o + 1] = g;
      data[o + 2] = b;
      data[o + 3] = 255;
    }
  }
  return { width: WIDTH, height: HEIGHT, data };
}

describe('outer-surround residual mark ink', () => {
  it('calibrates past a mark-contaminated matte collar and penalizes propagated ink over clean removal', () => {
    const matte = makeBoxMatte(24, 24, 32, 32, 3);
    // Mark extends 2 px past the interior alpha into the collar, simulating an under-covered badge mask.
    const before = makeRaster((x, y) => {
      const onBadge = x >= 22 && x < 58 && y >= 22 && y < 58;
      return onBadge ? [218, 62, 74] : [165, 166, 168];
    });
    const propagated = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      const onCollar = !inside && x >= 22 && x < 58 && y >= 22 && y < 58;
      if (inside) return [220, 54, 66];
      return onCollar ? [218, 62, 74] : [165, 166, 168];
    });
    const clean = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      const onCollar = !inside && x >= 22 && x < 58 && y >= 22 && y < 58;
      if (inside) return [166, 166, 168];
      return onCollar ? [218, 62, 74] : [165, 166, 168];
    });

    const trace = traceOuterMarkInk(before, matte);
    expect(trace).not.toBeNull();
    expect(trace!.ringContamination).toBeGreaterThanOrEqual(RING_CONTAMINATION_FLUX_CEILING);

    const badScore = measureOuterMarkInk(before, propagated, matte, trace);
    const cleanScore = measureOuterMarkInk(before, clean, matte, trace);
    expect(badScore.fraction).toBeGreaterThan(0.9);
    expect(badScore.penalty).toBeGreaterThan(1.3);
    expect(cleanScore.residualPixels).toBe(0);
    expect(cleanScore.penalty).toBe(0);
    console.log(`outerMarkInk contaminatedCollar reached=${trace!.sourcePixels} triggered=${badScore.residualPixels} adversarialRejected=1`);
  });

  it('does not penalize untouched preserved print inside a broad matte while catching inpainted smear', () => {
    const matte = makeBoxMatte(24, 24, 32, 32, 3);
    const before = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      return inside ? [210, 68, 76] : [150, 152, 154];
    });
    const untouchedPrint = { ...before, data: before.data.slice() };
    const smeared = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      return inside ? [196, 82, 88] : [150, 152, 154];
    });

    const trace = traceOuterMarkInk(before, matte);
    expect(trace).not.toBeNull();
    expect(measureOuterMarkInk(before, untouchedPrint, matte, trace).penalty).toBe(0);
    expect(measureOuterMarkInk(before, smeared, matte, trace).penalty).toBeGreaterThan(1.0);
  });

  it('returns null on a clean sham with no chromatic separation from the outer surround', () => {
    const matte = makeBoxMatte(24, 24, 32, 32, 3);
    const cleanSham = makeRaster((x, y) => {
      const tone = 130 + ((x + y) % 5);
      return [tone, tone, tone];
    });
    const trace = traceOuterMarkInk(cleanSham, matte);
    expect(trace).toBeNull();
    expect(measureOuterMarkInk(cleanSham, cleanSham, matte, trace).penalty).toBe(0);
  });

  it('protects genuinely coloured surfaces present in the outer surround and non-mark hues', () => {
    const matte = makeBoxMatte(24, 24, 32, 32, 3);
    // 25% of the outer surround is already the same red colour as the product surface.
    const redProduct = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      if (inside) return [210, 65, 72];
      return x < 34 ? [210, 65, 72] : [160, 160, 160];
    });
    expect(traceOuterMarkInk(redProduct, matte)).toBeNull();

    // A blue background restored beneath a red mark sits outside the mark's hue cone.
    const redOverNeutral = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      return inside ? [215, 60, 68] : [160, 160, 160];
    });
    const blueRestore = makeRaster((x, y) => {
      const inside = x >= 24 && x < 56 && y >= 24 && y < 56;
      return inside ? [70, 110, 200] : [160, 160, 160];
    });
    const trace = traceOuterMarkInk(redOverNeutral, matte);
    expect(trace).not.toBeNull();
    expect(measureOuterMarkInk(redOverNeutral, blueRestore, matte, trace).penalty).toBe(0);
  });
});
