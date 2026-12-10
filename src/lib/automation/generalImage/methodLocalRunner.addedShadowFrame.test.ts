import { describe, expect, it } from 'vitest';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { castLocalContactShadow, compositeLocalContactShadow } from './methodLocalRunner';

type Cast = Parameters<typeof castLocalContactShadow>[3];

/** A width x height frame with an opaque bar whose lowest row is `bottom`, cast from that row. */
function barCast(width: number, height: number, bar: { left: number; right: number; top: number; bottom: number }, sigma: number) {
  const alpha = new Float32Array(width * height);
  for (let y = bar.top; y <= bar.bottom; y++) alpha.fill(1, y * width + bar.left, y * width + bar.right);
  const rgba = new Uint8Array(width * height * 4).fill(255);
  for (let i = 0; i < width * height; i++) if (alpha[i]) rgba.set([20, 20, 20, 255], i * 4);
  const feet = new Int32Array(width).fill(-1);
  for (let x = bar.left; x < bar.right; x++) feet[x] = bar.bottom;
  const raster = { width, height, rgba, alpha };
  const candidate = {
    mask: new Uint8Array(width * height),
    transform: { scale: 1, translateX: 0, translateY: 0, placedBox: { left: bar.left, top: bar.top, right: bar.right, bottom: bar.bottom + 1 } },
  };
  const cast: Cast = { feet, sideFloor: feet, reachLeft: null, reachRight: null, sigma,
    horizontalReach: Math.ceil(sigma * 3.2), horizontalSigma: sigma * 1.25, upReach: Math.floor(sigma), rampUp: false };
  const plane = castLocalContactShadow(raster as never, candidate as never, { width, height }, cast);
  return { raster, plane };
}

describe('added contact shadow at the frame', () => {
  it('fades to nothing on the last row of a bar 10 px above the bottom, without a step', () => {
    const { raster, plane } = barCast(200, 200, { left: 40, right: 160, top: 120, bottom: 189 }, 8);
    expect(plane).not.toBeNull();
    const { width, height } = raster;
    let shaded = 0;
    for (let x = 0; x < width; x++) {
      expect(plane![(height - 1) * width + x]).toBe(0);
      if (plane![(height - 4) * width + x]) shaded++;
    }
    expect(shaded).toBeGreaterThan(50);
    compositeLocalContactShadow({ ...raster, addedShadowAlpha: plane }, [255, 255, 255]);
    let worst = 0;
    for (let x = 0; x < width; x++) for (let y = 191; y < height; y++) {
      worst = Math.max(worst, Math.abs(raster.rgba[(y * width + x) * 4]! - raster.rgba[((y - 1) * width + x) * 4]!));
    }
    expect(worst).toBeLessThanOrEqual(4);
  });

  it('fades to nothing at a side column a bar nearly touches', () => {
    const { raster, plane } = barCast(200, 200, { left: 4, right: 100, top: 60, bottom: 120 }, 8);
    for (let y = 0; y < raster.height; y++) expect(plane![y * raster.width]).toBe(0);
    expect(plane![125 * raster.width + 4]).toBeGreaterThan(0);
  });

  it('casts the same plane as main for a product with a full margin', async () => {
    // Recorded from main at cfb25a7e1ed1: no pixel reaches the frame band, so nothing may change.
    const { plane } = barCast(240, 240, { left: 40, right: 200, top: 24, bottom: 215 }, 2.88);
    const { plane: legs } = barCast(1000, 1000, { left: 300, right: 700, top: 100, bottom: 850 }, 11.25);
    expect([await sha256Bytes(plane!), await sha256Bytes(legs!)]).toEqual(MAIN_FULL_MARGIN);
  });
});

const MAIN_FULL_MARGIN = [
  '6c6f57ae91c85e1c80990fcd66e518d7deae6aa36630e16c95349707e6e49454',
  '353991fa3a2a33a4ca0cc07213b89f508e41041e85ab16184c9c05991822b165',
];
