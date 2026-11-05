import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pasteGeminiFullFrame } from './geminiFrameMapping';
import { enforceSelectiveSupport, GEMINI_PASTE_MODES, pasteGeminiSelective, pasteGeminiSelectiveWindow, PROTECT_RAMP_PX, requestTargetRects, restoreProtectedInteriors, selectivePasteParameters, selectiveTargetBoxes, squaredDistanceTransform } from './selectivePaste';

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

describe('selective paste per-entry protect erosion', () => {
  const product = rectMask(30, 30, 70, 90);
  const inside = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && y >= y0 && x < x1 && y < y1;
  it('without erodePx stays byte-identical to the pre-change paste (golden hashes taken at ed8b44db2 before any edit)', () => {
    const a = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: null, protect: [{ mask: product }] });
    const b = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [box], protect: [{ mask: rectMask(55, 35, 85, 65) }, { mask: rectMask(100, 20, 140, 100) }] });
    expect(createHash('sha256').update(a.pixels).update(a.support).digest('hex')).toBe('a6a66c8c141655ece60711d25af8664f672b808ef053774d2c1bc01b838f2b09');
    expect(createHash('sha256').update(b.pixels).update(b.support).digest('hex')).toBe('7a3ea08f9617001a94661ac24e2cac44f222ca6c71785f2fb51a165e624eded8');
  });
  it('keeps the source exactly in an erodePx=6 interior while a 3-px rim band still takes the edit', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: null, protect: [{ mask: product, erodePx: 6 }] });
    let rim = 0, rimChanged = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (inside(x, y, 37, 37, 63, 83)) { expect(same(result.pixels, source, i)).toBe(true); expect(result.support[i]).toBe(0); }
      else if (inside(x, y, 30, 30, 70, 90) && !inside(x, y, 33, 33, 67, 87) && source[i * 4 + 3]) { rim++; if (result.pixels[i * 4] !== source[i * 4]) rimChanged++; }
    }
    expect(rim).toBeGreaterThan(400);
    expect(rimChanged / rim).toBeGreaterThan(0.95);
    expect(result.measurements.selectiveProtectedFraction).toBeCloseTo(28 * 48 / N, 6);
  });
  it('releases a product the edit targets (at least half of the support inside it): the recolour case', () => {
    const result = pasteGeminiSelective({ mapped, source, width: W, height: H, mask, targetRects: [{ x: 40, y: 45, width: 20, height: 30 }], protect: [{ mask: product, erodePx: 6 }] });
    expect(result.measurements.selectiveProtectedFraction).toBe(0);
    expect(result.pixels[(60 * W + 50) * 4]).toBe(230);
  });
  it("with release 'target', a mask drawn around the object does not release it; a cited box on it does", () => {
    const around = rectMask(28, 28, 72, 92);
    const overlap = pasteGeminiSelective({ mapped, source, width: W, height: H, mask: around, targetRects: null, protect: [{ mask: product, erodePx: 2 }] });
    expect(overlap.measurements.selectiveProtectedFraction).toBe(0);
    const kept = pasteGeminiSelective({ mapped, source, width: W, height: H, mask: around, targetRects: null, protect: [{ mask: product, erodePx: 2, release: 'target' }] });
    expect(kept.measurements.selectiveProtectedFraction).toBeCloseTo(36 * 56 / N, 6);
    expect(same(kept.pixels, source, 60 * W + 50)).toBe(true);
    expect(kept.pixels[(29 * W + 50) * 4]).not.toBe(source[(29 * W + 50) * 4]);
    const cited = pasteGeminiSelective({ mapped, source, width: W, height: H, mask: around, targetRects: [{ x: 40, y: 45, width: 20, height: 30 }], protect: [{ mask: product, erodePx: 2, release: 'target' }] });
    expect(cited.measurements.selectiveProtectedFraction).toBe(0);
  });
  it('clamps erodePx to 0-32 and ignores a non-finite value', () => {
    const run = (erodePx: number) => pasteGeminiSelective({ mapped, source, width: W, height: H, mask: null, targetRects: null, protect: [{ mask: rectMask(10, 10, 90, 110), erodePx }] });
    const hash = (r: ReturnType<typeof run>) => createHash('sha256').update(r.pixels).digest('hex');
    expect(hash(run(500))).toBe(hash(run(32)));
    expect(hash(run(-4))).toBe(hash(run(0)));
    expect(run(32).measurements.selectiveProtectedFraction).toBeCloseTo(16 * 36 / N, 6);
    expect(run(0).measurements.selectiveProtectedFraction).toBeCloseTo(80 * 100 / N, 6);
    const fallback = pasteGeminiSelective({ mapped, source, width: W, height: H, mask: null, targetRects: null, protect: [{ mask: rectMask(10, 10, 90, 110) }] });
    expect(hash(run(Number.NaN))).toBe(hash(fallback));
  });
});

describe("'protect' paste: the mask paste with eroded interiors ramped back to the source", () => {
  // The 'mask' output this step receives: today's feathered full-frame paste.
  const base = pasteGeminiFullFrame(mapped, source, mask, W, H);
  const product = rectMask(30, 30, 70, 90);
  const inside = (x: number, y: number, x0: number, y0: number, x1: number, y1: number) => x >= x0 && y >= y0 && x < x1 && y < y1;
  const restore = (overrides: Partial<Parameters<typeof restoreProtectedInteriors>[0]> = {}) => restoreProtectedInteriors({ pixels: base, source, width: W, height: H, mask, targetRects: null, protect: [{ mask: product, erodePx: 6, release: 'target' }], ...overrides });
  it('lists the three modes and fixes the ramp a priori', () => {
    expect(GEMINI_PASTE_MODES).toEqual(['mask', 'selective', 'protect']);
    expect(PROTECT_RAMP_PX).toBe(3);
  });
  it('restores a repainted product interior inside erosion plus ramp, keeps the model pixels on the rim, and ramps monotonically', () => {
    const result = restore();
    // Erosion 6 leaves the interior x 36-63, y 36-83; the weight reaches 1 three pixels inside its boundary (d = 1 at x 36).
    let rim = 0, rimModel = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      expect(result.pixels[i * 4 + 3]).toBe(base[i * 4 + 3]);
      if (inside(x, y, 38, 38, 62, 82)) { if (source[i * 4 + 3]) expect([0, 1, 2].every(c => result.pixels[i * 4 + c] === source[i * 4 + c])).toBe(true); }
      else if (!inside(x, y, 36, 36, 64, 84)) { expect(same(result.pixels, base, i)).toBe(true); if (inside(x, y, 30, 30, 70, 90) && source[i * 4 + 3]) { rim++; if (result.pixels[i * 4] !== source[i * 4]) rimModel++; } }
    }
    expect(rim).toBeGreaterThan(400);
    expect(rimModel / rim).toBeGreaterThan(0.95);
    // The seam: the first interior pixel is a blend, strictly between the model's value and the source's.
    const row = 60, at = (x: number) => result.pixels[(row * W + x) * 4]!;
    const first = row * W + 36;
    expect(at(36)).not.toBe(source[first * 4]);
    expect(at(36)).not.toBe(base[first * 4]);
    expect(Math.abs(at(36) - source[first * 4]!)).toBeLessThan(Math.abs(base[first * 4]! - source[first * 4]!));
    // Monotonic: the distance to the source never grows from the rim into the interior.
    let previous = Infinity;
    for (let x = 32; x <= 45; x++) { const gap = Math.abs(at(x) - source[(row * W + x) * 4]!) / Math.max(1, Math.abs(base[(row * W + x) * 4]! - source[(row * W + x) * 4]!)); expect(gap).toBeLessThanOrEqual(previous + 1e-9); previous = gap; }
    expect(result.weight[row * W + 35]).toBe(0);
    expect(result.weight[row * W + 36]).toBeCloseTo(1 / 3, 6);
    expect(result.weight[row * W + 37]).toBeCloseTo(2 / 3, 6);
    expect(result.weight[row * W + 38]).toBe(1);
    expect(result.measurements).toMatchObject({ protectInstances: 1, protectExempted: 0 });
    expect(result.measurements.protectPixelsRestored).toBeGreaterThan(24 * 44);
  });
  it('widens or narrows the ramp only through the explicit override', () => {
    expect(restore({ rampPx: 5 }).weight[60 * W + 38]).toBeCloseTo(3 / 5, 6);
    expect(restore({ rampPx: 2 }).weight[60 * W + 37]).toBe(1);
    expect(restore({ rampPx: Number.NaN }).weight[60 * W + 37]).toBeCloseTo(2 / 3, 6);
  });
  it('exempts a product a cited box overlaps by more than half, and leaves the mask output byte-identical', () => {
    const exempt = restore({ targetRects: [{ x: 40, y: 45, width: 20, height: 30 }] });
    expect(exempt.measurements).toMatchObject({ protectInstances: 1, protectExempted: 1, protectPixelsRestored: 0 });
    expect(Buffer.from(exempt.pixels).equals(Buffer.from(base))).toBe(true);
    // A box elsewhere does not release it; nor does a mask drawn around it ('target' release).
    expect(restore({ targetRects: [{ x: 100, y: 20, width: 20, height: 20 }] }).measurements.protectExempted).toBe(0);
    expect(restore({ mask: rectMask(28, 28, 72, 92) }).measurements.protectExempted).toBe(0);
    expect(restore({ protect: [{ mask: product, erodePx: 6, targeted: true }] }).measurements.protectExempted).toBe(1);
  });
  it('is the identity with nothing to protect', () => {
    const none = restore({ protect: [] });
    expect(Buffer.from(none.pixels).equals(Buffer.from(base))).toBe(true);
    expect(none.measurements).toEqual({ protectPixelsRestored: 0, protectInstances: 0, protectExempted: 0 });
    expect(() => restore({ pixels: base.subarray(4) })).toThrow('Protect paste dimensions');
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
