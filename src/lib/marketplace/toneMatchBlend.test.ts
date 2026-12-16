import { beforeEach, describe, expect, it, vi } from 'vitest';

const calls = vi.hoisted(() => ({ encode: 0 }));
vi.mock('./color', async (orig) => {
  const mod = await orig<typeof import('./color')>();
  return { ...mod, encodeLinear: (v: number) => { calls.encode += 1; return mod.encodeLinear(v); } };
});

import { encodeLinear, SRGB8_TO_LINEAR } from './color';
import { blendToneRegion } from './toneMatch';

function reference(rgba: Uint8Array, mask: Uint8Array, get: (p: number, c: number, before: number) => number): Uint8Array {
  const out = rgba.slice();
  for (let i = 0; i < mask.length; i += 1) {
    const cov = mask[i]!;
    if (!cov) continue;
    for (let c = 0; c < 3; c += 1) {
      const p = i * 4 + c;
      const before = rgba[p]!;
      const after = get(p, c, before);
      out[p] = cov === 255 ? after : encodeLinear(SRGB8_TO_LINEAR[before]! + cov / 255 * (SRGB8_TO_LINEAR[after]! - SRGB8_TO_LINEAR[before]!));
    }
  }
  return out;
}

function synth(n: number) {
  const rgba = new Uint8Array(n * 4);
  const mask = new Uint8Array(n);
  const raster = new Uint8Array(n * 4);
  let s = 12345;
  const rnd = () => ((s = (s * 1664525 + 1013904223) >>> 0) >>> 8) & 255;
  for (let i = 0; i < rgba.length; i += 1) { rgba[i] = rnd(); raster[i] = rnd(); }
  for (let i = 0; i < n; i += 1) mask[i] = i % 5 === 0 ? 0 : i % 5 === 1 ? 255 : rnd();
  return { rgba, mask, raster };
}

describe('blendToneRegion fast paths', () => {
  beforeEach(() => { calls.encode = 0; });

  it('matches the encodeLinear reference within 1 LSB, exactly at coverage 0 and 255 (raster and LUT tuple)', () => {
    const { rgba, mask, raster } = synth(20000);
    const luts = [0, 1, 2].map((k) => Uint8Array.from({ length: 256 }, (_, v) => (v * (k + 2) + 7) & 255)) as [Uint8Array, Uint8Array, Uint8Array];
    for (const kind of ['raster', 'luts'] as const) {
      const got = rgba.slice();
      blendToneRegion(got, mask, kind === 'raster' ? raster : luts);
      const want = reference(rgba, mask, kind === 'raster' ? (p) => raster[p]! : (_p, c, b) => luts[c]![b]!);
      for (let i = 0; i < mask.length; i += 1) {
        for (let c = 0; c < 3; c += 1) {
          const d = Math.abs(got[i * 4 + c]! - want[i * 4 + c]!);
          if (mask[i] === 0 || mask[i] === 255) expect(d).toBe(0); else expect(d).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('does not call encodeLinear per feathered pixel (table is built once, <= 16,385 calls)', () => {
    const { rgba, mask, raster } = synth(40000);
    blendToneRegion(rgba, mask, raster);
    expect(calls.encode).toBeLessThanOrEqual(16385);
  });
});
