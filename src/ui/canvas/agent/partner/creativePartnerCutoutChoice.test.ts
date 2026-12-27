import { describe, expect, it } from 'vitest';
import {
  chooseSubjectObjectCutout,
  cleanObjectFinderMask,
  hasSimilarSeparateProducts,
  objectCutoutDecisiveness,
  resolveSubjectObjectCutout,
} from '@/ui/canvas/cutout-finder/subjectObjectCutoutChoice';
import { objectModelDecisiveness } from '@/lib/segmentation/localObjectSubject';
import { asksForSingleProductCutout } from '@/ui/automation/agentRun/creative/partner/askCutoutFinderQuestion';

function rectMask(w: number, h: number, x0: number, y0: number, x1: number, y1: number, value = 255): Uint8Array {
  const out = new Uint8Array(w * h);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) out[y * w + x] = value;
  return out;
}

describe('chooseSubjectObjectCutout', () => {
  it('keeps portrait hair outlines unless the quick portrait was ambiguous', () => {
    const quickAlpha = rectMask(100, 100, 20, 20, 80, 80);
    const finderAlpha = rectMask(100, 100, 10, 10, 90, 90);
    expect(chooseSubjectObjectCutout(
      { alpha: quickAlpha, method: 'portrait', hasFace: true, ambiguousPortrait: false },
      { alpha: finderAlpha, decisiveness: 0.98 },
    )).toBe('quick');
    expect(chooseSubjectObjectCutout(
      { alpha: quickAlpha, method: 'portrait', hasFace: true, ambiguousPortrait: true },
      { alpha: finderAlpha, decisiveness: 0.76 },
    )).toBe('finder');
  });

  it('rescues refusals and contrast-only quick results when the finder is decisive', () => {
    const finderAlpha = rectMask(100, 100, 30, 30, 70, 70);
    expect(chooseSubjectObjectCutout(null, { alpha: finderAlpha, decisiveness: 0.54 })).toBe('finder');
    expect(chooseSubjectObjectCutout(null, { alpha: finderAlpha, decisiveness: 0.30 })).toBe('none');
    expect(chooseSubjectObjectCutout(
      { alpha: rectMask(100, 100, 30, 30, 70, 70), method: 'contrast', hasFace: false, ambiguousPortrait: false },
      { alpha: finderAlpha, decisiveness: 0.92 },
    )).toBe('finder');
  });

  it('keeps quick when both agree and picks finder when they clearly disagree or quick holds extra backdrop', () => {
    const finderAlpha = rectMask(100, 100, 25, 25, 75, 75); // 50x50 = 2500 px
    const agreeingQuick = rectMask(100, 100, 25, 25, 76, 75); // 2% extra -> agrees
    expect(chooseSubjectObjectCutout(
      { alpha: agreeingQuick, method: 'plain-background', hasFace: false, ambiguousPortrait: false },
      { alpha: finderAlpha, decisiveness: 0.98 },
    )).toBe('quick');

    const extraShadowQuick = rectMask(100, 100, 25, 25, 81, 75); // ~10.7% extra shadow -> finder
    expect(chooseSubjectObjectCutout(
      { alpha: extraShadowQuick, method: 'plain-background', hasFace: false, ambiguousPortrait: false },
      { alpha: finderAlpha, decisiveness: 0.98 },
    )).toBe('finder');

    const wrongQuick = rectMask(100, 100, 5, 5, 55, 55); // low IoU -> finder when sure, quick when unsure
    expect(chooseSubjectObjectCutout(
      { alpha: wrongQuick, method: 'plain-background', hasFace: false, ambiguousPortrait: false },
      { alpha: finderAlpha, decisiveness: 0.85 },
    )).toBe('finder');
    expect(chooseSubjectObjectCutout(
      { alpha: wrongQuick, method: 'plain-background', hasFace: false, ambiguousPortrait: false },
      { alpha: finderAlpha, decisiveness: 0.60 },
    )).toBe('quick');
  });
});

describe('cleanObjectFinderMask and product-cutout helpers', () => {
  it('clears distant faint gray leftovers and far tiny specks while keeping open gaps open', () => {
    const w = 128, h = 128;
    const rgba = new Uint8Array(w * h * 4).fill(220);
    const alpha = rectMask(w, h, 32, 32, 96, 96, 255);
    // Open handle gap inside the object
    for (let y = 50; y < 74; y += 1) for (let x = 50; x < 74; x += 1) alpha[y * w + x] = 0;
    // Distant faint gray smudge
    for (let y = 4; y < 14; y += 1) for (let x = 4; x < 14; x += 1) alpha[y * w + x] = 45;
    // Far tiny solid speck
    alpha[8 * w + 115] = 200;

    const cleaned = cleanObjectFinderMask(alpha, w, h, rgba);
    expect(cleaned[8 * w + 8]).toBe(0);
    expect(cleaned[8 * w + 115]).toBe(0);
    expect(cleaned[60 * w + 60]).toBe(0);
    expect(cleaned[40 * w + 40]).toBe(255);
  });

  it('solidifies soft interior dips deep inside foreground while preserving open holes and edge softness', () => {
    const w = 128, h = 128;
    const rgba = new Uint8Array(w * h * 4).fill(220);
    const alpha = rectMask(w, h, 20, 20, 108, 108, 255);
    // Soft interior dip (e.g. bright highlight on woven basket) deep inside foreground
    alpha[64 * w + 64] = 175;
    // Open handle hole must stay 0
    for (let y = 34; y < 50; y += 1) for (let x = 34; x < 50; x += 1) alpha[y * w + x] = 0;
    // Soft pixel right on the outer edge (distance 1 from background) stays soft
    alpha[20 * w + 64] = 175;

    const cleaned = cleanObjectFinderMask(alpha, w, h, rgba);
    expect(cleaned[64 * w + 64]).toBe(255);
    expect(cleaned[42 * w + 42]).toBe(0);
    expect(cleaned[20 * w + 64]).toBe(175);
  });

  it('opens a textured backdrop inside a dark ring when color and texture match the exterior', () => {
    const w = 160, h = 160;
    const rgba = new Uint8Array(w * h * 4);
    const alpha = new Uint8Array(w * h);
    for (let y = 0; y < h; y += 1) {
      for (let x = 0; x < w; x += 1) {
        const i = y * w + x;
        const fold = Math.round(12 * Math.sin(x * 0.35 + y * 0.25));
        const r = 40 + fold, g = 70 + fold, b = 80 + fold;
        const dist = Math.hypot(x - 80, y - 80);
        // Dark ring at radius 30..44 enclosing the same teal cloth at radius < 30
        if (dist <= 44) alpha[i] = 255;
        if (dist >= 30 && dist <= 44) {
          rgba[i * 4] = 12; rgba[i * 4 + 1] = 14; rgba[i * 4 + 2] = 16; rgba[i * 4 + 3] = 255;
        } else {
          rgba[i * 4] = r; rgba[i * 4 + 1] = g; rgba[i * 4 + 2] = b; rgba[i * 4 + 3] = 255;
        }
      }
    }
    const cleaned = cleanObjectFinderMask(alpha, w, h, rgba);
    expect(cleaned[80 * w + 80]).toBe(0);
    expect(cleaned[80 * w + 117]).toBe(255);
  });

  it('distinguishes separate similar products and single-product cut-out wording', () => {
    const two = rectMask(100, 100, 10, 20, 40, 80);
    for (let y = 25; y < 75; y += 1) for (let x = 60; x < 85; x += 1) two[y * 100 + x] = 255;
    expect(hasSimilarSeparateProducts(two, 100, 100)).toBe(true);
    expect(hasSimilarSeparateProducts(rectMask(100, 100, 20, 20, 80, 80), 100, 100)).toBe(false);

    expect(asksForSingleProductCutout('cut out the product')).toBe(true);
    expect(asksForSingleProductCutout('please cut out the bottle')).toBe(true);
    expect(asksForSingleProductCutout('remove the background')).toBe(false);
    expect(asksForSingleProductCutout('cut out the background')).toBe(false);
    expect(asksForSingleProductCutout('cut out the background completely')).toBe(false);
    expect(asksForSingleProductCutout('cut out background please')).toBe(false);
    expect(asksForSingleProductCutout('cut out the backdrop cleanly')).toBe(false);
    expect(asksForSingleProductCutout('make the background white')).toBe(false);

    expect(objectCutoutDecisiveness(two)).toBe(objectModelDecisiveness(two));
    const resolved = resolveSubjectObjectCutout({
      width: 100,
      height: 100,
      rgba: new Uint8Array(100 * 100 * 4).fill(220),
      finderAlpha: two,
      finderWidth: 100,
      finderHeight: 100,
      quick: null,
    });
    expect(resolved.choice).toBe('finder');
    expect(resolved.multipleProducts).toBe(true);
    expect(resolved.decisiveness).toBeGreaterThanOrEqual(0.99);
    expect(resolved.alpha).toHaveLength(100 * 100);
  });
});
