import { describe, expect, it } from 'vitest';
import { analyseLightBackground, expandLightBackgroundMask, lightBackgroundSubjectMask, readWholeFrameLook } from './lightBackground';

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
