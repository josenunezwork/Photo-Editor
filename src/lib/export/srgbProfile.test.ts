import { describe, expect, it } from 'vitest';

import { srgbIccProfile } from './srgbProfile';

const latin1 = new TextDecoder('latin1');

interface ParsedIccTag {
  offset: number;
  signature: string;
  size: number;
}

function signatureAt(profile: Uint8Array, offset: number): string {
  return latin1.decode(profile.subarray(offset, offset + 4));
}

function parseTags(profile: Uint8Array): ParsedIccTag[] {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  const count = view.getUint32(128, false);
  const tags: ParsedIccTag[] = [];

  for (let index = 0; index < count; index += 1) {
    const entry = 132 + index * 12;
    tags.push({
      offset: view.getUint32(entry + 4, false),
      signature: signatureAt(profile, entry),
      size: view.getUint32(entry + 8, false),
    });
  }

  return tags;
}

function fixed16(profile: Uint8Array, offset: number): number {
  return new DataView(profile.buffer, profile.byteOffset, profile.byteLength).getInt32(offset, false) / 65_536;
}

function xyzOf(profile: Uint8Array, tags: ParsedIccTag[], signature: string): [number, number, number] {
  const tag = tags.find((candidate) => candidate.signature === signature);
  expect(tag).toBeDefined();
  expect(signatureAt(profile, tag?.offset ?? 0)).toBe('XYZ ');
  const base = (tag?.offset ?? 0) + 8;
  return [fixed16(profile, base), fixed16(profile, base + 4), fixed16(profile, base + 8)];
}

describe('srgbIccProfile', () => {
  it('returns the same cached, byte-reproducible bytes on every call', () => {
    const first = srgbIccProfile();
    const second = srgbIccProfile();

    expect(second).toBe(first);
    // Nothing in the profile is derived from the clock, the machine, or the
    // image, so an export made twice produces identical bytes.
    expect(first.byteLength % 4).toBe(0);
  });

  it('writes a conformant ICC v2.1 display-RGB header', () => {
    const profile = srgbIccProfile();
    const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);

    expect(view.getUint32(0, false)).toBe(profile.byteLength);
    expect(view.getUint32(8, false)).toBe(0x0210_0000);
    expect(signatureAt(profile, 12)).toBe('mntr');
    expect(signatureAt(profile, 16)).toBe('RGB ');
    expect(signatureAt(profile, 20)).toBe('XYZ ');
    expect(signatureAt(profile, 36)).toBe('acsp');

    // PCS illuminant: the canonical D50 encoding every ICC profile carries.
    expect(view.getInt32(68, false)).toBe(0x0000_f6d6);
    expect(view.getInt32(72, false)).toBe(0x0001_0000);
    expect(view.getInt32(76, false)).toBe(0x0000_d32d);
  });

  it('lays out the required matrix/TRC tags in ascending, non-overlapping order', () => {
    const profile = srgbIccProfile();
    const tags = parseTags(profile);

    expect(tags.map((tag) => tag.signature)).toEqual([
      'bTRC', 'bXYZ', 'chad', 'cprt', 'desc', 'gTRC', 'gXYZ', 'rTRC', 'rXYZ', 'wtpt',
    ]);

    for (const tag of tags) {
      expect(tag.offset % 4).toBe(0);
      expect(tag.offset).toBeGreaterThanOrEqual(132 + tags.length * 12);
      expect(tag.offset + tag.size).toBeLessThanOrEqual(profile.byteLength);
    }

    // The three tone curves are one shared element, as in every reference profile.
    const trc = tags.filter((tag) => tag.signature.endsWith('TRC'));
    expect(new Set(trc.map((tag) => tag.offset)).size).toBe(1);
    expect(signatureAt(profile, trc[0]?.offset ?? 0)).toBe('curv');
  });

  it('samples the exact sRGB transfer function rather than a 2.2 gamma', () => {
    const profile = srgbIccProfile();
    const tag = parseTags(profile).find((candidate) => candidate.signature === 'rTRC');
    expect(tag).toBeDefined();
    const base = tag?.offset ?? 0;
    const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
    const count = view.getUint32(base + 8, false);
    expect(count).toBe(1_024);
    expect(tag?.size).toBe(12 + count * 2);

    const sample = (index: number) => view.getUint16(base + 12 + index * 2, false) / 65_535;
    expect(sample(0)).toBe(0);
    expect(sample(count - 1)).toBe(1);

    // The linear toe below 0.04045 is where a pure 2.2 gamma is visibly wrong:
    // sRGB gives 0.03/12.92, a 2.2 gamma would give roughly 0.00056.
    const toe = Math.round(0.03 * (count - 1));
    expect(sample(toe)).toBeCloseTo((toe / (count - 1)) / 12.92, 4);
    // Mid grey follows the power segment.
    const mid = Math.round(0.5 * (count - 1));
    expect(sample(mid)).toBeCloseTo(((mid / (count - 1) + 0.055) / 1.055) ** 2.4, 4);

    for (let index = 1; index < count; index += 1) {
      expect(sample(index)).toBeGreaterThanOrEqual(sample(index - 1));
    }
  });

  it('describes sRGB primaries that sum to the D50 white point', () => {
    const profile = srgbIccProfile();
    const tags = parseTags(profile);
    const red = xyzOf(profile, tags, 'rXYZ');
    const green = xyzOf(profile, tags, 'gXYZ');
    const blue = xyzOf(profile, tags, 'bXYZ');
    const white = xyzOf(profile, tags, 'wtpt');

    expect(white[0]).toBeCloseTo(0.9642, 4);
    expect(white[1]).toBeCloseTo(1, 4);
    expect(white[2]).toBeCloseTo(0.8249, 4);

    for (let axis = 0; axis < 3; axis += 1) {
      expect(red[axis]! + green[axis]! + blue[axis]!).toBeCloseTo(white[axis]!, 3);
    }
    // Rec. 709 luminance weights survive the D50 adaptation closely enough to
    // catch a transposed or mis-scaled matrix.
    expect(red[1]).toBeCloseTo(0.2225, 3);
    expect(green[1]).toBeCloseTo(0.7169, 3);
    expect(blue[1]).toBeCloseTo(0.0606, 3);
  });

  it('names itself sRGB in a readable description tag', () => {
    const profile = srgbIccProfile();
    const tag = parseTags(profile).find((candidate) => candidate.signature === 'desc');
    expect(tag).toBeDefined();
    const base = tag?.offset ?? 0;
    const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);

    expect(signatureAt(profile, base)).toBe('desc');
    const asciiCount = view.getUint32(base + 8, false);
    expect(latin1.decode(profile.subarray(base + 12, base + 12 + asciiCount - 1))).toBe('sRGB IEC61966-2.1');
    expect(profile[base + 12 + asciiCount - 1]).toBe(0);
  });
});
