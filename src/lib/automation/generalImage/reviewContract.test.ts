import { describe, expect, it } from 'vitest';
import { parseGeneralImageLayerProgramReply } from './layerProgramContract';
import {
  GENERAL_IMAGE_VERIFIER_CALIBRATION,
  generalImageVerificationPreviewsAllowed,
  synthesizeSingleTurnVerificationCritique,
} from './boundedVerification';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  coverReviewChanges,
  dilateSquare,
  generalImageCrossGridDetailRects,
  generalImageEditBoundaryRing,
  generalImagePartVerificationRegions,
  generalImageVerificationMaxCropPairs,
  rankCrops,
} from './criticCoverageKernel';
import type { DeltaReviewRequest, Raster, ResolvedMatte, ReviewOverview, TrackedFinding, Verdict } from './layerProgramTypes';
import {
  ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION,
  CALIBRATED_PRIMITIVE_CALIBRATION,
  DEFAULT_REVIEW_PROMPT_ARM,
  attachConcreteFixesToVerdict,
  buildCandidateContactSheet,
  buildCandidateRankPromptPayload,
  buildReviewPromptPayload,
  createReviewer,
  changedPixelBoundingBox,
  compareLayerProgramVerdicts,
  measureFindingRegionDelta,
  mergeDeltaReviewVerdict,
  repairReviewCrops,
  isPrimitiveGatingForKind,
  parseCandidateRankResponse,
  parseReviewModelResponse,
  rankCandidatesWithReviewer,
  reviewDefectArraySchema,
  reviewFindingsToDoubts,
  reviewDraft,
  subtractControlFlaws,
  synthesizeVerdict,
  verdictToExternalOutcome,
  type PrimitiveCalibrationTable,
} from './reviewContract';

function texturedRaster(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const o = (y * width + x) * 4;
      const v = Math.round(120 + 40 * Math.sin(x * 0.09) * Math.cos(y * 0.07));
      data[o] = v;
      data[o + 1] = Math.min(255, v + 10);
      data[o + 2] = Math.max(0, v - 10);
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeMatte(width: number, height: number, boxes: readonly Readonly<{ x: number; y: number; w: number; h: number }>[]): ResolvedMatte {
  const alpha = new Uint8Array(width * height);
  const inside = new Uint8Array(width * height);
  const outside = new Uint8Array(width * height);
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;
  for (const b of boxes) {
    for (let y = b.y; y < b.y + b.h; y += 1) {
      for (let x = b.x; x < b.x + b.w; x += 1) {
        alpha[y * width + x] = 255;
        inside[y * width + x] = 1;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  for (let i = 0; i < outside.length; i += 1) outside[i] = inside[i] ? 0 : 1;
  const gIn = dilateSquare(inside, width, height, 12);
  const gOut = dilateSquare(outside, width, height, 12);
  const band = new Uint8Array(width * height);
  for (let i = 0; i < band.length; i += 1) band[i] = gIn[i]! && gOut[i]! ? 1 : 0;
  return {
    roi: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 },
    alpha,
    band,
    reliable: true,
  };
}

describe('rankCrops and single-turn crop packing', () => {
  it('returns empty crops for untouched photos and 1-LSB noise (0% false flags)', () => {
    const photo = texturedRaster(640, 480);
    expect(rankCrops(photo, photo, [], 4)).toEqual([]);

    const jitter = photo.data.slice();
    for (let i = 0; i < jitter.length; i += 16) jitter[i] = jitter[i]! < 254 ? jitter[i]! + 1 : jitter[i]! - 1;
    expect(rankCrops(photo, { width: 640, height: 480, data: jitter }, [], 4)).toEqual([]);
  });

  it('catches faint ghosts, 2 px outside-matte spills, and skipped targets within top 4 pairs + control crop', () => {
    const w = 800;
    const h = 600;

    // 1. 2 px outside-matte spill alongside a large interior edit.
    const beforeSpill = texturedRaster(w, h);
    const afterSpill: Raster = { width: w, height: h, data: beforeSpill.data.slice() };
    const matteSpill = makeMatte(w, h, [{ x: 100, y: 100, w: 260, h: 240 }]);
    for (let y = 100; y < 340; y += 1) {
      for (let x = 100; x < 360; x += 1) afterSpill.data[(y * w + x) * 4 + 2] = 220;
    }
    // 2 px spill on right edge x=360..361, y=150..230
    for (let y = 150; y < 230; y += 1) {
      for (let x = 360; x < 362; x += 1) afterSpill.data[(y * w + x) * 4 + 2] = 220;
    }
    const spillCrops = rankCrops(beforeSpill, afterSpill, [{ layerId: 'l1', matte: matteSpill }], 4);
    expect(spillCrops.length).toBeLessThanOrEqual(4);
    expect(spillCrops.some(c => c.reason === 'seam-ring' && c.roi.x <= 360 && c.roi.x + c.roi.width >= 362)).toBe(true);
    expect(spillCrops.some(c => c.reason === 'control')).toBe(true);

    // 2. Skipped target component inside a two-component matte.
    const beforeSkip = texturedRaster(w, h);
    const afterSkip: Raster = { width: w, height: h, data: beforeSkip.data.slice() };
    const matteSkip = makeMatte(w, h, [
      { x: 60, y: 60, w: 120, h: 100 },
      { x: 520, y: 380, w: 120, h: 100 },
    ]);
    // Only edit the first box; leave the second untouched.
    for (let y = 60; y < 160; y += 1) {
      for (let x = 60; x < 180; x += 1) afterSkip.data[(y * w + x) * 4] = 240;
    }
    const skipCrops = rankCrops(beforeSkip, afterSkip, [{ layerId: 'l1', matte: matteSkip }], 4);
    expect(skipCrops.some(c => c.reason === 'unchanged-target' && c.roi.x <= 520 && c.roi.x + c.roi.width >= 640)).toBe(true);

    // 3. Faint ghost (low-amplitude delta ~10 over 40x40 block) WITH a strong ΔRGB=160 distractor edit elsewhere and no matte.
    const beforeGhost = texturedRaster(w, h);
    const afterGhost: Raster = { width: w, height: h, data: beforeGhost.data.slice() };
    for (let y = 20; y < 180; y += 1) {
      for (let x = 20; x < 180; x += 1) {
        const o = (y * w + x) * 4;
        afterGhost.data[o] = 255;
        afterGhost.data[o + 1] = 20;
      }
    }
    for (let y = 460; y < 500; y += 1) {
      for (let x = 580; x < 620; x += 1) {
        const o = (y * w + x) * 4;
        afterGhost.data[o] = Math.min(255, afterGhost.data[o]! + 10);
      }
    }
    const ghostCrops = rankCrops(beforeGhost, afterGhost, [], 4);
    expect(ghostCrops.length).toBeGreaterThan(0);
    expect(ghostCrops.some(c => c.roi.x <= 580 && c.roi.x + c.roi.width >= 620 && c.roi.y <= 460 && c.roi.y + c.roi.height >= 500)).toBe(true);
  });

  it('respects the 10-preview cap and boundary-ring / cross-grid helpers', () => {
    expect(generalImageVerificationMaxCropPairs(false)).toBe(4);
    expect(generalImageVerificationMaxCropPairs(true)).toBe(3);
    expect(2 + generalImageVerificationMaxCropPairs(false) * 2).toBeLessThanOrEqual(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS);
    expect(3 + generalImageVerificationMaxCropPairs(true) * 2).toBeLessThanOrEqual(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS);

    const w = 1200;
    const h = 900;
    const base = texturedRaster(w, h);
    const cand = base.data.slice();
    const mask = new Uint8Array(w * h);
    for (let y = 200; y < 650; y += 1) {
      for (let x = 200; x < 900; x += 1) {
        mask[y * w + x] = 1;
        cand[(y * w + x) * 4] = 220;
      }
    }
    const ring = generalImageEditBoundaryRing(base.data, cand, w, h, mask);
    expect(ring[400 * w + 200]).toBe(1);
    expect(ring[425 * w + 550]).toBe(0);

    const rects = generalImagePartVerificationRegions({
      source: base.data,
      candidate: cand,
      width: w,
      height: h,
      targetMask: mask,
      subjectMask: null,
      targetRects: [{ x: 250, y: 250, width: 200, height: 200 }],
      maxPairs: 4,
    });
    expect(rects.length).toBeGreaterThanOrEqual(2);
    expect(rects.length).toBeLessThanOrEqual(4);

    const crossRects = generalImageCrossGridDetailRects(texturedRaster(1400, 1400).data, 1400, 1400, 2);
    expect(crossRects.length).toBeGreaterThan(0);
    const dummy = 'data:image/png;base64,AA==';
    const assets = [{ id: 'source', role: 'source' as const, name: 'Photo', width: 600, height: 600 }];
    expect(generalImageVerificationPreviewsAllowed([
      { assetId: 'source', role: 'source', width: 600, height: 600, dataUrl: dummy },
      { assetId: 'cand-1', role: 'candidate', width: 1024, height: 1024, dataUrl: dummy },
      { assetId: 'cand-1', role: 'candidate', width: crossRects[0]!.width, height: crossRects[0]!.height, dataUrl: dummy, crop: { ...crossRects[0]!, sourceWidth: 1400, sourceHeight: 1400 } },
    ], assets)).toBe(true);
  });
});

describe('reviewContract (D3 states, D4 calibration, D5 3-arm prompt and control subtraction)', () => {
  it('builds all three D5 prompt arms within the 10-preview cap and strictly parses responses', () => {
    const before = texturedRaster(400, 300);
    const after: Raster = { width: 400, height: 300, data: before.data.slice() };
    for (let y = 20; y < 90; y += 1) {
      for (let x = 20; x < 90; x += 1) after.data[(y * 400 + x) * 4] = 240;
    }
    const crops = rankCrops(before, after, [], 4);
    const overview: ReviewOverview = { before, after, maxEdge: 1024 };
    const intent = [{ id: 'i1', say: 'Remove the corner mark.', layerId: 'layer-1' }];

    const defPayload = buildReviewPromptPayload(overview, crops, intent);
    expect(defPayload.arm).toBe(DEFAULT_REVIEW_PROMPT_ARM);
    expect(defPayload.previewCount).toBeLessThanOrEqual(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS);
    expect(defPayload.crops.some(c => c.reason === 'control')).toBe(true);

    const noControl = buildReviewPromptPayload(overview, crops, intent, { arm: 'matched-pairs-only' });
    expect(noControl.crops.some(c => c.reason === 'control')).toBe(false);

    const strip = buildReviewPromptPayload(overview, crops, intent, { arm: 'four-up-strip' });
    expect(strip.previewCount).toBeLessThanOrEqual(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS);

    expect(parseReviewModelResponse({
      findings: [{
        layerId: 'layer-1', primitive: 'seam', about: 'where', result: 'fail',
        box: { left: 100, top: 100, right: 900, bottom: 900 },
        preExisting: false, matchesControl: false, note: 'Halo on right edge.',
      }],
    }, ['layer-1'])).toHaveLength(1);
    // Rejects invalid box ordering and unknown primitive.
    expect(parseReviewModelResponse({
      findings: [{
        layerId: 'layer-1', primitive: 'seam', about: 'where', result: 'fail',
        box: { left: 900, top: 100, right: 100, bottom: 900 },
        preExisting: false, matchesControl: false, note: 'Bad box.',
      }],
    })).toBeNull();
    expect(parseReviewModelResponse({ findings: [{ layerId: 'layer-1', primitive: 'bogus' }] })).toBeNull();
  });

  it('subtracts pre-existing flaws via control crop and pixel delta without dropping edit-effect findings', () => {
    const before = texturedRaster(200, 200);
    const after: Raster = { width: 200, height: 200, data: before.data.slice() };
    // Edit top-left (0..50, 0..50) only; bottom-right (120..180, 120..180) is untouched.
    for (let y = 0; y < 50; y += 1) {
      for (let x = 0; x < 50; x += 1) after.data[(y * 200 + x) * 4] = 250;
    }
    const crops = rankCrops(before, after, [], 4);
    const findings = [
      // Pre-existing surface defect in untouched bottom-right -> dropped by unchanged-box subtraction.
      { layerId: 'l1', primitive: 'surface' as const, about: 'what' as const, result: 'fail' as const, box: { left: 6500, top: 6500, right: 8500, bottom: 8500 }, preExisting: false, matchesControl: false, note: 'Dust speck.' },
      // Model-flagged control match -> dropped.
      { layerId: 'l1', primitive: 'seam' as const, about: 'where' as const, result: 'fail' as const, box: null, preExisting: false, matchesControl: true, note: 'Same grain as control.' },
      // Unchanged box for edit-effect MUST NOT be dropped (missed edit!).
      { layerId: 'l1', primitive: 'edit-effect' as const, about: 'what' as const, result: 'fail' as const, box: { left: 6500, top: 6500, right: 8500, bottom: 8500 }, preExisting: false, matchesControl: false, note: 'Second mark untouched.' },
    ];
    const result = subtractControlFlaws(findings, { before, after, crops });
    expect(result.dropped.map(d => d.reason)).toEqual(['unchanged-box', 'matches-control']);
    expect(result.kept.map(k => k.primitive)).toEqual(['edit-effect']);
  });

  it('keeps a left-side defect reported on the draft grid that a side-by-side overview would hide', () => {
    const before = texturedRaster(200, 200);
    const after = { ...before, data: before.data.slice() };
    for (let y = 20; y < 40; y++) {
      for (let x = 20; x < 40; x++) after.data[(y * 200 + x) * 4] = 250;
    }
    const finding = {
      layerId: 'edit', primitive: 'surface', about: 'what', result: 'fail',
      box: { left: 1000, top: 1000, right: 2000, bottom: 2000 },
      preExisting: false, matchesControl: false, note: 'Introduced texture loss.',
    } as const;
    const packedBox = { ...finding, box: { ...finding.box, left: 5500, right: 6000 } };
    expect(subtractControlFlaws([packedBox], { before, after, crops: [] }).dropped[0]?.reason).toBe('unchanged-box');
    expect(subtractControlFlaws([finding], { before, after, crops: [] }).kept).toEqual([finding]);
  });

  it.each([0, 2])('keeps a new seam next to changed pixels with %i units of delta in its box', delta => {
    const before = texturedRaster(64, 64);
    const after = { ...before, data: before.data.slice() };
    for (let y = 16; y < 48; y++) {
      after.data[(y * 64 + 31) * 4] = before.data[(y * 64 + 31) * 4]! + delta;
      const edited = (y * 64 + 32) * 4;
      after.data[edited] = 255 - before.data[edited]!;
    }
    const finding = { layerId: 'composite', primitive: 'seam', about: 'where', result: 'fail',
      box: { left: 4844, top: 2500, right: 5000, bottom: 7500 },
      preExisting: false, matchesControl: false, note: 'Old colour rims the edited area.' } as const;
    expect(subtractControlFlaws([finding], { before, after, crops: [] }).kept).toEqual([finding]);
  });

  it('enforces D4 85% overall / 75% kind gating bars, >10 pp real-only fallback, and D3 3-state verdict', async () => {
    const table: PrimitiveCalibrationTable = {
      overall: {
        'protected-detail': { precision: 0.92, recall: 0.88, support: 40 },
        seam: { precision: 0.90, recall: 0.88, support: 30, realPrecision: 0.90, realRecall: 0.65, realSupport: 15, forgedPrecision: 0.95, forgedRecall: 0.92 },
        surface: { precision: 0.80, recall: 0.90, support: 40 },
      },
      byLayerKind: {
        'patch-inpaint': {
          'protected-detail': { precision: 0.85, recall: 0.80, support: 12 },
          seam: { precision: 0.88, recall: 0.85, support: 12 },
        },
        'patch-generative': {
          'protected-detail': { precision: 0.95, recall: 0.60, support: 12 },
        },
      },
    };
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-inpaint', table).gating).toBe(true);
    // Below 75% kind recall -> advisory.
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-generative', table).gating).toBe(false);
    // Forged vs real gap > 10 pp -> falls back to realRecall (0.65 < 0.85) -> advisory.
    const seamDecision = isPrimitiveGatingForKind('seam', 'patch-inpaint', table);
    expect(seamDecision.usedRealOnly).toBe(true);
    expect(seamDecision.gating).toBe(false);
    // Overall precision 0.80 < 0.85 -> advisory.
    expect(isPrimitiveGatingForKind('surface', 'patch-inpaint', table).gating).toBe(false);

    // Archived two-family calibration gates only `surface x patch-generative` and keeps all other cells advisory.
    expect(isPrimitiveGatingForKind('surface', 'patch-generative', ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION).gating).toBe(true);
    expect(isPrimitiveGatingForKind('surface', 'patch-op', ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('seam', 'patch-inpaint', ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-inpaint', ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('edit-effect', 'patch-inpaint', ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION).gating).toBe(false);

    // D3 three-state synthesis + external outcome mapping.
    const clean = synthesizeVerdict({ measuredDoubts: [], reviewDoubts: [] });
    expect(clean.state).toBe('clean');
    expect(verdictToExternalOutcome(clean)).toEqual({ phase: 'ready', exitCode: 0 });

    const look = synthesizeVerdict({
      measuredDoubts: [],
      reviewDoubts: [{ layerId: 'l1', primitive: 'surface', about: 'what', box: null, from: 'review', gating: false, note: 'Check glass sheen.' }],
    });
    expect(look.state).toBe('look');
    expect(verdictToExternalOutcome(look)).toEqual({ phase: 'keepable-with-doubts', exitCode: 2 });

    // Binary fallback when D3 coverage floor is missed (< 50%): advisory-only doubts do not block clean.
    const binaryClean = synthesizeVerdict({
      measuredDoubts: [],
      reviewDoubts: look.doubts,
      calibration: { ...table, cleanCoverageRate: 0.42 },
    });
    expect(binaryClean.state).toBe('clean');

    const partial = synthesizeVerdict({ measuredDoubts: [], reviewDoubts: look.doubts, cannotMeet: true });
    expect(partial.state).toBe('partial');
    expect(verdictToExternalOutcome(partial)).toEqual({ phase: 'partial', exitCode: 2 });

    // End-to-end ReviewDraftFn via createReviewer.
    const before = texturedRaster(200, 200);
    const after: Raster = { width: 200, height: 200, data: before.data.slice() };
    for (let y = 10; y < 60; y += 1) for (let x = 10; x < 60; x += 1) after.data[(y * 200 + x) * 4] = 240;
    const crops = rankCrops(before, after, [], 4);
    const reviewer = createReviewer(
      async () => ({
        findings: [{
          layerId: 'l1', primitive: 'protected-detail', about: 'where', result: 'fail',
          box: { left: 500, top: 500, right: 3000, bottom: 3000 },
          preExisting: false, matchesControl: false, note: 'Latch edge softened.',
        }],
      }),
      { layerKinds: { l1: 'patch-inpaint' }, calibration: table },
    );
    const verdict = await reviewer({ before, after, maxEdge: 1024 }, crops, [{ id: 'i1', say: 'Remove badge.', layerId: 'l1' }]);
    expect(verdict.state).toBe('look');
    expect(verdict.doubts).toEqual([expect.objectContaining({ layerId: 'l1', primitive: 'protected-detail', gating: true })]);

    // Transport failure fails safe to advisory look (never crashes or silently passes clean).
    const failedReview = await reviewDraft({ before, after, maxEdge: 1024 }, crops, [{ id: 'i1', say: 'Remove badge.', layerId: 'l1' }], async () => {
      throw new Error('offline');
    });
    expect(failedReview.state).toBe('look');
    expect(failedReview.doubts[0]?.gating).toBe(false);
  });

  it('synthesizes legacy single-turn verification critiques compatibly', () => {
    const gatingFail = synthesizeSingleTurnVerificationCritique({
      measuredChecks: [],
      modelChecks: [
        { id: 'badge-removed', result: 'fail', observation: 'Corner badge residue remains.', defect: { x: 0.8, y: 0.8, width: 0.15, height: 0.15 }, alternateOperation: null },
        { id: 'locker-unchanged', result: 'pass', observation: 'Locker intact.', defect: null, alternateOperation: null },
      ],
      scope: 'badge',
      visualRequirementIds: ['req-1'],
      calibration: GENERAL_IMAGE_VERIFIER_CALIBRATION,
    });
    expect(gatingFail.critique.verdict).toBe('revise');
    expect(gatingFail.gatingIssues[0]).toContain('defect box x 80%–95%, y 80%–95%');
  });

  it('builds one peak-density contact sheet, parses strict ranking replies, and attaches concrete fixes to look verdicts', async () => {
    const before = texturedRaster(600, 600);
    const candA: Raster = { width: 600, height: 600, data: before.data.slice() };
    const candB: Raster = { width: 600, height: 600, data: before.data.slice() };
    // Introduce strong disagreement strictly near top-right bevel (x=460..540, y=20..70) so peak-density crop locks there.
    for (let y = 20; y < 70; y += 1) {
      for (let x = 460; x < 540; x += 1) {
        const o = (y * 600 + x) * 4;
        candA.data[o] = 240; candA.data[o + 1] = 240; candA.data[o + 2] = 240;
        candB.data[o] = 75; candB.data[o + 1] = 95; candB.data[o + 2] = 115;
      }
    }
    const matte = makeMatte(600, 600, [{ x: 20, y: 20, w: 540, h: 540 }]);
    const sheet = buildCandidateContactSheet({
      before,
      matte,
      candidates: [
        { id: 'c-a', label: 'A', raster: candA },
        { id: 'c-b', label: 'B', raster: candB },
      ],
      tileMaxEdge: 256,
    });
    expect(sheet.tiles.map(t => t.label)).toEqual(['BEFORE', 'A', 'B']);
    // Peak-density window must cover the top-right hotspot rather than the empty center!
    expect(sheet.cropRoi.x + sheet.cropRoi.width).toBeGreaterThanOrEqual(500);
    expect(sheet.cropRoi.y).toBeLessThanOrEqual(70);

    const rankInput = {
      layerId: 'l-recolor',
      intent: 'Recolour the cover smoothly.',
      contactSheet: sheet.sheet,
      cropNormRect: sheet.cropNormRect,
      candidates: [
        { label: 'A' as const, candidateId: 'c-a', sourceKind: 'op:recolor-surface', measuredScore: 0.72, summary: 'speckled' },
        { label: 'B' as const, candidateId: 'c-b', sourceKind: 'op:recolor-surface', measuredScore: 0.88, summary: 'smooth' },
      ],
    };
    const payload = buildCandidateRankPromptPayload(rankInput);
    expect(payload.previewCount).toBe(1);
    expect(payload.schema.required).toEqual(['winner', 'ranking', 'reason', 'defectBox']);
    expect(payload.schema.properties).not.toHaveProperty('rejected');
    expect(parseCandidateRankResponse({ winner: 'B', ranking: ['B', 'A'], reason: 'B has no bevel speckles.', defectBox: null }, ['A', 'B'])?.winner).toBe('B');
    const rejected = { winner: 'B', ranking: ['B', 'A'], reason: 'A erases the protected bevel.', defectBox: null, rejected: ['A'] };
    expect(parseCandidateRankResponse(rejected, ['A', 'B'])?.rejected).toEqual(['A']);
    expect(parseCandidateRankResponse({ ...rejected, rejected: ['B'] }, ['A', 'B'])).toBeNull();
    expect(parseCandidateRankResponse({ ...rejected, rejected: ['C'] }, ['A', 'B'])).toBeNull();
    // Rejects inconsistent ranking where winner is not first or unknown label is present.
    expect(parseCandidateRankResponse({ winner: 'B', ranking: ['A', 'B'], reason: 'Bad.', defectBox: null }, ['A', 'B'])).toBeNull();
    expect(parseCandidateRankResponse({ winner: 'C', ranking: ['C'], reason: 'Out of range.', defectBox: null }, ['A', 'B'])).toBeNull();

    let calls = 0;
    const ranked = await rankCandidatesWithReviewer(rankInput, async () => {
      calls += 1;
      return { winner: 'B', ranking: ['B', 'A'], reason: 'B is cleaner on the bevel.', defectBox: null };
    });
    expect(calls).toBe(1);
    expect(ranked.usedReviewer).toBe(true);
    expect(ranked.decision.winner).toBe('B');

    // Transport error falls back cleanly to highest measured score ('B').
    const fallback = await rankCandidatesWithReviewer(rankInput, async () => { throw new Error('offline'); });
    expect(fallback.usedReviewer).toBe(false);
    expect(fallback.decision.winner).toBe('B');

    const look = synthesizeVerdict({
      measuredDoubts: [],
      reviewDoubts: [{ layerId: 'l-recolor', primitive: 'seam', about: 'what', box: { left: 7000, top: 200, right: 9200, bottom: 1200 }, from: 'review', gating: false, note: 'Bevel speckles.' }],
    });
    const fixed = attachConcreteFixesToVerdict(look, doubt => ({
      id: `fix:${doubt.layerId}`,
      layerId: doubt.layerId,
      label: 'Touch up rim edges here',
      description: 'Adds a local on-device touch-up.',
      action: 'touch-up-over',
      rung: 'host:touch-up-over',
      box: doubt.box,
      onDevice: true,
    }));
    expect(fixed.state).toBe('look');
    expect(fixed.doubts[0]?.suggestedFix?.label).toBe('Touch up rim edges here');
    expect(fixed.doubts[0]?.suggestedFix?.onDevice).toBe(true);
  });

  it('requires both forged D4 bars AND agreement with saved two-family consensus before gating', () => {
    const dualTable: PrimitiveCalibrationTable = {
      overall: {
        'protected-detail': {
          precision: 0.90,
          recall: 0.96,
          support: 260,
          forgedPrecision: 0.91,
          forgedRecall: 0.94,
          forgedSupport: 31,
          realPrecision: 56 / 68,
          realRecall: 1.0,
          realSupport: 229,
        },
        'edit-effect': {
          precision: 0.72,
          recall: 0.95,
          support: 78,
          forgedPrecision: 0.93,
          forgedRecall: 0.94,
          forgedSupport: 30,
          realPrecision: 0.50,
          realRecall: 1.0,
          realSupport: 48,
        },
        intent: {
          precision: 0.95,
          recall: 0.92,
          support: 28,
          forgedPrecision: 0.95,
          forgedRecall: 0.92,
          forgedSupport: 28,
        },
      },
      byLayerKind: {
        'patch-op': {
          'protected-detail': {
            precision: 0.88,
            recall: 0.95,
            support: 48,
            forgedPrecision: 0.90,
            forgedRecall: 0.92,
            forgedSupport: 10,
            realPrecision: 10 / 12,
            realRecall: 1.0,
            realSupport: 38,
          },
          'edit-effect': {
            precision: 0.90,
            recall: 0.90,
            support: 10,
            forgedPrecision: 0.90,
            forgedRecall: 0.90,
            forgedSupport: 10,
            realPrecision: 0.50,
            realRecall: 1.0,
            realSupport: 10,
          },
          intent: {
            precision: 0.92,
            recall: 0.92,
            support: 10,
            forgedPrecision: 0.92,
            forgedRecall: 0.92,
            forgedSupport: 10,
          },
        },
      },
    };

    // Forged clears >=85%/75% AND agrees with saved two-family consensus within <=10 pp -> GATES.
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-op', dualTable)).toMatchObject({
      gating: true,
      usedRealOnly: false,
    });
    // Forged clears >=85%, but real consensus is 50% (>10 pp gap) -> falls back to real -> ADVISORY.
    expect(isPrimitiveGatingForKind('edit-effect', 'patch-op', dualTable)).toMatchObject({
      gating: false,
      usedRealOnly: true,
    });
    // Forged clears >=85%, but no saved two-family consensus exists -> fail-closed ADVISORY.
    expect(isPrimitiveGatingForKind('intent', 'patch-op', dualTable)).toMatchObject({
      gating: false,
    });

    // Shipped CALIBRATED_PRIMITIVE_CALIBRATION gates ONLY cells that clear D4 forged bars AND agree with saved consensus.
    expect(isPrimitiveGatingForKind('surface', 'patch-generative', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(true);
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-op', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(true);
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-inpaint', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(true);
    // Cells failing real kind bars, >10 pp overall negative disagreement, or lacking consensus support stay advisory.
    expect(isPrimitiveGatingForKind('protected-detail', 'patch-generative', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('protected-detail', 'reframe-frame', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('surface', 'patch-op', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('seam', 'patch-inpaint', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('seam', 'patch-generative', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('edit-effect', 'patch-inpaint', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('composition', 'reframe-frame', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('intent', 'patch-op', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
    expect(isPrimitiveGatingForKind('surface', 'reframe-upscale', CALIBRATED_PRIMITIVE_CALIBRATION).gating).toBe(false);
  });
});


describe('LayerProgram changed-region coverage', () => {
  it('covers the low-delta fourth region and a 12 × 12 px defect outside the strongest crops', () => {
    const width = 1024, height = 1024;
    const before = { width, height, data: new Uint8Array(width * height * 4).fill(255) };
    const after = { ...before, data: before.data.slice() };
    const regions = [[80, 80, 160, 0], [700, 110, 100, 10], [120, 690, 80, 20], [790, 810, 24, 230], [945, 950, 12, 205]] as const;
    for (const [x, y, side, grey] of regions) {
      for (let row = y; row < y + side; row++) {
        for (let col = x; col < x + side; col++) after.data[(row * width + col) * 4] = grey;
      }
    }
    const ranked = rankCrops(before, after, [], 4).filter(crop => crop.reason !== 'control');
    const covers = (crop: (typeof ranked)[number], x: number, y: number, side: number) => crop.roi.x <= x && crop.roi.y <= y
      && crop.roi.x + crop.roi.width >= x + side && crop.roi.y + crop.roi.height >= y + side;
    expect(ranked.some(crop => covers(crop, 945, 950, 12))).toBe(false);
    for (const limit of [4, 8]) {
      const crops = coverReviewChanges(before, after, ranked, limit, 'edit');
      expect(crops.length).toBeLessThanOrEqual(limit);
      for (const [x, y, side, grey] of regions) {
        const crop = crops.find(candidate => covers(candidate, x, y, side));
        expect(crop, `crop covering ${x},${y}`).toBeDefined();
        if (!crop) continue;
        const offset = ((y - crop.roi.y) * crop.roi.width + x - crop.roi.x) * 4;
        expect(crop.before.data[offset]).toBe(255);
        expect(crop.after.data[offset]).toBe(grey);
      }
    }
  });
});

describe('reviewing a repaired region', () => {
  it.each([
    [400, 400, 0, 0, true],
    [400, 400, 90, 3, false],
    [180, 180, 60, 255, false],
    [50, 120, 71, 68, false],
    [60, 80, 27, 25, false],
  ])('measures a %d × %d region with %d changed pixels at delta %d', (width, height, pixels, value, noOp) => {
    const before = { width, height, data: new Uint8Array(width * height * 4) };
    const after = { ...before, data: before.data.slice() };
    for (let index = 0; index < pixels; index += 1) after.data[index * 4] = value;
    const delta = measureFindingRegionDelta(before, after, { left: 0, top: 0, right: 10_000, bottom: 10_000 })!;
    expect(delta.maxDelta).toBe(value);
    expect(delta.changedPixelsGt3).toBe(value > 3 ? pixels : 0);
    expect(changedPixelBoundingBox(before, after, 0) === null).toBe(noOp);
    expect(changedPixelBoundingBox(before, after, 3)).toEqual(value > 3
      ? { x: 0, y: 0, width: Math.min(width, pixels), height: Math.ceil(pixels / width) } : null);
  });

  const finding: TrackedFinding = {
    findingId: 'f1', layerId: 'patch', from: 'review', primitive: 'seam', about: 'where',
    box: { left: 2000, top: 2000, right: 3000, bottom: 3000 }, gating: false, repairable: true, note: 'Edge halo.',
  };
  const verdict = (...doubts: readonly TrackedFinding[]): Verdict => ({ state: 'look', doubts });

  it('prefers the resolved core goal and retains protection and gating priority', () => {
    const seam = verdict(finding);
    expect(compareLayerProgramVerdicts(seam, verdict({ ...finding, primitive: 'intent' }))).toBeLessThan(0);
    expect(compareLayerProgramVerdicts(seam, verdict({ ...finding, primitive: 'protected-detail' }))).toBeLessThan(0);
    expect(compareLayerProgramVerdicts(verdict({ ...finding, gating: true }), seam)).toBeGreaterThan(0);
    expect(compareLayerProgramVerdicts(verdict({ ...finding, findingId: 'f2' }), seam, { resolvedTargetFinding: 'f1' })).toBeLessThan(0);
  });

  it('keeps the edit over two minor seams, and keeps detail over an intent-only improvement', () => {
    const seams = verdict(finding, { ...finding, findingId: 'f2' });
    const missedEdit = verdict({ ...finding, primitive: 'edit-effect', box: null });
    const intent = verdict({ ...finding, primitive: 'intent' });
    const damage = verdict({ ...finding, primitive: 'protected-detail' });
    expect(compareLayerProgramVerdicts(missedEdit, seams)).toBeGreaterThan(0);
    expect(compareLayerProgramVerdicts(seams, missedEdit)).toBeLessThan(0);
    expect(compareLayerProgramVerdicts(damage, intent)).toBeGreaterThan(0);
  });

  it('gives distant off-target changes at 3/255 their own unscaled crop', () => {
    const width = 1024, height = 700;
    const before = { width, height, data: new Uint8Array(width * height * 4) };
    const after = { ...before, data: before.data.slice() };
    after.data[(110 * width + 50) * 4] = 3;
    after.data[(480 * width + 848) * 4] = 255;
    const expected = { left: 8000, top: 6600, right: 8600, bottom: 7000 };
    const targeted = { ...finding, box: expected };
    const request: DeltaReviewRequest = {
      targeted, affected: [targeted], previous: before, expectedBox: expected,
      changedBox: { left: 488, top: 1571, right: 8292, bottom: 6872 },
    };
    const crops = repairReviewCrops(request, after, 1024);
    expect(crops).toHaveLength(2);
    expect(crops).toContainEqual({ x: 42, y: 102, width: 17, height: 17 });
    expect(crops.every(crop => crop.width * 2 <= 1024 && crop.height <= 1024)).toBe(true);
  });

  it('keeps persisted findings and control-subtracts new defects, and fails closed on a missing ID', () => {
    const raster = texturedRaster(64, 64);
    const second = { ...finding, findingId: 'f2' };
    const delta: DeltaReviewRequest = {
      affected: [finding, second], targeted: finding, previous: raster, changedBox: finding.box!,
    };
    const resolutions = [{ findingId: 'f1', status: 'resolved' }, { findingId: 'f2', status: 'worsened' }] as const;
    const flaw = {
      ...finding, result: 'fail', box: finding.box, preExisting: true, matchesControl: false,
    } as const;
    const overview: ReviewOverview = { before: raster, after: raster, maxEdge: 1024, aligned: true };
    expect(mergeDeltaReviewVerdict(delta, resolutions, [flaw], overview, {}, CALIBRATED_PRIMITIVE_CALIBRATION))
      .toMatchObject({ state: 'look', doubts: [second], worsenedFindingIds: ['f2'] });
    expect(mergeDeltaReviewVerdict(delta, resolutions.slice(0, 1), [], overview, {}, CALIBRATED_PRIMITIVE_CALIBRATION))
      .toMatchObject({ reviewIncomplete: true, doubts: [finding, second] });
  });
});

describe('defect-only critic output and on-device repair hits', () => {
  it('preserves defects and uncertainty through the worker parser and the controller parser', () => {
    const photo = texturedRaster(24, 24);
    const payload = buildReviewPromptPayload({ before: photo, after: photo, maxEdge: 24 }, [], []);
    expect(payload.instructions).toContain('Omit passed checks');
    const box = { left: 200, top: 100, right: 1500, bottom: 1400 };
    const prior = { layerId: 'patch', primitive: 'seam', about: 'where', result: 'fail', box, note: 'Hard edge.',
      preExisting: false, matchesControl: false };
    const seam = { l: 'patch', d: 'swf', b: [box.left, box.top, box.right, box.bottom], n: prior.note };
    const passed = { ...prior, box: null, result: 'pass', note: 'The check passed.' };
    const cases = Array.from({ length: 52 }, (_, index) => {
      const defects = index % 4 === 0 ? [] : [{ ...seam, d: index % 4 === 1 ? 'swu' : 'swf' }];
      const full = [
        ...['protected-detail', 'surface', 'composition', 'intent', 'edit-effect'].map(primitive => ({ ...passed, primitive })),
        ...defects.map(row => ({ ...prior, result: row.d === 'swu' ? 'unclear' : 'fail' })),
      ];
      return { legacy: full, defects };
    });
    let before = 0;
    let after = 0;
    for (const { legacy, defects } of cases) {
      const envelope = { kind: 'layer-program-review' };
      const compact = { ...envelope, findings: defects };
      const expanded = { ...envelope, findings: legacy, summary: 'Edge review.' };
      before += JSON.stringify(expanded).length;
      after += JSON.stringify(compact).length;
      const worker = parseGeneralImageLayerProgramReply(compact);
      if (worker?.kind !== 'layer-program-review') throw new Error('Compact review refused by worker');
      expect(parseReviewModelResponse({ findings: worker.findings }, ['patch']))
        .toEqual(parseReviewModelResponse({ findings: legacy }, ['patch'])?.filter(row => row.result !== 'pass'));
    }
    expect(after).toBeLessThanOrEqual(before / 2);
    const rejected = [
      { ...seam, d: 'swp' }, { ...seam, b: [10, 10, 5, 20] },
      { ...seam, detectorHits: [seam] }, { ...seam, preExisting: true },
      { ...seam, b: [1, 2, 3, 4, 5] },
    ];
    for (const row of rejected) expect(parseReviewModelResponse({ findings: [row] }, ['patch'])).toBeNull();
    expect(parseReviewModelResponse({ findings: [seam] }, ['unknown'])).toBeNull();
    console.info(`defect wire: reached=${cases.length} triggered=${cases.filter(row => row.defects.length).length} adversarialRejected=${rejected.length + 1} accepted=52/52 bytes=${before}→${after}`);
  });

  it('keeps pixel-detector hits gating with empty, adverse, or uncalibrated semantic input', () => {
    const hit = { layerId: 'patch', primitive: 'seam', about: 'where',
      box: { left: 1000, top: 2000, right: 3000, bottom: 4000 }, note: 'Measured tone step.' } as const;
    const review = [{ ...hit, from: 'review', gating: false }] as const;
    for (const reviewDoubts of [[], review]) {
      expect(synthesizeVerdict({ measuredDoubts: [], detectorHits: [hit], reviewDoubts, binaryFallback: true }))
        .toMatchObject({ state: 'partial', doubts: [{ ...hit, gating: true, repairable: true, from: 'measured' }, ...reviewDoubts] });
    }
    expect(synthesizeVerdict({ measuredDoubts: [], detectorHits: [], reviewDoubts: review, binaryFallback: true }).state).toBe('clean');
    console.info('detector review separation: reached=3 triggered=2 adversarialRejected=1');
  });
});

describe('structured critic severity', () => {
  const box = { left: 2000, top: 2000, right: 3000, bottom: 3000 };
  const compact = { l: 'patch', d: 'swf', b: [box.left, box.top, box.right, box.bottom], n: 'Edge halo.' };

  it('parses severity, actionability and the pre-existing flag, and old replies still parse as major and actionable', () => {
    const [nit] = parseReviewModelResponse({ findings: [{ ...compact, s: 'm', a: 0, p: 1 }] }, ['patch'])!;
    expect(nit).toMatchObject({ severity: 'minor', actionable: false, preExisting: true });
    const [old] = parseReviewModelResponse({ findings: [compact] }, ['patch'])!;
    expect(old).not.toHaveProperty('severity');
    expect(old).not.toHaveProperty('actionable');
    expect(old?.preExisting).toBe(false);
    expect(reviewFindingsToDoubts([old!], {}, CALIBRATED_PRIMITIVE_CALIBRATION)[0]).toMatchObject({ repairable: true });
    for (const [s, severity] of [['m', 'minor'], ['j', 'major'], ['c', 'critical']] as const) {
      expect(parseReviewModelResponse({ findings: [{ ...compact, s, a: 1, p: 0 }] })?.[0]).toMatchObject({ severity, actionable: true });
    }
    // The expanded shape the worker hands back keeps the new keys through a second parse.
    const worker = parseGeneralImageLayerProgramReply({ kind: 'layer-program-review', findings: [{ ...compact, s: 'c', a: 1, p: 0 }] });
    if (worker?.kind !== 'layer-program-review') throw new Error('Compact review refused by worker');
    expect(parseReviewModelResponse({ findings: worker.findings })?.[0]).toMatchObject({ severity: 'critical', actionable: true });
    for (const row of [{ ...compact, s: 'x' }, { ...compact, a: 2 }, { ...compact, p: true }, { ...compact, s: 'minor' }]) {
      expect(parseReviewModelResponse({ findings: [row] })).toBeNull();
    }
    const schema = reviewDefectArraySchema(['patch'], true) as { items: { required: string[]; properties: Record<string, unknown> } };
    expect(schema.items.required).toEqual(['l', 'd', 's', 'a', 'p', 'b', 'n']);
    expect(schema.items.properties.s).toEqual({ type: 'string', enum: ['m', 'j', 'c'] });
  });

  it('carries a three-line severity rubric in the review instructions', () => {
    const photo = texturedRaster(24, 24);
    const { instructions } = buildReviewPromptPayload({ before: photo, after: photo, maxEdge: 24 }, [], []);
    expect(instructions).toMatch(/s=c critical:/);
    expect(instructions).toMatch(/s=j major:/);
    expect(instructions).toMatch(/s=m minor:/);
    expect(instructions).toMatch(/p=1/);
  });

  it('subtracts a compact finding the critic marks as already in before, but never a missed edit', () => {
    const findings = parseReviewModelResponse({ findings: [
      { ...compact, p: 1 },
      { ...compact, d: 'eof', p: 1, n: 'Ghost remains.' },
    ] })!;
    const { kept, dropped } = subtractControlFlaws(findings, { crops: [] });
    expect(dropped.map(entry => [entry.finding.primitive, entry.reason])).toEqual([['seam', 'model-preexisting']]);
    expect(kept.map(entry => entry.primitive)).toEqual(['edit-effect']);
  });

  it('stops auto-repairing minor or non-actionable nits but keeps them, gating and person protection repairable', () => {
    const rows = parseReviewModelResponse({ findings: [
      { ...compact, s: 'm', a: 1, p: 0 },
      { ...compact, s: 'j', a: 0, p: 0 },
      { ...compact, s: 'j', a: 1, p: 0 },
      { ...compact, d: 'pwf', s: 'm', a: 0, p: 0, n: 'Faint bite on the handle.' },
      { ...compact, d: 'swu', s: 'c', a: 1, p: 0 },
    ] })!;
    const doubts = reviewFindingsToDoubts(rows, {}, EMPTY_GATES);
    expect(doubts).toHaveLength(5);
    expect(doubts.map(doubt => doubt.repairable === true)).toEqual([false, false, true, true, false]);
    expect(doubts.map(doubt => doubt.severity)).toEqual(['minor', 'major', 'major', 'minor', 'critical']);
    // A gating finding is always repairable, whatever severity the critic gave it.
    const gated = reviewFindingsToDoubts([rows[0]!], {}, ALL_SEAMS_GATE);
    expect(gated[0]).toMatchObject({ gating: true, repairable: true });
    expect(synthesizeVerdict({ measuredDoubts: [], reviewDoubts: doubts.slice(0, 1) }).state).toBe('look');
  });

  it('ranks a repair that fixes a major ghost but leaves minor nits above the unrepaired draft', () => {
    const base: TrackedFinding = {
      findingId: 'f1', layerId: 'patch', from: 'review', primitive: 'seam', about: 'what', box, gating: false, note: 'Ghost outline.',
    };
    const ghost: Verdict = { state: 'look', doubts: [{ ...base, severity: 'major' }] };
    const nits: Verdict = { state: 'look', doubts: [
      { ...base, findingId: 'f2', primitive: 'surface', severity: 'minor', note: 'Faint grain change.' },
      { ...base, findingId: 'f3', primitive: 'surface', severity: 'minor', note: 'Slight speckle.' },
    ] };
    expect(compareLayerProgramVerdicts(nits, ghost)).toBeLessThan(0);
    expect(compareLayerProgramVerdicts(ghost, nits)).toBeGreaterThan(0);
    const critical: Verdict = { state: 'look', doubts: [{ ...base, severity: 'critical' }] };
    const twoMajor: Verdict = { state: 'look', doubts: [{ ...base, findingId: 'f2' }, { ...base, findingId: 'f3' }] };
    expect(compareLayerProgramVerdicts(twoMajor, critical)).toBeLessThan(0);
    // Old doubts without severity keep the plain count order.
    expect(compareLayerProgramVerdicts({ state: 'look', doubts: [base] }, twoMajor)).toBeLessThan(0);
  });
});

const EMPTY_GATES: PrimitiveCalibrationTable = { overall: {}, byLayerKind: {} };
const ALL_SEAMS_GATE: PrimitiveCalibrationTable = {
  overall: { seam: { precision: 1, recall: 1, support: 100 } },
  byLayerKind: { unknown: { seam: { precision: 1, recall: 1, support: 100 } } },
};
