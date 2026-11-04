import { describe, expect, it } from 'vitest';
import { GENERATIVE_DETAIL_RESTORATION_VERSION, restoreGenerativeDetail } from './generativeDetailRestoration';

const size = 256;
const at = (x: number, y: number) => (y * size + x) * 4;
const shade = (value: number) => [value, Math.round(value * 0.9 + 10), Math.round(value * 0.8 + 20)] as const;
const flat = shade(120);
/** Fine 8px product-like texture with a little chroma, opaque everywhere. */
function texture(): Uint8Array {
  const bytes = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { bytes.set(shade(((x >> 3) ^ (y >> 3)) & 1 ? 170 : 70), at(x, y)); bytes[at(x, y) + 3] = 255; }
  return bytes;
}
/** Binomial softening stands in for the codec and model re-render; alpha is untouched. */
function soften(bytes: Uint8Array): Uint8Array {
  const output = new Uint8Array(bytes), clamp = (value: number) => Math.max(0, Math.min(size - 1, value));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) for (let channel = 0; channel < 3; channel++) {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) sum += (dx ? 1 : 2) * (dy ? 1 : 2) * bytes[at(clamp(x + dx), clamp(y + dy)) + channel]!;
    output[at(x, y) + channel] = Math.round(sum / 16);
  }
  return output;
}
function fill(bytes: Uint8Array, from: number, to: number, color: (x: number, y: number) => readonly number[]): Uint8Array {
  for (let y = from; y < to; y++) for (let x = from; x < to; x++) bytes.set(color(x, y), at(x, y));
  return bytes;
}
const sameRgb = (a: Uint8Array, b: Uint8Array, offset: number) => a[offset] === b[offset] && a[offset + 1] === b[offset + 1] && a[offset + 2] === b[offset + 2];
function region(test: (x: number, y: number) => boolean): number[] {
  const offsets: number[] = [];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (test(x, y)) offsets.push(at(x, y));
  return offsets;
}
const far = region((x, y) => x < 48 || x >= 208 || y < 48 || y >= 208);
const exactShare = (a: Uint8Array, b: Uint8Array, offsets: readonly number[]) => offsets.filter(offset => sameRgb(a, b, offset)).length / offsets.length;
const meanError = (a: Uint8Array, b: Uint8Array, offsets: readonly number[]) => offsets.reduce((sum, offset) => sum + Math.abs(a[offset]! - b[offset]!) + Math.abs(a[offset + 1]! - b[offset + 1]!) + Math.abs(a[offset + 2]! - b[offset + 2]!), 0) / (offsets.length * 3);
const all = region(() => true);

describe('generative detail restoration', () => {
  it('returns exact source detail where the re-render only softened it, deterministically', () => {
    const source = texture(), candidate = soften(source);
    expect(meanError(candidate, source, all)).toBeGreaterThan(3);
    const first = restoreGenerativeDetail(source, candidate, null, size, size), second = restoreGenerativeDetail(source, candidate, null, size, size);
    expect(Buffer.from(first.pixels).equals(Buffer.from(second.pixels))).toBe(true);
    expect(exactShare(first.pixels, source, all)).toBeGreaterThan(0.95);
    expect(meanError(first.pixels, source, all)).toBeLessThan(1);
    expect(first.measurements.detailRestorationVersion).toBe(GENERATIVE_DETAIL_RESTORATION_VERSION);
    expect(first.measurements.detailSourceFraction).toBeGreaterThan(0.95);
    expect(candidate).toEqual(soften(source));
  });

  it('keeps an intentional local edit exactly and restores detail far from it', () => {
    const source = texture(), candidate = fill(soften(source), 96, 160, () => [200, 40, 40]);
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    for (const offset of region((x, y) => x >= 104 && x < 152 && y >= 104 && y < 152)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    expect(exactShare(result.pixels, source, far)).toBeGreaterThan(0.95);
    expect(result.measurements.detailCandidateFraction).toBeGreaterThan(0.03);
    expect(result.measurements.detailSourceFraction).toBeGreaterThan(0.5);
  });

  it('carries an intended global tone shift with source high-frequency detail', () => {
    const source = texture(), softened = soften(source), lifted = new Uint8Array(source), candidate = new Uint8Array(softened);
    for (let offset = 0; offset < source.length; offset += 4) for (let channel = 0; channel < 3; channel++) { lifted[offset + channel] = source[offset + channel]! + 25; candidate[offset + channel] = softened[offset + channel]! + 25; }
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    expect(meanError(result.pixels, lifted, all)).toBeLessThan(2);
    expect(meanError(result.pixels, lifted, all)).toBeLessThan(meanError(candidate, lifted, all) / 2);
    expect(result.measurements.detailSourceFraction).toBeGreaterThan(0.9);
  });

  it('treats requested removal of texture as a change rather than softening', () => {
    const source = texture(), candidate = fill(soften(source), 96, 160, () => flat);
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    for (const offset of region((x, y) => x >= 108 && x < 148 && y >= 108 && y < 148)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    expect(exactShare(result.pixels, source, far)).toBeGreaterThan(0.95);
  });

  it('keeps detail the model invented where the source had none', () => {
    const pattern = texture(), source = fill(texture(), 96, 160, () => flat);
    const candidate = fill(soften(source), 96, 160, (x, y) => Array.from(pattern.subarray(at(x, y), at(x, y) + 3)));
    const result = restoreGenerativeDetail(source, candidate, null, size, size);
    for (const offset of region((x, y) => x >= 108 && x < 148 && y >= 108 && y < 148)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    expect(exactShare(result.pixels, source, far)).toBeGreaterThan(0.95);
  });

  it('never touches pixels outside mask permission or source alpha and never changes alpha', () => {
    const source = texture();
    for (let y = 0; y < size; y += 3) for (let x = 0; x < size; x += 5) source[at(x, y) + 3] = 0;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) source[at(x, y) + 3] = source[at(x, y) + 3] ? 128 + (x & 127) : 0;
    const mask = new Uint8Array(source.length);
    for (let y = 0; y < size; y++) for (let x = 0; x < 160; x++) mask[at(x, y) + 3] = x < 150 ? 255 : 1;
    const softened = soften(source), candidate = new Uint8Array(source);
    const active = (offset: number) => source[offset + 3] !== 0 && mask[offset + 3] !== 0;
    for (let offset = 0; offset < source.length; offset += 4) if (active(offset)) for (let channel = 0; channel < 3; channel++) candidate[offset + channel] = Math.min(255, softened[offset + channel]! + 25);
    const result = restoreGenerativeDetail(source, candidate, mask, size, size);
    for (let offset = 0; offset < source.length; offset += 4) {
      expect(result.pixels[offset + 3]).toBe(source[offset + 3]);
      if (!active(offset)) expect(sameRgb(result.pixels, candidate, offset)).toBe(true);
    }
  });

  it('leaves tiny editable areas to the candidate and reports the bypass', () => {
    const source = texture(), candidate = soften(source), mask = new Uint8Array(source.length);
    for (let y = 0; y < 10; y++) for (let x = 0; x < 10; x++) mask[at(x, y) + 3] = 255;
    const result = restoreGenerativeDetail(source, candidate, mask, size, size);
    expect(Buffer.from(result.pixels).equals(Buffer.from(candidate))).toBe(true);
    expect(result.pixels).not.toBe(candidate);
    expect(result.measurements).toEqual({ detailRestorationVersion: GENERATIVE_DETAIL_RESTORATION_VERSION, detailSourceFraction: 0, detailCandidateFraction: 1 });
  });

  it('rejects mismatched buffers', () => {
    const source = texture();
    expect(() => restoreGenerativeDetail(source, source.subarray(4), null, size, size)).toThrow('dimensions');
    expect(() => restoreGenerativeDetail(source, source, new Uint8Array(4), size, size)).toThrow('dimensions');
    expect(() => restoreGenerativeDetail(source, source, null, size + 1, size)).toThrow('dimensions');
  });
});
