import { describe, expect, it } from 'vitest';
import { outlineRenderHolds, softPatchShare, speckSetsFraming } from './renderHolds';

// Reconstructions of two released defects, with no photo: an outline framed against a speck left where a corner
// mark was erased, and a strap the outline only half believed in.
const W = 200, H = 200, size = { width: W, height: H };
const body = (x: number, y: number) => x >= 40 && x < 100 && y >= 60 && y < 140;

describe('release-time outline checks', () => {
  it('holds an outline whose bounds are set by a detached speck', () => {
    const alpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (body(x, y)) alpha[y * W + x] = 255;
    expect(speckSetsFraming(alpha, size)).toBe(false);
    for (let y = 180; y < 184; y += 1) for (let x = 185; x < 189; x += 1) alpha[y * W + x] = 255;
    expect(speckSetsFraming(alpha, size)).toBe(true);
  });

  it('does not hold a second piece of real size, or a speck beside the product', () => {
    const alpha = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (body(x, y) || body(x - 80, y)) alpha[y * W + x] = 255;
    expect(speckSetsFraming(alpha, size)).toBe(false);
    const near = new Uint8Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) if (body(x, y)) near[y * W + x] = 255;
    near[100 * W + 103] = 255;
    expect(speckSetsFraming(near, size)).toBe(false);
  });

  it('holds a half-covered patch and passes a soft edge', () => {
    const edge = new Float32Array(W * H), patch = new Float32Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      // A three-pixel ramp at the right edge is an ordinary soft edge.
      edge[y * W + x] = body(x, y) ? 1 : body(x - 3, y) ? 0.5 : 0;
      // A strap-sized block at half coverage is not.
      patch[y * W + x] = body(x, y) ? 1 : x >= 100 && x < 115 && y >= 70 && y < 120 ? 0.5 : 0;
    }
    expect(softPatchShare(edge, size)).toBe(0);
    expect(softPatchShare(patch, size)).toBeGreaterThan(0.004);
    const base = { cutoutMethod: 'plain-background', framedBySourceBounds: true, speck: () => false, output: size };
    expect(outlineRenderHolds({ ...base, outputAlpha: patch })[0]).toMatch(/^outline-soft-patch/u);
    expect(outlineRenderHolds({ ...base, outputAlpha: edge })).toEqual([]);
  });

  it('checks only an outline of ours, and asks about the speck only when the source bounds set the frame', () => {
    const clean = new Float32Array(W * H), patch = new Float32Array(W * H);
    for (let y = 0; y < H; y += 1) for (let x = 0; x < W; x += 1) {
      clean[y * W + x] = body(x, y) ? 1 : 0;
      patch[y * W + x] = body(x, y) ? 1 : x >= 100 && x < 115 && y >= 70 && y < 120 ? 0.5 : 0;
    }
    let asked = 0;
    const speck = () => { asked += 1; return true; };
    const base = { cutoutMethod: 'plain-background', framedBySourceBounds: true, speck, output: size, outputAlpha: clean };
    expect(outlineRenderHolds(base)).toEqual(['outline-speck-sets-framing']);
    // A linked crop places the frame from a fixed transform: the speck did not set it.
    expect(outlineRenderHolds({ ...base, framedBySourceBounds: false })).toEqual([]);
    expect(asked).toBe(1);
    for (const cutoutMethod of ['none', 'alpha-input']) expect(outlineRenderHolds({ ...base, cutoutMethod, outputAlpha: patch })).toEqual([]);
    expect(asked).toBe(1);
  });
});
