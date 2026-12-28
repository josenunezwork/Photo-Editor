import { afterEach, describe, expect, it } from 'vitest';
import { resampleBilinearUncached } from '@/lib/bilinearResample';
import { filters2WasmCallCount, resetFilters2WasmForTests, setFilters2WasmEnabled } from './filters2Wasm';
import { nonLocalMeans } from './nlm';
import { photoDenoise } from './photoDenoise';
import { decodeNoiseProfile, encodeNoiseProfile, isGrainyPhoto, measurePhotoNoise } from '@/lib/photoNoise';
import type { RgbaImage } from './rgbaImage';

const DEFAULTS = { patchRadius: 2, searchRadius: 5, strength: 1 } as const;

function random(seed: number): () => number {
  let state = seed >>> 0;
  return () => (state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296;
}

/** A shaded wall, with a panel of print-like strokes two pixels wide. */
function scene(width: number, height: number): RgbaImage {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const at = (y * width + x) * 4;
      const print = x > width / 2 && y > height / 3 && y < height * 0.6 && (x >> 1) % 4 === 0 && (y >> 4) % 2 === 0;
      const shade = 120 + (60 * x) / width + (20 * y) / height;
      data.set(print ? [40, 40, 60, 255] : [shade, shade * 0.95, shade * 0.85, 255], at);
    }
  }
  return { width, height, data };
}

function withNoise(image: RgbaImage, amount: number, seed: number): RgbaImage {
  const next = random(seed);
  const data = image.data.slice();
  for (let i = 0; i < data.length; i += 1) {
    if (i % 4 !== 3) data[i] = data[i]! + amount * Math.sqrt(-2 * Math.log(next() + 1e-9)) * Math.cos(2 * Math.PI * next());
  }
  return { ...image, data };
}

function error(a: RgbaImage, b: RgbaImage): number {
  let total = 0;
  for (let i = 0; i < a.data.length; i += 1) total += (a.data[i]! - b.data[i]!) ** 2;
  return Math.sqrt(total / (a.width * a.height * 3));
}

/** How much darker the print's strokes are than the wall between them, on average. Blur closes the gap; noise cancels. */
function printContrast({ width, height, data }: RgbaImage): number {
  let gap = 0, rows = 0;
  for (let y = Math.ceil(height / 3) + 2; y < height * 0.6 - 2; y += 1) {
    if ((y >> 4) % 2 !== 0) continue;
    for (let x = Math.ceil(width / 2 / 8) * 8 + 8; x < width - 8; x += 8) {
      gap += data[(y * width + x + 4) * 4 + 1]! - data[(y * width + x) * 4 + 1]!;
      rows += 1;
    }
  }
  return gap / rows;
}

afterEach(() => { resetFilters2WasmForTests(null); setFilters2WasmEnabled(true); });

describe('photoDenoise', () => {
  it('cleans a large photo without blurring its print, where cleaning a reduced copy does worse than nothing', () => {
    const clean = scene(1600, 1000);
    const noisy = withNoise(clean, 9, 5);
    const out = photoDenoise(noisy, DEFAULTS);

    expect(error(out, clean)).toBeLessThan(error(noisy, clean) * 0.4);
    expect(printContrast(out) / printContrast(clean)).toBeGreaterThan(0.9);

    const small = nonLocalMeans(resampleBilinearUncached(noisy, 1024, 640), { patchRadius: 2, searchRadius: 5, h: 32 });
    const enlarged = resampleBilinearUncached(small, 1600, 1000);
    expect(error(enlarged, clean)).toBeGreaterThan(error(noisy, clean));
    expect(printContrast(enlarged) / printContrast(clean)).toBeLessThan(0.8);
  }, 30_000);

  it('leaves no color dots where a camera spread its color noise over neighboring pixels', () => {
    const wall: RgbaImage = { width: 240, height: 180, data: new Uint8ClampedArray(240 * 180 * 4).fill(150) };
    for (let i = 3; i < wall.data.length; i += 4) wall.data[i] = 255;
    const noisy = withNoise(wall, 24, 3), { data } = noisy;
    // Each two by two pixels share one color, as in a JPEG with half-size color.
    for (let y = 0; y < 180; y += 2) for (let x = 0; x < 240; x += 2) {
      const at = [0, 1, 240, 241].map(step => (y * 240 + x + step) * 4), gray = at.map(i => (data[i]! + data[i + 1]! + data[i + 2]!) / 3);
      const color = [0, 1, 2].map(c => at.reduce((sum, i, k) => sum + data[i + c]! - gray[k]!, 0) / 4);
      at.forEach((i, k) => { for (let c = 0; c < 3; c += 1) data[i + c] = gray[k]! + color[c]!; });
    }
    const colorLeft = (image: RgbaImage) => { let sum = 0; for (let i = 0; i < image.data.length; i += 4) sum += (image.data[i]! - image.data[i + 2]!) ** 2; return Math.sqrt(sum / (240 * 180)); };
    expect(colorLeft(photoDenoise(noisy, DEFAULTS)) / colorLeft(noisy)).toBeLessThan(0.17);
  });

  it('leaves a photo without noise as it is', () => {
    const clean = scene(400, 300);
    expect(error(photoDenoise(clean, DEFAULTS), clean)).toBeLessThan(0.3);
  });

  it('does not take grain that runs one way for noise', () => {
    const next = random(3), image = scene(320, 320);
    const grain = Array.from({ length: 320 }, () => (next() - 0.5) * 30);
    for (let i = 0; i < image.data.length; i += 1) if (i % 4 !== 3) image.data[i] = 120 + grain[(i >> 2) % 320]!;
    expect(error(photoDenoise(image, DEFAULTS), image)).toBeLessThan(1);
  });

  it.each([[1, 1], [2, 5], [2, 6]])('gives the same picture in WebAssembly and JavaScript, to one rounding step (patch %i, search %i)', (patchRadius, searchRadius) => {
    const image = withNoise(scene(97, 71), 12, 8);
    for (let i = 3; i < image.data.length; i += 4 * 13) image.data[i] = i % 3 === 0 ? 0 : 128;
    for (const strength of [0.3, 1, 2]) {
      resetFilters2WasmForTests(null);
      const wasm = photoDenoise(image, { patchRadius, searchRadius, strength });
      expect(filters2WasmCallCount()).toBe(2);
      setFilters2WasmEnabled(false);
      const script = photoDenoise(image, { patchRadius, searchRadius, strength }).data;
      const steps = wasm.data.map((value, i) => Math.abs(value - script[i]!));
      expect(steps.reduce((a, b) => Math.max(a, b))).toBeLessThanOrEqual(1);
      expect(steps.filter(step => step > 0).length / steps.length).toBeLessThan(0.001);
      setFilters2WasmEnabled(true);
    }
  });

  it('gives a row the same bytes from a strip as from the whole photo, given the whole photo\'s noise', () => {
    const image = withNoise(scene(180, 150), 10, 2);
    const noise = encodeNoiseProfile(measurePhotoNoise(image));
    const whole = photoDenoise(image, { ...DEFAULTS, noise }).data;
    const strip = photoDenoise({ width: 180, height: 64, data: image.data.slice(40 * 720, 104 * 720) }, { ...DEFAULTS, noise }).data;
    expect(strip.slice(14 * 720, 50 * 720)).toEqual(whole.slice(54 * 720, 90 * 720));
  });

  it('keeps every alpha, and the bytes of fully transparent pixels, whose colour never reaches a visible one', () => {
    const image = withNoise(scene(120, 90), 8, 4);
    const hidden = (p: number) => p % 120 < 30;
    for (let p = 0; p < 120 * 90; p += 1) image.data[p * 4 + 3] = hidden(p) ? 0 : 90 + (p % 160);
    const recoloured = { ...image, data: image.data.slice() };
    for (let p = 0; p < 120 * 90; p += 1) if (hidden(p)) recoloured.data.set([255, 0, 255], p * 4);

    const out = photoDenoise(image, DEFAULTS).data, other = photoDenoise(recoloured, DEFAULTS).data;
    for (let p = 0; p < 120 * 90; p += 1) {
      const bytes = [...out.slice(p * 4, p * 4 + 4)];
      if (hidden(p)) expect(bytes).toEqual([...image.data.slice(p * 4, p * 4 + 4)]);
      else {
        expect(bytes[3]).toBe(image.data[p * 4 + 3]);
        expect([...other.slice(p * 4, p * 4 + 4)]).toEqual(bytes);
      }
    }
  });

  it('keeps more of the noise at a lower strength', () => {
    const noisy = withNoise(scene(200, 160), 9, 6);
    const moved = [0.1, 0.5, 1].map(strength => error(photoDenoise(noisy, { ...DEFAULTS, strength }), noisy));
    expect(moved[0]!).toBeLessThan(moved[1]! * 0.8);
    expect(moved[1]!).toBeLessThan(moved[2]!);
  });

  it('preserves an isolated bright opaque pixel surrounded by transparency in both WASM and JS', () => {
    const profile = new Float64Array(34);
    for (let k = 0; k < 8; k += 1) {
      profile[k] = 400;
      profile[17 + k] = 400;
    }
    for (let k = 8; k < 17; k += 1) {
      profile[k] = 0.5;
      profile[17 + k] = 0.5;
    }
    const noise = encodeNoiseProfile(profile);
    const data = new Uint8ClampedArray(16 * 16 * 4);
    const c = (8 * 16 + 8) * 4;
    data.set([255, 255, 255, 255], c);
    const img: RgbaImage = { width: 16, height: 16, data };

    resetFilters2WasmForTests(null);
    const wasm = photoDenoise(img, { ...DEFAULTS, noise });
    expect(filters2WasmCallCount()).toBe(2);
    setFilters2WasmEnabled(false);
    const js = photoDenoise(img, { ...DEFAULTS, noise });
    expect([...wasm.data.slice(c, c + 4)]).toEqual([255, 255, 255, 255]);
    expect([...js.data.slice(c, c + 4)]).toEqual([255, 255, 255, 255]);
  });

  it('matches WebAssembly and JavaScript within one step on heavy grain with Ask\'s wider window (patch 4, search 7)', () => {
    const image = withNoise(scene(120, 96), 16, 11);
    const noise = encodeNoiseProfile(measurePhotoNoise(image));
    resetFilters2WasmForTests(null);
    const wasm = photoDenoise(image, { patchRadius: 4, searchRadius: 7, strength: 1, noise });
    expect(filters2WasmCallCount()).toBe(2);
    setFilters2WasmEnabled(false);
    const js = photoDenoise(image, { patchRadius: 4, searchRadius: 7, strength: 1, noise }).data;
    const steps = wasm.data.map((value, i) => Math.abs(value - js[i]!));
    expect(steps.reduce((a, b) => Math.max(a, b))).toBeLessThanOrEqual(1);
    expect(steps.filter(step => step > 0).length / steps.length).toBeLessThan(0.01);
  });

  it('is horizontally flip-symmetric at the left and right edges on heavy grain (no SIMD-overrun matching)', () => {
    const w = 100, h = 100;
    const noisy = withNoise(scene(w, h), 18, 17);
    const flip = (img: RgbaImage): RgbaImage => {
      const data = new Uint8ClampedArray(img.data.length);
      for (let y = 0; y < img.height; y += 1) {
        for (let x = 0; x < img.width; x += 1) {
          const s = (y * img.width + x) * 4, d = (y * img.width + (img.width - 1 - x)) * 4;
          data[d] = img.data[s]!; data[d + 1] = img.data[s + 1]!; data[d + 2] = img.data[s + 2]!; data[d + 3] = img.data[s + 3]!;
        }
      }
      return { width: img.width, height: img.height, data };
    };
    const noise = encodeNoiseProfile(measurePhotoNoise(noisy));
    const direct = photoDenoise(noisy, { patchRadius: 4, searchRadius: 7, strength: 1, noise });
    const flippedBack = flip(photoDenoise(flip(noisy), { patchRadius: 4, searchRadius: 7, strength: 1, noise }));
    let edgeMaxDiff = 0;
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < 16; x += 1) {
        for (const col of [x, w - 1 - x]) {
          const i = (y * w + col) * 4;
          for (let c = 0; c < 3; c += 1) edgeMaxDiff = Math.max(edgeMaxDiff, Math.abs(direct.data[i + c]! - flippedBack.data[i + c]!));
        }
      }
    }
    expect(edgeMaxDiff).toBeLessThanOrEqual(2);
  });
});

describe('measurePhotoNoise', () => {
  it('reads the noise that was added, and survives the trip to a worker', () => {
    const profile = measurePhotoNoise(withNoise(scene(800, 600), 8, 9));
    // Y = R + 2G + B, so a spread of 8 per byte is a variance of 6 * 64.
    const middle = profile[9]!;
    expect(Math.sqrt(middle / 6)).toBeGreaterThan(6.5);
    expect(Math.sqrt(middle / 6)).toBeLessThan(9.5);
    expect([...decodeNoiseProfile(encodeNoiseProfile(profile))!].map(value => Math.round(value))).toEqual([...profile].map(value => Math.round(value)));
    expect(decodeNoiseProfile('1,2,nonsense')).toBeNull();
  });

  it('attenuates photo-wide blurred 2D weave instead of reading it as heavy luma grain', () => {
    const w = 192, h = 192, data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        // 7-px isotropic 2D weave (passes 1D anisotropy `even`, positive lag-1 and negative lag-3 residual correlation).
        const weave = Math.round(12 * Math.sin((2 * Math.PI * x) / 7) * Math.sin((2 * Math.PI * y) / 7));
        const v = Math.max(0, Math.min(255, 130 + weave));
        data.set([v, v, v, 255], (y * w + x) * 4);
      }
    }
    const weaveProfile = measurePhotoNoise({ width: w, height: h, data });
    expect(isGrainyPhoto(weaveProfile)).toBe(false);
    // Pure heavy noise of similar energy must still count as grainy.
    const heavyNoiseProfile = measurePhotoNoise(withNoise(scene(w, h), 16, 13));
    expect(isGrainyPhoto(heavyNoiseProfile)).toBe(true);
  });
});
