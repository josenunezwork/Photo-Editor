import { describe, expect, it } from 'vitest';

import { createSrgbConverter, isSrgbEquivalent, parseIccProfile, resolveTiffProfile, srgbDecode, srgbEncode } from './tiffIcc';
import { buildTestIccProfile, curvGamma, curvTable, para, SRGB_PARA } from './tiffIcc.testing';

// Adobe RGB (1998) colorants adapted to D50, as its ICC profile stores them.
const ADOBE_D50 = [[0.6097559, 0.3111242, 0.0194811], [0.2052401, 0.6256560, 0.0608902], [0.1492240, 0.0632197, 0.7448387]];

function convert8(profile: ReturnType<typeof parseIccProfile> | null, rgb: readonly number[], max = 255, float = false): number[] {
  const out = new Uint8Array(4);
  createSrgbConverter(profile, max, float).convert(rgb[0]!, rgb[1]!, rgb[2]!, out, 0);
  return [...out.subarray(0, 3)];
}

describe('parseIccProfile', () => {
  it('reads an RGB matrix/TRC profile and composes the matrix to linear sRGB', () => {
    const profile = parseIccProfile(buildTestIccProfile({ curve: SRGB_PARA() }));
    expect(profile.kind).toBe('rgb');
    profile.toLinearSrgb.forEach((value, index) => expect(value).toBeCloseTo(index % 4 === 0 ? 1 : 0, 3));
  });

  it('reads curv gamma, curv table and para curves', () => {
    const gamma = parseIccProfile(buildTestIccProfile({ curve: curvGamma(2.2) })).curves[0]!;
    expect(gamma(0.5)).toBeCloseTo(Math.pow(0.5, 563 / 256), 6);
    const table = parseIccProfile(buildTestIccProfile({ curve: curvTable([0, 0.25, 1]) })).curves[0]!;
    expect(table(0.25)).toBeCloseTo(0.125, 4);
    expect(table(0.75)).toBeCloseTo(0.625, 4);
    const srgb = parseIccProfile(buildTestIccProfile({ curve: SRGB_PARA() })).curves[0]!;
    for (const v of [0, 0.02, 0.2, 0.5, 1]) expect(srgb(v)).toBeCloseTo(srgbDecode(v), 4);
    const identity = parseIccProfile(buildTestIccProfile({ curve: curvTable([]) })).curves[0]!;
    expect(identity(0.3)).toBe(0.3);
  });

  it.each([
    ['too short', new Uint8Array(100)],
    ['no acsp signature', (() => { const p = buildTestIccProfile({ curve: SRGB_PARA() }); p[36] = 0; return p; })()],
    ['Lab connection space', buildTestIccProfile({ curve: SRGB_PARA(), pcs: 'Lab ' })],
    ['CMYK data space', buildTestIccProfile({ curve: SRGB_PARA(), space: 'CMYK' })],
    ['tag table count beyond the profile', (() => { const p = buildTestIccProfile({ curve: SRGB_PARA() }); new DataView(p.buffer).setUint32(128, 200); return p; })()],
    ['a tag offset beyond the profile', (() => { const p = buildTestIccProfile({ curve: SRGB_PARA() }); new DataView(p.buffer).setUint32(136, 1 << 30); return p; })()],
    ['unknown curve type', buildTestIccProfile({ curve: Uint8Array.from([0x6d, 0x41, 0x42, 0x20, 0, 0, 0, 0, 0, 0, 0, 0]) })],
    ['zero gamma', buildTestIccProfile({ curve: curvGamma(0) })],
    ['para function 9', buildTestIccProfile({ curve: para(9, [1]) })],
  ])('refuses %s with IccProfileError', (_name, bytes) => {
    expect(() => parseIccProfile(bytes)).toThrow(expect.objectContaining({ name: 'IccProfileError' }) as Error);
  });
});

describe('resolveTiffProfile', () => {
  it('reports none for no profile, srgb for an sRGB-equivalent one, applied otherwise', () => {
    expect(resolveTiffProfile(null, 'rgb').status).toBe('none');
    expect(resolveTiffProfile(new Uint8Array(0), 'rgb').status).toBe('none');
    expect(resolveTiffProfile(buildTestIccProfile({ curve: SRGB_PARA() }), 'rgb')).toEqual({ status: 'srgb', profile: null });
    // A 1024-entry sRGB table (how v2 sRGB profiles ship) is equivalent too.
    const table = curvTable(Array.from({ length: 1024 }, (_, i) => srgbDecode(i / 1023)));
    expect(resolveTiffProfile(buildTestIccProfile({ curve: table }), 'rgb').status).toBe('srgb');
    expect(resolveTiffProfile(buildTestIccProfile({ curve: curvGamma(2.2), colorants: ADOBE_D50 }), 'rgb').status).toBe('applied');
    expect(resolveTiffProfile(buildTestIccProfile({ curve: curvGamma(1), space: 'GRAY' }), 'grey').status).toBe('applied');
  });

  it('never throws: a corrupt or mismatched profile is ignored with a warning', () => {
    const corrupt = buildTestIccProfile({ curve: SRGB_PARA() }).subarray(0, 140);
    expect(resolveTiffProfile(corrupt, 'rgb')).toMatchObject({ status: 'ignored', profile: null, warning: expect.stringMatching(/sRGB was assumed/) as string });
    expect(resolveTiffProfile(buildTestIccProfile({ curve: curvGamma(1), space: 'GRAY' }), 'rgb')).toMatchObject({ status: 'ignored' });
    expect(resolveTiffProfile(buildTestIccProfile({ curve: curvGamma(2.2), colorants: ADOBE_D50 }), 'other')).toMatchObject({ status: 'ignored' });
  });

  it('a gamma-2.2 sRGB-primaries profile is not sRGB-equivalent', () => {
    expect(isSrgbEquivalent(parseIccProfile(buildTestIccProfile({ curve: curvGamma(2.2) })))).toBe(false);
  });
});

describe('createSrgbConverter', () => {
  it('Adobe RGB primaries map to the sRGB values LittleCMS gives (relative colorimetric, clipped)', () => {
    const adobe = parseIccProfile(buildTestIccProfile({ curve: curvGamma(2.2), colorants: ADOBE_D50 }));
    expect(convert8(adobe, [255, 255, 255])).toEqual([255, 255, 255]);
    expect(convert8(adobe, [0, 0, 0])).toEqual([0, 0, 0]);
    expect(convert8(adobe, [255, 0, 0])).toEqual([255, 0, 0]);
    // Adobe green is outside sRGB: red clips to 0, green to 255.
    expect(convert8(adobe, [0, 255, 0])).toEqual([0, 255, 0]);
    const grey = convert8(adobe, [128, 128, 128]);
    expect(grey[0]).toBe(grey[1]);
    expect(Math.abs(grey[0]! - Math.round(srgbEncode(Math.pow(128 / 255, 563 / 256)) * 255))).toBeLessThanOrEqual(1);
  });

  it('16-bit samples use a per-level table at full depth', () => {
    const adobe = parseIccProfile(buildTestIccProfile({ curve: curvGamma(2.2), colorants: ADOBE_D50 }));
    expect(convert8(adobe, [65535, 65535, 65535], 65535)).toEqual([255, 255, 255]);
  });

  it('float samples with no profile are linear sRGB: clipped in linear light, then encoded; NaN is 0', () => {
    expect(convert8(null, [0.5, 0, 1], 1, true)).toEqual([188, 0, 255]);
    expect(convert8(null, [-0.5, 2, Number.NaN], 1, true)).toEqual([0, 255, 0]);
    expect(convert8(null, [0.2158, 0.2158, 0.2158], 1, true)).toEqual([128, 128, 128]);
  });

  it('a grey profile drives all three channels from the first', () => {
    const linearGrey = parseIccProfile(buildTestIccProfile({ curve: curvGamma(1), space: 'GRAY' }));
    expect(convert8(linearGrey, [128, 0, 0])).toEqual([188, 188, 188]);
  });
});
