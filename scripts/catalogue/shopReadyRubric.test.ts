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
    expect(reviewed.final.gates, JSON.stringify(reviewed.final.evidence)).toEqual({ scopeAndAlpha: true, residualInk: true, interiorCloud: true, seamAndRails: true, hardwareAndLabels: true });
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

  it('holds a camera-size native grid as unverified after measuring its full write scope', async () => {
    const pixels = 4000 * 3000;
    const source = { width: 4000, height: 3000, data: new Uint8Array(pixels * 4).fill(255) };
    const permission = new Uint8Array(pixels);
    permission[pixels - 2] = 255;
    const draft = { ...source, data: source.data.slice() };
    draft.data[4 * (pixels - 2)] = 180;
    const reviewed = await reviewCatalogueDraft({ source, draft, permission, ink, rails: railAbsent });
    expect(reviewed).toMatchObject({ reached: 0, unavailable: 'native-audit-size-limit',
      final: { shopReady: false, outsideWrites: 0, alphaChanges: 0, gates: { scopeAndAlpha: true } } });
  });
});
