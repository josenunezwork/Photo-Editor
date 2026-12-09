import { describe, expect, it } from 'vitest';
import { assessSubjectMatteConfidenceV1 } from './subjectCutoutRefinement';
import { measureSubjectCutoutQuality } from './subjectCutoutQuality';

// Warm paper with a faint dither, a dark product body, and a paper-coloured panel inside the matte. The panel is
// either a woven shade (row-striped luminance, product) or smooth paper seen through a closed handle (a hole).
function warmPaperProduct(panel: 'woven' | 'smooth', lowContrastRim = false) {
  const width = 192, height = 192, rgba = new Uint8Array(width * height * 4), alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x, dither = (x + 2 * y) % 3 - 1;
    const inBody = x >= 48 && x < 144 && y >= 40 && y < 160, inPanel = x >= 64 && x < 128 && y >= 56 && y < 144;
    let rgb = [209 + dither, 177 + dither, 145 + dither];
    if (inPanel) rgb = panel === 'woven' ? rgb.map(v => v + (y % 2 ? 3 : -3)) : rgb;
    else if (inBody) rgb = lowContrastRim && x < 52 ? [196, 166, 136] : [92, 64, 40];
    rgba.set([...rgb, 255], i * 4);
    if (inBody) alpha[i] = 255;
  }
  return { width, height, rgba, alpha };
}

describe('texture-aware background-like interior', () => {
  it('does not count a woven paper-coloured shade as backdrop', () => {
    const { width, height, rgba, alpha } = warmPaperProduct('woven');
    expect(measureSubjectCutoutQuality(width, height, rgba, alpha).backgroundLikeInteriorFraction).toBe(0);
  });

  it('keeps counting smooth paper enclosed by the product', () => {
    const { width, height, rgba, alpha } = warmPaperProduct('smooth');
    expect(measureSubjectCutoutQuality(width, height, rgba, alpha).backgroundLikeInteriorFraction).toBeGreaterThan(.5);
  });

  it('grades the woven shade high and the enclosed paper low when one side of the rim is faint', () => {
    const grade = (panel: 'woven' | 'smooth') => {
      const { width, height, rgba, alpha } = warmPaperProduct(panel, true);
      return assessSubjectMatteConfidenceV1({ width, height, rgba, subjectAlpha: alpha, method: 'plain-background', hasFace: false });
    };
    expect(grade('smooth')).toBe('low');
    expect(grade('woven')).not.toBe('low');
  });
});
