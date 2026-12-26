import { describe, expect, it } from 'vitest';

import { blendGroupPatch, compositePatchLinear } from './seamBlend';

function makeRgbaGradient(width: number, height: number, gain: readonly [number, number, number], offset: readonly [number, number, number]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = (y * width + x) * 4;
      const baseR = 90 + (x / width) * 60 + Math.sin(y * 0.1) * 10;
      const baseG = 110 + (y / height) * 50 + Math.cos(x * 0.08) * 10;
      const baseB = 100 + ((x + y) / (width + height)) * 40;
      out[idx] = Math.max(0, Math.min(255, Math.round(baseR * gain[0] + offset[0])));
      out[idx + 1] = Math.max(0, Math.min(255, Math.round(baseG * gain[1] + offset[1])));
      out[idx + 2] = Math.max(0, Math.min(255, Math.round(baseB * gain[2] + offset[2])));
      out[idx + 3] = 255;
    }
  }
  return out;
}

describe('seamBlend', () => {
  it('matches brightness and color tint at the border while preserving the swapped center feature', () => {
    const w = 180;
    const h = 180;
    const cx = 90;
    const cy = 90;
    const base = makeRgbaGradient(w, h, [1, 1, 1], [0, 0, 0]);
    // Source shot is noticeably brighter and warmer, plus has a swapped feature right at the center.
    const src = makeRgbaGradient(w, h, [1.18, 1.12, 1.04], [12, 8, -4]);
    for (let y = cy - 12; y <= cy + 12; y += 1) {
      for (let x = cx - 12; x <= cx + 12; x += 1) {
        const idx = (y * w + x) * 4;
        src[idx] = 45;
        src[idx + 1] = 195;
        src[idx + 2] = 60;
      }
    }

    const blended = blendGroupPatch(base, src, w, h, cx, cy, 44);
    const comp = base.slice();
    compositePatchLinear(comp, w, h, 0, 0, w, h, blended.patchRgba, blended.maskAlpha8);

    // Measure color difference right across the border transition band (mask in 30..225).
    let borderErrSum = 0;
    let borderCount = 0;
    for (let i = 0; i < w * h; i += 1) {
      const m = blended.maskAlpha8[i]!;
      if (m < 30 || m > 225) continue;
      const p = i * 4;
      borderErrSum += (
        Math.abs(comp[p]! - base[p]!)
        + Math.abs(comp[p + 1]! - base[p + 1]!)
        + Math.abs(comp[p + 2]! - base[p + 2]!)
      ) / 3;
      borderCount += 1;
    }
    expect(borderCount).toBeGreaterThan(100);
    // Border matches the base photo to within ~2.5 levels out of 255 despite the +18% / warm shift.
    expect(borderErrSum / borderCount).toBeLessThan(2.5);

    // Center swapped feature is faithfully taken from the source shot (green dominates over red/blue).
    const centerIdx = (cy * w + cx) * 4;
    expect(comp[centerIdx + 1]!).toBeGreaterThan(comp[centerIdx]! + 70);
  });

  it('routes the seam away from a high-disagreement obstacle and scales area with radius', () => {
    const w = 180;
    const h = 180;
    const cx = 90;
    const cy = 90;
    const base = makeRgbaGradient(w, h, [1, 1, 1], [0, 0, 0]);
    const src = base.slice();
    // Place a bright mismatch band on the right at radius ~38..52 so the seam should route inside or outside it.
    for (let y = cy - 18; y <= cy + 18; y += 1) {
      for (let x = cx + 38; x <= cx + 52; x += 1) {
        const idx = (y * w + x) * 4;
        src[idx] = 250;
        src[idx + 1] = 20;
        src[idx + 2] = 20;
      }
    }

    const small = blendGroupPatch(base, src, w, h, cx, cy, 32);
    const large = blendGroupPatch(base, src, w, h, cx, cy, 52);

    const areaOf = (mask: Uint8Array) => mask.reduce((sum, v) => sum + (v >= 128 ? 1 : 0), 0);
    expect(areaOf(large.maskAlpha8)).toBeGreaterThan(areaOf(small.maskAlpha8) * 1.8);

    // Angle 0 points right (+x); verify the radius chosen there steers clear of the obstacle midpoint (45 px).
    const medium = blendGroupPatch(base, src, w, h, cx, cy, 45);
    const rRight = medium.seamRadii[0]!;
    expect(Math.abs(rRight - 45)).toBeGreaterThan(5);
  });

  it('keeps real canvas edges crisp while feathering shifted source-frame boundaries smoothly', () => {
    const w = 140;
    const h = 140;
    const base = makeRgbaGradient(w, h, [1, 1, 1], [0, 0, 0]);
    const src = base.slice();
    // Clicking near the left photo border (cx = 20, radius = 40) with left edge touching the real canvas edge.
    const onCanvasEdge = blendGroupPatch(base, src, w, h, 20, 70, 40, { left: true, top: false, right: false, bottom: false });
    expect(onCanvasEdge.maskAlpha8[70 * w + 0]).toBe(255);

    // When a shifted shot runs out of pixels (alpha = 0 for x < 30), the mask feathers smoothly instead of jumping 0 -> 255.
    const shiftedSrc = base.slice();
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < 30; x += 1) shiftedSrc[(y * w + x) * 4 + 3] = 0;
    }
    const shifted = blendGroupPatch(base, shiftedSrc, w, h, 42, 70, 40);
    expect(shifted.maskAlpha8[70 * w + 29]).toBe(0);
    expect(shifted.maskAlpha8[70 * w + 31]!).toBeGreaterThan(0);
    expect(shifted.maskAlpha8[70 * w + 31]!).toBeLessThan(200);
    expect(shifted.maskAlpha8[70 * w + 42]).toBe(255);
  });
});
