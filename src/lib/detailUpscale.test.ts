import { describe, expect, it } from 'vitest';
import { linearToSrgbChannel, srgbToLinearChannel } from './color/color';
import { detailUpscaleRgba } from './detailUpscale';
import { resampleWeights } from './export/resampleWeights';
import { runDetailUpscaleInWorker } from '@/ui/canvas/pixelOps/detailUpscaleClient';

function makeDiagonalEdge(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const dist = (x - y * 1.15) - width * 0.1;
      const t = Math.max(0, Math.min(1, dist * 0.5 + 0.5));
      const p = (y * width + x) * 4;
      data[p] = Math.round(32 + 200 * t);
      data[p + 1] = Math.round(44 + 140 * t);
      data[p + 2] = Math.round(68 + 110 * t);
      data[p + 3] = 255;
    }
  }
  return data;
}

function downsampleBox(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const xw = resampleWeights(sw, dw);
  const yw = resampleWeights(sh, dh);
  const srcLin = new Float32Array(sw * sh * 4);
  for (let i = 0; i < src.length; i += 4) {
    srcLin[i] = srgbToLinearChannel(src[i]! / 255);
    srcLin[i + 1] = srgbToLinearChannel(src[i + 1]! / 255);
    srcLin[i + 2] = srgbToLinearChannel(src[i + 2]! / 255);
    srcLin[i + 3] = src[i + 3]! / 255;
  }
  const tmp = new Float32Array(sw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    const { start, values } = yw[y]!;
    for (let k = 0; k < values.length; k += 1) {
      const w = values[k]!;
      const sRow = (start + k) * sw * 4;
      const dRow = y * sw * 4;
      for (let i = 0; i < sw * 4; i += 1) tmp[dRow + i]! += srcLin[sRow + i]! * w;
    }
  }
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    const inRow = y * sw * 4;
    const outRow = y * dw * 4;
    for (let x = 0; x < dw; x += 1) {
      const { start, values } = xw[x]!;
      for (let c = 0; c < 4; c += 1) {
        let sum = 0;
        for (let k = 0; k < values.length; k += 1) sum += tmp[inRow + (start + k) * 4 + c]! * values[k]!;
        const clamped = Math.max(0, Math.min(1, sum));
        out[outRow + x * 4 + c] = Math.round((c < 3 ? linearToSrgbChannel(clamped) : clamped) * 255);
      }
    }
  }
  return out;
}

function bilinearUpscale(src: Uint8Array, sw: number, sh: number, dw: number, dh: number): Uint8Array {
  const out = new Uint8Array(dw * dh * 4);
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.max(0, Math.min(sh - 1, (y + 0.5) * (sh / dh) - 0.5));
    const y0 = Math.floor(sy), y1 = Math.min(sh - 1, y0 + 1), fy = sy - y0;
    for (let x = 0; x < dw; x += 1) {
      const sx = Math.max(0, Math.min(sw - 1, (x + 0.5) * (sw / dw) - 0.5));
      const x0 = Math.floor(sx), x1 = Math.min(sw - 1, x0 + 1), fx = sx - x0;
      const p = (y * dw + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const read = (ix: number, iy: number) => {
          const b = src[(iy * sw + ix) * 4 + c]! / 255;
          return c < 3 ? srgbToLinearChannel(b) : b;
        };
        const v = (read(x0, y0) * (1 - fx) + read(x1, y0) * fx) * (1 - fy)
          + (read(x0, y1) * (1 - fx) + read(x1, y1) * fx) * fy;
        out[p + c] = Math.round((c < 3 ? linearToSrgbChannel(v) : v) * 255);
      }
    }
  }
  return out;
}

function psnrRgb(a: Uint8Array, b: Uint8Array): number {
  let mse = 0;
  for (let i = 0; i < a.length; i += 4) {
    mse += (a[i]! - b[i]!) ** 2 + (a[i + 1]! - b[i + 1]!) ** 2 + (a[i + 2]! - b[i + 2]!) ** 2;
  }
  mse /= (a.length / 4) * 3;
  return mse === 0 ? 99 : 10 * Math.log10((255 * 255) / mse);
}

describe('detailUpscaleRgba', () => {
  it('matches untiled output across overlapping tiles with no visible seams', () => {
    const sw = 80;
    const sh = 64;
    const src = makeDiagonalEdge(sw, sh);
    const tiled = detailUpscaleRgba({ width: sw, height: sh, data: src }, 240, 192, { crispness: 0.5, tileCore: 64 });
    const untiled = detailUpscaleRgba({ width: sw, height: sh, data: src }, 240, 192, { crispness: 0.5, tileCore: 512 });
    expect(tiled).not.toBeNull();
    expect(untiled).not.toBeNull();
    let maxDiff = 0;
    for (let i = 0; i < tiled!.length; i += 1) {
      maxDiff = Math.max(maxDiff, Math.abs(tiled![i]! - untiled![i]!));
    }
    expect(maxDiff).toBeLessThanOrEqual(1);
  });

  it('beats plain bilinear on a diagonal edge with zero color shift and tight downscale fidelity', () => {
    const hr = makeDiagonalEdge(128, 128);
    const lr = downsampleBox(hr, 128, 128, 32, 32);
    const plain = bilinearUpscale(lr, 32, 32, 128, 128);
    const detail = detailUpscaleRgba({ width: 32, height: 32, data: lr }, 128, 128, { crispness: 0.5 })!;

    expect(psnrRgb(hr, detail)).toBeGreaterThan(psnrRgb(hr, plain) + 0.8);

    // Solid color stays exact (zero color shift).
    const solid = new Uint8Array(16 * 16 * 4);
    for (let i = 0; i < solid.length; i += 4) {
      solid[i] = 217; solid[i + 1] = 104; solid[i + 2] = 76; solid[i + 3] = 255;
    }
    const solidUp = detailUpscaleRgba({ width: 16, height: 16, data: solid }, 48, 48, { crispness: 0.7 })!;
    for (let i = 0; i < solidUp.length; i += 4) {
      expect(Math.abs(solidUp[i]! - 217)).toBeLessThanOrEqual(1);
      expect(Math.abs(solidUp[i + 1]! - 104)).toBeLessThanOrEqual(1);
      expect(Math.abs(solidUp[i + 2]! - 76)).toBeLessThanOrEqual(1);
      expect(solidUp[i + 3]).toBe(255);
    }

    // Shrinking back agrees tightly with the source.
    const back = downsampleBox(detail, 128, 128, 32, 32);
    let mad = 0;
    for (let i = 0; i < lr.length; i += 4) {
      mad += Math.abs(lr[i]! - back[i]!) + Math.abs(lr[i + 1]! - back[i + 1]!) + Math.abs(lr[i + 2]! - back[i + 2]!);
    }
    expect(mad / ((lr.length / 4) * 3)).toBeLessThan(1.5);
  });

  it('preserves straight alpha without dark fringes and stops promptly when cancelled', () => {
    const sw = 24, sh = 24;
    const src = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      for (let x = 0; x < sw; x += 1) {
        const inside = x >= 6 && x < 18 && y >= 6 && y < 18;
        const p = (y * sw + x) * 4;
        src[p] = 240; src[p + 1] = 200; src[p + 2] = 180; src[p + 3] = inside ? 255 : 0;
      }
    }
    const up = detailUpscaleRgba({ width: sw, height: sh, data: src }, 48, 48, { crispness: 0.5 })!;
    // Corner stays fully transparent; opaque interior keeps its exact bright color without dark fringe bleed.
    expect(up[3]).toBe(0);
    const center = (24 * 48 + 24) * 4;
    expect(up[center]).toBeGreaterThanOrEqual(238);
    expect(up[center + 3]).toBe(255);

    let tiles = 0;
    const cancelled = detailUpscaleRgba({ width: 64, height: 64, data: makeDiagonalEdge(64, 64) }, 256, 256, {
      tileCore: 64,
      onProgress: () => { tiles += 1; },
      shouldCancel: () => tiles >= 2,
    });
    expect(cancelled).toBeNull();
    expect(tiles).toBe(2);
  });

  it('bounds high-ratio tile overlap without seams and anti-aliases mixed-axis shrinks cleanly', () => {
    // High ratio (40x): tiled vs untiled stays seam-free and bounded in per-tile work.
    const small = makeDiagonalEdge(16, 16);
    const tiled40 = detailUpscaleRgba({ width: 16, height: 16, data: small }, 640, 640, { crispness: 0.5, tileCore: 128 })!;
    const untiled40 = detailUpscaleRgba({ width: 16, height: 16, data: small }, 640, 640, { crispness: 0.5, tileCore: 1024 })!;
    let maxDiff = 0;
    for (let i = 0; i < tiled40.length; i += 1) {
      maxDiff = Math.max(maxDiff, Math.abs(tiled40[i]! - untiled40[i]!));
    }
    expect(maxDiff).toBeLessThanOrEqual(1);

    // Mixed-axis resize (2x width, 0.35x height) on horizontal stripes must not alias into moire.
    const sw = 128, sh = 128;
    const stripes = new Uint8Array(sw * sh * 4);
    for (let y = 0; y < sh; y += 1) {
      const v = Math.round(128 + 100 * Math.sin(y * 1.9));
      for (let x = 0; x < sw; x += 1) {
        const p = (y * sw + x) * 4;
        stripes[p] = v; stripes[p + 1] = v; stripes[p + 2] = v; stripes[p + 3] = 255;
      }
    }
    const mixed = detailUpscaleRgba({ width: sw, height: sh, data: stripes }, 256, 45, { crispness: 0.5 })!;
    let lo = 255;
    let hi = 0;
    for (let y = 8; y < 37; y += 1) {
      const v = mixed[(y * 256 + 128) * 4]!;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
    expect(hi - lo).toBeLessThanOrEqual(6);
  });

  it('falls back to main thread only on worker startup refusal, never after a mid-compute worker crash', async () => {
    const pixels = makeDiagonalEdge(8, 8);
    const prevWorker = globalThis.Worker;
    (globalThis as { Worker?: unknown }).Worker = class {};
    try {
      // 1) Worker errors before announcing startup -> falls back to cooperative main-thread tiling.
      const startupFallback = await runDetailUpscaleInWorker({
        width: 8, height: 8, pixels, targetWidth: 16, targetHeight: 16, crispness: 0.5,
        signal: new AbortController().signal,
        createWorker: () => {
          const fake = {
            onmessage: null as ((ev: MessageEvent) => void) | null,
            onerror: null as (() => void) | null,
            onmessageerror: null as (() => void) | null,
            terminate: () => {},
            postMessage: () => { queueMicrotask(() => fake.onerror?.()); },
          };
          return fake as unknown as Worker;
        },
      });
      expect(startupFallback.byteLength).toBe(16 * 16 * 4);

      // 2) Worker announces startup then crashes mid-compute -> rejects rather than hanging the main thread.
      await expect(runDetailUpscaleInWorker({
        width: 8, height: 8, pixels, targetWidth: 16, targetHeight: 16, crispness: 0.5,
        signal: new AbortController().signal,
        createWorker: () => {
          const fake = {
            onmessage: null as ((ev: MessageEvent) => void) | null,
            onerror: null as (() => void) | null,
            onmessageerror: null as (() => void) | null,
            terminate: () => {},
            postMessage: () => {
              queueMicrotask(() => {
                fake.onmessage?.({ data: { kind: 'started', id: 1 } } as MessageEvent);
                fake.onerror?.();
              });
            },
          };
          return fake as unknown as Worker;
        },
      })).rejects.toThrow('Detail upscale worker error.');
    } finally {
      (globalThis as { Worker?: unknown }).Worker = prevWorker;
    }
  });
});
