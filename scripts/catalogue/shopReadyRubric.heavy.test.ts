import { describe, expect, it } from 'vitest';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { catalogueWriteScope, reviewCatalogueDraft } from './shopReadyRubric';

const ink = { rgb: [224, 36, 23] as const, opacity: 0.64 };
const railAbsent = () => ({ witnessed: 0, minEnergyRetention: 1 });

describe('shop-ready catalogue review', () => {

  it('audits a 12 MP native photo in roi-native mode, recovers native hardware and catches remote donor clones', async () => {
    const w = 4000, h = 3000;
    const pixels = w * h;
    const source: Raster = { width: w, height: h, data: new Uint8Array(pixels * 4) };
    for (let i = 0; i < pixels * 4; i += 4) {
      source.data[i] = 153;
      source.data[i + 1] = 153;
      source.data[i + 2] = 153;
      source.data[i + 3] = 255;
    }
    const draft: Raster = { width: w, height: h, data: source.data.slice() };
    const permission = new Uint8Array(pixels);
    const footprint = new Uint8Array(pixels);
    const stamp = (x: number, y: number) =>
      (x >= 0 && x < 8 && y >= 0 && y < 28) || (x >= 10 && x < 28 && y >= 0 && y < 8)
        || (x >= 22 && x < 28 && y >= 8 && y < 18) || (x >= 10 && x < 26 && y >= 14 && y < 20);
    // Paint a remote clean donor stamp far outside the ROI at (400, 400).
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
      if (!stamp(x, y)) continue;
      const o = ((400 + y) * w + 400 + x) * 4;
      source.data.set([53, 53, 53, 255], o);
      draft.data.set([53, 53, 53, 255], o);
    }
    // Paint an authorized red mark ROI at (2200..2360, 1600..1720) with a clean draft.
    for (let y = 1600; y < 1720; y++) for (let x = 2200; x < 2360; x++) {
      const p = y * w + x;
      permission[p] = 255;
      const printed = x >= 2216 && x < 2344 && y >= 1616 && y < 1704;
      if (printed) {
        footprint[p] = 255;
        const srcRgb = ink.rgb.map(v => Math.round(v * ink.opacity + 153 * (1 - ink.opacity)));
        source.data.set([...srcRgb, 255], p * 4);
      }
    }
    const clean = await reviewCatalogueDraft({ source, draft, permission, footprint, ink, rails: railAbsent, recover: true });
    expect(clean).toMatchObject({
      reached: 1, unavailable: undefined, auditMode: 'roi-native', recoveryAttempts: 0,
      final: { shopReady: true, outsideWrites: 0, alphaChanges: 0,
        gates: {
          scopeAndAlpha: true, residualInk: true, interiorCloud: true, seamAndRails: true,
          hardwareAndLabels: true, hardwareColour: true, edgeContinuity: true,
        } },
    });

    // Plant a remote donor clone inside the 12 MP ROI copied from (400, 400).
    const clonedDraft: Raster = { width: w, height: h, data: draft.data.slice() };
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
      if (!stamp(x, y)) continue;
      clonedDraft.data.set([53, 53, 53, 255], ((1640 + y) * w + 2250 + x) * 4);
    }
    const cloned = await reviewCatalogueDraft({ source, draft: clonedDraft, permission, footprint, ink, rails: railAbsent, recover: true });
    expect(cloned).toMatchObject({
      reached: 1, auditMode: 'roi-native', recoveryAttempts: 0,
      final: { shopReady: false, gates: { hardwareAndLabels: false }, evidence: { hardware: { duplicatedCount: 1 } } },
    });

    // Plant real hardware under the ink inside the 12 MP ROI and verify native recovery restores it.
    const hwSource: Raster = { width: w, height: h, data: source.data.slice() };
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) {
      if (!stamp(x, y)) continue;
      const p = (1640 + y) * w + 2250 + x;
      const srcRgb = ink.rgb.map(v => Math.round(v * ink.opacity + 53 * (1 - ink.opacity)));
      hwSource.data.set([...srcRgb, 255], p * 4);
    }
    const recovered = await reviewCatalogueDraft({ source: hwSource, draft, permission, footprint, ink, rails: railAbsent, recover: true });
    expect(recovered).toMatchObject({
      reached: 1, auditMode: 'roi-native', recoveryAttempts: 1,
      before: { gates: { hardwareAndLabels: false } },
      final: { shopReady: true, outsideWrites: 0, alphaChanges: 0 },
    });
    expect(recovered.pixelsRecovered).toBeGreaterThan(0);
    expect(catalogueWriteScope({ source: hwSource, draft: recovered.raster, permission })).toEqual({ outsideWrites: 0, alphaChanges: 0 });
  }, 180_000);

  it('audits a giant >2 MP ROI on a 12 MP photo in roi-tiled mode with native ink detection', async () => {
    const w = 4000, h = 3000;
    const pixels = w * h;
    const source: Raster = { width: w, height: h, data: new Uint8Array(pixels * 4) };
    for (let i = 0; i < pixels * 4; i += 4) {
      source.data[i] = 153;
      source.data[i + 1] = 153;
      source.data[i + 2] = 153;
      source.data[i + 3] = 255;
    }
    const draft: Raster = { width: w, height: h, data: source.data.slice() };
    const permission = new Uint8Array(pixels);
    const footprint = new Uint8Array(pixels);
    // Create a 2200 x 1400 (>3 MP) writable ROI spanning multiple 1024x1024 tiles.
    for (let y = 600; y < 2000; y++) for (let x = 800; x < 3000; x++) {
      const p = y * w + x;
      permission[p] = 255;
      if (x >= 840 && x < 2960 && y >= 640 && y < 1960) {
        footprint[p] = 255;
        const srcRgb = ink.rgb.map(v => Math.round(v * ink.opacity + 153 * (1 - ink.opacity)));
        source.data.set([...srcRgb, 255], p * 4);
      }
    }
    const clean = await reviewCatalogueDraft({ source, draft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(clean).toMatchObject({
      reached: 1, unavailable: undefined, auditMode: 'roi-tiled',
      final: { shopReady: true, outsideWrites: 0, alphaChanges: 0,
        gates: {
          scopeAndAlpha: true, residualInk: true, interiorCloud: true, seamAndRails: true,
          hardwareAndLabels: true, hardwareColour: true, edgeContinuity: true,
        } },
    });

    // Plant a small native 4x4 residual ink cluster straddling a tile boundary at x=1823..1826 (800+1024-1).
    const leakyDraft: Raster = { width: w, height: h, data: draft.data.slice() };
    for (let y = 1200; y < 1204; y++) for (let x = 1822; x < 1826; x++) {
      leakyDraft.data.set([...ink.rgb, 255], (y * w + x) * 4);
    }
    const leaky = await reviewCatalogueDraft({ source, draft: leakyDraft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(leaky).toMatchObject({
      reached: 1, auditMode: 'roi-tiled',
      final: { shopReady: false, gates: { residualInk: false }, evidence: { inkExcess: 16, glyphClusters: 1 } },
    });
  }, 180_000);

  it('catches broken dark-on-dark trim and bent hardware edges while allowing 1 px subpixel jitter', async () => {
    // 1. Dark-on-dark cabinet door trim erased inside the edit area.
    const w = 180, h = 140;
    const base = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = x >= 88 && x < 92 ? 12 : 32;
      base.set([v, v, v, 255], (y * w + x) * 4);
    }
    const permission = new Uint8Array(w * h);
    const footprint = new Uint8Array(w * h);
    const source: Raster = { width: w, height: h, data: base.slice() };
    const cleanDraft: Raster = { width: w, height: h, data: base.slice() };
    const brokenDraft: Raster = { width: w, height: h, data: base.slice() };
    for (let y = 24; y < 116; y++) for (let x = 44; x < 136; x++) {
      const p = y * w + x;
      permission[p] = 255;
      if (x >= 54 && x < 126 && y >= 34 && y < 106) {
        footprint[p] = 255;
        const v = base[p * 4]!;
        const tinted = ink.rgb.map(c => Math.round(c * ink.opacity + v * (1 - ink.opacity)));
        source.data.set([...tinted, 255], p * 4);
      }
      if (x >= 88 && x < 92 && y >= 42 && y < 98) {
        brokenDraft.data.set([32, 32, 32, 255], p * 4);
      }
    }
    const cleanReview = await reviewCatalogueDraft({ source, draft: cleanDraft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(cleanReview.final).toMatchObject({ shopReady: true, gates: { edgeContinuity: true } });

    const brokenReview = await reviewCatalogueDraft({ source, draft: brokenDraft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(brokenReview.final).toMatchObject({ shopReady: false, gates: { edgeContinuity: false } });
    expect(brokenReview.final.evidence!.brokenEdgeCluster).toBeGreaterThanOrEqual(8);

    // 2. Horizontal mail-slot bar: 1 px registration shift passes, 3 px bend fails edgeContinuity.
    const slotBase = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const v = y >= 66 && y < 74 && x >= 30 && x < 150 ? 20 : 153;
      slotBase.set([v, v, v, 255], (y * w + x) * 4);
    }
    const slotSource: Raster = { width: w, height: h, data: slotBase.slice() };
    const jitterDraft: Raster = { width: w, height: h, data: slotBase.slice() };
    const bentDraft: Raster = { width: w, height: h, data: slotBase.slice() };
    for (let y = 24; y < 116; y++) for (let x = 44; x < 136; x++) {
      const p = y * w + x;
      if (footprint[p]) {
        const v = slotBase[p * 4]!;
        const tinted = ink.rgb.map(c => Math.round(c * ink.opacity + v * (1 - ink.opacity)));
        slotSource.data.set([...tinted, 255], p * 4);
      }
    }
    for (let x = 60; x < 120; x++) {
      for (let y = 66; y < 74; y++) {
        jitterDraft.data.set([153, 153, 153, 255], (y * w + x) * 4);
        bentDraft.data.set([153, 153, 153, 255], (y * w + x) * 4);
      }
      for (let y = 65; y < 73; y++) jitterDraft.data.set([20, 20, 20, 255], (y * w + x) * 4);
      for (let y = 63; y < 71; y++) bentDraft.data.set([20, 20, 20, 255], (y * w + x) * 4);
    }
    const jitterReview = await reviewCatalogueDraft({ source: slotSource, draft: jitterDraft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(jitterReview.final.gates.edgeContinuity).toBe(true);
    expect(jitterReview.final.evidence!.brokenEdgeCluster).toBe(0);

    const bentReview = await reviewCatalogueDraft({ source: slotSource, draft: bentDraft, permission, footprint, ink, rails: railAbsent, recover: false });
    expect(bentReview.final).toMatchObject({ shopReady: false, gates: { edgeContinuity: false } });
    expect(bentReview.final.evidence!.brokenEdgeCluster).toBeGreaterThanOrEqual(8);
  });
});
