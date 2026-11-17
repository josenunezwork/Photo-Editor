import { describe, expect, it } from 'vitest';
import { assessSubjectMatteConfidenceV1 } from './subjectCutoutRefinement';
import { measureSubjectCutoutQuality } from './subjectCutoutQuality';

function fixture(jaggedPhoto = false) {
  const width = 160, height = 160, rgba = new Uint8Array(width * height * 4).fill(255), subjectAlpha = new Uint8Array(width * height);
  for (let y = 20; y < 140; y++) for (let x = 40 + (jaggedPhoto && y % 12 < 6 ? 8 : 0); x < 120; x++) {
    subjectAlpha[y * width + x] = 255;
    rgba.set([80, 55, 35, 255], (y * width + x) * 4);
  }
  return { width, height, rgba, subjectAlpha, method: 'plain-background' as const, hasFace: false };
}

describe('source-supported cutout quality', () => {
  it('grades jagged cuts through smooth source material without penalizing real serrated edges', () => {
    const clean = fixture(), serrated = fixture(true);
    expect(assessSubjectMatteConfidenceV1(clean)).toBe('high');
    expect(assessSubjectMatteConfidenceV1(serrated)).toBe('high');
    for (let y = 20; y < 140; y++) if (y % 12 < 6) clean.subjectAlpha.fill(0, y * 160 + 40, y * 160 + 48);
    expect(assessSubjectMatteConfidenceV1(clean)).toBe('low');
  });
  it('finds missing subject-coloured shoulders open to the exterior and leaves the matte byte-identical', () => {
    const f = fixture();
    for (let y = 20; y < 70; y++) f.subjectAlpha.fill(0, y * 160 + 40, y * 160 + 60);
    const original = f.subjectAlpha.slice(), pixels = f.rgba.slice();
    expect(measureSubjectCutoutQuality(f.width, f.height, f.rgba, f.subjectAlpha).missingSubjectFraction).toBeGreaterThan(.08);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
    expect(f.subjectAlpha).toEqual(original);
    expect(f.rgba).toEqual(pixels);
  });
  it('measures a thin refractive rim at the contour instead of only the equal colours on either side', () => {
    const f = fixture();
    for (let i = 0; i < f.subjectAlpha.length; i++) f.rgba.set([230, 232, 234, 255], i * 4);
    for (let y = 20; y < 140; y++) for (let x = 40; x < 120; x++) {
      if (x === 40 || x === 119 || y === 20 || y === 139) f.rgba.set([80, 90, 100, 255], (y * 160 + x) * 4);
    }
    const before = f.subjectAlpha.slice();
    expect(measureSubjectCutoutQuality(f.width, f.height, f.rgba, f.subjectAlpha).unsupportedEdgeFraction).toBeLessThan(.01);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
    expect(f.subjectAlpha).toEqual(before);
    for (let i = 0; i < f.subjectAlpha.length; i++) f.rgba.set([230, 232, 234, 255], i * 4);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('requires a check for background-like glass interiors with weak rims', () => {
    const f = fixture();
    for (let i = 0; i < f.subjectAlpha.length; i++) if (f.subjectAlpha[i]) f.rgba.set([244, 246, 248, 255], i * 4);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('low');
  });
  it('does not confuse an opaque white label inside a strongly supported outline with glass', () => {
    const f = fixture();
    for (let y = 60; y < 100; y++) for (let x = 55; x < 105; x++) f.rgba.set([255, 255, 255, 255], (y * 160 + x) * 4);
    expect(assessSubjectMatteConfidenceV1(f)).toBe('high');
  });
});
