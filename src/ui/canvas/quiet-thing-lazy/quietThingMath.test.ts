import { describe, expect, it } from 'vitest';

import { srgbToLinearChannel } from '@/lib/color/color';
import { oklabOf } from '@/lib/color/oklab';
import type { DetectedFaceCandidate } from '@/lib/pixelOps/hidePrivate/findPrivateFaces';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';

import { finishQuietMask } from './quietThingMask.worker';
import {
  buildQuietEffects,
  buildQuietThingPlan,
  clothesAt,
  expandColorRimMask,
  faceOverlapShare,
  isPointOnFace,
  maskOverlapShare,
  measureQuietThing,
  type QuietPhotoSample,
} from './quietThingMath';

function makeRectPhoto(
  width: number,
  height: number,
  bg: readonly [number, number, number],
  box: Readonly<{ x: number; y: number; w: number; h: number }>,
  fg: readonly [number, number, number],
  extra?: (x: number, y: number) => readonly [number, number, number] | null,
): { photo: QuietPhotoSample; mask: Float32Array } {
  const data = new Uint8Array(width * height * 4);
  const mask = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const inside = x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
      const rgb = extra?.(x, y) ?? (inside ? fg : bg);
      const o = (y * width + x) * 4;
      data[o] = rgb[0];
      data[o + 1] = rgb[1];
      data[o + 2] = rgb[2];
      data[o + 3] = 255;
      if (inside) mask[y * width + x] = 1;
    }
  }
  return { photo: { width, height, data }, mask };
}

function evalChainSrgb(
  r0: number,
  g0: number,
  b0: number,
  effects: ReturnType<typeof buildQuietEffects>,
): readonly [number, number, number] {
  const clamp = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const parseHex = (hex: string): readonly [number, number, number] => [
    parseInt(hex.slice(1, 3), 16) / 255,
    parseInt(hex.slice(3, 5), 16) / 255,
    parseInt(hex.slice(5, 7), 16) / 255,
  ];
  let r = r0;
  let g = g0;
  let b = b0;
  for (const node of effects) {
    if (node.type === 'vibrance') {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const k = Math.max(0, 1 + Number(node.params.saturation ?? 0));
      r = clamp(luma + (r - luma) * k);
      g = clamp(luma + (g - luma) * k);
      b = clamp(luma + (b - luma) * k);
    } else if (node.type === 'tritone') {
      const shadow = parseHex(String(node.params.shadow));
      const midtone = parseHex(String(node.params.midtone));
      const highlight = parseHex(String(node.params.highlight));
      const amount = Number(node.params.amount ?? 0);
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const [a, c, t] = luma < 0.5 ? [shadow, midtone, luma * 2] : [midtone, highlight, (luma - 0.5) * 2];
      r = clamp(r + (a[0] + (c[0] - a[0]) * t - r) * amount);
      g = clamp(g + (a[1] + (c[1] - a[1]) * t - g) * amount);
      b = clamp(b + (a[2] + (c[2] - a[2]) * t - b) * amount);
    } else if (node.type === 'levels') {
      const lv = (node.params.levels as { value: { gamma: number; lowOutput: number; highOutput: number } }).value;
      const invG = 1 / lv.gamma;
      const span = lv.highOutput - lv.lowOutput;
      const m = (v: number) => clamp((v > 0 ? Math.pow(v, invG) : 0) * span + lv.lowOutput);
      r = m(r);
      g = m(g);
      b = m(b);
    }
  }
  return [r, g, b];
}

describe('quietThingMath', () => {
  it('ignores another loud object inside the surrounding ring', () => {
    const { photo, mask } = makeRectPhoto(
      120, 120, [115, 118, 120],
      { x: 40, y: 40, w: 30, h: 30 }, [235, 30, 30],
      (x, y) => (x >= 76 && x < 90 && y >= 42 && y < 68 ? [250, 230, 10] : null),
    );
    const analysis = measureQuietThing(photo, mask);
    expect(analysis).not.toBeNull();
    expect(analysis!.ringC).toBeLessThan(0.02);
    expect(analysis!.thingC).toBeGreaterThan(0.15);
  });

  it('quiets a bright yellow sign into shaded surroundings in at most 3 ops while keeping black text readable', () => {
    const { photo, mask } = makeRectPhoto(
      120, 120, [92, 98, 95],
      { x: 35, y: 35, w: 45, h: 45 }, [248, 222, 24],
      (x, y) => (x >= 44 && x < 72 && y >= 50 && y < 56 ? [18, 18, 18] : null),
    );
    const analysis = measureQuietThing(photo, mask)!;
    const effects = buildQuietEffects(analysis, analysis.defaultQuiet / 100);
    expect(effects.length).toBeGreaterThan(0);
    expect(effects.length).toBeLessThanOrEqual(3);

    const yellowOut = evalChainSrgb(248 / 255, 222 / 255, 24 / 255, effects);
    const textOut = evalChainSrgb(18 / 255, 18 / 255, 18 / 255, effects);
    const [yL, yA, yB] = oklabOf(srgbToLinearChannel(yellowOut[0]), srgbToLinearChannel(yellowOut[1]), srgbToLinearChannel(yellowOut[2]));
    const [tL] = oklabOf(srgbToLinearChannel(textOut[0]), srgbToLinearChannel(textOut[1]), srgbToLinearChannel(textOut[2]));

    expect(Math.hypot(yA, yB)).toBeLessThan(0.05);
    expect(yL).toBeLessThan(0.68);
    expect(yL - tL).toBeGreaterThan(0.32);
  });

  it('quiets a saturated red bag in at most 3 ops without collapsing lightness into black', () => {
    const { photo, mask } = makeRectPhoto(
      120, 120, [132, 136, 140],
      { x: 40, y: 40, w: 36, h: 36 }, [220, 26, 28],
    );
    const analysis = measureQuietThing(photo, mask)!;
    const effects = buildQuietEffects(analysis, analysis.defaultQuiet / 100);
    expect(effects.length).toBeLessThanOrEqual(3);
    const out = evalChainSrgb(220 / 255, 26 / 255, 28 / 255, effects);
    const [L, a, b] = oklabOf(srgbToLinearChannel(out[0]), srgbToLinearChannel(out[1]), srgbToLinearChannel(out[2]));

    expect(Math.hypot(a, b)).toBeLessThan(0.05);
    expect(L).toBeGreaterThan(0.46);
    expect(L).toBeLessThan(0.72);
  });

  it('finds the true edge by color from a shifted outline, and leaves faces out', () => {
    const faceAlpha = new Uint8Array(10 * 10).fill(255);
    const faces: DetectedFaceCandidate[] = [{
      rect: { x: 40, y: 20, w: 15, h: 15 },
      mask: { width: 10, height: 10, alpha: faceAlpha },
      score: 0.95,
      fineness: 1,
    }];
    expect(isPointOnFace({ x: 45, y: 25 }, faces)).toBe(true);
    expect(isPointOnFace({ x: 5, y: 5 }, faces)).toBe(false);

    const mask = new Float32Array(60 * 60);
    for (let y = 20; y < 35; y += 1) for (let x = 40; x < 55; x += 1) mask[y * 60 + x] = 1;
    expect(faceOverlapShare(mask, 60, 60, 60, 60, faces)).toBeGreaterThan(0.9);
    expect(maskOverlapShare(mask, mask)).toBe(1);

    // The small outline of a red square is 2 px short on one side and 2 px too wide on the other; one corner is a face.
    const { photo } = makeRectPhoto(60, 60, [130, 132, 134], { x: 15, y: 15, w: 30, h: 30 }, [215, 28, 30], () => null);
    const seed = new Uint8Array(60 * 60);
    for (let y = 15; y < 45; y += 1) for (let x = 17; x < 47; x += 1) seed[y * 60 + x] = 255;
    const rgba = Uint8Array.from(photo.data);
    const finished = finishQuietMask({
      width: 60, height: 60, rgba, seed, seedRgba: rgba, seedWidth: 60, seedHeight: 60,
      faces: [{ x: 38, y: 38, w: 7, h: 7, maskW: 10, maskH: 10, maskAlpha: faceAlpha }],
    });
    expect(finished[30 * 60 + 15]).toBe(255);
    expect(finished[30 * 60 + 14]).toBe(0);
    expect(finished[30 * 60 + 46]).toBe(0);
    expect(finished[30 * 60 + 30]).toBe(255);
    expect(finished[41 * 60 + 41]).toBe(0);
  });

  it('takes only the clothes of a person, and nothing for a click on skin', () => {
    const { photo } = makeRectPhoto(64, 64, [200, 150, 120], { x: 0, y: 32, w: 64, h: 32 }, [215, 28, 30], () => null);
    const person = new Float32Array(64 * 64).fill(1);
    // The model sees skin above row 28 and cloth below it; the photo's own colors move the seam to row 32.
    const scores = new Float32Array(16 * 16 * 6);
    for (let i = 0; i < 16 * 16; i += 1) scores[i * 6 + (i >= 16 * 7 ? 4 : 2)] = 8;
    const look = { left: 0, top: 0, side: 64 };
    const clothes = clothesAt(photo, person, { x: 32, y: 50 }, look, scores)!;
    expect(clothes[50 * 64 + 32]).toBe(1);
    expect(clothes[27 * 64 + 32]).toBe(0);
    expect(clothes[10 * 64 + 32]).toBe(0);
    expect(clothesAt(photo, person, { x: 32, y: 10 }, look, scores)).toBeNull();
  });

  it('captures a thin connected red handle outside the initial mask without bleeding into calm background', () => {
    const { photo, mask } = makeRectPhoto(
      120, 120, [130, 132, 134],
      { x: 40, y: 55, w: 40, h: 40 }, [215, 28, 30],
      // Connected 14px tall thin red handle arc rising above the bag
      (x, y) => {
        const dx = x - 60;
        const dy = y - 55;
        const dist = Math.hypot(dx, dy);
        return y <= 55 && dist >= 10 && dist <= 13 ? [190, 24, 26] : null;
      },
    );
    const analysis = measureQuietThing(photo, mask)!;
    const expanded = expandColorRimMask(photo, mask, analysis);
    // Top of the connected red handle at (60, 44) is captured; calm gray background at (60, 38) stays 0.
    expect(expanded[44 * 120 + 60]).toBeGreaterThan(0.8);
    expect(expanded[38 * 120 + 60]).toBe(0);
  });

  it('builds one masked adjustment layer per quieted thing and skips 0% items', () => {
    const { photo, mask } = makeRectPhoto(80, 80, [110, 115, 118], { x: 20, y: 20, w: 20, h: 20 }, [230, 40, 40]);
    const analysis = measureQuietThing(photo, mask)!;
    const base = createDocument({
      name: 'Test',
      width: 80,
      height: 80,
      layers: [createRasterLayer({ name: 'Photo', width: 80, height: 80 })],
    });
    const plan = buildQuietThingPlan(base, [
      { layerId: 'q1', name: 'Quiet Red Thing', analysis, quietness: 80, alpha8: new Uint8Array(6400).fill(255) },
      { layerId: 'q2', name: 'Quiet Second', analysis, quietness: 0, alpha8: new Uint8Array(6400).fill(255) },
      { layerId: 'q3', name: 'Quiet Third', analysis, quietness: 60, alpha8: new Uint8Array(6400).fill(255) },
    ]);
    expect(plan.after.layers).toHaveLength(3);
    expect(plan.after.layers[1]!.type).toBe('adjustment');
    expect(plan.after.layers[1]!.hasMask).toBe(true);
    expect(plan.after.layers[2]!.id).toBe('q3');
    expect(plan.masks).toHaveLength(2);
  });
});
