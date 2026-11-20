import { describe, expect, it } from 'vitest';
import type { LocalMethodCapabilitySessionHandle, LocalMethodSource } from '@/lib/automation/generalImage/methodLocalRunner';
import { computeCapabilityMaskPreviewForPhoto, renderCapabilityMaskPreview } from './projectMethodCapabilityMaskPreview';

function solidSource(width: number, height: number, rgb: readonly [number, number, number]): LocalMethodSource {
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    rgba[i * 4] = rgb[0];
    rgba[i * 4 + 1] = rgb[1];
    rgba[i * 4 + 2] = rgb[2];
    rgba[i * 4 + 3] = 255;
  }
  return {
    identity: 'photo-1',
    revision: '1',
    decoder: 'test-png',
    orientation: 1,
    profile: 'srgb',
    width,
    height,
    rgba,
    originalByteDigest: '0'.repeat(64),
  };
}

describe('projectMethodCapabilityMaskPreview', () => {
  it('dims unmasked pixels to 85%, draws coral boundary + fill on mask pixels, and highlights product overlap in amber', () => {
    const w = 16;
    const h = 16;
    const source = solidSource(w, h, [200, 200, 200]);
    const mask = new Uint8Array(w * h);
    const product = new Uint8Array(w * h);
    // 6x6 mask block at (2..7, 2..7)
    for (let y = 2; y <= 7; y += 1) {
      for (let x = 2; x <= 7; x += 1) {
        mask[y * w + x] = 255;
      }
    }
    // 4x4 product overlap at (5..8, 5..8) -> overlaps mask on (5..7, 5..7)
    for (let y = 5; y <= 8; y += 1) {
      for (let x = 5; x <= 8; x += 1) {
        product[y * w + x] = 255;
      }
    }

    const res = renderCapabilityMaskPreview({
      source: { width: w, height: h, rgba: source.rgba },
      mask,
      productMask: { width: w, height: h, alpha: product },
      maxEdge: 320,
    });

    expect(res.maskedPixels).toBe(36);
    expect(res.overlapPixels).toBe(9);
    expect(res.hasProductOverlap).toBe(true);

    const px = (x: number, y: number) => {
      const p = (y * w + x) * 4;
      return [res.pixels.rgba[p], res.pixels.rgba[p + 1], res.pixels.rgba[p + 2], res.pixels.rgba[p + 3]];
    };

    // Unmasked pixel (0, 0) -> 85% of 200 = 170
    expect(px(0, 0)).toEqual([170, 170, 170, 255]);
    // Coral boundary pixel (2, 2) -> solid #ff7a50 (255, 122, 80)
    expect(px(2, 2)).toEqual([255, 122, 80, 255]);
    // Coral interior pixel (3, 3) -> 55% of 200 + 45% of (255, 122, 80) = (225, 165, 146)
    expect(px(3, 3)).toEqual([225, 165, 146, 255]);
    // Amber overlap boundary pixel (5, 5) -> solid #f59e0b (245, 158, 11)
    expect(px(5, 5)).toEqual([245, 158, 11, 255]);
    // Amber overlap interior pixel (6, 6) -> 45% of 200 + 55% of (245, 158, 11) = (225, 177, 96)
    expect(px(6, 6)).toEqual([225, 177, 96, 255]);
  });

  it('downscales large sources to <= 320 px and detects overlap with classical product foreground when requested', async () => {
    const w = 400;
    const h = 400;
    const source = solidSource(w, h, [255, 255, 255]);
    // Paint a dark centred product rectangle at (120..280, 120..280)
    for (let y = 120; y < 280; y += 1) {
      for (let x = 120; x < 280; x += 1) {
        const p = (y * w + x) * 4;
        source.rgba[p] = 40;
        source.rgba[p + 1] = 50;
        source.rgba[p + 2] = 60;
      }
    }
    const mask = new Uint8Array(w * h);
    // Mask covers top strip AND dips into product at (140..200, 100..160)
    for (let y = 100; y < 160; y += 1) {
      for (let x = 140; x < 200; x += 1) {
        mask[y * w + x] = 255;
      }
    }

    const session: LocalMethodCapabilitySessionHandle = {
      session: {
        reduceSet: async () => ({ summary: new Uint8Array(0), elapsedMs: 1, usedBytes: 0, fuelRemaining: 100 }),
        executePhoto: async () => ({
          result: { kind: 'exclusion-mask' as const, mask, nonZeroPixels: 3600, changedFraction: 3600 / (w * h) },
          elapsedMs: 1,
          usedBytes: mask.byteLength,
          fuelRemaining: 100,
        }),
        close: async () => {},
      },
    };

    const preview = await computeCapabilityMaskPreviewForPhoto({
      source,
      session,
      includeProductOverlap: true,
      maxEdge: 320,
    });

    expect(preview).not.toBeNull();
    expect(preview!.pixels.width).toBe(320);
    expect(preview!.pixels.height).toBe(320);
    expect(preview!.maskedPixels).toBeGreaterThan(0);
    expect(preview!.hasProductOverlap).toBe(true);
    expect(preview!.overlapPixels).toBeGreaterThan(0);
  });
});
