import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { generalImageFramePreviewSize } from './framing';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from './layerProgramCopy';
import type {
  Layer,
  LayerProgram,
  Raster,
  ReframeSpec,
  ResolvedMatte,
} from './layerProgramTypes';
import {
  REFRAME_LAYER_ID,
  deriveChecks,
  deriveProgramChecks,
  deriveReframeChecks,
  evaluateProgramMeasuredChecks,
  isDeterministicOnlyProgram,
  measureAddedSpeckleEnergy,
  measureCompositeGroundingQuality,
  measureGeneralImageVerticalTiltDegrees,
  measureMarkRemovalRegression,
  measureRecolorFidelity,
  measureRingContrastMatch,
  measureSeamDiscontinuity,
  normRectToPixelRect,
  pixelRectToNormRect,
  scoreLayerCandidate,
} from './measuredVerification';

function solidRaster(width: number, height: number, rgb: readonly [number, number, number], alpha = 255): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    const o = i * 4;
    data[o] = rgb[0];
    data[o + 1] = rgb[1];
    data[o + 2] = rgb[2];
    data[o + 3] = alpha;
  }
  return { width, height, data };
}

function stripeRaster(width: number, height: number, tiltDegrees: number): Raster {
  const data = new Uint8Array(width * height * 4);
  const rad = (tiltDegrees * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const rx = (x - cx) * cos + (y - cy) * sin + cx;
      const envelope = 0.55 + 0.45 * Math.sin(((x + y) * Math.PI) / Math.max(width, height));
      const v = Math.round(128 + 100 * envelope * Math.sin((rx * Math.PI) / 16));
      const o = (y * width + x) * 4;
      data[o] = v;
      data[o + 1] = v;
      data[o + 2] = v;
      data[o + 3] = 255;
    }
  }
  return { width, height, data };
}

function rectMatte(width: number, height: number, x0: number, y0: number, rw: number, rh: number): ResolvedMatte {
  const alpha = new Uint8Array(width * height);
  for (let y = y0; y < y0 + rh; y += 1) {
    for (let x = x0; x < x0 + rw; x += 1) {
      alpha[y * width + x] = 255;
    }
  }
  return {
    roi: { x: x0, y: y0, width: rw, height: rh },
    alpha,
    band: new Uint8Array(width * height),
    reliable: true,
  };
}

function removalTestMatte(): ResolvedMatte {
  const core = rectMatte(64, 64, 16, 16, 32, 32);
  const outer = rectMatte(64, 64, 12, 12, 40, 40);
  return { ...core, roi: outer.roi, band: outer.alpha.map((value, i) => value - core.alpha[i]!), admitsEdgeWrites: true };
}

function setRgb(image: Raster, pixel: number, rgb: readonly [number, number, number]): void {
  image.data.set(rgb, pixel * 4);
}

describe('photo-calibrated removal scoring', () => {
  it('retains subpixel textured shifts in the authorized ring and keeps all preservation checks exact', () => {
    const matte = removalTestMatte();
    const clean = solidRaster(64, 64, [144, 144, 144]);
    for (let y = 10; y < 54; y += 1) {
      for (let x = 10; x < 54; x += 1) {
        const tone = 144 + 12 * (x % 5);
        setRgb(clean, y * 64 + x, [tone, tone, tone]);
      }
    }
    const before = { ...clean, data: clean.data.slice() };
    const after = { ...clean, data: clean.data.slice() };
    let rawRingDelta = 0, ringPixels = 0;
    for (let i = 0; i < matte.alpha.length; i += 1) {
      if (matte.band[i] === 0) continue;
      const value = clean.data[i * 4]!;
      const shift = Math.round(0.3 * (clean.data[(i + 1) * 4]! - value));
      const tone = value + shift;
      setRgb(after, i, [tone, tone, tone]);
      rawRingDelta += Math.abs(shift);
      ringPixels += 1;
    }
    for (let y = 24; y < 40; y += 1) {
      for (let x = 24; x < 40; x += 1) setRgb(before, y * 64 + x, [232, 28, 46]);
    }
    const originalBytes = before.data.slice();
    const score = scoreLayerCandidate({ kind: 'removal', before, after, matte });
    expect(rawRingDelta / ringPixels).toBeGreaterThan(2.5);
    expect(score.ringMatch?.unchangedRingExcess).toBeLessThanOrEqual(0.35);
    expect(score.passedHardChecks).toBe(true);
    expect(before.data).toEqual(originalBytes);

    // The neighbour shares the surface, but the person did not permit a write there.
    const permission = new Uint8Array(64 * 64).fill(255);
    permission[13 * 64 + 13] = 0;
    const blocked = scoreLayerCandidate({ kind: 'removal', before, after, matte,
      userPermissionMask: { alpha: permission, size: before } });
    expect(blocked.passedHardChecks).toBe(false);
    expect(blocked.outsideMatte.violatedPixels).toBe(1);
    expect(blocked.seam.boundaryExcess).toBeUndefined();
    console.info(`ring calibration: reached=${ringPixels} triggered=${score.seam.boundaryExcess!.pairs} adversarialRejected=${blocked.outsideMatte.violatedPixels}`);
  });

  it('finds a sub-level smooth seam and a same-chroma residual over a coloured clean ring', () => {
    const matte = removalTestMatte();
    const plate = solidRaster(64, 64, [120, 120, 120]);
    const before = { ...plate, data: plate.data.slice() };
    const ghost = { ...plate, data: plate.data.slice() };
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        if (x >= 24 && x < 40 && y >= 24 && y < 40) setRgb(before, y * 64 + x, [80, 80, 80]);
        const tone = (x + y) % 5 === 0 ? 120 : 121;
        setRgb(ghost, y * 64 + x, [tone, tone, tone]);
      }
    }
    const cleanScore = scoreLayerCandidate({ kind: 'removal', before, after: plate, matte });
    const ghostScore = scoreLayerCandidate({ kind: 'removal', before, after: ghost, matte });
    expect(cleanScore.seam.boundaryExcess?.mean).toBe(0);
    expect(ghostScore.seam.boundaryExcess?.mean).toBeCloseTo(0.8, 1);
    expect(ghostScore.summary).toContain('seam/ring excess=');
    expect(ghostScore.compositeScore).toBeLessThan(cleanScore.compositeScore);
    expect(ghostScore.passedHardChecks).toBe(true);

    const colourPlate = solidRaster(64, 64, [110, 110, 170]);
    const redInk = { ...colourPlate, data: colourPlate.data.slice() };
    const residue = { ...colourPlate, data: colourPlate.data.slice() };
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        setRgb(redInk, y * 64 + x, [195, 65, 65]);
        if (x < 18) setRgb(residue, y * 64 + x, [170, 110, 110]);
      }
    }
    const colourScore = scoreLayerCandidate({ kind: 'removal', before: redInk, after: residue, matte });
    const cleanColourScore = scoreLayerCandidate({ kind: 'removal', before: redInk, after: colourPlate, matte });
    expect(colourScore.ringMatch?.chromaResidual).toBe(0);
    expect(colourScore.ringMatch?.residualInkChroma).toEqual({ sourcePixels: 1024, residualPixels: 64 });
    expect(cleanColourScore.ringMatch?.residualInkChroma?.residualPixels).toBe(0);
    expect(colourScore.summary).toContain('residual ink=64 px');
    const preservedPrint = { ...colourPlate, data: colourPlate.data.slice() };
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 18; x += 1) setRgb(preservedPrint, y * 64 + x, [195, 65, 65]);
    }
    const incidentalColour = scoreLayerCandidate({ kind: 'removal', before: redInk, after: preservedPrint, matte });
    expect(incidentalColour.ringMatch?.residualInkChroma?.residualPixels).toBe(0);
    const groundedMarkTargets = [{ id: 'ink', roi: { x: 16, y: 16, width: 2, height: 32 },
      alpha: new Uint8Array(64).fill(255) }];
    const knownInk = scoreLayerCandidate({ kind: 'removal', before: redInk, after: preservedPrint, matte, groundedMarkTargets });
    expect(knownInk.ringMatch?.residualInkChroma?.residualPixels).toBe(64);
    const ink = colourScore.ringMatch!.residualInkChroma!;
    console.info(`removal cone: reached=${ink.sourcePixels} triggered=${ink.residualPixels} adversarialRejected=${ink.residualPixels}`);
  });

  it('removes photographic noise from the speckle penalty without hiding impulses', () => {
    const matte = removalTestMatte();
    const before = solidRaster(64, 64, [120, 120, 120]);
    const control = { ...before, data: before.data.slice() };
    const impulses = { ...before, data: before.data.slice() };
    for (let y = 18; y < 46; y += 2) {
      for (let x = 18; x < 46; x += 2) {
        setRgb(control, y * 64 + x, [121, 121, 121]);
        setRgb(impulses, y * 64 + x, [130, 130, 130]);
      }
    }
    const nominal = measureAddedSpeckleEnergy(before, control, matte, 1);
    const defect = measureAddedSpeckleEnergy(before, impulses, matte, 1);
    expect(nominal.meanAddedSpeckle).toBeGreaterThan(0);
    expect(nominal.meanSpeckleExcess).toBe(0);
    expect(defect.meanSpeckleExcess).toBeGreaterThan(0.35);
    const spikes = Math.round(defect.speckleFraction * defect.interiorPixels);
    expect(spikes).toBe(196);
    console.info(`speckle calibration: reached=${nominal.interiorPixels} triggered=${spikes} adversarialRejected=${spikes}`);
  });
});

function makeProgram(overrides: Partial<LayerProgram> = {}): LayerProgram {
  return {
    programId: 'prog-1',
    sourceSha256: 'a'.repeat(64),
    steerEpoch: 0,
    intent: [],
    queries: [],
    pre: [],
    reframe: null,
    post: [],
    attempts: [],
    ...overrides,
  };
}

describe('measureMarkRemovalRegression', () => {
  const roi = { x: 2, y: 1, width: 25, height: 16 };
  const source = solidRaster(25, 16, [18, 145, 98]);
  const prior = solidRaster(30, 20, [110, 110, 110]);
  const alpha = new Uint8Array(400).fill(255);

  function repairWithReversion(reverted: number, remainingRed: number): Raster {
    const data = prior.data.slice();
    for (let i = 0; i < alpha.length; i += 1) {
      const p = ((roi.y + Math.floor(i / roi.width)) * prior.width + roi.x + i % roi.width) * 4;
      data.set(i < reverted ? [18, 145, 98] : [remainingRed, 110, 110], p);
    }
    return { ...prior, data };
  }

  it('detects the return of source colour and a broad collapse in clearance', () => {
    const result = measureMarkRemovalRegression(source, prior, repairWithReversion(140, 75), roi, alpha);
    expect(result).toEqual({ clearedPixels: 400, revertedFraction: 0.35, meanClearanceRatio: (260 * 57) / (400 * 92), regressed: true });
  });

  it('allows a small restoration or broadly revised pixels that stay clear of the source', () => {
    expect(measureMarkRemovalRegression(source, prior, repairWithReversion(20, 110), roi, alpha)?.regressed).toBe(false);
    expect(measureMarkRemovalRegression(source, prior, repairWithReversion(140, 115), roi, alpha)?.regressed).toBe(false);
    expect(measureMarkRemovalRegression(source, prior, repairWithReversion(0, 38), roi, alpha)?.regressed).toBe(false);
  });

  it('excludes protected neighbours inside the ROI and skips incomparable grids', () => {
    const footprint = alpha.slice();
    footprint.fill(0, 0, 140);
    const repair = repairWithReversion(140, 110);
    expect(measureMarkRemovalRegression(source, prior, repair, roi, footprint)).toEqual({
      clearedPixels: 260, revertedFraction: 0, meanClearanceRatio: 1, regressed: false,
    });
    expect(measureMarkRemovalRegression(source, prior, source, roi, alpha)).toBeNull();
    expect(measureMarkRemovalRegression(source, prior, repair, roi, alpha.slice(0, -1))).toBeNull();
  });

  it.each([
    { fixture: 'returning-mark', clearedPixels: 5627, revertedPixels: 4416, regressed: true },
    { fixture: 'legitimate-repair', clearedPixels: 3186, revertedPixels: 157, regressed: false },
  ])('replays the saved $fixture crop', async ({ fixture, clearedPixels, revertedPixels, regressed }) => {
    const [source, prior, repair] = await Promise.all((['source', 'prior', 'repair'] as const).map(async stage =>
      decodeRgba8Png(await readFile(`experiments/mark-repair-residue/crops/${fixture}-${stage}.png`))));
    const { width, height } = source!;
    const result = measureMarkRemovalRegression(source!, prior!, repair!, { x: 0, y: 0, width, height },
      new Uint8Array(width * height).fill(255));
    expect(result).toMatchObject({ clearedPixels, revertedFraction: revertedPixels / clearedPixels, regressed });
  });
});

describe('deriveChecks and LayerProgram check derivation (zero goal regexes)', () => {
  it('derives deterministic and visual checks purely from Layer structure', () => {
    const adjust: Layer = {
      id: 'adj-1',
      kind: 'adjust',
      where: { pick: 1 },
      protect: { part: 'shadow' },
      node: { type: 'exposure', params: { exposure: 0.4 } },
    };
    const adjustChecks = deriveChecks(adjust);
    expect(adjustChecks.map(c => [c.kind, c.deterministic])).toEqual([
      ['outside-matte-exact', true],
      ['person-protected', true],
      ['effect-present', true],
      ['protected-detail-intact', false],
      ['intent-met', false],
    ]);

    const patch: Layer = {
      id: 'patch-1',
      kind: 'patch',
      where: { part: 'badge' },
      source: { inpaint: 'donor' },
      detail: 'preserve-hf',
    };
    const patchChecks = deriveChecks(patch);
    expect(patchChecks.map(c => c.kind)).toEqual([
      'outside-matte-exact',
      'person-protected',
      'effect-present',
      'seam-clean',
      'surface-faithful',
      'protected-detail-intact',
      'intent-met',
    ]);
  });

  it('derives reframe checks for frame, straighten, and upscale specs', () => {
    const frame: ReframeSpec = { kind: 'frame', width: 1000, height: 1000, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] };
    const straighten: ReframeSpec = { kind: 'straighten', width: 0, height: 0, rotationDegrees: -2.5 };
    const upscale: ReframeSpec = { kind: 'upscale', scale: 2, width: 2000, height: 2000 };

    expect(deriveReframeChecks(frame).map(c => c.kind)).toEqual(['output-size', 'margins', 'intent-met']);
    expect(deriveReframeChecks(straighten).map(c => c.kind)).toEqual(['output-size', 'tilt', 'intent-met']);
    expect(deriveReframeChecks(upscale).map(c => c.kind)).toEqual(['output-size', 'surface-faithful', 'protected-detail-intact']);

    const program = makeProgram({
      pre: [{ id: 'a1', kind: 'adjust', where: { pick: 1 }, node: { type: 'exposure', params: { exposure: 0.2 } } }],
      reframe: straighten,
    });
    expect(isDeterministicOnlyProgram(program)).toBe(true);
    expect(deriveProgramChecks(program).some(c => c.id === `${REFRAME_LAYER_ID}:tilt`)).toBe(true);
    expect(isDeterministicOnlyProgram(makeProgram({ reframe: upscale }))).toBe(false);
  });

  it('round-trips PixelRect <-> 0..10000 NormRect cleanly', () => {
    const norm = pixelRectToNormRect({ x: 100, y: 50, width: 200, height: 100 }, 1000, 500);
    expect(norm).toEqual({ left: 1000, top: 1000, right: 3000, bottom: 3000 });
    expect(normRectToPixelRect(norm, 1000, 500)).toEqual({ x: 100, y: 50, width: 200, height: 100 });
  });
});

describe('evaluateProgramMeasuredChecks deterministic fast-fails', () => {
  it('fast-fails on outside-matte delta and person-mask mutation with 0..10000 defect boxes', () => {
    const before = solidRaster(100, 100, [120, 120, 120]);
    const after = solidRaster(100, 100, [120, 120, 120]);
    // Legitimate edit inside matte (0..20, 0..20)
    for (let y = 0; y < 20; y += 1) {
      for (let x = 0; x < 20; x += 1) after.data[(y * 100 + x) * 4] = 200;
    }
    // Unauthorised outside-matte spill at (70..79, 20..29) overlapping person mask
    const personMask = new Uint8Array(100 * 100);
    for (let y = 20; y < 30; y += 1) {
      for (let x = 70; x < 80; x += 1) {
        after.data[(y * 100 + x) * 4] = 240;
        personMask[y * 100 + x] = 1;
      }
    }
    const matte = rectMatte(100, 100, 0, 0, 20, 20);
    const program = makeProgram({
      pre: [{ id: 'p1', kind: 'patch', where: { part: 'badge' }, source: { inpaint: 'donor' }, detail: 'none' }],
    });
    const result = evaluateProgramMeasuredChecks({
      program,
      before,
      after,
      mattes: [{ layerId: 'p1', matte }],
      personMask,
    });
    expect(result.fastFailed).toBe(true);
    expect(result.failedCheckIds).toContain('p1:outside-matte-exact');
    expect(result.failedCheckIds).toContain('p1:person-protected');
    expect(result.doubts[0]).toMatchObject({
      layerId: 'p1',
      primitive: 'protected-detail',
      about: 'where',
      from: 'measured',
      gating: true,
      box: { left: 7000, top: 2000, right: 8000, bottom: 3000 },
    });
  });

  it('fast-fails when a layer matte is skipped (zero effect present)', () => {
    const before = solidRaster(80, 80, [100, 110, 120]);
    const after = solidRaster(80, 80, [100, 110, 120]);
    const matte = rectMatte(80, 80, 10, 10, 30, 30);
    const program = makeProgram({
      pre: [{ id: 'p1', kind: 'patch', where: { part: 'mark' }, source: { inpaint: 'lama' }, detail: 'none' }],
    });
    const result = evaluateProgramMeasuredChecks({
      program,
      before,
      after,
      mattes: [{ layerId: 'p1', matte }],
    });
    expect(result.fastFailed).toBe(true);
    expect(result.doubts).toEqual([
      expect.objectContaining({
        layerId: 'p1',
        primitive: 'edit-effect',
        about: 'what',
        from: 'measured',
        gating: true,
      }),
    ]);

    // Coarse / box-assisted matte (`reliable: false`) must not false fast-fail when a tiny speck inside it changed.
    const smallChanged = solidRaster(80, 80, [100, 110, 120]);
    smallChanged.data[(15 * 80 + 15) * 4] = 180;
    const coarseMatte: ResolvedMatte = { ...matte, reliable: false };
    const coarseResult = evaluateProgramMeasuredChecks({
      program,
      before,
      after: smallChanged,
      mattes: [{ layerId: 'p1', matte: coarseMatte }],
    });
    expect(coarseResult.fastFailed).toBe(false);
  });

  it.each([true, false])('rejects an empty edit area when the entire result is unchanged (reliable: %s)', reliable => {
    const source = solidRaster(8, 8, [100, 110, 120]);
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: 0, height: 0 },
      alpha: new Uint8Array(), band: new Uint8Array(), reliable };
    const program = makeProgram({ pre: [{ id: 'empty', kind: 'adjust', where: { part: 'target' },
      protect: { part: 'target' }, node: { type: 'exposure', params: { exposure: 1 } } }] });
    const result = evaluateProgramMeasuredChecks({ program, before: source, after: source,
      mattes: [{ layerId: 'empty', matte }] });
    expect(result.fastFailed).toBe(true);
    expect(result.doubts).toContainEqual({ layerId: 'empty', primitive: 'edit-effect', about: 'what',
      from: 'measured', gating: true, box: null, note: COPY.emptyEditArea });
  });

  it('retains a useful other edit or geometry when an individual edit area is empty', () => {
    const source = solidRaster(8, 8, [100, 110, 120]);
    const matte: ResolvedMatte = { roi: { x: 0, y: 0, width: 0, height: 0 },
      alpha: new Uint8Array(), band: new Uint8Array(), reliable: true };
    const empty = { id: 'empty', kind: 'adjust' as const, where: { part: 'target' },
      node: { type: 'exposure' as const, params: { exposure: 1 } } };
    const changed = solidRaster(8, 8, [120, 130, 140]);
    const mixed = evaluateProgramMeasuredChecks({ program: makeProgram({ pre: [empty,
      { ...empty, id: 'useful', where: { part: 'whole-photo' } }] }), before: source, after: changed,
      mattes: [{ layerId: 'empty', matte }, { layerId: 'useful', matte: rectMatte(8, 8, 0, 0, 8, 8) }] });
    expect(mixed.fastFailed).toBe(false);
    expect(mixed.doubts.some(doubt => doubt.layerId === 'empty')).toBe(false);
    const framed = evaluateProgramMeasuredChecks({ program: makeProgram({ pre: [empty],
      reframe: { kind: 'upscale', scale: 2, width: 16, height: 16 } }), before: source, after: source,
      preReframe: source, mattes: [{ layerId: 'empty', matte }] });
    expect(framed.doubts.some(doubt => doubt.note === COPY.emptyEditArea)).toBe(false);
  });

  it('reports wrong dimensions, margins, padding, and residual tilt without vetoing the draft', () => {
    const src = solidRaster(200, 200, [200, 200, 200]);
    const wrongSize = solidRaster(150, 150, [255, 255, 255]);
    const upscaleProg = makeProgram({
      reframe: { kind: 'upscale', scale: 2, width: 400, height: 400 },
    });
    const sizeFail = evaluateProgramMeasuredChecks({ program: upscaleProg, before: src, after: wrongSize });
    expect(sizeFail.fastFailed).toBe(false);
    expect(sizeFail.failedCheckIds).toEqual([`${REFRAME_LAYER_ID}:output-size`]);
    expect(sizeFail.doubts).toEqual([expect.objectContaining({ gating: false, note: expect.stringContaining('150 × 150 px') })]);

    // Frame with dark subject touching left edge (0 px margin) when 10% margin and white padding requested.
    const framedBad = solidRaster(200, 200, [255, 255, 255]);
    for (let y = 40; y < 160; y += 1) {
      for (let x = 0; x < 120; x += 1) {
        const o = (y * 200 + x) * 4;
        framedBad.data[o] = 40;
        framedBad.data[o + 1] = 60;
        framedBad.data[o + 2] = 80;
      }
    }
    const frameProg = makeProgram({
      reframe: { kind: 'frame', width: 200, height: 200, square: true, margin: 0.1, marginPixels: null, padding: [255, 255, 255] },
    });
    const marginFail = evaluateProgramMeasuredChecks({ program: frameProg, before: src, after: framedBad });
    expect(marginFail.fastFailed).toBe(false);
    expect(marginFail.failedCheckIds).toContain(`${REFRAME_LAYER_ID}:margins`);
    expect(marginFail.doubts).toEqual([
      expect.objectContaining({ gating: false, note: expect.stringContaining('non-matching pixels along the outer border') }),
      expect.objectContaining({ gating: false, note: expect.stringContaining('0 px margin') }),
    ]);

    // Straighten residual tilt on high-resolution stripes (> 2x downscale tests area-averaging).
    const tilted = stripeRaster(1200, 900, 3.0);
    const level = stripeRaster(1200, 900, 0.0);
    expect(Math.abs(measureGeneralImageVerticalTiltDegrees(tilted.data, 1200, 900) ?? 0)).toBeGreaterThanOrEqual(2.5);
    expect(Math.abs(measureGeneralImageVerticalTiltDegrees(level.data, 1200, 900) ?? 99)).toBeLessThan(0.5);

    const straightenProg = makeProgram({
      reframe: { kind: 'straighten', width: 0, height: 0, rotationDegrees: 3.0 },
    });
    const tiltMiss = evaluateProgramMeasuredChecks({ program: straightenProg, before: tilted, after: tilted });
    expect(tiltMiss.fastFailed).toBe(false);
    expect(tiltMiss.doubts).toEqual([expect.objectContaining({ gating: false, note: expect.stringContaining('residual vertical tilt') })]);
    expect(evaluateProgramMeasuredChecks({ program: straightenProg, before: tilted, after: level }).fastFailed).toBe(false);
  });

  it('leaves auto padding unverified when the frame lacks subject bounds', () => {
    const src = solidRaster(100, 100, [200, 200, 200]);
    const after = solidRaster(120, 120, [200, 200, 200]);
    const program = makeProgram({
      reframe: { kind: 'frame', width: 120, height: 120, square: true, margin: null, marginPixels: 12, padding: 'auto' },
    });
    const result = evaluateProgramMeasuredChecks({ program, before: src, after });
    expect(result.passedCheckIds).toContain(`${REFRAME_LAYER_ID}:output-size`);
    expect(result.passedCheckIds).not.toContain(`${REFRAME_LAYER_ID}:margins`);
    expect(evaluateProgramMeasuredChecks({
      program, before: src, after, subjectBoxAfter: { x: 12, y: 12, width: 96, height: 96 },
    }).passedCheckIds).toContain(`${REFRAME_LAYER_ID}:margins`);
    expect(evaluateProgramMeasuredChecks({
      program, before: src, after, requireCenteredFrame: true, subjectBoxAfter: { x: 12, y: 12, width: 70, height: 96 },
    }).failedCheckIds).toContain(`${REFRAME_LAYER_ID}:margins`);
  });

  it('rejects output-size evidence from an absolute upscale that shrinks the source', () => {
    const before = solidRaster(64, 64, [200, 200, 200]);
    const after = solidRaster(1500, 1500, [200, 200, 200]);
    const result = evaluateProgramMeasuredChecks({
      program: makeProgram({ reframe: { kind: 'upscale', scale: 1.5, width: 1500, height: 1500 } }),
      before, after, nativeSourceSize: { width: 2000, height: 2000 }, requestedOutputSize: { width: 1500, height: 1500 },
    });
    expect(result.failedCheckIds).toContain(`${REFRAME_LAYER_ID}:output-size`);
  });

  it('passes high-MP downscaled reframes when requestedOutputSize and preview dimensions match, and fails when either mismatches', () => {
    const src = solidRaster(600, 600, [255, 255, 255]);
    const reframeProg = makeProgram({
      reframe: { kind: 'frame', width: 2400, height: 2400, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] },
    });
    const previewSize = generalImageFramePreviewSize({ width: 2400, height: 2400 })!;
    expect(previewSize.width).toBeLessThan(2400);
    const preview = solidRaster(previewSize.width, previewSize.height, [255, 255, 255]);
    const pad = Math.round(previewSize.width * 0.08);
    for (let y = pad; y < previewSize.height - pad; y += 1) {
      for (let x = pad; x < previewSize.width - pad; x += 1) {
        const o = (y * previewSize.width + x) * 4;
        preview.data[o] = 60;
        preview.data[o + 1] = 80;
        preview.data[o + 2] = 110;
      }
    }
    const ok = evaluateProgramMeasuredChecks({
      program: reframeProg,
      before: src,
      after: preview,
      requestedOutputSize: { width: 2400, height: 2400 },
    });
    expect(ok.fastFailed).toBe(false);
    expect(ok.measurements.outputSizeMatch).toBe(true);

    // Passing a wrong requestedOutputSize or wrong preview size must still fail.
    const wrongRequested = evaluateProgramMeasuredChecks({
      program: reframeProg,
      before: src,
      after: preview,
      requestedOutputSize: { width: 1200, height: 1200 },
    });
    expect(wrongRequested.fastFailed).toBe(false);
    expect(wrongRequested.failedCheckIds).toContain(`${REFRAME_LAYER_ID}:output-size`);

    const wrongPreview = evaluateProgramMeasuredChecks({
      program: reframeProg,
      before: src,
      after: solidRaster(800, 800, [255, 255, 255]),
      requestedOutputSize: { width: 2400, height: 2400 },
    });
    expect(wrongPreview.fastFailed).toBe(false);
    expect(wrongPreview.failedCheckIds).toContain(`${REFRAME_LAYER_ID}:output-size`);
  });

  it('enforces userPermissionMask independently of layer mattes and checks pre/post stages on reframed programs', () => {
    const before = solidRaster(64, 64, [120, 130, 140]);
    const wholeMatte: ResolvedMatte = {
      roi: { x: 0, y: 0, width: 64, height: 64 },
      alpha: new Uint8Array(64 * 64).fill(255),
      band: new Uint8Array(64 * 64),
      reliable: true,
    };
    const userPerm = new Uint8Array(64 * 64);
    for (let y = 8; y < 24; y += 1) for (let x = 8; x < 24; x += 1) userPerm[y * 64 + x] = 255;

    // Mutate pixel (40, 40) inside wholeMatte but OUTSIDE userPermissionMask -> must fail outside-matte-exact!
    const afterLeak = solidRaster(64, 64, [120, 130, 140]);
    for (let y = 10; y < 20; y += 1) for (let x = 10; x < 20; x += 1) afterLeak.data[(y * 64 + x) * 4] = 200;
    afterLeak.data[(40 * 64 + 40) * 4] = 210;

    const prog = makeProgram({
      pre: [{ id: 'p1', kind: 'patch', where: { part: 'whole-photo' }, source: { fill: [200, 130, 140] }, detail: 'none' }],
    });
    const permFail = evaluateProgramMeasuredChecks({
      program: prog,
      before,
      after: afterLeak,
      mattes: [{ layerId: 'p1', matte: wholeMatte }],
      userPermissionMask: { alpha: userPerm, size: { width: 64, height: 64 } },
    });
    expect(permFail.fastFailed).toBe(true);
    expect(permFail.failedCheckIds).toContain('p1:outside-matte-exact');

    // Compound reframed program: pre layer skipped (preReframe identical to before) + post outside-matte leak must BOTH be caught!
    const badgeMatte: ResolvedMatte = {
      roi: { x: 40, y: 40, width: 16, height: 16 },
      alpha: new Uint8Array(16 * 16).fill(255),
      band: new Uint8Array(16 * 16),
      reliable: true,
    };
    const postMatte: ResolvedMatte = {
      roi: { x: 10, y: 10, width: 20, height: 20 },
      alpha: new Uint8Array(20 * 20).fill(255),
      band: new Uint8Array(20 * 20),
      reliable: true,
    };
    const postReframe = solidRaster(100, 100, [255, 255, 255]);
    const finalWithPostLeak = solidRaster(100, 100, [255, 255, 255]);
    for (let y = 10; y < 30; y += 1) for (let x = 10; x < 30; x += 1) finalWithPostLeak.data[(y * 100 + x) * 4] = 180;
    finalWithPostLeak.data[(85 * 100 + 85) * 4] = 10; // Outside postMatte!

    const compoundProg = makeProgram({
      pre: [{ id: 'pre-badge', kind: 'patch', where: { part: 'badge' }, source: { fill: 'match-ring' }, detail: 'none' }],
      reframe: { kind: 'frame', width: 100, height: 100, square: true, margin: 0.08, marginPixels: null, padding: [255, 255, 255] },
      post: [{ id: 'post-tone', kind: 'adjust', where: { part: 'subject' }, node: { type: 'exposure', params: { exposure: 0.2 }, opacity: 1 } }],
    });
    const compoundFail = evaluateProgramMeasuredChecks({
      program: compoundProg,
      before,
      preReframe: solidRaster(64, 64, [120, 130, 140]), // pre-badge skipped!
      postReframe,
      after: finalWithPostLeak,
      mattes: [{ layerId: 'pre-badge', matte: badgeMatte }],
      postMattes: [{ layerId: 'post-tone', matte: postMatte }],
    });
    expect(compoundFail.fastFailed).toBe(true);
    expect(compoundFail.failedCheckIds).toContain('pre-badge:effect-present');
    expect(compoundFail.failedCheckIds).toContain('post-tone:outside-matte-exact');
    expect(compoundFail.doubts).toEqual(expect.arrayContaining([
      expect.objectContaining({ layerId: 'pre-badge', gating: false }),
      expect.objectContaining({ layerId: 'post-tone', gating: true }),
    ]));
  });

  it('advises on a partially changed matte and on a mismatched perimeter fill', () => {
    const before = solidRaster(32, 32, [100, 110, 120]);
    const after = solidRaster(32, 32, [100, 110, 120]);
    after.data[4 * (16 * 32 + 16)] = 255;
    const program = makeProgram({
      pre: [{ id: 'fill', kind: 'patch', where: { part: 'background' }, source: { fill: [255, 255, 255] }, detail: 'none' }],
    });
    const result = evaluateProgramMeasuredChecks({
      program, before, after, mattes: [{ layerId: 'fill', matte: rectMatte(32, 32, 0, 0, 32, 32) }],
    });
    expect(result.fastFailed).toBe(false);
    expect(result.doubts).toEqual([
      expect.objectContaining({ gating: false, note: expect.stringContaining('only 0.10%') }),
      expect.objectContaining({ gating: false, note: expect.stringContaining('non-matching border pixels') }),
    ]);
  });

  it('reports a cutout island with or without a trailing product exposure adjustment', () => {
    const before = solidRaster(128, 96, [245, 245, 245]);
    const after = solidRaster(128, 96, [245, 245, 245], 0);
    for (let y = 24; y < 77; y++) {
      for (let x = 36; x < 79; x++) {
        const offset = 4 * (y * before.width + x);
        before.data.set([62, 75, 89, 255], offset);
        after.data.set([62, 75, 89, 255], offset);
      }
    }
    const island = { x: 87, y: 4, width: 14, height: 10 };
    const clean = { ...after, data: after.data.slice() };
    for (let y = island.y; y < island.y + island.height; y++) {
      for (let x = island.x; x < island.x + island.width; x++) after.data[4 * (y * after.width + x) + 3] = 255;
    }
    const cutout: Layer = {
      id: 'cutout', kind: 'patch', where: { not: { part: 'product' } }, detail: 'none',
      source: { op: 'cutout-background', params: { mode: 'transparent' } },
    };
    const exposure: Layer = {
      id: 'exposure', kind: 'adjust', where: { part: 'product' },
      node: { type: 'exposure', params: { exposure: 0.2 } },
    };
    for (const pre of [[cutout], [cutout, exposure]]) {
      const measured = evaluateProgramMeasuredChecks({ before, after, program: makeProgram({ pre }) });
      expect(measured.measurements.backgroundChecks).toEqual(['background-alpha', 'background-flat-fill']);
      expect(measured.failedCheckIds).toContain('cutout:background-alpha');
      expect(measured.doubts).toContainEqual(expect.objectContaining({
        layerId: 'cutout', box: pixelRectToNormRect(island, after.width, after.height), gating: false,
      }));
      expect(measured.fastFailed).toBe(false);
    }
    const cleanMeasured = evaluateProgramMeasuredChecks({ before, after: clean, program: makeProgram({ pre: [cutout, exposure] }) });
    expect(cleanMeasured.measurements.backgroundChecks).toEqual(['background-alpha', 'background-flat-fill']);
    expect(cleanMeasured.failedCheckIds).toEqual([]);

    const exposureOnly = evaluateProgramMeasuredChecks({ before, after, program: makeProgram({ pre: [exposure] }) });
    expect(exposureOnly.measurements.backgroundChecks).toEqual([]);

    const reframe: Extract<ReframeSpec, { kind: 'frame' }> = {
      kind: 'frame', width: 104, height: 96, square: false, margin: null, marginPixels: null, padding: 'auto',
    };
    const framed = solidRaster(104, 96, [245, 245, 245], 0);
    for (let y = 0; y < after.height; y++) {
      framed.data.set(after.data.subarray(4 * (y * after.width + 24), 4 * (y + 1) * after.width), 4 * y * framed.width);
    }
    const preFrameCutout = evaluateProgramMeasuredChecks({
      before, after: framed, preReframe: after, postReframe: framed,
      reframeTransform: { source: before, output: framed, centerX: 76, centerY: 48, scale: 1, rotation: 0 },
      program: makeProgram({ pre: [cutout], reframe, post: [exposure] }),
    });
    expect(preFrameCutout.failedCheckIds).toContain('cutout:background-alpha');
    expect(preFrameCutout.doubts).toContainEqual(expect.objectContaining({
      layerId: 'cutout', box: pixelRectToNormRect({ ...island, x: 63 }, framed.width, framed.height), gating: false,
    }));

    const cropped = solidRaster(80, 96, [245, 245, 245], 0);
    const croppedOut = evaluateProgramMeasuredChecks({
      before, after: cropped, preReframe: after, postReframe: cropped,
      reframeTransform: { source: before, output: cropped, centerX: 40, centerY: 48, scale: 1, rotation: 0 },
      program: makeProgram({ pre: [cutout], reframe: { ...reframe, width: 80 }, post: [exposure] }),
    });
    expect(croppedOut.measurements.backgroundChecks).toEqual(['background-alpha', 'background-flat-fill']);
    expect(croppedOut.failedCheckIds).not.toContain('cutout:background-alpha');

    const framedSource = solidRaster(104, 96, [245, 245, 245]);
    const postFrameCutout = evaluateProgramMeasuredChecks({
      before, after: framed, postReframe: framedSource,
      program: makeProgram({ reframe, post: [cutout, exposure] }),
    });
    expect(postFrameCutout.failedCheckIds).toContain('cutout:background-alpha');
  });

  it('uses the latest backdrop target and leaves protected areas to visual review', () => {
    const before = solidRaster(32, 32, [245, 245, 245]);
    const after = solidRaster(32, 32, [190, 181, 179]);
    for (let y = 12; y < 20; y++) {
      for (let x = 12; x < 20; x++) after.data.set([245, 245, 245, 255], (y * 32 + x) * 4);
    }
    const layer = {
      id: 'bg', kind: 'patch', where: { part: 'backdrop' }, detail: 'none',
      source: { fill: [190, 181, 179] },
    } as const;
    const program = makeProgram({ pre: [layer] });
    const measured = evaluateProgramMeasuredChecks({ before, after, program });
    expect(measured.measurements.backgroundChecks).toEqual(['background-residue']);
    expect(measured.failedCheckIds).toContain('bg:background-residue');
    expect(measured.fastFailed).toBe(false);

    const limited = evaluateProgramMeasuredChecks({
      before, after, program, userPermissionMask: { alpha: new Uint8Array(32 * 32).fill(255), size: before },
    });
    expect(limited.measurements.backgroundChecks).toEqual([]);
    const logo = { ...layer, id: 'logo', where: { part: 'logo' } } as const;
    const withLogo = evaluateProgramMeasuredChecks({ before, after, program: makeProgram({ pre: [layer, logo] }) });
    expect(withLogo.failedCheckIds).toContain('bg:background-residue');

    const replacement = { ...layer, id: 'replacement', source: { fill: [35, 54, 63] } } as const;
    const replaced = evaluateProgramMeasuredChecks({
      before, after: solidRaster(32, 32, replacement.source.fill), program: makeProgram({ pre: [layer, replacement, logo] }),
    });
    expect(replaced.measurements.backgroundChecks).toEqual(['background-residue']);
    expect(replaced.failedCheckIds).toEqual([]);
    for (const pre of [
      [{ ...layer, protect: { part: 'product' } }],
      [layer, { ...replacement, protect: { part: 'product' } }, logo],
    ]) {
      const deferred = evaluateProgramMeasuredChecks({ before, after, program: makeProgram({ pre }) });
      expect(deferred.measurements.backgroundChecks).toEqual([]);
    }
  });

  it('projects visible missed marks from the source grid and omits cropped-out marks', () => {
    const before = solidRaster(64, 32, [160, 160, 160]);
    const preReframe = { ...before, data: before.data.slice() };
    preReframe.data[4 * (12 * before.width + 38)] = 180;
    const after = solidRaster(32, 32, [160, 160, 160]);
    after.data[4 * (12 * after.width + 6)] = 180;
    const reframe: ReframeSpec = { kind: 'frame', width: 32, height: 32, square: true, margin: null, marginPixels: null, padding: 'auto' };
    const removal: Layer = { id: 'remove', kind: 'patch', where: { part: 'marks' }, source: { inpaint: 'donor' }, detail: 'none' };
    const entry = {
      layerId: removal.id, matte: rectMatte(64, 32, 0, 0, 64, 32),
      targetCoverage: [
        { id: 'removed', admittedPixels: 1, changedPixels: 1, box: { x: 38, y: 12, width: 1, height: 1 } },
        { id: 'cropped', admittedPixels: 16, changedPixels: 0, box: { x: 12, y: 8, width: 4, height: 4 } },
        { id: 'edge', admittedPixels: 24, changedPixels: 0, box: { x: 30, y: 8, width: 6, height: 4 } },
        { id: 'inside', admittedPixels: 16, changedPixels: 0, box: { x: 44, y: 8, width: 4, height: 4 } },
      ],
    };
    const reframeTransform = { source: before, output: after, centerX: 48, centerY: 16, scale: 1, rotation: 0 };
    const marked = (result: ReturnType<typeof evaluateProgramMeasuredChecks>) => result.doubts
      .filter(doubt => doubt.groundedMarkTargetId).map(doubt => ({ id: doubt.groundedMarkTargetId, box: doubt.box, gating: doubt.gating }));
    const result = evaluateProgramMeasuredChecks({
      program: makeProgram({ pre: [removal], reframe }), before, preReframe, after, reframeTransform, mattes: [entry],
    });
    expect(marked(result)).toEqual([
      { id: 'edge', box: { left: 0, top: 2500, right: 1250, bottom: 3750 }, gating: false },
      { id: 'inside', box: { left: 3750, top: 2500, right: 5000, bottom: 3750 }, gating: false },
    ]);

    const post = evaluateProgramMeasuredChecks({
      program: makeProgram({ reframe, post: [removal] }), before, postReframe: solidRaster(32, 32, [160, 160, 160]), after, reframeTransform,
      postMattes: [{ ...entry, matte: rectMatte(32, 32, 0, 0, 32, 32), targetCoverage: [entry.targetCoverage[1]!] }],
    });
    expect(marked(post)).toEqual([{ id: 'cropped', box: { left: 3750, top: 2500, right: 5000, bottom: 3750 }, gating: false }]);
  });

  it('reports the independently grounded mark left untouched by a passing union score', () => {
    const width = 64;
    const height = 76;
    const roi = { x: 0, y: 0, width, height };
    const large = new Uint8Array(width * height);
    const small = new Uint8Array(width * height);
    const clean = solidRaster(width, height, [160, 160, 160]);
    const before = { ...clean, data: clean.data.slice() };
    const at = (x: number, y: number) => y * width + x;
    for (let y = 5; y < 35; y++) {
      for (let x = 5; x < 37; x++) {
        if (x > 18 && x < 22 && y > 12 && y < 23) continue;
        large[at(x, y)] = 255;
        before.data.fill(90, 4 * at(x, y), 4 * at(x, y) + 3);
      }
    }
    for (let y = 39; y < 44; y++) {
      for (let x = 14; x < 23; x++) {
        small[at(x, y)] = 255;
        before.data.fill(y < 42 ? 157 : 159, 4 * at(x, y), 4 * at(x, y) + 3);
      }
      before.data.fill(157, 4 * at(23, y), 4 * at(23, y) + 3);
      clean.data.fill(157, 4 * at(23, y), 4 * at(23, y) + 3);
    }
    const partial = { ...clean, data: clean.data.slice() };
    small.forEach((value, i) => {
      if (value) partial.data.set(before.data.subarray(i * 4, i * 4 + 4), i * 4);
    });
    const matte = {
      roi, alpha: large.map((value, i) => Math.max(value, small[i]!)),
      band: new Uint8Array(large.length), reliable: true,
    };
    const groundedMarkTargets = [{ id: 'sticker', roi, alpha: large }, { id: 'small-print', roi, alpha: small }];
    const score = (after: Raster) => {
      const input = { kind: 'removal' as const, before, after, matte, groundedMarkTargets };
      return scoreLayerCandidate(input);
    };
    expect(score(partial)).toMatchObject({
      passedHardChecks: true,
      targetCoverage: [
        { id: 'sticker', admittedPixels: 930, changedPixels: 930 },
        { id: 'small-print', admittedPixels: 45, changedPixels: 0 },
      ],
    });
    expect(score(clean)).toMatchObject({
      passedHardChecks: true,
      targetCoverage: [
        { id: 'sticker', admittedPixels: 930, changedPixels: 930 },
        { id: 'small-print', admittedPixels: 45, changedPixels: 45 },
      ],
    });
    expect(score(before).passedHardChecks).toBe(false);
    const legacy = scoreLayerCandidate({ kind: 'removal', before, after: partial, matte });
    expect(legacy).not.toHaveProperty('targetCoverage');
    expect(scoreLayerCandidate({ kind: 'removal', before, after: partial, matte, groundedMarkTargets: [groundedMarkTargets[0]!] }))
      .toEqual(legacy);
    expect(score(partial).compositeScore).toBe(legacy.compositeScore);

    const clipped = scoreLayerCandidate({
      kind: 'removal', before, after: partial, matte, groundedMarkTargets,
      writeLimit: large,
    });
    expect(clipped).toEqual(legacy);
    const duplicate = scoreLayerCandidate({
      kind: 'removal', before, after: partial, matte,
      groundedMarkTargets: [...groundedMarkTargets, { id: 'overlapping-detection', roi, alpha: large }],
    });
    expect(duplicate).toEqual(legacy);
    for (const protectedPixel of [at(20, 17), at(23, 40)]) {
      const unsafe = { ...partial, data: partial.data.slice() };
      unsafe.data[protectedPixel * 4] = 200;
      expect(score(unsafe)).toMatchObject({ passedHardChecks: false, outsideMatte: { violatedPixels: 1 } });
    }
  });

  it('scores layer competition candidates on seam discontinuity, added speckles, recolor fidelity, and composite grounding', () => {
    const before = solidRaster(64, 64, [180, 160, 130]);
    const matte = rectMatte(64, 64, 16, 16, 32, 32);

    // 1. Clean recolor vs speckled recolor -> clean scores strictly higher.
    const cleanRecolor = solidRaster(64, 64, [180, 160, 130]);
    const speckledRecolor = solidRaster(64, 64, [180, 160, 130]);
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        const o = (y * 64 + x) * 4;
        cleanRecolor.data[o] = 42; cleanRecolor.data[o + 1] = 68; cleanRecolor.data[o + 2] = 112;
        const spike = ((x % 3 === 0) && (y % 3 === 0)) ? 240 : 42;
        speckledRecolor.data[o] = spike; speckledRecolor.data[o + 1] = spike === 240 ? 240 : 68; speckledRecolor.data[o + 2] = spike === 240 ? 240 : 112;
      }
    }
    expect(measureAddedSpeckleEnergy(before, speckledRecolor, matte).meanAddedSpeckle)
      .toBeGreaterThan(measureAddedSpeckleEnergy(before, cleanRecolor, matte).meanAddedSpeckle);
    expect(measureRecolorFidelity(before, cleanRecolor, matte, [42, 68, 112]).medianTargetDeltaE).toBeLessThan(5);
    const cleanScore = scoreLayerCandidate({ kind: 'recolor', before, after: cleanRecolor, matte, targetRgb: [42, 68, 112] });
    const speckleScore = scoreLayerCandidate({ kind: 'recolor', before, after: speckledRecolor, matte, targetRgb: [42, 68, 112] });
    expect(cleanScore.passedHardChecks).toBe(true);
    expect(cleanScore.compositeScore).toBeGreaterThan(speckleScore.compositeScore);

    // 2. Composite grounding: localized soft shadow beats harsh whole-matte tonal wash.
    const softShadow = solidRaster(64, 64, [180, 160, 130]);
    const harshWash = solidRaster(64, 64, [180, 160, 130]);
    for (let y = 16; y < 48; y += 1) {
      for (let x = 16; x < 48; x += 1) {
        const o = (y * 64 + x) * 4;
        harshWash.data[o] = 115; harshWash.data[o + 1] = 100; harshWash.data[o + 2] = 80;
        if (y >= 42 && y < 46 && x >= 20 && x < 44) {
          softShadow.data[o] = 162; softShadow.data[o + 1] = 144; softShadow.data[o + 2] = 117;
        }
      }
    }
    expect(measureSeamDiscontinuity(before, harshWash, matte).meanAddedStep)
      .toBeGreaterThan(measureSeamDiscontinuity(before, softShadow, matte).meanAddedStep);
    expect(measureCompositeGroundingQuality(before, softShadow, matte).darkenedFraction).toBeLessThan(0.2);
    const softCompScore = scoreLayerCandidate({ kind: 'composite', before, after: softShadow, matte });
    const washCompScore = scoreLayerCandidate({ kind: 'composite', before, after: harshWash, matte });
    expect(softCompScore.compositeScore).toBeGreaterThan(washCompScore.compositeScore);

    // 3. Removal ring contrast & hard failure on zero-change no-op or outside-matte leak.
    const noopScore = scoreLayerCandidate({ kind: 'removal', before, after: before, matte });
    expect(noopScore.passedHardChecks).toBe(false);
    expect(noopScore.compositeScore).toBe(0);
    expect(measureRingContrastMatch(before, cleanRecolor, matte).ringPixels).toBe(0);
  });
});
