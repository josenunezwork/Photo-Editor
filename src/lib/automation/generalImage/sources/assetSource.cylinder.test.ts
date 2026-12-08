import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { RgbaImage } from '@/lib/marketplace/types';
import {
  cylinderPoint,
  cylinderWrapBounds,
  detectCylindricalSurface,
  fitArtworkOnCylinder,
} from '@/lib/automation/generalImage/cylinderSurface';
import type { RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { paintBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import { executeMarkReplaceSandwich, replayLocalMarkReplaceCrop } from './assetSource';

const WIDTH = 220, HEIGHT = 240, CX = 110, TOP = 40, RADIUS = 70, LENGTH = 150;

/** Upright side-on cylinder: 4x4 supersampled matte, Lambert-lit and slightly warm. `flat` is a plain panel. */
function fixture(options: { flat?: boolean; tint?: readonly [number, number, number] } = {}) {
  const tint = options.tint ?? [0.9, 0.8, 0.7];
  const alpha = new Uint8Array(WIDTH * HEIGHT);
  const data = new Uint8Array(WIDTH * HEIGHT * 4);
  for (let y = 0; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) {
    let hits = 0;
    for (let sy = 0; sy < 4; sy++) for (let sx = 0; sx < 4; sx++) {
      const px = x + (sx + 0.5) / 4, py = y + (sy + 0.5) / 4;
      if (Math.abs(px - CX) < RADIUS && py >= TOP && py <= TOP + LENGTH) hits++;
    }
    const i = y * WIDTH + x;
    alpha[i] = Math.round(hits / 16 * 255);
    const ratio = Math.max(-1, Math.min(1, (x + 0.5 - CX) / RADIUS));
    const light = options.flat ? 0.4 : 0.06 + 0.55 * Math.sqrt(1 - ratio * ratio) + 0.08 * ratio;
    const product = tint.map(t => encodeLinear(light * t));
    const back = [38, 52, 70];
    const a = hits / 16;
    data.set([0, 1, 2].map(c => encodeLinear(SRGB8_TO_LINEAR[product[c]!]! * a + SRGB8_TO_LINEAR[back[c]!]! * (1 - a))), i * 4);
    data[i * 4 + 3] = 255;
  }
  const raster: RgbCrop = { width: WIDTH, height: HEIGHT, roi: { x: 0, y: 0, width: WIDTH, height: HEIGHT }, data };
  return { raster, alpha };
}

const STRIPES = [0.1, 0.25, 0.5, 0.75, 0.9] as const;
function stripeArt(): RgbaImage {
  const width = 240, height = 40;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const dark = STRIPES.some(u => Math.abs(x + 0.5 - u * width) < 3);
    data.set(dark ? [20, 20, 20, 255] : [245, 245, 245, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

const luma = (data: Uint8Array, x: number, y: number) => {
  const p = (y * WIDTH + x) * 4;
  return 0.2126 * data[p]! + 0.7152 * data[p + 1]! + 0.0722 * data[p + 2]!;
};

function replay(raster: RgbCrop, alpha: Uint8Array, asset: RgbaImage) {
  const zeros = new Uint8Array(alpha.length);
  return replayLocalMarkReplaceCrop({
    rgbCrop: raster,
    fullPhoto: { width: WIDTH, height: HEIGHT, data: raster.data },
    asset,
    allowed: alpha.map(v => (v === 255 ? 255 : 0)),
    ring: zeros,
    oldMarkAlpha: zeros,
    localMethod: 'match-ring',
  });
}

/** Image x of each dark stripe's centroid on the row across the body's middle. */
function measureStripeX(data: Uint8Array, y: number): number[] {
  const out: number[] = [];
  let sum = 0, weight = 0;
  const flush = () => { if (weight > 0) out.push(sum / weight); sum = 0; weight = 0; };
  for (let x = CX - RADIUS + 1; x < CX + RADIUS - 1; x++) {
    const dark = luma(data, x, y) < 70;
    if (dark) { sum += (x + 0.5); weight++; } else flush();
  }
  flush();
  return out;
}

describe('mark replace on a curved part', () => {
  const { raster, alpha } = fixture();
  const cylinder = detectCylindricalSurface(raster, alpha, { x: 0, y: 0, width: WIDTH, height: HEIGHT })!;
  const art = stripeArt();
  const wrap = fitArtworkOnCylinder(cylinder, art, { insetPx: 2, targetRect: null })!;

  it('detects the synthetic cylinder (the new branch is reachable)', () => {
    expect(cylinder).not.toBeNull();
    expect(wrap).not.toBeNull();
  });

  it('places stripes on the cylinder projection, not on the flat chord (corner/edge error)', () => {
    const out = replay(raster, alpha, art)!;
    expect(out).not.toBeNull();
    const rowY = Math.round(cylinderPoint(cylinder, 0, (wrap.h0 + wrap.h1) / 2).y);
    const measured = measureStripeX(out.data, rowY);
    expect(measured).toHaveLength(STRIPES.length);
    const b = cylinderWrapBounds(cylinder, wrap);
    let cylErr = 0, flatErr = 0;
    STRIPES.forEach((u, k) => {
      const theta = wrap.theta0 + (wrap.theta1 - wrap.theta0) * u;
      const truthX = cylinder.originX + RADIUS * Math.sin(theta);
      const flatX = b.x0 + u * (b.x1 - b.x0);
      cylErr = Math.max(cylErr, Math.abs(measured[k]! - truthX));
      flatErr = Math.max(flatErr, Math.abs(flatX - truthX));
    });
    console.log(`cylinder stripe error ${cylErr.toFixed(2)} px; flat projection error ${flatErr.toFixed(2)} px`);
    expect(cylErr).toBeLessThan(1.5);
    expect(flatErr).toBeGreaterThan(4);
  });

  it('async sandwich takes the same curved placement and reports corners at the wrap bounds', async () => {
    const zeros = new Uint8Array(alpha.length);
    const result = await executeMarkReplaceSandwich({
      rgbCrop: raster,
      asset: art,
      allowed: alpha.map(v => (v === 255 ? 255 : 0)),
      ring: zeros,
      markReplace: { oldMarkAlpha: zeros, localMethod: 'match-ring' } as never,
    });
    const b = cylinderWrapBounds(cylinder, wrap);
    expect(result.corners[0]!.x).toBeCloseTo(b.x0, 6);
    expect(result.corners[2]!.x).toBeCloseTo(b.x1, 6);
    const rowY = Math.round(cylinderPoint(cylinder, 0, (wrap.h0 + wrap.h1) / 2).y);
    expect(measureStripeX(result.crop.data, rowY)).toHaveLength(STRIPES.length);
  });

  it('tints light ink with the scene cast; a flat quad paint stays neutral', () => {
    const white: RgbaImage = { width: 40, height: 40, data: new Uint8Array(40 * 40 * 4).fill(128) };
    for (let i = 3; i < white.data.length; i += 4) white.data[i] = 255;
    const out = replay(raster, alpha, white)!;
    const y = Math.round(cylinderPoint(cylinder, 0, (wrap.h0 + wrap.h1) / 2).y);
    const p = (y * WIDTH + CX) * 4;
    // Warm substrate (0.9/0.8/0.7): the cast leaves white ink warmer than the neutral shade-only path would.
    const ratio = SRGB8_TO_LINEAR[out.data[p]!]! / SRGB8_TO_LINEAR[out.data[p + 2]!]!;
    expect(ratio).toBeGreaterThan(1.05);
    expect(ratio).toBeLessThanOrEqual(1.15 / 0.85 + 0.01);
  });

  it('keeps dark ink legible when it matches the substrate (floor), and only on the curved path', () => {
    const night = fixture();
    const box = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
    const nightCylinder = detectCylindricalSurface(night.raster, night.alpha, box)!;
    expect(nightCylinder).not.toBeNull();
    const nightWrap = fitArtworkOnCylinder(nightCylinder, { width: 40, height: 40 }, { insetPx: 2, targetRect: null })!;
    const dark: RgbaImage = { width: 40, height: 40, data: new Uint8Array(40 * 40 * 4) };
    for (let i = 0; i < dark.data.length; i += 4) dark.data.set([183, 183, 183, 255], i);
    const out = replay(night.raster, night.alpha, dark)!;
    const y = Math.round(cylinderPoint(nightCylinder, 0, (nightWrap.h0 + nightWrap.h1) / 2).y);
    const x = Math.round(CX + RADIUS * 0.3);
    const lin = (data: Uint8Array) => 0.2126 * SRGB8_TO_LINEAR[data[(y * WIDTH + x) * 4]!]!
      + 0.7152 * SRGB8_TO_LINEAR[data[(y * WIDTH + x) * 4 + 1]!]! + 0.0722 * SRGB8_TO_LINEAR[data[(y * WIDTH + x) * 4 + 2]!]!;
    const contrast = (ink: number, back: number) => Math.max(ink + 0.05, back + 0.05) / Math.min(ink + 0.05, back + 0.05);
    const back = lin(night.raster.data);
    expect(contrast(lin(out.data), back)).toBeGreaterThanOrEqual(1.39);
    // Without the curved-surface finish (sceneLight off) the same ink falls under the floor.
    const plain = paintBrandMark(night.raster, dark, { kind: 'surface-cylinder', cylinder: nightCylinder, wrap: nightWrap }, {
      allowed: night.alpha.map(v => (v === 255 ? 255 : 0)),
      surface: { finish: 'print', panel: box },
    })!;
    expect(contrast(lin(plain.data), back)).toBeLessThan(1.39);
  });

  it('leaves a flat part to the planar path (no cylinder detected)', () => {
    const flat = fixture({ flat: true });
    expect(detectCylindricalSurface(flat.raster, flat.alpha, { x: 0, y: 0, width: WIDTH, height: HEIGHT })).toBeNull();
  });
});
