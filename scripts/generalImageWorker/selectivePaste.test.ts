import { describe, expect, it } from 'vitest';
import { pasteGeminiFullFrame } from './geminiFrameMapping';
import { enforceSelectiveSupport, pasteGeminiSelective, pasteGeminiSelectiveWindow, requestTargetRects, selectivePasteParameters, selectiveTargetBoxes, squaredDistanceTransform } from './selectivePaste';

const W = 160, H = 120, N = W * H;
function scene(seed: number): Uint8Array {
  const out = new Uint8Array(N * 4);
  let state = seed;
  const rand = () => { state = (state * 1664525 + 1013904223) >>> 0; return state / 2 ** 32; };
  for (let i = 0; i < N; i++) {
    const x = i % W, y = (i - x) / W;
    out.set([(40 + x + Math.floor(rand() * 20)) & 255, (60 + y + Math.floor(rand() * 20)) & 255, 120 + Math.floor(rand() * 40), x === 7 ? 0 : y % 23 === 0 ? 170 : 255], i * 4);
  }
  return out;
}
const source = scene(1);
/** The model's reply: every pixel changed (a recolor plus noise), with its own alpha, which must never be used. */
const mapped = (() => { const out = scene(2); for (let i = 0; i < N; i++) { out[i * 4] = 230; out[i * 4 + 3] = 255; } return out; })();
function rectMask(x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const mask = new Uint8Array(N * 4);
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) mask[(y * W + x) * 4 + 3] = 255;
  return mask;
}
const mask = rectMask(10, 10, 150, 110);
const box = { x: 60, y: 40, width: 20, height: 20 };
const same = (a: Uint8Array, b: Uint8Array, i: number) => a[i * 4] === b[i * 4] && a[i * 4 + 1] === b[i * 4 + 1] && a[i * 4 + 2] === b[i * 4 + 2] && a[i * 4 + 3] === b[i * 4 + 3];

describe('selective paste guarantees', () => {
  it('keeps every alpha byte and every byte outside the native mask', () => {
    const { pixels } = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [box] });
    for (let i = 0; i < N; i++) {
      expect(pixels[i * 4 + 3]).toBe(source[i * 4 + 3]);
      if (!mask[i * 4 + 3]) expect(same(pixels, source, i)).toBe(true);
    }
    // The support (re-imposed after later pipeline stages) never leaves the mask.
    const { support } = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [{ x: 0, y: 0, width: W, height: H }] });
    for (let i = 0; i < N; i++) if (!mask[i * 4 + 3]) expect(support[i]).toBe(0);
  });
  it('keeps source bytes inside the mask but outside the dilated target, and changes the target', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [box] });
    const { targetDilation } = selectivePasteParameters(W, H);
    expect(result.targetUsed).toBe(true);
    let changedInside = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, dx = Math.max(box.x - x, 0, x - (box.x + box.width - 1)), dy = Math.max(box.y - y, 0, y - (box.y + box.height - 1));
      if (dx * dx + dy * dy > targetDilation ** 2) { expect(same(result.pixels, source, i)).toBe(true); expect(result.support[i]).toBe(0); }
      else if (!same(result.pixels, source, i)) changedInside++;
    }
    expect(changedInside).toBeGreaterThan(box.width * box.height * 0.9);
    // The box centre takes the whole edit.
    const centre = (box.y + 10) * W + box.x + 10;
    expect(Array.from(result.pixels.subarray(centre * 4, centre * 4 + 3))).toEqual(Array.from(mapped.subarray(centre * 4, centre * 4 + 3)));
  });
  it('never writes visible RGB where the source is transparent', () => {
    const { pixels } = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: null });
    for (let y = 0; y < H; y++) expect(same(pixels, source, y * W + 7)).toBe(true);
  });
  it('hard-restores an untargeted protect mask inside its eroded interior', () => {
    const protect = rectMask(30, 30, 70, 90);
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: null, protect: [{ mask: protect }] });
    const { protectErosion } = selectivePasteParameters(W, H);
    for (let y = 30 + protectErosion; y < 90 - protectErosion; y++) for (let x = 30 + protectErosion; x < 70 - protectErosion; x++) { expect(same(result.pixels, source, y * W + x)).toBe(true); expect(result.support[y * W + x]).toBe(0); }
    // Outside the protect mask the edit still lands.
    const deep = 60 * W + 120;
    expect(result.pixels[deep * 4]).toBe(230);
  });
  it('does not protect the object the request targets (explicitly, or by covering most of E)', () => {
    const protect = rectMask(55, 35, 85, 65);
    for (const entry of [{ mask: protect, targeted: true }, { mask: protect }]) {
      const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [box], protect: [entry] });
      const centre = 50 * W + 70;
      expect(result.pixels[centre * 4]).toBe(230);
    }
  });
  it('feathers monotonically: a uniform change grows with distance from the target edge until it is whole', () => {
    const flatSource = new Uint8Array(N * 4), flatEdit = new Uint8Array(N * 4);
    for (let i = 0; i < N; i++) { flatSource.set([100, 100, 100, 255], i * 4); flatEdit.set([180, 60, 100, 255], i * 4); }
    const wide = { x: 20, y: 20, width: 120, height: 80 };
    const { pixels } = pasteGeminiSelective({ mapped: flatEdit, source: flatSource, width: W, height: H, mask: null, targetRects: [wide] });
    const row = 60, values: number[] = [];
    for (let x = 0; x <= 80; x++) values.push(pixels[(row * W + x) * 4]!);
    for (let x = 1; x < values.length; x++) expect(values[x]!).toBeGreaterThanOrEqual(values[x - 1]!);
    expect(values[0]).toBe(100);
    expect(values[80]).toBe(180);
    // Not a hard step: some intermediate value exists.
    expect(values.some(v => v > 100 && v < 180)).toBe(true);
  });
  it('falls back to the mask support with no target, matching today\'s paste deep inside and outside the mask', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [] });
    expect(result.fallback).toBe('no-target');
    expect(result.targetUsed).toBe(false);
    const today = pasteGeminiFullFrame(mapped, source, mask, W, H);
    for (let y = 20; y < 100; y++) for (let x = 20; x < 140; x++) if (x !== 7) expect(same(result.pixels, today, y * W + x)).toBe(true);
    for (let i = 0; i < N; i++) if (!mask[i * 4 + 3]) expect(same(result.pixels, today, i)).toBe(true);
  });
  it('equals today\'s unmasked full-frame paste when there is neither mask nor target', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask: null, targetRects: null });
    expect(Buffer.from(result.pixels).equals(Buffer.from(pasteGeminiFullFrame(mapped, source, null, W, H)))).toBe(true);
  });
  it('falls back to the mask when the cited box lies outside it', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask: rectMask(100, 10, 150, 110), targetRects: [{ x: 5, y: 5, width: 10, height: 10 }] });
    expect(result.fallback).toBe('target-outside-mask');
    expect(result.pixels[(60 * W + 125) * 4]).toBe(230);
  });
  it('limits a focus-window paste to the window', () => {
    const window = { x: 40, y: 30, width: 60, height: 50 };
    const windowPixels = new Uint8Array(window.width * window.height * 4);
    for (let i = 0; i < window.width * window.height; i++) windowPixels.set([230, 0, 0, 255], i * 4);
    const result = pasteGeminiSelectiveWindow(windowPixels, source, mask, window, W, H, [box]);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (x < window.x || y < window.y || x >= window.x + window.width || y >= window.y + window.height) expect(same(result.pixels, source, y * W + x)).toBe(true);
    expect(result.pixels[(50 * W + 70) * 4]).toBe(230);
  });
  it('re-imposes the support after later stages', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [box] });
    const enforced = enforceSelectiveSupport(mapped, source, result.support);
    for (let i = 0; i < N; i++) { expect(enforced[i * 4 + 3]).toBe(source[i * 4 + 3]); if (!result.support[i]) expect(same(enforced, source, i)).toBe(true); }
  });
});

describe('selective paste inputs', () => {
  it('reads target boxes defensively from targetRects or a finding-scoped footprint', () => {
    expect(requestTargetRects({ targetRects: [box] })).toEqual([box]);
    expect(requestTargetRects({ repairInput: { footprint: { kind: 'finding-scoped', boxes: [box], base: {}, outwardPx: 4 } } })).toEqual([box]);
    expect(requestTargetRects({ repairInput: { footprint: { kind: 'mask' } } })).toBeNull();
    expect(requestTargetRects(null)).toBeNull();
    expect(requestTargetRects({ targetRects: 'nope' })).toBeNull();
  });
  it('clips boxes to the frame and drops malformed ones', () => {
    expect(selectiveTargetBoxes([{ x: -5, y: 100, width: 20, height: 50 }, { x: 1, y: 1, width: 0, height: 4 }, { x: NaN, y: 0, width: 1, height: 1 }, null, 'x'], W, H)).toEqual([{ x: 0, y: 100, width: 15, height: 20 }]);
    expect(selectiveTargetBoxes(undefined, W, H)).toEqual([]);
  });
  it('scales its parameters with resolution inside the documented ranges', () => {
    expect(selectivePasteParameters(600, 400)).toMatchObject({ targetDilation: 6, feather: 6, protectErosion: 1 });
    expect(selectivePasteParameters(1536, 1024)).toMatchObject({ targetDilation: 12, feather: 16, protectErosion: 2 });
    expect(selectivePasteParameters(4000, 3000)).toMatchObject({ targetDilation: 12, feather: 16, protectErosion: 2 });
  });
  it('computes exact squared Euclidean distances', () => {
    const sites = new Uint8Array(25); sites[12] = 1;
    const d = squaredDistanceTransform(sites, 5, 5);
    expect(d[0]).toBe(8); expect(d[12]).toBe(0); expect(d[14]).toBe(4);
    expect(squaredDistanceTransform(new Uint8Array(4), 2, 2)[0]).toBe(Infinity);
  });
});
