import { describe, expect, it } from 'vitest';
import { readHandPlan } from './contract';
import { colorAtLight, quietRestTone, renderNaturalTintPatch, renderRestOfPhotoPatch, rgbToOklab } from './naturalTint';
import { LINEAR } from './patch';
import { playHand, type HandPorts } from './play';
import type { HandPhoto } from './snapPath';

const W = 200, H = 200;
const ports: HandPorts = { fill: async () => null, match: async () => null, natural: async (...asked) => renderNaturalTintPatch(asked[0], asked[1], asked[2]) };

function grayPhoto(fn: (x: number, y: number) => number, w = W, h = H): HandPhoto {
  const data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const v = Math.max(0, Math.min(255, Math.round(fn(x, y))));
    data.set([v, v, v, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}

function labAt(photo: HandPhoto, x: number, y: number) {
  const p = (y * photo.width + x) * 4;
  return rgbToOklab(LINEAR[photo.data[p]!]!, LINEAR[photo.data[p + 1]!]!, LINEAR[photo.data[p + 2]!]!);
}

function lumaAt(photo: HandPhoto, x: number, y: number): number {
  const p = (y * photo.width + x) * 4;
  return LINEAR[photo.data[p]!]! * 0.2126 + LINEAR[photo.data[p + 1]!]! * 0.7152 + LINEAR[photo.data[p + 2]!]! * 0.0722;
}

describe('natural colorization physics', () => {
  it('preserves linear luminance across the tonal range', () => {
    for (const Y of [0.02, 0.08, 0.2, 0.45, 0.75, 0.92]) {
      const [r, g, b] = colorAtLight(Y, 0.06, 0.05);
      const outY = r * 0.2126 + g * 0.7152 + b * 0.0722;
      expect(Math.abs(outY - Y)).toBeLessThan(1e-4);
    }
  });

  it('turns shadows cooler and deeper, lights warmer and paler, without changing the photo light', async () => {
    // Horizontal ramp from shadow (50) to bright light (220).
    const photo = grayPhoto((x) => 50 + (x / (W - 1)) * 170);
    const read = readHandPlan({
      strokes: [{ tool: 'tint', natural: 'wood', color: '#a86b3e', area: true, corners: true, path: [[10, 20], [190, 20], [190, 180], [10, 180]] }],
    }, photo);
    expect('plan' in read).toBe(true);
    if (!('plan' in read)) return;
    const { works, photo: after } = await playHand(photo, read.plan, ports);
    expect(works[0]!.report.done).toBe(true);

    // Light stays untouched across shadows, midtones and lights.
    for (const x of [35, 100, 165]) {
      expect(Math.abs(lumaAt(after, x, 100) - lumaAt(photo, x, 100))).toBeLessThan(0.012);
    }
    const [, sa, sb] = labAt(after, 42, 100);
    const [, la, lb] = labAt(after, 175, 100);
    const shadowAngle = Math.atan2(sb, sa), lightAngle = Math.atan2(lb, la);
    const shadowChroma = Math.hypot(sa, sb), lightChroma = Math.hypot(la, lb);
    // Lights shift warmer (larger b relative to a) and paler (lower chroma) than mid-shadows.
    expect(lightAngle).toBeGreaterThan(shadowAngle);
    expect(shadowChroma).toBeGreaterThan(lightChroma);
  });

  it('gives skin a softly yellower forehead and rosier cheeks and lips', () => {
    // Synthetic grayscale portrait oval: forehead bright, dark eyes at y=86, cheeks mid-bright, darker mouth at y=132.
    const photo = grayPhoto((x, y) => {
      const dx = (x - 100) / 52, dy = (y - 100) / 68;
      if (dx * dx + dy * dy > 1) return 40;
      const lEye = Math.hypot(x - 80, y - 86) < 7, rEye = Math.hypot(x - 120, y - 86) < 7;
      if (lEye || rEye) return 55;
      const mouth = Math.abs(x - 100) < 14 && Math.abs(y - 134) < 5;
      if (mouth) return 115;
      return 185;
    });
    const cover = {
      rect: { x: 40, y: 24, w: 120, h: 152 },
      data: Float32Array.from({ length: 120 * 152 }, (_, i) => {
        const x = 40 + (i % 120), y = 24 + Math.floor(i / 120);
        return ((x - 100) / 52) ** 2 + ((y - 100) / 68) ** 2 <= 1 ? 1 : 0;
      }),
    };
    const patch = renderNaturalTintPatch(photo, cover, {
      color: [LINEAR[215]!, LINEAR[158]!, LINEAR[124]!], natural: 'skin', amount: 1, scale: 1, softEdges: false, bounceLight: false,
    });
    expect(patch).not.toBeNull();
    const out: HandPhoto = { width: W, height: H, data: photo.data.slice() };
    for (let y = 0; y < patch!.rect.h; y += 1) for (let x = 0; x < patch!.rect.w; x += 1) {
      const s = (y * patch!.rect.w + x) * 4, d = ((patch!.rect.y + y) * W + patch!.rect.x + x) * 4;
      if (patch!.data[s + 3]! > 0) out.data.set(patch!.data.subarray(s, s + 4), d);
    }
    const [, fA, fB] = labAt(out, 100, 54); // forehead
    const [, cA, cB] = labAt(out, 78, 112); // cheek
    const [, lA] = labAt(out, 100, 134); // lip
    expect(cA).toBeGreaterThan(fA + 0.004);
    expect(fB).toBeGreaterThan(cB + 0.004);
    expect(lA).toBeGreaterThan(cA + 0.003);
    // Soft, never garish painted makeup.
    expect(cA - fA).toBeLessThan(0.035);
    expect(lA - fA).toBeLessThan(0.055);
  });

  it('varies leaves from leaf to leaf while staying green', () => {
    const photo = grayPhoto((x, y) => {
      const cell = ((Math.floor(x / 18) * 31 + Math.floor(y / 18) * 17) % 5) * 20;
      return 85 + cell;
    });
    const cover = { rect: { x: 10, y: 10, w: 180, h: 180 }, data: new Float32Array(180 * 180).fill(1) };
    const patch = renderNaturalTintPatch(photo, cover, {
      color: [LINEAR[86]!, LINEAR[128]!, LINEAR[72]!], natural: 'leaves', amount: 1, scale: 1, softEdges: false, bounceLight: false,
    })!;
    const out: HandPhoto = { width: W, height: H, data: photo.data.slice() };
    for (let y = 0; y < 180; y += 1) for (let x = 0; x < 180; x += 1) {
      out.data.set(patch.data.subarray((y * 180 + x) * 4, (y * 180 + x) * 4 + 4), ((y + 10) * W + x + 10) * 4);
    }
    const hues: number[] = [];
    for (let y = 25; y < 175; y += 22) for (let x = 25; x < 175; x += 22) {
      const [, a, b] = labAt(out, x, y);
      hues.push(Math.atan2(b, a) * 180 / Math.PI);
    }
    const spread = Math.max(...hues) - Math.min(...hues);
    expect(spread).toBeGreaterThan(8);
    expect(spread).toBeLessThan(55);
    // All leaf tones remain in natural green/olive-green range (~95° to 170° in Oklab).
    expect(Math.min(...hues)).toBeGreaterThan(85);
    expect(Math.max(...hues)).toBeLessThan(175);
  });

  it('throws subtle bounce light onto an adjacent pale surface and tones the rest of the photo quietly', () => {
    const photo = grayPhoto(() => 185);
    const cover = { rect: { x: 40, y: 60, w: 60, h: 80 }, data: new Float32Array(60 * 80).fill(1) };
    const patch = renderNaturalTintPatch(photo, cover, {
      color: [LINEAR[196]!, LINEAR[78]!, LINEAR[64]!], natural: 'brick', amount: 1, scale: 1, softEdges: false, bounceLight: true,
    })!;
    // Patch extends slightly outside the cover for subtle bounce light.
    expect(patch.rect.x + patch.rect.w).toBeGreaterThan(102);
    const nearX = 104 - patch.rect.x, nearY = 100 - patch.rect.y, nearI = (nearY * patch.rect.w + nearX) * 4;
    expect(patch.data[nearI + 3]!).toBeGreaterThan(0);
    expect(patch.data[nearI + 3]!).toBeLessThan(35); // Subtle bounce, never a loud glow.

    const covered = new Float32Array(W * H);
    for (let y = 60; y < 140; y += 1) for (let x = 40; x < 100; x += 1) covered[y * W + x] = 1;
    const tone = quietRestTone([{ color: [LINEAR[196]!, LINEAR[78]!, LINEAR[64]!], weight: 1 }], 'fit');
    expect(Math.hypot(tone[0], tone[1])).toBeLessThanOrEqual(0.021);
    const rest = renderRestOfPhotoPatch(photo, covered, tone, 1)!;
    // Covered interior has alpha 0; uncovered wall gets a quiet tone with unchanged light.
    expect(rest.data[(100 * W + 70) * 4 + 3]).toBe(0);
    expect(rest.data[(100 * W + 160) * 4 + 3]).toBe(255);
  });

  it('validates natural on tint strokes and refuses it elsewhere', () => {
    expect('plan' in readHandPlan({ strokes: [{ tool: 'tint', natural: 'skin', color: '#d59c78', thing: [[50, 50]] }] }, { width: W, height: H })).toBe(true);
    expect(readHandPlan({ strokes: [{ tool: 'tint', natural: 'plastic', color: '#d59c78', thing: [[50, 50]] }] }, { width: W, height: H })).toHaveProperty('wrong');
    expect(readHandPlan({ strokes: [{ tool: 'paint', natural: 'skin', color: '#d59c78', size: 10, path: [[50, 50]] }] }, { width: W, height: H })).toHaveProperty('wrong');
  });
});
