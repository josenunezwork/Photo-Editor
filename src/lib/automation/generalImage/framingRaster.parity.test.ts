import { describe, expect, it } from 'vitest';
import { HOMOGRAPHY_MIN_W, type Homography } from '@/lib/homography';
import { SRGB8_TO_LINEAR, encodeLinear, linearToSrgb } from '@/lib/marketplace/color';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { GeneralImageFrameTransform } from './framing';
import { renderGeneralImageFrame } from './framingRaster';
import type { CropExteriorSampler } from './selectiveCropBackdrop';

// Reference: the pre-optimisation renderers, kept verbatim (with the exact-pow encoder) as the parity oracle.
const referenceEncode = (linear: number): number => {
  if (!(linear > 0)) return 0;
  if (linear >= 1) return 255;
  return Math.min(255, Math.max(0, Math.round(linearToSrgb(linear) * 255)));
};

function rotationComponents(rotation: number) {
  const radians = rotation * Math.PI / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
}

function inverse(transform: GeneralImageFrameTransform, source: Size, output: Size) {
  const { cos, sin } = rotationComponents(transform.rotation);
  const sx = transform.source.width / source.width, sy = transform.source.height / source.height;
  const ox = transform.output.width / output.width, oy = transform.output.height / output.height;
  return {
    a: cos * ox / (sx * transform.scale), b: sin * oy / (sx * transform.scale),
    c: -sin * ox / (sy * transform.scale), d: cos * oy / (sy * transform.scale),
    x: transform.centerX / sx, y: transform.centerY / sy,
  };
}

function referenceAffine(
  source: RgbaImage, output: Size, transform: GeneralImageFrameTransform,
  matte: { size: Size; alpha: Uint8Array } | null, strip: { y: number; height: number },
  padding?: readonly [number, number, number], exterior?: CropExteriorSampler,
): Uint8Array {
  const result = new Uint8Array(output.width * strip.height * 4);
  const { a, b, c, d, x, y } = inverse(transform, source, output);
  const taps = Math.max(1, Math.min(4, Math.ceil(Math.max(Math.hypot(a, c), Math.hypot(b, d)) - 1e-9)));
  const matteScaleX = matte ? matte.size.width / source.width : 0;
  const matteScaleY = matte ? matte.size.height / source.height : 0;
  const outside = exterior ? new Float64Array(3) : null;
  const totals = new Float64Array(4);
  for (let row = strip.y; row < strip.y + strip.height; row++) {
    for (let col = 0; col < output.width; col++) {
      totals.fill(0);
      for (let ty = 0; ty < taps; ty++) {
        for (let tx = 0; tx < taps; tx++) {
          const dx = col + (tx + 0.5) / taps - output.width / 2;
          const dy = row + (ty + 0.5) / taps - output.height / 2;
          const u = x + a * dx + b * dy, v = y + c * dx + d * dy;
          if (u < 0 || v < 0 || u >= source.width || v >= source.height) {
            if (outside && exterior) {
              exterior(u, v, outside);
              totals[0]! += SRGB8_TO_LINEAR[outside[0]!]!;
              totals[1]! += SRGB8_TO_LINEAR[outside[1]!]!;
              totals[2]! += SRGB8_TO_LINEAR[outside[2]!]!;
              totals[3]! += 1;
            }
            continue;
          }
          const px = Math.max(0, Math.min(source.width - 1, u - 0.5));
          const py = Math.max(0, Math.min(source.height - 1, v - 0.5));
          const left = Math.floor(px), top = Math.floor(py);
          for (let j = 0; j < 2; j++) {
            const sy = Math.min(source.height - 1, top + j);
            const wy = j === 0 ? 1 - (py - top) : py - top;
            for (let i = 0; i < 2; i++) {
              const sx = Math.min(source.width - 1, left + i);
              const weight = wy * (i === 0 ? 1 - (px - left) : px - left);
              if (weight === 0) continue;
              const p = (sy * source.width + sx) * 4;
              const cover = matte ? matte.alpha[Math.floor((sy + 0.5) * matteScaleY) * matte.size.width + Math.floor((sx + 0.5) * matteScaleX)]! / 255 : 1;
              const alpha = weight * cover * source.data[p + 3]! / 255;
              totals[0]! += alpha * SRGB8_TO_LINEAR[source.data[p]!]!;
              totals[1]! += alpha * SRGB8_TO_LINEAR[source.data[p + 1]!]!;
              totals[2]! += alpha * SRGB8_TO_LINEAR[source.data[p + 2]!]!;
              totals[3]! += alpha;
            }
          }
        }
      }
      const dst = ((row - strip.y) * output.width + col) * 4;
      const alpha = totals[3]! / (taps * taps);
      for (let channel = 0; channel < 3; channel++) {
        const linear = totals[channel]! / (taps * taps);
        result[dst + channel] = referenceEncode(padding ? linear + SRGB8_TO_LINEAR[padding[channel]!]! * (1 - alpha) : matte ? linear + 1 - alpha : alpha > 0 ? linear / alpha : 0);
      }
      result[dst + 3] = matte || padding ? 255 : Math.round(alpha * 255);
    }
  }
  return result;
}
function referencePerspective(
  source: RgbaImage, output: Size, inverseMap: Homography, strip: { y: number; height: number },
): Uint8Array {
  const [a, b, c, d, e, f, g, h, i] = inverseMap;
  const { width, height } = source;
  const footprint = Math.max(width / output.width, height / output.height);
  const taps = Math.max(1, Math.min(4, Math.ceil(footprint - 1e-9)));
  const result = new Uint8Array(output.width * strip.height * 4);
  const totals = new Float64Array(4);
  for (let row = strip.y; row < strip.y + strip.height; row++) {
    for (let col = 0; col < output.width; col++) {
      totals.fill(0);
      for (let ty = 0; ty < taps; ty++) {
        const t = (row + (ty + 0.5) / taps) / output.height;
        for (let tx = 0; tx < taps; tx++) {
          const s = (col + (tx + 0.5) / taps) / output.width;
          const w = g * s + h * t + i;
          if (w <= HOMOGRAPHY_MIN_W) continue;
          const u = width * (a * s + b * t + c) / w, v = height * (d * s + e * t + f) / w;
          // Samples beyond a full-view source edge contribute transparent coverage.
          if (u < 0 || v < 0 || u >= width || v >= height) continue;
          const x = Math.max(0, Math.min(width - 1, u - 0.5)), y = Math.max(0, Math.min(height - 1, v - 0.5));
          const left = Math.floor(x), top = Math.floor(y);
          const fx = x - left, fy = y - top;
          for (let sy = 0; sy < 2; sy++) {
            const rowStart = Math.min(height - 1, top + sy) * width;
            const wy = sy ? fy : 1 - fy;
            for (let sx = 0; sx < 2; sx++) {
              const p = (rowStart + Math.min(width - 1, left + sx)) * 4;
              const alpha = wy * (sx ? fx : 1 - fx) * source.data[p + 3]! / 255;
              totals[0]! += alpha * SRGB8_TO_LINEAR[source.data[p]!]!;
              totals[1]! += alpha * SRGB8_TO_LINEAR[source.data[p + 1]!]!;
              totals[2]! += alpha * SRGB8_TO_LINEAR[source.data[p + 2]!]!;
              totals[3]! += alpha;
            }
          }
        }
      }
      const dst = ((row - strip.y) * output.width + col) * 4;
      const alpha = totals[3]!;
      for (let channel = 0; channel < 3; channel++) {
        result[dst + channel] = alpha > 0 ? referenceEncode(totals[channel]! / alpha) : 0;
      }
      result[dst + 3] = Math.round(alpha * 255 / (taps * taps));
    }
  }
  return result;
}



function makeSource(width: number, height: number, seed: number, translucent: boolean): RgbaImage {
  const data = new Uint8Array(width * height * 4);
  let state = seed >>> 0;
  const next = () => { state = (Math.imul(state, 1664525) + 1013904223) >>> 0; return state >>> 24; };
  for (let p = 0; p < width * height; p++) {
    data[p * 4] = next(); data[p * 4 + 1] = next(); data[p * 4 + 2] = next();
    data[p * 4 + 3] = translucent ? (next() % 5 === 0 ? next() : 255) : 255;
  }
  return { width, height, data };
}

function transform(source: Size, output: Size, scale: number, rotation: number, perspective?: Homography): GeneralImageFrameTransform {
  return { source, output, centerX: source.width / 2 + 1.3, centerY: source.height / 2 - 0.7, scale, rotation, ...(perspective ? { perspective } : {}) };
}

const PERSPECTIVE: Homography = [0.9, 0.05, 0.03, -0.04, 0.92, 0.04, 0.02, -0.03, 1] as unknown as Homography;

describe('framing raster parity with the reference renderers', () => {
  it('encodeLinear matches the exact encoder across the unit interval', () => {
    for (let i = 0; i <= 400_000; i++) {
      const v = i / 400_000;
      expect(encodeLinear(v)).toBe(referenceEncode(v));
    }
    for (let code = 0; code < 256; code++) expect(encodeLinear(SRGB8_TO_LINEAR[code]!)).toBe(code);
    expect(encodeLinear(-1)).toBe(0);
    expect(encodeLinear(NaN)).toBe(0);
    expect(encodeLinear(2)).toBe(255);
  });

  const cases: Array<[string, number, number, number, boolean]> = [
    ['rotate taps=1', 1, 1, 3.5, false],
    ['rotate translucent', 1, 1, -12, true],
    ['downscale taps=2', 0.5, 1, 7, true],
    ['upscale', 2.3, 1, 0, true],
    ['taps=3', 0.33, 1, 31, false],
  ];
  for (const [name, scale, , rotation, translucent] of cases) {
    it(`affine ${name} is byte-identical`, () => {
      const source = makeSource(53, 41, 7, translucent);
      const output = { width: 47, height: 39 };
      const t = transform(source, output, scale, rotation);
      const strip = { y: 3, height: 31 };
      expect(renderGeneralImageFrame(source, output, t, null, strip)).toEqual(referenceAffine(source, output, t, null, strip));
      const matte = { size: { width: 27, height: 21 }, alpha: Uint8Array.from({ length: 27 * 21 }, (_, i) => (i * 37) % 256) };
      expect(renderGeneralImageFrame(source, output, t, matte, strip)).toEqual(referenceAffine(source, output, t, matte, strip));
      const padding = [200, 17, 90] as const;
      expect(renderGeneralImageFrame(source, output, t, null, strip, padding)).toEqual(referenceAffine(source, output, t, null, strip, padding));
      const exterior: CropExteriorSampler = (x, y, rgb) => { rgb[0] = Math.abs(Math.floor(x)) % 256; rgb[1] = Math.abs(Math.floor(y)) % 256; rgb[2] = 99; };
      expect(renderGeneralImageFrame(source, output, t, null, undefined, padding, exterior)).toEqual(referenceAffine(source, output, t, null, { y: 0, height: output.height }, padding, exterior));
    });
  }

  for (const [name, w, h, ow, oh, translucent] of [['taps=1', 40, 30, 44, 36, true], ['taps=2', 90, 70, 40, 30, false]] as const) {
    it(`perspective ${name} is byte-identical`, () => {
      const source = makeSource(w, h, 11, translucent);
      const output = { width: ow, height: oh };
      const t = transform(source, output, 1, 0, PERSPECTIVE);
      expect(renderGeneralImageFrame(source, output, t, null)).toEqual(referencePerspective(source, output, PERSPECTIVE, { y: 0, height: oh }));
    });
  }
});
