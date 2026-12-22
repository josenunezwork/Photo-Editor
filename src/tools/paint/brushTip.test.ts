import { describe, expect, it, vi } from 'vitest';

import { sourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { createSelectionFromMask, selectionValueAt } from '@/model/Selection';
import { beginBrushStroke, type BrushOptions } from './brush';

vi.mock('./brushTip', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./brushTip')>();
  return { ...actual, sampleTip: vi.fn(actual.sampleTip) };
});

import { decodeTipFromImageData, followDirectionAngle, getStarterBrushTips, rotateUV, sampleTip, type BrushTip } from './brushTip';

describe('brush tip decoding', () => {
  it('converts grayscale luminance and alpha to GIMP-style coverage', () => {
    const tip = decodeTipFromImageData({
      width: 3,
      height: 1,
      data: new Uint8ClampedArray([
        0, 0, 0, 255,
        255, 255, 255, 255,
        0, 0, 0, 128,
      ]),
    }, { id: 'test', name: 'Test' });
    expect(tip.mask[0]).toBe(1);
    expect(tip.mask[1]).toBe(0);
    expect(tip.mask[2]).toBeCloseTo(128 / 255, 7);
  });

  it('downscales proportionally to the configured cap', () => {
    const tip = decodeTipFromImageData({ width: 8, height: 4, data: new Uint8ClampedArray(8 * 4 * 4) }, { id: 'test', name: 'Test', maxEdge: 4 });
    expect([tip.width, tip.height]).toEqual([4, 2]);
  });

  it('rejects source images over 4096 pixels on either edge', () => {
    expect(() => decodeTipFromImageData({ width: 4097, height: 1, data: new Uint8ClampedArray(4097 * 4) }, { id: 'test', name: 'Test' })).toThrow('4096 × 4096');
  });
});

describe('brush tip sampling and rotation', () => {
  const tip: BrushTip = { id: 'sample', name: 'Sample', width: 2, height: 2, mask: new Float32Array([0, 1, 1, 0]) };

  it('bilinearly samples corners, center, and transparent outside edges', () => {
    expect(sampleTip(tip, 0, 0)).toBe(0);
    expect(sampleTip(tip, 1, 0)).toBe(1);
    expect(sampleTip(tip, 0.5, 0.5)).toBeCloseTo(0.5, 7);
    expect(sampleTip(tip, -0.01, 0.5)).toBe(0);
  });

  it('rotates UV coordinates around the center', () => {
    expect(rotateUV(1, 0.5, Math.PI / 2)[0]).toBeCloseTo(0.5, 7);
    expect(rotateUV(1, 0.5, Math.PI / 2)[1]).toBeCloseTo(1, 7);
  });

  it('derives a stable follow-direction angle', () => {
    expect(followDirectionAngle(0, 1)).toBeCloseTo(Math.PI / 2, 7);
    expect(followDirectionAngle(-1, 0)).toBeCloseTo(Math.PI, 7);
    expect(followDirectionAngle(0, 0)).toBe(0);
  });
});

describe('starter brush tips', () => {
  it('are deterministic across calls and contain useful coverage', () => {
    const first = getStarterBrushTips();
    const second = getStarterBrushTips();
    expect(first).toHaveLength(4);
    expect(second).toBe(first);
    expect(first.map((tip) => [tip.id, tip.mask[4096], tip.mask[8191]])).toEqual(second.map((tip) => [tip.id, tip.mask[4096], tip.mask[8191]]));
    expect(first.every((tip) => tip.mask.some((value) => value > 0))).toBe(true);
  });
});

describe('CPU stampDab fast paths (tip and selection-clipped dabs)', () => {
  const W = 160;
  const H = 120;
  const tipMask = new Float32Array(32 * 20);
  for (let i = 0; i < tipMask.length; i += 1) tipMask[i] = ((i * 7919) % 255) / 255;
  const customTip: BrushTip = { id: 'c', name: 'C', width: 32, height: 20, mask: tipMask };
  const base: BrushOptions = { size: 60, hardness: 70, opacity: 100, flow: 80, spacing: 25, kind: 'brush' };
  const geometry = { offset: { x: 10.5, y: 3 }, rotation: 0.4, size: { w: 120, h: 90 }, sourceSize: { w: W, h: H } };
  const selMask = new Float32Array(200 * 200);
  for (let y = 0; y < 200; y += 1) for (let x = 0; x < 200; x += 1) selMask[y * 200 + x] = x + y < 190 ? 1 : 0.4;
  const selection = createSelectionFromMask(200, 200, selMask);

  /** The pre-change per-pixel algorithm: hypot, sampleTip and sourceToDocumentPoint at every pixel. */
  function reference(opts: BrushOptions, sel: typeof selection | null, angleDeg: number, at: { x: number; y: number }): Float32Array {
    const out = new Float32Array(W * H);
    const radius = opts.size * 0.5;
    let rx = radius * W / geometry.size.w;
    let ry = radius * H / geometry.size.h;
    const tip = opts.tip;
    if (tip) {
      const m = Math.max(tip.width, tip.height);
      rx *= tip.width / m;
      ry *= tip.height / m;
    }
    const hardness = opts.hardness / 100;
    const exponent = 1 - hardness < 4e-7 ? 1e6 : 0.4 / (1 - hardness);
    const edge = 1 / Math.max(0.5, Math.min(rx, ry));
    const a = angleDeg * Math.PI / 180 - geometry.rotation;
    const c = Math.cos(-a);
    const s = Math.sin(-a);
    const ex = tip ? Math.abs(c) * rx + Math.abs(s) * ry : rx;
    const ey = tip ? Math.abs(s) * rx + Math.abs(c) * ry : ry;
    for (let y = Math.max(0, Math.floor(at.y - ey - 1)); y <= Math.min(H - 1, Math.ceil(at.y + ey + 1)); y += 1) {
      for (let x = Math.max(0, Math.floor(at.x - ex - 1)); x <= Math.min(W - 1, Math.ceil(at.x + ex + 1)); x += 1) {
        const dx = x + 0.5 - at.x;
        const dy = y + 0.5 - at.y;
        const distance = Math.hypot(dx / rx, dy / ry);
        let mask: number;
        if (tip) {
          mask = sampleTip(tip, 0.5 + (dx * c - dy * s) / (rx * 2), 0.5 + (dx * s + dy * c) / (ry * 2));
        } else {
          if (distance >= 1 + edge) continue;
          const f = Math.min(1, Math.max(0, distance ** exponent));
          mask = f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
        }
        if (mask <= 0) continue;
        let dab = mask;
        if (sel) {
          const p = sourceToDocumentPoint(geometry, { x: x + 0.5, y: y + 0.5 });
          dab *= selectionValueAt(sel, p.x, p.y);
        }
        if (dab <= 0) continue;
        const flow = opts.flow / 100;
        const cur = out[y * W + x]!;
        if (flow > cur) out[y * W + x] = Math.min(flow, cur + (flow - cur) * dab);
      }
    }
    return out;
  }

  const at = { x: 70.3, y: 55.7 };

  it('matches the per-pixel reference bit for bit for rotated custom tips, without sampleTip or per-pixel mapping', () => {
    const calls = vi.mocked(sampleTip);
    calls.mockClear();
    for (const angle of [0, 33, 90, 200]) {
      const opts = { ...base, tip: customTip, tipAngle: angle };
      const stroke = beginBrushStroke(W, H, geometry.offset, { ...at, pressure: 1 }, opts, null, geometry);
      const expected = reference(opts, null, angle, at);
      let maxDiff = 0;
      let nonZero = 0;
      for (let i = 0; i < expected.length; i += 1) {
        maxDiff = Math.max(maxDiff, Math.abs((stroke.coverage[i] ?? 0) - expected[i]!));
        if (expected[i]! > 0) nonZero += 1;
      }
      expect(nonZero).toBeGreaterThan(100);
      expect(maxDiff).toBe(0);
    }
    // Only the reference above calls sampleTip; the stamp loop samples the tip inline.
    const referenceCalls = calls.mock.calls.length;
    beginBrushStroke(W, H, geometry.offset, { ...at, pressure: 1 }, { ...base, tip: customTip }, null, geometry);
    expect(calls.mock.calls.length).toBe(referenceCalls);
  });

  it('matches the reference within one float ULP for selection-clipped round dabs on a rotated layer', () => {
    for (const hardness of [100, 70, 0]) {
      const opts = { ...base, hardness };
      const stroke = beginBrushStroke(W, H, geometry.offset, { ...at, pressure: 1 }, opts, selection, geometry);
      const expected = reference(opts, selection, 0, at);
      let maxDiff = 0;
      for (let i = 0; i < expected.length; i += 1) maxDiff = Math.max(maxDiff, Math.abs((stroke.coverage[i] ?? 0) - expected[i]!));
      expect(maxDiff).toBeLessThan(2e-6);
      expect(stroke.bounds).not.toBeNull();
    }
  });
});
