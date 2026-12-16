import { describe, expect, it } from 'vitest';
import { resizeExportPixels } from '@/lib/export/resize';
import { checkMarketplaceImage } from './checker';
import type { LayoutTransform } from './layout';
import { MARKETPLACE_PROFILES } from './profiles';
import { resampleComposite, resampleFramingRgba, resampleSourceOpaque } from './resample';
import { render, scene } from './testFixtures';

function fullFrameTransform(sourceWidth: number, sourceHeight: number, targetWidth: number, targetHeight: number): LayoutTransform {
  const scale = Math.min(targetWidth / sourceWidth, targetHeight / sourceHeight);
  return {
    scale,
    translateX: 0,
    translateY: 0,
    canvas: { width: targetWidth, height: targetHeight },
    placedBox: { left: 0, top: 0, right: sourceWidth * scale, bottom: sourceHeight * scale },
    mode: 'centre',
  };
}

describe('clamped linear-light Lanczos-3 resample', () => {
  it.each([[32, 4], [4, 32]])('matches export Lanczos-3 on dark detail without ringing into white at %i x %i', (width, height) => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = width > height ? x : y;
      const gray = i >= 13 && i < 20 ? 30 : 255;
      data.set([gray, gray, gray, 255], (y * width + x) * 4);
    }
    const targetW = width / 4, targetH = height / 4;
    const transform = fullFrameTransform(width, height, targetW, targetH);
    const alpha = new Float32Array(width * height).fill(1);
    const comp = resampleComposite({ foreground: { width, height, data }, alpha, transform });
    const opaque = resampleSourceOpaque({ width, height, data }, transform);
    const exported = resizeExportPixels({ width, height, data }, targetW, targetH);

    const levels = Array.from({ length: 8 }, (_, i) => comp.rgba[i * 4]);
    expect(levels.slice(3, 5)).toEqual([137, 42]);
    expect([levels[0], levels[1], levels[6], levels[7]]).toEqual([255, 255, 255, 255]);
    expect(comp.rgba).toEqual(opaque);
    for (let i = 0; i < exported.data.length; i++) {
      expect(Math.abs(comp.rgba[i]! - exported.data[i]!)).toBeLessThanOrEqual(1);
    }
  });

  it('averages alternating fine texture in linear light without aliasing', () => {
    const data = new Uint8Array(64 * 8 * 4);
    for (let y = 0; y < 8; y++) for (let x = 0; x < 64; x++) {
      const v = (x % 2) * 255;
      data.set([v, v, v, 255], (y * 64 + x) * 4);
    }
    const transform = fullFrameTransform(64, 8, 8, 1);
    const result = resampleComposite({ foreground: { width: 64, height: 8, data }, alpha: new Float32Array(64 * 8).fill(1), transform });
    for (let x = 1; x < 7; x++) {
      expect(result.rgba[x * 4]).toBeGreaterThanOrEqual(187);
      expect(result.rgba[x * 4]).toBeLessThanOrEqual(189);
    }
  });

  it('prevents hidden RGB under alpha=0 from bleeding into cutout edges and avoids bright rim halos', () => {
    const w = 128, h = 128;
    const cleanFg = new Uint8Array(w * h * 4);
    const poisonedFg = new Uint8Array(w * h * 4);
    const alpha = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const dist = Math.hypot(x + 0.5 - 64, y + 0.5 - 64);
      const a = Math.max(0, Math.min(1, 40.5 - dist));
      alpha[i] = a;
      // Textured interior so any unscaled alpha overshoot would produce a bright rim halo.
      const tone = 80 + ((x + y) % 2) * 60;
      cleanFg.set([tone, tone - 20, tone - 30, 255], i * 4);
      if (a === 0) poisonedFg.set([255, 0, 255, 255], i * 4);
      else poisonedFg.set([tone, tone - 20, tone - 30, 255], i * 4);
    }
    const transform = fullFrameTransform(w, h, 32, 32);
    const clean = resampleComposite({ foreground: { width: w, height: h, data: cleanFg }, alpha, transform });
    const poisoned = resampleComposite({ foreground: { width: w, height: h, data: poisonedFg }, alpha, transform });
    expect(poisoned.rgba).toEqual(clean.rgba);
    expect(poisoned.alpha).toEqual(clean.alpha);

    for (let i = 0; i < clean.alpha.length; i++) {
      const p = i * 4;
      if (clean.alpha[i] === 0) {
        expect([clean.rgba[p], clean.rgba[p + 1], clean.rgba[p + 2], clean.rgba[p + 3]]).toEqual([255, 255, 255, 255]);
      } else if (clean.alpha[i] === 1) {
        // Interior pixel must stay within the source texture's [80, 140] red channel range (no overshoot halo).
        expect(clean.rgba[p]!).toBeGreaterThanOrEqual(80);
        expect(clean.rgba[p]!).toBeLessThanOrEqual(140);
      }
    }
  });

  it('keeps zero core drift and exact white background when shrinking a marketplace cutout', () => {
    const disk = scene(600, 600, [{ cx: 300, cy: 300, radius: 220 }], [185, 45, 50], [80, 80, 80]);
    const rendered = render(disk, MARKETPLACE_PROFILES['amazon-main'], { canvas: { width: 200, height: 200 } });
    const check = checkMarketplaceImage({
      output: rendered.output,
      alpha: rendered.alpha,
      resampledSource: rendered.resampledSource,
      profiles: [MARKETPLACE_PROFILES['amazon-main']],
    });
    expect(check.metrics.bgExact255Fraction).toBe(1);
    expect(check.metrics.drift.max).toBe(0);
    expect(check.metrics.drift.changedPixels).toBe(0);
  });

  it('leaves enlarging unchanged and preserves tent and framing saved-Look paths byte-for-byte', () => {
    const data = new Uint8Array(8 * 4 * 4).fill(255);
    for (let y = 0; y < 4; y++) for (let x = 2; x < 4; x++) {
      data.fill(0, (y * 8 + x) * 4, (y * 8 + x) * 4 + 3);
    }
    const shrink = fullFrameTransform(8, 4, 4, 2);
    expect([...resampleFramingRgba({ width: 8, height: 4, data }, shrink)].filter((_, i) => i % 4 === 0))
      .toEqual([255, 0, 255, 255, 255, 0, 255, 255]);

    const enlarge = fullFrameTransform(8, 4, 16, 8);
    expect(resampleSourceOpaque({ width: 8, height: 4, data }, enlarge, 'lanczos'))
      .toEqual(resampleSourceOpaque({ width: 8, height: 4, data }, enlarge, 'tent'));

    // Shrinking a narrow dark stroke differs between Lanczos-3 (sharper) and legacy tent.
    const bar = new Uint8Array(32 * 4 * 4);
    for (let y = 0; y < 4; y++) for (let x = 0; x < 32; x++) {
      const gray = x >= 13 && x < 20 ? 30 : 255;
      bar.set([gray, gray, gray, 255], (y * 32 + x) * 4);
    }
    const lanczosBar = resampleSourceOpaque({ width: 32, height: 4, data: bar }, fullFrameTransform(32, 4, 8, 1), 'lanczos');
    const tentBar = resampleSourceOpaque({ width: 32, height: 4, data: bar }, fullFrameTransform(32, 4, 8, 1), 'tent');
    expect(lanczosBar[4 * 4]!).toBeLessThan(tentBar[4 * 4]!);
  });
});
