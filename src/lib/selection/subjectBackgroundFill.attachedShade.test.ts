import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { estimateStudioSweepField, studioSweepCutout, sweepShadowWeight } from '@/lib/marketplace/plainBackgroundCutout';
import { frameSubjectOnBackground, replaceSubjectBackground } from './subjectBackgroundFill';

type Rgb = readonly [number, number, number];
const SIZE = 240, CX = 120.3, CY = 104.6, RADIUS = 52;
const WHITE: Rgb = [255, 255, 255];

/** Deterministic sensor noise of about one level, so thresholds meet a real, noisy signal. */
function noise(i: number, c: number): number {
  const v = Math.sin(i * 12.9898 + c * 78.233) * 43758.5453;
  return Math.round((v - Math.floor(v)) * 3 - 1.5);
}

function discCoverage(x: number, y: number, radius = RADIUS): number {
  let inside = 0;
  for (let sy = 0; sy < 4; sy += 1) for (let sx = 0; sx < 4; sx += 1) {
    if (Math.hypot(x + (sx + 0.5) / 4 - CX, y + (sy + 0.5) / 4 - CY) <= radius) inside += 1;
  }
  return inside / 16;
}

/**
 * A product standing on a sweep, its soft contact shadow below and to the right. In shade the sweep
 * takes `tintPower` more of its own colour (light bounced off a tinted floor), and `warm` adds the
 * product's own bounce light to the shade nearest it.
 */
function photograph(backdrop: Rgb, product: Rgb, options: { tintPower?: number; depth?: number; warm?: number } = {}) {
  const { tintPower = 0, depth = 0.42, warm = 0 } = options;
  const rgba = new Uint8Array(SIZE * SIZE * 4), truth = new Float64Array(SIZE * SIZE), shade = new Float64Array(SIZE * SIZE);
  const top = Math.max(...backdrop);
  for (let y = 0; y < SIZE; y += 1) for (let x = 0; x < SIZE; x += 1) {
    const i = y * SIZE + x, cover = discCoverage(x, y);
    // An elliptical shadow centred under the disc's lower right, fading smoothly to nothing.
    const sx = (x - (CX + 26)) / 70, sy = (y - (CY + RADIUS - 2)) / 22;
    const s = y < CY ? 0 : depth * Math.exp(-(sx * sx + sy * sy) * 2.2);
    truth[i] = cover; shade[i] = s;
    for (let c = 0; c < 3; c += 1) {
      const bLin = SRGB8_TO_LINEAR[backdrop[c]!]!;
      const tint = Math.pow(backdrop[c]! / top, tintPower * s / depth);
      const bounce = warm * s / depth * (product[c]! - backdrop[c]!) / 255;
      const floorLin = Math.max(0, Math.min(1, bLin * (1 - s) * tint + bounce * 0.25));
      const value = cover * SRGB8_TO_LINEAR[product[c]!]! + (1 - cover) * floorLin;
      rgba[i * 4 + c] = Math.max(0, Math.min(255, encodeLinear(value) + noise(i, c)));
    }
    rgba[i * 4 + 3] = 255;
  }
  return { rgba, truth, shade };
}

const luma = (rgba: Uint8Array, i: number) => 0.299 * rgba[i * 4]! + 0.587 * rgba[i * 4 + 1]! + 0.114 * rgba[i * 4 + 2]!;
const chroma = (rgba: Uint8Array, i: number) =>
  Math.max(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!) - Math.min(rgba[i * 4]!, rgba[i * 4 + 1]!, rgba[i * 4 + 2]!);

function frameIdentity(rgba: Uint8Array, subjectAlpha: Uint8Array, sweep: ReturnType<typeof estimateStudioSweepField>) {
  return frameSubjectOnBackground({
    width: SIZE, height: SIZE, rgba, subjectAlpha, background: WHITE, shadow: 'keep', sweep, filterStudioShadowStrokes: true,
    targetSize: { width: SIZE, height: SIZE },
    transform: { scale: 1, translateX: 0, translateY: 0, canvas: { width: SIZE, height: SIZE },
      placedBox: { left: CX - RADIUS, top: CY - RADIUS, right: CX + RADIUS, bottom: CY + RADIUS }, mode: 'centre' },
  }, false);
}

describe('shadow attached to a product on a tinted sweep', () => {
  it('reads deeper beige as the sweep in shade, and a terracotta product as a colour of its own', () => {
    expect(sweepShadowWeight(195, 167, 138, [245, 231, 214])).toBe(1);
    expect(sweepShadowWeight(190, 95, 55, [245, 231, 214])).toBe(0);
    // A neutral sweep keeps the neutral rule exactly.
    expect(sweepShadowWeight(180, 180, 180, [230, 230, 230])).toBe(1);
    expect(sweepShadowWeight(60, 60, 60, [230, 230, 230])).toBe(0);
  });

  it('separates the shadow from the product and keeps it as neutral darkening that fades smoothly', () => {
    const backdrop: Rgb = [245, 231, 214], product: Rgb = [190, 95, 55];
    const { rgba, truth, shade } = photograph(backdrop, product, { tintPower: 1.6 });
    const working = { width: SIZE, height: SIZE, data: rgba };
    const sweep = estimateStudioSweepField(working);
    expect(sweep).not.toBeNull();
    const cut = studioSweepCutout(working, sweep!);
    expect(cut).not.toBeNull();
    let shadeInMatte = 0, shadePixels = 0;
    for (let i = 0; i < truth.length; i += 1) {
      if (truth[i]! > 0 || shade[i]! < 0.05) continue;
      shadePixels += 1;
      if (cut!.alpha[i]! >= 128) shadeInMatte += 1;
    }
    expect(shadePixels).toBeGreaterThan(2000);
    // Before: the finder called the deeper beige product, about four in five shade pixels.
    expect(shadeInMatte).toBeLessThanOrEqual(shadePixels * 0.02);

    const framed = frameIdentity(rgba, cut!.alpha, cut!.sweep);
    let kept = 0, tinted = 0, worstStep = 0;
    for (let y = 1; y < SIZE - 1; y += 1) for (let x = 1; x < SIZE - 1; x += 1) {
      const i = y * SIZE + x;
      if (framed.alpha[i]! > 0 || truth[i]! > 0) continue;
      if (luma(framed.rgba, i) < 250) kept += 1;
      if (luma(framed.rgba, i) < 252 && chroma(framed.rgba, i) > 3) tinted += 1;
      // Far enough out that the product edge is not the step being measured.
      if (Math.hypot(x + 0.5 - CX, y + 0.5 - CY) > RADIUS + 4) {
        for (const j of [i + 1, i + SIZE]) if (framed.alpha[j] === 0) worstStep = Math.max(worstStep, Math.abs(luma(framed.rgba, i) - luma(framed.rgba, j)));
      }
    }
    expect(kept).toBeGreaterThan(400);
    expect(tinted).toBe(0);
    // The kept contact shadow fades out over a few pixels by design; a torn edge steps by far more.
    expect(worstStep).toBeLessThanOrEqual(22);
  });
});

describe('dark product on a light grey sweep', () => {
  it('leaves no pale rim from a sharpening halo or the soft edge where the product meets its shadow', () => {
    const backdrop: Rgb = [201, 201, 201], product: Rgb = [28, 32, 46];
    const { rgba, truth } = photograph(backdrop, product, { depth: 0.6 });
    // The photo was sharpened: a one-pixel ring just outside the product is brighter than the backdrop.
    for (let i = 0; i < truth.length; i += 1) {
      const r = Math.hypot(i % SIZE + 0.5 - CX, Math.floor(i / SIZE) + 0.5 - CY);
      if (truth[i] === 0 && r < RADIUS + 1.6 && Math.floor(i / SIZE) < CY) for (let c = 0; c < 3; c += 1) rgba[i * 4 + c] = 214;
    }
    const sweep = estimateStudioSweepField({ width: SIZE, height: SIZE, data: rgba });
    expect(sweep).not.toBeNull();
    // A finder's matte: the right shape on a coarser grid, two pixels too wide.
    const matte = new Uint8Array(SIZE * SIZE);
    for (let i = 0; i < matte.length; i += 1) {
      const r = Math.hypot(i % SIZE + 0.5 - CX, Math.floor(i / SIZE) + 0.5 - CY);
      matte[i] = Math.round(255 * Math.max(0, Math.min(1, RADIUS + 2.5 - r)));
    }
    for (const result of [frameIdentity(rgba, matte, sweep), replaceSubjectBackground({ width: SIZE, height: SIZE, rgba, subjectAlpha: matte, background: WHITE, shadow: 'keep', sweep, filterStudioShadowStrokes: true })]) {
      let pale = 0, band = 0;
      for (let y = 2; y < SIZE - 2; y += 1) for (let x = 2; x < SIZE - 2; x += 1) {
        const i = y * SIZE + x, r = Math.hypot(x + 0.5 - CX, y + 0.5 - CY);
        if (r <= RADIUS + 0.8 || r > RADIUS + 4) continue;
        band += 1;
        // A pale rim is lighter than the background a few pixels further out along the same ray.
        const ox = Math.round(CX + (x + 0.5 - CX) * (RADIUS + 7) / r - 0.5), oy = Math.round(CY + (y + 0.5 - CY) * (RADIUS + 7) / r - 0.5);
        const outer = luma(result.rgba, oy * SIZE + ox);
        if (luma(result.rgba, i) > outer + 6 || (outer >= 254 && luma(result.rgba, i) < 245 && luma(result.rgba, i) > 150)) pale += 1;
      }
      expect(band).toBeGreaterThan(1000);
      expect(pale).toBeLessThanOrEqual(band * 0.03);
    }
  });
});

describe('cream product on a white sweep with bounce light in its shadow', () => {
  it('carries the shadow right up to the product instead of leaving a light, torn gap', () => {
    const backdrop: Rgb = [254, 254, 254], product: Rgb = [218, 208, 190];
    const { rgba, truth, shade } = photograph(backdrop, product, { depth: 0.34, warm: 0.5 });
    const working = { width: SIZE, height: SIZE, data: rgba };
    const sweep = estimateStudioSweepField(working);
    expect(sweep).not.toBeNull();
    const matte = new Uint8Array(SIZE * SIZE);
    for (let i = 0; i < matte.length; i += 1) matte[i] = Math.round(255 * truth[i]!);
    const framed = frameIdentity(rgba, matte, sweep);
    // Just below the product, where the shade is deepest, the new background must be shaded too.
    let gap = 0, contact = 0;
    for (let i = 0; i < truth.length; i += 1) {
      const y = Math.floor(i / SIZE), r = Math.hypot(i % SIZE + 0.5 - CX, y + 0.5 - CY);
      if (y < CY + RADIUS * 0.5 || r <= RADIUS + 0.5 || r > RADIUS + 3 || shade[i]! < 0.2) continue;
      contact += 1;
      if (luma(framed.rgba, i) > 246) gap += 1;
    }
    expect(contact).toBeGreaterThan(60);
    expect(gap).toBeLessThanOrEqual(contact * 0.05);
  });
});
