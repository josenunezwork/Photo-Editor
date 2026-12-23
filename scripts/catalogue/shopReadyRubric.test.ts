import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { catalogueWriteScope, reviewCatalogueDraft } from './shopReadyRubric';

const ink = { rgb: [224, 36, 23] as const, opacity: 0.64 };
const width = 160, height = 120;
const railAbsent = () => ({ witnessed: 0, minEnergyRetention: 1 });

function scene(hardware = false, donor = false) {
  const source: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const draft: Raster = { ...source, data: source.data.slice() };
  const footprint = new Uint8Array(width * height);
  const permission = footprint.slice(), protectedPixels = footprint.slice();
  const stamp = (x: number, y: number) =>
    (x >= 0 && x < 4 && y >= 0 && y < 14) || (x >= 5 && x < 14 && y >= 0 && y < 4)
      || (x >= 11 && x < 14 && y < 9 && y >= 4) || (x >= 5 && x < 13 && y >= 7 && y < 10);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const editable = x >= 48 && x < 121 && y >= 30 && y < 91;
    const printed = x >= 55 && x < 113 && y >= 38 && y < 83;
    const touching = x >= 121 && x < 126 && y >= 38 && y < 50;
    const protectedPart = x === 63 && y === 47;
    const partialAlpha = x === 64 && y === 47;
    const partialPermission = x === 65 && y === 47;
    const originalHardware = hardware && stamp(x - 74, y - 54);
    const base = originalHardware || (donor && stamp(x - 23, y - 54)) ? 53 : 153;
    const alpha = partialAlpha ? 113 : 255;
    const pigment = printed || touching;
    const rgb = ink.rgb.map(value => pigment ? Math.round(value * ink.opacity + base * (1 - ink.opacity)) : base);
    const locked = !editable || protectedPart || partialAlpha || partialPermission;
    permission[i] = partialPermission ? 127 : editable ? 255 : 0;
    footprint[i] = printed ? 255 : 0;
    protectedPixels[i] = protectedPart ? 255 : 0;
    source.data.set([...rgb, alpha], i * 4);
    draft.data.set(locked ? [...rgb, alpha] : [153, 153, 153, alpha], i * 4);
  }
  return { source, draft, permission, protectedPixels, footprint, ink, rails: railAbsent, recover: true, stamp };
}

function rgb(raster: Raster, x: number, y: number, values: ArrayLike<number>) {
  raster.data.set(values, (y * raster.width + x) * 4);
}

describe('shop-ready catalogue review', () => {
  it('passes a clean draft, preserves its identity and does not start recovery', async () => {
    const input = scene();
    const reviewed = await reviewCatalogueDraft(input);
    expect(reviewed.final.gates, JSON.stringify(reviewed.final.evidence)).toEqual({
      scopeAndAlpha: true, residualInk: true, interiorCloud: true, seamAndRails: true,
      hardwareAndLabels: true, hardwareColour: true, edgeContinuity: true,
    });
    expect(reviewed).toMatchObject({ reached: 1, recoveryAttempts: 0, pixelsRecovered: 0,
      final: { shopReady: true, outsideWrites: 0, alphaChanges: 0,
        evidence: { hardware: { admitted: true, reached: 1 } } } });
    expect(reviewed.raster).toBe(input.draft);
  });

  it('counts protected, fractional-permission, partial-alpha and outside writes before recovery runs', async () => {
    const input = scene();
    for (const x of [63, 64, 65, 122]) rgb(input.draft, x, 47, [1, 2, 3]);
    rgb(input.draft, 66, 47, [153, 153, 153, 254]);
    expect(catalogueWriteScope(input)).toEqual({ outsideWrites: 4, alphaChanges: 1 });
    const reviewed = await reviewCatalogueDraft(input);
    expect(reviewed).toMatchObject({ reached: 0, unavailable: 'scope', recoveryAttempts: 0,
      final: { gates: { scopeAndAlpha: false }, shopReady: false } });
    expect(reviewed.raster).toBe(input.draft);
  });

  it('rejects the strict ink cone and a coherent glyph even below the pixel ceiling', async () => {
    const input = scene();
    for (let y = 52; y < 55; y++) for (let x = 70; x < 73; x++) rgb(input.draft, x, y, ink.rgb);
    const reviewed = await reviewCatalogueDraft(input);
    expect(reviewed.final).toMatchObject({ shopReady: false, gates: { residualInk: false },
      evidence: { inkExcess: 9, glyphClusters: 1 } });
  });

  it('allows 25 isolated excess pixels and holds 26', async () => {
    const input = scene();
    for (let y = 0; y < 5; y++) for (let x = 0; x < 5; x++) rgb(input.draft, 68 + 6 * x, 55 + 5 * y, ink.rgb);
    const limit = (await reviewCatalogueDraft(input)).final;
    expect(limit).toMatchObject({ gates: { residualInk: true }, evidence: { inkExcess: 25, glyphClusters: 0 } });
    rgb(input.draft, 98, 79, ink.rgb);
    const aboveLimit = (await reviewCatalogueDraft(input)).final;
    expect(aboveLimit).toMatchObject({ gates: { residualInk: false }, evidence: { inkExcess: 26, glyphClusters: 0 } });
  });

  it('holds a smooth-seamed interior cloud correlated with the mark', async () => {
    const input = scene();
    for (let y = 34; y < 88; y++) for (let x = 53; x < 118; x++) {
      const cloud = Math.max(0, 1 - ((x - 84) / 30) ** 2 - ((y - 60) / 24) ** 2);
      rgb(input.draft, x, y, new Uint8Array(3).fill(153 - Math.round(18 * cloud)));
    }
    // Leave the independently protected neighbour and translucent source bytes untouched.
    input.draft.data.set(input.source.data.subarray((47 * width + 63) * 4, (47 * width + 66) * 4), (47 * width + 63) * 4);
    const result = (await reviewCatalogueDraft(input)).final;
    expect(result.gates).toMatchObject({ scopeAndAlpha: true, residualInk: true, interiorCloud: false, seamAndRails: true });
    expect(Math.abs(result.evidence!.footprintCorrelation)).toBeGreaterThanOrEqual(0.25);
    expect(result.evidence!.bandJump).toBeGreaterThanOrEqual(4.5);
  });

  it('rejects rail loss even on a clean smooth boundary', async () => {
    const input = scene();
    const reviewed = await reviewCatalogueDraft({ ...input, rails: () => ({ witnessed: 1, minEnergyRetention: 0.89 }) });
    expect(reviewed.final).toMatchObject({ shopReady: false, gates: { seamAndRails: false },
      evidence: { boundaryP90: 0 } });
  });

  it.each([false, true])('holds an invented stamp or donor duplicate (donor %s)', async donor => {
    const input = scene(false, donor);
    for (let y = 0; y < 15; y++) for (let x = 0; x < 15; x++) {
      if (input.stamp(x, y)) rgb(input.draft, x + 74, y + 54, [53, 53, 53]);
    }
    const reviewed = await reviewCatalogueDraft(input);
    expect(reviewed).toMatchObject({ reached: 1, recoveryAttempts: 0,
      final: { gates: { hardwareAndLabels: false }, evidence: { hardware: {
        admitted: false, ...(donor ? { duplicatedCount: 1 } : { hallucinatedCount: 1, duplicatedCount: 0 }),
      } } } });
    expect(reviewed.raster).toBe(input.draft);
  });

  it('attempts source-backed hardware recovery and checks the repair independently', async () => {
    const input = scene(true);
    const reviewed = await reviewCatalogueDraft(input);
    expect(reviewed.recoveryReview, JSON.stringify({ before: reviewed.before, recovery: reviewed.recoveryReview }))
      .toMatchObject({ shopReady: true });
    expect(reviewed).toMatchObject({ reached: 1, recoveryAttempts: 1, before: { gates: { hardwareAndLabels: false },
      evidence: { hardware: { erasedCount: 1 } } }, final: { shopReady: true, gates: { scopeAndAlpha: true } } });
    expect(reviewed.pixelsRecovered).toBeGreaterThan(0);
    expect(catalogueWriteScope({ ...input, draft: reviewed.raster })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  });

  it('ties the interior cloud limit to the photo noise floor on a textured backdrop', async () => {
    const input = scene();
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // Add deterministic periodic texture (amplitude ±8) on the clean panel and preserve it in draft.
      const wave = Math.round(7 * Math.sin(x * 0.45) * Math.cos(y * 0.45));
      const base = 153 + wave;
      const alpha = input.source.data[i * 4 + 3]!;
      const locked = input.permission[i] !== 255 || input.protectedPixels[i] !== 0 || alpha !== 255;
      const printed = input.footprint[i] !== 0 || (x >= 121 && x < 126 && y >= 38 && y < 50);
      const srcRgb = ink.rgb.map(value => printed ? Math.round(value * ink.opacity + base * (1 - ink.opacity)) : base);
      input.source.data.set([...srcRgb, alpha], i * 4);
      input.draft.data.set(locked ? [...srcRgb, alpha] : [base, base, base, alpha], i * 4);
    }
    const reviewed = await reviewCatalogueDraft(input);
    expect(reviewed.final.evidence!.exteriorBandNoise).toBeGreaterThan(2.5);
    expect(reviewed.final.gates).toMatchObject({ scopeAndAlpha: true, residualInk: true, interiorCloud: true, hardwareAndLabels: true });
    expect(reviewed.final.shopReady).toBe(true);
  });

  it('ignores native photo steps at an untouched permission border while catching an edit seam there', async () => {
    const w = 220, h = 180;
    const clean: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4) };
    // Put a real native step of 5 right across the permission border (x=49/50, x=169/170).
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const insideBand = x >= 50 && x < 170 && y >= 40 && y < 140;
      const v = insideBand ? 157 : 152;
      clean.data.set([v, v, v, 255], (y * w + x) * 4);
    }
    const source: Raster = { width: w, height: h, data: clean.data.slice() };
    const draft: Raster = { width: w, height: h, data: clean.data.slice() };
    const permission = new Uint8Array(w * h);
    const footprint = new Uint8Array(w * h);
    for (let y = 40; y < 140; y++) for (let x = 50; x < 170; x++) {
      const p = y * w + x;
      permission[p] = 255;
      if (x >= 70 && x < 150 && y >= 60 && y < 120) {
        footprint[p] = 255;
        const srcRgb = ink.rgb.map(c => Math.round(c * ink.opacity + 157 * (1 - ink.opacity)));
        source.data.set([...srcRgb, 255], p * 4);
      }
    }
    const nativePass = await reviewCatalogueDraft({ source, draft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(nativePass.final).toMatchObject({
      shopReady: true,
      gates: { seamAndRails: true },
      evidence: { boundaryP90: 0 },
    });

    // Shifting the draft at the border away from both the exterior and the untouched source must fail seamAndRails.
    const seamed: Raster = { width: w, height: h, data: clean.data.slice() };
    for (let y = 40; y < 140; y++) for (let x = 50; x < 170; x++) {
      seamed.data.set([166, 166, 166, 255], (y * w + x) * 4);
    }
    const seamCatch = await reviewCatalogueDraft({ source, draft: seamed, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(seamCatch.final).toMatchObject({
      shopReady: false,
      gates: { seamAndRails: false },
    });
  });

  it('catches interior hardware discoloration while passing matching exterior chromatic hardware', async () => {
    const input = scene();
    // Place an exterior brass lock outside the 14 px ROI margin and an identical interior brass lock.
    for (let y = 55; y < 67; y++) for (let x = 12; x < 24; x++) {
      rgb(input.source, x, y, [170, 145, 110]);
      rgb(input.draft, x, y, [170, 145, 110]);
    }
    for (let y = 55; y < 67; y++) for (let x = 76; x < 88; x++) {
      const tinted = ink.rgb.map((v, c) => Math.round(v * ink.opacity + [170, 145, 110][c]! * (1 - ink.opacity)));
      rgb(input.source, x, y, tinted);
      rgb(input.draft, x, y, [170, 145, 110]);
    }
    const matched = await reviewCatalogueDraft({ ...input, recover: false });
    expect(matched.final).toMatchObject({
      shopReady: true,
      gates: { hardwareColour: true, edgeContinuity: true, interiorCloud: true },
    });

    // Inject a purple discoloration patch absent from the clean exterior hardware gamut.
    const discoloured: Raster = { ...input.draft, data: input.draft.data.slice() };
    for (let y = 52; y < 74; y++) for (let x = 68; x < 98; x++) {
      rgb(discoloured, x, y, [166, 144, 174]);
    }
    const caught = await reviewCatalogueDraft({ ...input, draft: discoloured, recover: false });
    expect(caught.final).toMatchObject({
      shopReady: false,
      gates: { hardwareColour: false },
    });
    expect(caught.final.evidence!.colourShiftCluster).toBeGreaterThanOrEqual(16);
  });

  it('catches a perceptual low-frequency shading step on a dark matte panel below the raw sRGB band limit', async () => {
    const w = 180, h = 140;
    const source: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4) };
    const draft: Raster = { width: w, height: h, data: new Uint8Array(w * h * 4) };
    const permission = new Uint8Array(w * h);
    const footprint = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const p = y * w + x;
      const editable = x >= 20 && x < 160 && y >= 20 && y < 120;
      const printed = x >= 30 && x < 150 && y >= 30 && y < 110;
      permission[p] = editable ? 255 : 0;
      footprint[p] = printed ? 255 : 0;
      const base = 32;
      const srcRgb = printed ? ink.rgb.map(c => Math.round(c * ink.opacity + base * (1 - ink.opacity))) : [base, base, base];
      source.data.set([...srcRgb, 255], p * 4);
      // Plant a localized 7-level shading ghost on ~8% of the dark panel (huge in CIE L* p98,
      // but below raw sRGB p90 bandJump < 4.5 and low global footprint correlation).
      const shade = x >= 36 && x < 72 && y >= 36 && y < 66 ? 39 : base;
      draft.data.set(editable ? [shade, shade, shade, 255] : [...srcRgb, 255], p * 4);
    }
    const reviewed = await reviewCatalogueDraft({ source, draft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(reviewed.final.evidence!.bandJump).toBeLessThan(4.5);
    expect(Math.abs(reviewed.final.evidence!.footprintCorrelation)).toBeLessThan(0.25);
    expect(reviewed.final).toMatchObject({
      shopReady: false,
      gates: { interiorCloud: false, scopeAndAlpha: true, residualInk: true },
    });
    expect(reviewed.final.evidence!.shadeP98).toBeGreaterThanOrEqual(2.8);
  });
});
