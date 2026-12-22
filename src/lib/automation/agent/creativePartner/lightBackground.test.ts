import { describe, expect, it } from 'vitest';
import { analyseLightBackground, lightBackgroundSubjectMask } from './lightBackground';
import { excludeFlatBackdropFromLettering, expandLightBackgroundMask, readWholeFrameLook } from './lightBackgroundProduct';

function photo(backdrop: readonly number[] = [250, 249, 248]) {
  const width = 80, height = 60, data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(x > 22 && x < 58 && y > 12 && y < 48 ? [70, 120, 50, 255] : [...backdrop, 255], (y * width + x) * 4);
  }
  return { width, height, data };
}

describe('plain light background', () => {
  it.each([[255, 255, 255], [248, 247, 246], [218, 220, 219]])('detects white and light neutral studio borders %s', (...rgb) => {
    expect(analyseLightBackground(photo(rgb))).not.toBeNull();
  });
  it('rejects dark, coloured, translucent and varied bright borders', () => {
    expect(analyseLightBackground(photo([120, 120, 120]))).toBeNull();
    expect(analyseLightBackground(photo([235, 220, 180]))).toBeNull();
    const varied = photo();
    for (let i = 0; i < varied.data.length; i += 4) { const v = 205 + (i / 4 % 50); varied.data.set([v, v, v, 255], i); }
    expect(analyseLightBackground(varied)).toBeNull();
    const translucent = photo(); translucent.data.fill(128);
    expect(analyseLightBackground(translucent)).toBeNull();
  });
  it('preserves the exact border, grades the subject and retains enclosed white details', () => {
    const sample = photo(); sample.data.set([250, 249, 248, 255], (30 * 80 + 40) * 4);
    const mask = lightBackgroundSubjectMask(sample, analyseLightBackground(sample)!);
    expect(mask.alpha[0]).toBe(0);
    expect(mask.alpha[30 * 80 + 30]).toBe(255);
    expect(mask.alpha[30 * 80 + 40]).toBe(255);
    const full = expandLightBackgroundMask(mask, 4000, 3000);
    expect(full[0]).toBe(0); expect(full[1500 * 4000 + 2000]).toBe(255);
  });
  it('reuses an available cutout to retain white subject parts without starting inference', () => {
    const sample = photo(), cached = new Uint8Array(80 * 60); cached[10 * 80 + 40] = 255;
    const mask = lightBackgroundSubjectMask(sample, analyseLightBackground(sample)!, { width: 80, height: 60, alpha: cached });
    expect(mask.alpha[10 * 80 + 40]).toBe(255); expect(mask.alpha[0]).toBe(0);
  });
  it('reads the explicit whole-frame override in initial requests and follow-ups', () => {
    expect(readWholeFrameLook('Cinematic, including the background')).toEqual({ text: 'Cinematic', includingBackground: true });
    expect(readWholeFrameLook('including the background')).toEqual({ text: '', includingBackground: true });
    expect(readWholeFrameLook('Warm')).toEqual({ text: 'Warm', includingBackground: false });
  });
});

it('protects a smooth light studio sweep with a 28-level lighting gradient', () => {
  const sample = photo();
  for (let y = 0; y < sample.height; y++) for (let x = 0; x < sample.width; x++) {
    if (x > 22 && x < 58 && y > 12 && y < 48) continue;
    const v = Math.round(251 - 28 * y / (sample.height - 1)); sample.data.set([v, v, v, 255], (y * sample.width + x) * 4);
  }
  const reference = analyseLightBackground(sample);
  expect(reference).not.toBeNull();
  const mask = lightBackgroundSubjectMask(sample, reference!);
  expect(mask.alpha[0]).toBe(0);
  expect(mask.alpha.at(-1)).toBe(0);
  expect(mask.alpha[30 * 80 + 40]).toBe(255);
});

function squareSample(size: number, white = 255) {
  const data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) data.set([white, white, white, 255], i);
  return { width: size, height: size, data };
}

function paint(sample: ReturnType<typeof squareSample>, box: readonly [number, number, number, number], rgb: readonly number[]) {
  const left = Math.round(box[0] * sample.width), top = Math.round(box[1] * sample.height);
  const right = Math.round(box[2] * sample.width), bottom = Math.round(box[3] * sample.height);
  const color = [...rgb, 255];
  for (let y = top; y < bottom; y++) for (let x = left; x < right; x++) {
    sample.data.set(color, (y * sample.width + x) * 4);
  }
}

describe('flat backdrop beyond product edges', () => {
  it.each([128, 256, 1000])('finds the same white reference at %i px with legs and lettering in the border', size => {
    const sample = squareSample(size);
    paint(sample, [0.29, 0.025, 0.73, 0.84], [12, 97, 135]);
    for (const x of [0.30, 0.43, 0.56, 0.69]) paint(sample, [x, 0.84, x + 0.022, 1], [10, 60, 90]);
    for (const y of [0.95, 0.968, 0.986]) for (let column = 0; column < 24; column++) {
      const x = 0.745 + column * 0.01;
      paint(sample, [x, y, x + 0.004, y + 0.009], [25, 25, 25]);
    }
    paint(sample, [0.48, 0.47, 0.52, 0.53], [255, 255, 255]);
    const reference = analyseLightBackground(sample);
    expect(reference?.rgb).toEqual([255, 255, 255]);
    const { alpha } = lightBackgroundSubjectMask(sample, reference!);
    const center = Math.round(size / 2) * size + Math.round(size / 2);
    expect(alpha[center]).toBe(255);
    expect(alpha[(size - 1) * size + Math.round(size * 0.31)]).toBe(255);
    expect(alpha[(size - 1) * size + Math.round(size * 0.35)]).toBe(0);
    expect(alpha[0]).toBe(0);
    if (size === 256) {
      const lettering = new Uint8Array(size * size);
      lettering[0] = 255;
      lettering[center] = 255;
      const refined = excludeFlatBackdropFromLettering(sample, lettering);
      expect(refined[0]).toBe(0);
      expect(refined[center]).toBe(255);
    }
  });

  it('still accepts a subject that divides the backdrop and preserves the exact reference', () => {
    const sample = squareSample(256);
    paint(sample, [0.375, 0, 0.625, 1], [12, 97, 135]);
    expect(analyseLightBackground(sample)).toEqual({ rgb: [255, 255, 255], borderFraction: 417 / 481 });
  });

  it('rejects seams that repeat across an otherwise flat pale surface', () => {
    const sample = squareSample(256, 246);
    for (let row = 1; row < 16; row++) {
      const edge = row / 16;
      paint(sample, [0, edge, 1, edge + 1 / 256], [100, 100, 100]);
    }
    expect(analyseLightBackground(sample)).toBeNull();
  });

  it('rejects texture between pixels that all match the backdrop tone', () => {
    const sample = squareSample(256, 248);
    for (let y = 0; y < sample.height; y++) for (let x = y % 2; x < sample.width; x += 2) {
      sample.data.set([236, 236, 236, 255], (y * sample.width + x) * 4);
    }
    expect(analyseLightBackground(sample)).toBeNull();
  });
});

it('intersects the light-background mask with the exact live selection when expanded', () => {
  const mask = { width: 2, height: 2, alpha: new Uint8Array([255, 255, 255, 0]) };
  const selection = { width: 2, height: 2, data: new Float32Array([0, 0.5, 1, 1]) };
  expect(expandLightBackgroundMask(mask, 2, 2, selection)).toEqual(new Uint8Array([0, 128, 255, 0]));
});
