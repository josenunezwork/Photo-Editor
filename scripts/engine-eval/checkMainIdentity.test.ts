import { describe, expect, it } from 'vitest';
import { compareMainIdentity } from './checkMainIdentity';
import { rehearsalRasterDigest } from './rehearseStructuredRemoval';
import type { IdentityArm } from './mainIdentityArm';

const pixels = new Uint8Array([40, 45, 60, 255]);
const digest = (data: Uint8Array) => rehearsalRasterDigest({ width: 1, height: 1, data });
const removal = {
  inputRgbaSha256: digest(pixels), sceneDigest: 'scene', matteAlphaSha256: 'matte',
  routedRgbaSha256: digest(pixels), nativeKeepSha256: digest(pixels), removalMethod: 'op:remove-mark',
  workerRemovalMethod: 2, outcome: 'delivered',
};
const baseline: IdentityArm = { removals: { 'wide-17': removal }, catalogue: { 'role-program/1/photo.jpg': 'rgba' } };

describe('main identity comparison', () => {
  it('accepts identical arms and rejects the primary unmix result with one LSB changed', () => {
    const result = pixels.slice();
    result[0] ^= 1;
    const candidate: IdentityArm = {
      ...baseline,
      removals: { 'wide-17': { ...removal, routedRgbaSha256: digest(result) } },
    };
    expect(compareMainIdentity(baseline, baseline, new Set()).unexpected).toEqual([]);
    expect(compareMainIdentity(baseline, candidate, new Set()).unexpected).toEqual(['wide-17: routedRgbaSha256']);
    expect(compareMainIdentity(baseline, candidate, new Set(['wide-17']))).toEqual({
      unexpected: [], allowedDifferences: ['wide-17: routedRgbaSha256'],
    });
  });

  it.each(['sceneDigest', 'matteAlphaSha256', 'nativeKeepSha256', 'removalMethod', 'workerRemovalMethod'] as const)(
    'rejects drift in %s', field => {
      const candidate: IdentityArm = { ...baseline, removals: { 'wide-17': { ...removal, [field]: 'changed' } } };
      expect(compareMainIdentity(baseline, candidate, new Set()).unexpected).toEqual([`wide-17: ${field}`]);
    },
  );

  it('rejects missing cases and swapped inputs even if the case was allowed to change', () => {
    const allowed = new Set(['wide-17', 'role-program/1/photo.jpg']);
    expect(compareMainIdentity(baseline, { removals: {}, catalogue: {} }, allowed).unexpected).toHaveLength(2);
    expect(compareMainIdentity(baseline, {
      ...baseline, removals: { 'wide-17': { ...removal, inputRgbaSha256: 'different input' } },
    }, allowed).unexpected).toEqual(['wide-17: missing case or different input RGBA']);
    expect(() => compareMainIdentity(baseline, baseline, new Set(['wide-*']))).toThrow(/Unknown --allow-changed/);
  });

  it('compares per-trial catalogue digests', () => {
    const candidate = { ...baseline, catalogue: { 'role-program/1/photo.jpg': 'changed rgba' } };
    expect(compareMainIdentity(baseline, candidate, new Set()).unexpected).toEqual(['role-program/1/photo.jpg: catalogue digest']);
  });
});
