import { expect, it, vi } from 'vitest';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import {
  buildLayerProgramOperationRaster,
  renderLayerProgramPublication,
  renderNativeLayerProgramPublication,
} from '@/lib/automation/generalImage/layerProgramKeep';
import { createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { LayerProgram, PartAtlas, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { compositeBrandMarkChannel, measurePlacedArtworkGradientCorrelation } from '@/lib/automation/generalImage/logoPlacement';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { executeMarkReplaceSandwich, replayContainAssetCrop } from './assetSource';
import { proposeLayerCandidates, runLayerCompetition } from './compete';
import { runSource, runSourceWithContext } from './runSource';
import { SourceUnavailableError, type GenerativeSourceRequest } from './types';

function panel(scale = 1) {
  const width = Math.round(112 * scale), height = Math.round(88 * scale);
  const corners: QuadCorners = [{ x: 17, y: 17 }, { x: 93, y: 26 }, { x: 87, y: 68 }, { x: 22, y: 75 }];
  const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
  const allowed = new Uint8Array(width * height);
  const data = new Uint8Array(allowed.length * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const pos = applyHomography(inverse, { x: (x + 0.5) * 112 / width, y: (y + 0.5) * 88 / height });
    if (pos && pos.x >= 0 && pos.x < 1 && pos.y >= 0 && pos.y < 1) allowed[i] = 255;
    const light = Math.round(82 + x / scale + (y % 2 ? 2 : -2));
    data.set(allowed[i] ? [light, light, light, 255] : [144, 65, 28, 255], i * 4);
  }
  const roi = { x: 0, y: 0, width, height };
  return { raster: { width, height, data, roi }, allowed };
}

const operation = { asset: 'supplied-graphic', fit: 'contain' } as const;

function graphic(alpha = 255) {
  const width = 20, height = 12;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([144, 65, 28, alpha], i);
  return { width, height, data };
}

it('preserves the rectangular contain path byte for byte', async () => {
  const width = 44, height = 30;
  const allowed = new Uint8Array(width * height);
  const ring = new Uint8Array(allowed.length).fill(255);
  const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: new Uint8Array(allowed.length * 4).fill(255) };
  const expected = crop.data.slice();
  for (let y = 3; y < 27; y++) for (let x = 2; x < 42; x++) {
    const pixel = y * width + x;
    allowed[pixel] = 255;
    ring[pixel] = 0;
    expected.set([144, 65, 28].map(channel => compositeBrandMarkChannel(255, channel, 1)), pixel * 4);
  }
  // Uniform artwork makes the legacy integer contain/resample result exact at every pixel.
  const result = await runSourceWithContext(operation, crop, allowed, ring, { resolveAsset: () => graphic() });
  expect(result.data).toEqual(expected);
});

it('uses the planar source during preview and cold native execution without changing protected bytes', async () => {
  const working = panel();
  const native = panel(2.15);
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel'], listPicks: () => [], isReliable: () => true,
    getMask: (_ref, grid, roi) => {
      const { raster, allowed } = grid === 'working' ? working : native;
      if (!roi) return allowed;
      const mask = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const offset = (roi.y + y) * raster.width + roi.x;
        mask.set(allowed.subarray(offset, offset + roi.width), y * roi.width);
      }
      return mask;
    },
  };
  const program: LayerProgram = {
    programId: 'surface-art', sourceSha256: 'f'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], post: [], reframe: null,
    pre: [{ id: 'art', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' }],
  };
  let runs = 0, written = 0;
  for (const target of ['preview', 'native-keep'] as const) {
    const { raster, allowed } = target === 'preview' ? working : native;
    const result = await executeLayerProgram({
      program, atlas, target, workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
      runSource: (src, crop, alpha, ring) => {
        runs++;
        return runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => graphic() });
      },
    });
    const publication = renderLayerProgramPublication(raster, buildLayerProgramOperationRaster(result).programSteps!, allowed);
    expect(publication.after.data).toEqual(result.raster.data);
    const left = (Math.floor(raster.height * 0.52) * raster.width + Math.floor(raster.width * 0.32)) * 4;
    const right = left + Math.floor(raster.width * 0.34) * 4;
    expect(result.raster.data[right]).toBeGreaterThan(result.raster.data[left]! + 14);
    for (let i = 0; i < allowed.length; i++) {
      const p = i * 4;
      if (result.raster.data[p + 3] !== raster.data[p + 3]) throw new Error('Surface changed alpha.');
      if (result.raster.data[p] === raster.data[p] && result.raster.data[p + 1] === raster.data[p + 1]
        && result.raster.data[p + 2] === raster.data[p + 2]) continue;
      expect(allowed[i]).toBe(255);
      written++;
    }
  }
  expect(runs).toBe(2);
  expect(written).toBeGreaterThan(3_000);
  console.log(`assetSource reached=${runs} triggered=${runs} authorizedWrites=${written} outsideWrites=0`);
});

it('rejects even faint same-colour ink over an internal protected pixel at both scales', async () => {
  let rejected = 0;
  for (const scale of [1, 2.15]) {
    const { raster, allowed } = panel(scale);
    const protectedPixel = Math.floor(43 * scale) * raster.width + Math.floor(54 * scale);
    allowed[protectedPixel] = 0;
    raster.data.set([144, 65, 28, 255], protectedPixel * 4);
    const before = raster.data.slice();
    const outcome = await runSourceWithContext(operation, raster, allowed, new Uint8Array(allowed.length),
      { resolveAsset: () => graphic(1) }).catch((error: unknown) => error);
    expect(outcome instanceof Error ? outcome.message : 'rendered').toContain('overlaps protected pixels');
    expect(raster.data).toEqual(before);
    rejected++;
  }
  expect(rejected).toBe(2);
  console.log(`paintBrandMark scope reached=2 triggered=2 adversarialRejected=${rejected}`);
});

it('matches cold native execution byte for byte on retained native Keep for surface add and mark replace', async () => {
  const working = panel(1);
  const native = panel(2.15);
  const makeOldMark = (raster: RgbCrop, scale: number) => {
    const mask = new Uint8Array(raster.width * raster.height);
    const data = raster.data.slice();
    const x0 = Math.round(30 * scale), x1 = Math.round(52 * scale);
    const y0 = Math.round(32 * scale), y1 = Math.round(54 * scale);
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = y * raster.width + x;
      mask[i] = 255;
      data.set([220, 45, 35, 255], i * 4);
    }
    return { raster: { ...raster, data }, mask };
  };
  const workingMarked = makeOldMark(working.raster, 1);
  const nativeMarked = makeOldMark(native.raster, 2.15);
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel', 'old-mark'], listPicks: () => [], isReliable: () => true,
    getMask: (ref, grid, roi) => {
      if (!('part' in ref)) return null;
      const isWorking = grid === 'working';
      const width = isWorking ? working.raster.width : native.raster.width;
      const mask = ref.part === 'panel'
        ? (isWorking ? working.allowed : native.allowed)
        : (isWorking ? workingMarked.mask : nativeMarked.mask);
      return cropMask(mask, width, roi);
    },
  };
  const art = graphic();
  const run = (
    src: Parameters<typeof runSource>[0],
    crop: RgbCrop,
    alpha: Uint8Array,
    ring: Uint8Array,
    stage?: Parameters<Parameters<typeof executeLayerProgram>[0]['runSource']>[4],
  ) =>
    'asset' in src
      ? runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => art })
      : runSourceWithContext(src, crop, alpha, ring, { fullPhoto: stage?.raster });

  for (const mode of ['add', 'replace-match-ring', 'replace-donor'] as const) {
    const replace = mode !== 'add';
    const workingSource = replace ? workingMarked.raster : working.raster;
    const nativeSource = replace ? nativeMarked.raster : native.raster;
    const removeSource = mode === 'replace-donor' ? ({ inpaint: 'donor' } as const) : ({ fill: 'match-ring' } as const);
    const program: LayerProgram = {
      programId: `surface-${mode}`,
      sourceSha256: 'e'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], post: [], reframe: null,
      pre: [
        ...(replace ? [{ id: 'remove-old', kind: 'patch', where: { part: 'old-mark' }, source: removeSource, detail: 'none' } as const] : []),
        { id: 'insert', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' },
      ],
    };
    const draft = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource, nativeSource,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: nativeSource, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      nativeSource, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep', workingSource, nativeSource,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: nativeSource, alpha: native.allowed },
    });
    let mismatched = 0, maxDelta = 0, first = -1;
    for (let i = 0; i < publication.after.data.length; i++) {
      const delta = Math.abs(publication.after.data[i]! - cold.raster.data[i]!);
      if (delta > 0) {
        if (first < 0) first = i;
        mismatched++;
        maxDelta = Math.max(maxDelta, delta);
      }
    }
    expect({ mode, mismatched, maxDelta, first }).toEqual({ mode, mismatched: 0, maxDelta: 0, first: -1 });
    expect(publication.after.data).toEqual(cold.raster.data);
  }
});

it('refuses native Keep writes when a native-only protected pixel lies under the artwork', async () => {
  const working = panel(1);
  const native = panel(2.15);
  const protectedPixel = Math.floor(43 * 2.15) * native.raster.width + Math.floor(54 * 2.15);
  const nativeAllowed = native.allowed.slice();
  nativeAllowed[protectedPixel] = 0;
  const atlas: PartAtlas = {
    workingSize: working.raster, nativeSize: native.raster,
    listParts: () => ['panel'], listPicks: () => [], isReliable: () => true,
    getMask: (_ref, grid, roi) => {
      const width = grid === 'working' ? working.raster.width : native.raster.width;
      const mask = grid === 'working' ? working.allowed : nativeAllowed;
      if (!roi) return mask;
      const out = new Uint8Array(roi.width * roi.height);
      for (let y = 0; y < roi.height; y++) {
        const offset = (roi.y + y) * width + roi.x;
        out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
      }
      return out;
    },
  };
  const program: LayerProgram = {
    programId: 'native-protected', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
    intent: [], queries: [], attempts: [], post: [], reframe: null,
    pre: [{ id: 'insert', kind: 'patch', where: { part: 'panel' }, source: operation, detail: 'none' }],
  };
  const draft = await executeLayerProgram({
    program, atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster,
    cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(),
    runSource: (src, crop, alpha, ring) => runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => graphic() }),
    writePermissionMask: { size: native.raster, alpha: nativeAllowed },
  });
  const retained = buildLayerProgramOperationRaster(draft);
  const publication = await renderNativeLayerProgramPublication(
    native.raster, retained.programSteps!, AbortSignal.timeout(10_000), nativeAllowed,
  );
  expect(publication.after.data).toEqual(native.raster.data);
});

function buildMarkReplaceFixture(options: {
  readonly scale?: number;
  readonly stripedSubstrate?: boolean;
  readonly overlapProtected?: boolean;
} = {}) {
  const scale = options.scale ?? 1;
  const width = Math.round(144 * scale);
  const height = Math.round(112 * scale);
  const cleanData = new Uint8Array(width * height * 4);
  const allowed = new Uint8Array(width * height);
  const protectedMask = new Uint8Array(width * height);
  const oldMarkAlpha = new Uint8Array(width * height);

  const slotX0 = Math.round(18 * scale), slotX1 = Math.round(126 * scale);
  const slotY0 = Math.round(16 * scale), slotY1 = Math.round(96 * scale);
  const protX1 = Math.round(28 * scale), protY1 = Math.round(32 * scale);
  const oldX0 = Math.round(44 * scale), oldX1 = Math.round(88 * scale);
  const oldY0 = Math.round(26 * scale), oldY1 = Math.round(78 * scale);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const inSlot = x >= slotX0 && x < slotX1 && y >= slotY0 && y < slotY1;
      const inProtected = inSlot && x < protX1 && y < protY1;
      if (inProtected) protectedMask[i] = 255;
      else if (inSlot) allowed[i] = 255;

      // High-contrast 14-px horizontal rails cross both vertical faces of oldMark so local flat fills break
      // opposing boundary flux edges and measuredRemovalNeedsPaidPatch triggers deterministically.
      const stripePeriod = Math.max(2, Math.round(14 * scale));
      const stripeHalf = Math.max(1, Math.round(7 * scale));
      const baseTone = options.stripedSubstrate
        ? ((y % stripePeriod < stripeHalf) ? 55 : 180)
        : encodeLinear(Math.max(0.02, Math.min(0.95, 0.28 + (x / width - 0.5) * 0.08 + ((x + y) % 2 === 0 ? 0.008 : -0.008))));
      const tone = options.stripedSubstrate
        ? Math.max(0, Math.min(255, baseTone + ((x + y) % 2 === 0 ? 2 : -2)))
        : baseTone;
      cleanData.set([tone, tone, tone, 255], i * 4);
    }
  }

  const markedData = cleanData.slice();
  for (let y = oldY0; y < oldY1; y++) {
    for (let x = oldX0; x < oldX1; x++) {
      const i = y * width + x;
      oldMarkAlpha[i] = 255;
      if (options.stripedSubstrate) {
        // Semi-transparent promotional tint over crossing rails so source rails remain measurable
        // while flat local match-ring wipes out the opposing crossing edges.
        const p = i * 4;
        markedData[p] = Math.min(255, Math.round(cleanData[p]! * 0.8 + 44));
        markedData[p + 1] = Math.max(0, Math.round(cleanData[p + 1]! * 0.8 + 8));
        markedData[p + 2] = Math.max(0, Math.round(cleanData[p + 2]! * 0.8 + 8));
        markedData[p + 3] = 255;
      } else {
        // Bright red old badge baked over a uniform/gently-shaded substrate (locally removable).
        markedData.set([210, 38, 32, 255], i * 4);
      }
    }
  }
  if (options.overlapProtected) {
    oldMarkAlpha[Math.round(22 * scale) * width + Math.round(22 * scale)] = 255;
  }

  // Distinct crisp replacement mark (solid left pillar + top/bottom bars like a C) for strong glyph gradients.
  const artW = 36, artH = 20;
  const artData = new Uint8Array(artW * artH * 4);
  for (let y = 2; y < artH - 2; y++) {
    for (let x = 2; x < artW - 2; x++) {
      const stroke = x < 8 || y < 6 || y >= artH - 6 || (x >= 20 && x < 26);
      if (stroke) artData.set([36, 86, 164, 255], (y * artW + x) * 4);
    }
  }
  const placementCorners: QuadCorners = [
    { x: 34 * scale, y: 28 * scale },
    { x: 112 * scale, y: 32 * scale },
    { x: 108 * scale, y: 80 * scale },
    { x: 38 * scale, y: 76 * scale },
  ];
  const rgbCrop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: markedData };
  const cleanCrop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data: cleanData };
  const ring = computeRing(allowed, width, height, 10);
  return {
    rgbCrop,
    cleanCrop,
    asset: { width: artW, height: artH, data: artData },
    allowed,
    protectedMask,
    oldMarkAlpha,
    ring,
    placementCorners,
  };
}

it('keeps clean local mark-replace strictly on-device at $0 without invoking generative clean-plate', async () => {
  const fixture = buildMarkReplaceFixture({ stripedSubstrate: false });
  const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => req.rgbCrop);

  const result = await executeMarkReplaceSandwich({
    rgbCrop: fixture.rgbCrop,
    asset: fixture.asset,
    allowed: fixture.allowed,
    ring: fixture.ring,
    markReplace: {
      oldMarkAlpha: fixture.oldMarkAlpha,
      placementCorners: fixture.placementCorners,
      protectedMask: fixture.protectedMask,
      localMethod: 'donor',
      allowCleanPlateEscalation: true,
    },
    ctx: { runGenerative },
  });

  expect(runGenerative).not.toHaveBeenCalled();
  expect(result.substrateSource).toBe('local-donor');
  expect(result.counters).toEqual({
    reached: 1,
    needsPaidTriggered: 0,
    localCleanWins: 1,
    paidEscalated: 0,
    paidAccepted: 0,
    paidRejected: 0,
    clippedRefused: 0,
  });
  expect(result.artworkGradientCorrelation.correlation).toBeGreaterThanOrEqual(0.98);
  for (let i = 0; i < fixture.allowed.length; i++) {
    if (!fixture.allowed[i]) {
      expect(result.crop.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
    }
    expect(result.crop.data[i * 4 + 3]).toBe(fixture.rgbCrop.data[i * 4 + 3]);
  }
  console.log(
    `markReplace local-win reached=${result.counters.reached} triggered=${result.counters.needsPaidTriggered} paidEscalated=${result.counters.paidEscalated} gradCorr=${result.artworkGradientCorrelation.correlation.toFixed(4)}`,
  );
});

it('escalates only substrate recovery with clean-plate on measured local failure and pastes the exact RGBA asset deterministically', async () => {
  const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
  const seenRequests: GenerativeSourceRequest[] = [];
  // Return a realistic codec-smoothed + tone-shifted clean plate (no replacement logo rendered by the model).
  const runGenerative = vi.fn(async (req: GenerativeSourceRequest): Promise<RgbCrop> => {
    seenRequests.push(req);
    const shifted = fixture.cleanCrop.data.slice();
    for (let i = 0; i < req.alpha.length; i++) {
      if (!req.alpha[i]) continue;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        shifted[p + c] = encodeLinear(Math.min(1, SRGB8_TO_LINEAR[fixture.cleanCrop.data[p + c]!]! * 1.04));
      }
    }
    return { ...req.rgbCrop, data: shifted };
  });

  const result = await executeMarkReplaceSandwich({
    rgbCrop: fixture.rgbCrop,
    asset: fixture.asset,
    allowed: fixture.allowed,
    ring: fixture.ring,
    markReplace: {
      oldMarkAlpha: fixture.oldMarkAlpha,
      placementCorners: fixture.placementCorners,
      protectedMask: fixture.protectedMask,
      localMethod: 'match-ring',
      allowCleanPlateEscalation: true,
    },
    ctx: { runGenerative },
  });

  expect(runGenerative).toHaveBeenCalledTimes(1);
  expect(seenRequests[0]?.patchKind).toBe('clean-plate');
  expect(seenRequests[0]?.cropOnly).toBe(true);
  expect(seenRequests[0]?.refs).toEqual([]);
  expect(seenRequests[0]!.prompt.length).toBeLessThanOrEqual(400);
  expect(seenRequests[0]!.prompt).toContain('rebuild a blank, unmarked substrate');
  expect(result.substrateSource).toBe('paid-clean-plate');
  expect(result.counters).toMatchObject({
    reached: 1,
    needsPaidTriggered: 1,
    paidEscalated: 1,
    paidAccepted: 1,
    paidRejected: 0,
    clippedRefused: 0,
  });
  expect(result.usedRingGrain).toBe(true);
  expect(result.artworkGradientCorrelation.correlation).toBeGreaterThanOrEqual(0.98);

  // Measure improvement in old-mark substrate MAE vs the local match-ring clean plate.
  let localOldMae = 0, paidOldMae = 0, oldPixels = 0;
  for (let i = 0; i < fixture.oldMarkAlpha.length; i++) {
    if (!fixture.oldMarkAlpha[i]) continue;
    const p = i * 4;
    for (let c = 0; c < 3; c++) {
      localOldMae += Math.abs(result.localCleanPlate.data[p + c]! - fixture.cleanCrop.data[p + c]!);
      paidOldMae += Math.abs(result.cleanPlate.data[p + c]! - fixture.cleanCrop.data[p + c]!);
    }
    oldPixels++;
  }
  localOldMae /= oldPixels * 3;
  paidOldMae /= oldPixels * 3;
  expect(paidOldMae).toBeLessThan(localOldMae * 0.35);

  // Zero writes outside authorized or on protected pixels, zero alpha changes.
  for (let i = 0; i < fixture.allowed.length; i++) {
    if (!fixture.allowed[i] || fixture.protectedMask[i]) {
      expect(result.crop.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
    }
    expect(result.crop.data[i * 4 + 3]).toBe(fixture.rgbCrop.data[i * 4 + 3]);
  }

  // Adversarial check: verify a 2-px diagonal model-warped logo drops gradient correlation well below 0.98.
  const warped = result.crop.data.slice();
  for (let y = 2; y < fixture.rgbCrop.height; y++) {
    for (let x = 2; x < fixture.rgbCrop.width; x++) {
      const i = y * fixture.rgbCrop.width + x;
      const from = (y - 2) * fixture.rgbCrop.width + (x - 2);
      if (fixture.allowed[i]) warped.set(result.crop.data.subarray(from * 4, from * 4 + 4), i * 4);
    }
  }
  const warpedCorr = measurePlacedArtworkGradientCorrelation({
    placed: { width: fixture.rgbCrop.width, height: fixture.rgbCrop.height, data: warped },
    cleanPlate: result.cleanPlate,
    asset: fixture.asset,
    corners: result.corners,
    allowed: fixture.allowed,
    finish: 'decal',
    gamma: 0.75,
    shadeRange: [0.55, 1.35],
  });
  expect(warpedCorr.correlation).toBeLessThan(0.75);

  console.log(
    `markReplace clean-plate reached=1 triggered=1 paidAccepted=1 localOldMae=${localOldMae.toFixed(2)}→${paidOldMae.toFixed(2)} gradCorr=${result.artworkGradientCorrelation.correlation.toFixed(4)}`,
  );
});

it('rejects adversarial clean-plate returns and protected/person overlaps fail-closed at preview and native scales', async () => {
  let adversarialRejected = 0;

  // 1. Model echoes the old red mark unchanged -> vetoed, falls back to local clean plate.
  {
    const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
    const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => ({
      ...req.rgbCrop,
      data: fixture.rgbCrop.data.slice(),
    }));
    const result = await executeMarkReplaceSandwich({
      rgbCrop: fixture.rgbCrop,
      asset: fixture.asset,
      allowed: fixture.allowed,
      ring: fixture.ring,
      markReplace: {
        oldMarkAlpha: fixture.oldMarkAlpha,
        placementCorners: fixture.placementCorners,
        protectedMask: fixture.protectedMask,
        localMethod: 'match-ring',
        allowCleanPlateEscalation: true,
      },
      ctx: { runGenerative },
    });
    expect(runGenerative).toHaveBeenCalledTimes(1);
    expect(result.substrateSource).toBe('local-match-ring');
    expect(result.counters.paidRejected).toBe(1);
    expect(result.counters.paidAccepted).toBe(0);
    adversarialRejected++;
  }

  // 2. Provider throws SourceUnavailableError -> degrades cleanly to local without losing the edit.
  {
    const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
    const runGenerative = vi.fn(async () => {
      throw new SourceUnavailableError('generative', 'Allowance cap reached.');
    });
    const out = await runSourceWithContext(
      { asset: 'brand-logo', fit: 'contain' },
      fixture.rgbCrop,
      fixture.allowed,
      fixture.ring,
      {
        resolveAsset: () => fixture.asset,
        runGenerative,
        markReplace: {
          oldMarkAlpha: fixture.oldMarkAlpha,
          placementCorners: fixture.placementCorners,
          protectedMask: fixture.protectedMask,
          localMethod: 'match-ring',
          allowCleanPlateEscalation: true,
        },
      },
    );
    expect(runGenerative).toHaveBeenCalledTimes(1);
    for (let i = 0; i < fixture.allowed.length; i++) {
      if (!fixture.allowed[i] || fixture.protectedMask[i]) {
        expect(out.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
      }
    }
    adversarialRejected++;
  }

  // 3. Old mark clipped by protected / person pixels -> refuses paid dispatch ($0) at both preview (1x) and native (2.15x) scales.
  for (const scale of [1, 2.15]) {
    const fixture = buildMarkReplaceFixture({ scale, stripedSubstrate: true, overlapProtected: true });
    const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => req.rgbCrop);
    const result = await executeMarkReplaceSandwich({
      rgbCrop: fixture.rgbCrop,
      asset: fixture.asset,
      allowed: fixture.allowed,
      ring: fixture.ring,
      markReplace: {
        oldMarkAlpha: fixture.oldMarkAlpha,
        placementCorners: fixture.placementCorners,
        protectedMask: fixture.protectedMask,
        localMethod: 'match-ring',
        allowCleanPlateEscalation: true,
      },
      ctx: { runGenerative },
    });
    expect(runGenerative).not.toHaveBeenCalled();
    expect(result.counters.clippedRefused).toBe(1);
    expect(result.counters.paidEscalated).toBe(0);
    for (let i = 0; i < fixture.allowed.length; i++) {
      if (!fixture.allowed[i] || fixture.protectedMask[i]) {
        expect(result.crop.data.subarray(i * 4, i * 4 + 4)).toEqual(fixture.rgbCrop.data.subarray(i * 4, i * 4 + 4));
      }
    }
    adversarialRejected++;
  }

  // 4. Paid escalation disabled (allowCleanPlateEscalation omitted/false) -> zero paid calls even when local fails.
  {
    const fixture = buildMarkReplaceFixture({ stripedSubstrate: true });
    const runGenerative = vi.fn(async (req: GenerativeSourceRequest) => req.rgbCrop);
    const result = await executeMarkReplaceSandwich({
      rgbCrop: fixture.rgbCrop,
      asset: fixture.asset,
      allowed: fixture.allowed,
      ring: fixture.ring,
      markReplace: {
        oldMarkAlpha: fixture.oldMarkAlpha,
        placementCorners: fixture.placementCorners,
        protectedMask: fixture.protectedMask,
        localMethod: 'match-ring',
        allowCleanPlateEscalation: false,
      },
      ctx: { runGenerative },
    });
    expect(runGenerative).not.toHaveBeenCalled();
    expect(result.counters.needsPaidTriggered).toBe(1);
    expect(result.counters.paidEscalated).toBe(0);
    adversarialRejected++;
  }

  expect(adversarialRejected).toBe(5);
  console.log(`markReplace adversarial guards reached=5 triggered=5 adversarialRejected=${adversarialRejected}`);
});

it('matches cold native byte for byte on Ask Keep for flat contain, corner-inset, and preview/native surface-detection disagreement', async () => {
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };
  const makeAsset = () => {
    const width = 48, height = 24;
    const data = new Uint8Array(width * height * 4);
    for (let y = 3; y < height - 3; y++) {
      for (let x = 3; x < width - 3; x++) {
        const ink = x < 18 || y < 9 || y >= height - 9 || (x >= 30 && x < 38);
        if (ink) data.set([26, 78, 172, 255], (y * width + x) * 4);
      }
    }
    return { width, height, data };
  };
  const makeRectScene = (width: number, height: number, scale: number) => {
    const data = new Uint8Array(width * height * 4);
    const allowed = new Uint8Array(width * height);
    const protect = new Uint8Array(width * height);
    const x0 = Math.round(16 * scale), y0 = Math.round(14 * scale);
    const x1 = Math.round(144 * scale), y1 = Math.round(114 * scale);
    const notchX = Math.round(28 * scale), notchY = Math.round(32 * scale);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const p = i * 4;
        const r = Math.min(240, 148 + ((x * 3 + y) % 19));
        const g = Math.min(240, 144 + ((x + y * 2) % 17));
        const b = Math.min(240, 138 + ((x * 2 + y * 3) % 15));
        data.set([r, g, b, 255], p);
        const inBox = x >= x0 && x < x1 && y >= y0 && y < y1;
        const inNotch = inBox && x < notchX && y < notchY;
        if (inBox && !inNotch) allowed[i] = 255;
        else if (inNotch) protect[i] = 255;
      }
    }
    return { raster: { width, height, data }, allowed, protect };
  };
  const art = makeAsset();
  const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array) =>
    runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => art });

  // 1. Flat contain and corner-inset placements both replay natively and match cold native byte-for-byte.
  for (const fit of ['contain', 'corner-inset'] as const) {
    const working = makeRectScene(160, 128, 1);
    const native = makeRectScene(240, 192, 1.5);
    const atlas: PartAtlas = {
      workingSize: working.raster,
      nativeSize: native.raster,
      listParts: () => ['slot', 'protected'],
      listPicks: () => [],
      isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref)) return null;
        const scene = grid === 'working' ? working : native;
        const mask = ref.part === 'slot' ? scene.allowed : scene.protect;
        return cropMask(mask, scene.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: `ask-flat-${fit}`,
      sourceSha256: 'a'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      post: [],
      reframe: null,
      pre: [{
        id: 'insert',
        kind: 'patch',
        where: { part: 'slot' },
        protect: { part: 'protected' },
        source: { asset: 'graphic', fit },
        detail: 'none',
      }],
    };
    const draft = await executeLayerProgram({
      program, atlas, target: 'preview',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    expect(retained.programSteps?.[0]?.kind).toBe('masked-patch');
    if (retained.programSteps?.[0]?.kind === 'masked-patch') {
      expect(retained.programSteps[0].patch.nativeReplay?.kind).toBe('flat-asset');
    }
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.allowed.length; i++) {
      const p = i * 4;
      expect(publication.after.data[p + 3]).toBe(native.raster.data[p + 3]);
      if (!native.allowed[i] || native.protect[i]) {
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.raster.data.subarray(p, p + 4));
      }
    }
  }

  // 2. Preview/native surface-detection disagreement in both directions matches cold native byte-for-byte.
  for (const direction of ['working-flat-native-tilted', 'working-tilted-native-flat'] as const) {
    const tilted = panel(direction === 'working-tilted-native-flat' ? 1 : 2);
    const flat = makeRectScene(
      direction === 'working-flat-native-tilted' ? 112 : 224,
      direction === 'working-flat-native-tilted' ? 88 : 176,
      direction === 'working-flat-native-tilted' ? 0.7 : 1.4,
    );
    const working = direction === 'working-flat-native-tilted'
      ? { raster: flat.raster, allowed: flat.allowed }
      : { raster: tilted.raster, allowed: tilted.allowed };
    const native = direction === 'working-flat-native-tilted'
      ? { raster: tilted.raster, allowed: tilted.allowed }
      : { raster: flat.raster, allowed: flat.allowed };
    const atlas: PartAtlas = {
      workingSize: working.raster,
      nativeSize: native.raster,
      listParts: () => ['slot'],
      listPicks: () => [],
      isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref) || ref.part !== 'slot') return null;
        const scene = grid === 'working' ? working : native;
        return cropMask(scene.allowed, scene.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: `ask-${direction}`,
      sourceSha256: 'b'.repeat(64),
      steerEpoch: 0,
      intent: [],
      queries: [],
      attempts: [],
      post: [],
      reframe: null,
      pre: [{
        id: 'insert',
        kind: 'patch',
        where: { part: 'slot' },
        source: operation,
        detail: 'none',
      }],
    };
    const draft = await executeLayerProgram({
      program, atlas, target: 'preview',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const expectedPreviewReplay = direction === 'working-flat-native-tilted' ? 'flat-asset' : 'surface-asset';
    if (retained.programSteps?.[0]?.kind === 'masked-patch') {
      expect(retained.programSteps[0].patch.nativeReplay?.kind).toBe(expectedPreviewReplay);
    }
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep',
      workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    // Must not silently drop the graphic to unedited source when native falls back to flat.
    expect(publication.after.data).not.toEqual(native.raster.data);
    expect(publication.after.data).toEqual(cold.raster.data);
    for (let i = 0; i < native.allowed.length; i++) {
      if (!native.allowed[i]) {
        const p = i * 4;
        expect(publication.after.data.subarray(p, p + 4)).toEqual(native.raster.data.subarray(p, p + 4));
      }
    }
  }

  // 3. Flat-asset replay never triggers surface-shading competition variants.
  {
    const flatScene = makeRectScene(96, 80, 0.55);
    const roi = { x: 0, y: 0, width: flatScene.raster.width, height: flatScene.raster.height };
    const ring = computeRing(flatScene.allowed, roi.width, roi.height, 8);
    const layer = {
      id: 'place-logo',
      kind: 'patch' as const,
      where: { part: 'slot' },
      source: { asset: 'graphic', fit: 'contain' as const },
      detail: 'none' as const,
    };
    const proposals = proposeLayerCandidates(layer);
    let renderedCount = 0;
    const result = await runLayerCompetition({
      layer,
      intent: 'Place the graphic.',
      baseRaster: flatScene.raster,
      matte: { roi, alpha: flatScene.allowed, band: ring, reliable: true },
      proposals,
      sharePreviews: false,
      runSource: (src, crop, alpha, r) => {
        renderedCount++;
        return runSourceWithContext(src, crop, alpha, r, { resolveAsset: () => art });
      },
    });
    expect(proposals.length).toBeGreaterThanOrEqual(2);
    expect(renderedCount).toBe(1);
    expect(result?.candidates.length).toBe(1);
    expect(result?.winner.nativeReplay?.kind).toBe('flat-asset');
  }

  // 4. Fail-closed mattePanel guard: an internal protected pixel inside a tilted matte panel
  // causes replayContainAssetCrop to return null instead of falling back to flat placement.
  {
    const native = panel(2);
    const protectedPixel = Math.floor(43 * 2) * native.raster.width + Math.floor(54 * 2);
    native.allowed[protectedPixel] = 0;
    const replayed = replayContainAssetCrop({
      rgbCrop: native.raster,
      alpha: native.allowed,
      ring: new Uint8Array(native.allowed.length),
      asset: graphic(1),
      fit: 'contain',
      finish: 'print',
      insetPx: 2,
    });
    expect(replayed).toBeNull();
  }
});

it('places fit:mark proportionately clear of hardware without flattening wood grain, places in perspective above vents on tilted panels, and avoids clipping notched corners', async () => {
  const cropMask = (mask: Uint8Array, width: number, roi?: { x: number; y: number; width: number; height: number }) => {
    if (!roi) return mask;
    const out = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y++) {
      const offset = (roi.y + y) * width + roi.x;
      out.set(mask.subarray(offset, offset + roi.width), y * roi.width);
    }
    return out;
  };

  // 1. Tall wood-grain door with lower-left lock hardware + fit:'mark' (no box):
  // mark stays proportionate, clears hardware, preserves surrounding wood grain, and matches cold native Keep.
  {
    const makeDoor = (scale: number) => {
      const width = Math.round(160 * scale), height = Math.round(280 * scale);
      const data = new Uint8Array(width * height * 4);
      const allowed = new Uint8Array(width * height);
      const hw = new Uint8Array(width * height);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const inDoor = x >= Math.round(12 * scale) && x < Math.round(148 * scale)
            && y >= Math.round(12 * scale) && y < Math.round(268 * scale);
          const inHw = inDoor && x >= Math.round(24 * scale) && x < Math.round(52 * scale)
            && y >= Math.round(160 * scale) && y < Math.round(262 * scale);
          if (inHw) hw[i] = 255;
          else if (inDoor) allowed[i] = 255;
          // Distinct vertical wood grain so fillMatchRing flattening is caught immediately.
          const grain = ((x * 5 + Math.floor(y / 6)) % 23) - 11;
          const rgb = inHw ? [28, 28, 30] : inDoor ? [152 + grain, 108 + grain, 78 + grain] : [248, 248, 248];
          data.set([rgb[0]!, rgb[1]!, rgb[2]!, 255], i * 4);
        }
      }
      return { raster: { width, height, data }, allowed, hw };
    };
    const working = makeDoor(1);
    const native = makeDoor(1.5);
    const squareMark = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let i = 0; i < 64 * 64; i++) squareMark.data.set([16, 118, 76, 255], i * 4);

    const atlas: PartAtlas = {
      workingSize: working.raster, nativeSize: native.raster,
      listParts: () => ['door', 'hardware'], listPicks: () => [], isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref)) return null;
        const sc = grid === 'working' ? working : native;
        return cropMask(ref.part === 'door' ? sc.allowed : sc.hw, sc.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: 'mark-door-clear-hw', sourceSha256: 'c'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], post: [], reframe: null,
      pre: [{
        id: 'place-mark', kind: 'patch',
        where: { part: 'door' }, protect: { part: 'hardware' },
        source: { asset: 'sea-salt', fit: 'mark' },
        detail: 'none',
      }],
    };
    const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, stage?: Parameters<Parameters<typeof executeLayerProgram>[0]['runSource']>[4]) =>
      runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => squareMark, fullPhoto: stage?.raster });

    const draft = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    expect(publication.after.data).toEqual(cold.raster.data);

    let changedOnDoor = 0, totalOnDoor = 0;
    for (let i = 0; i < native.allowed.length; i++) {
      const p = i * 4;
      const changed = publication.after.data[p] !== native.raster.data[p]
        || publication.after.data[p + 1] !== native.raster.data[p + 1]
        || publication.after.data[p + 2] !== native.raster.data[p + 2];
      if (!native.allowed[i] || native.hw[i]) {
        expect(changed).toBe(false);
      } else {
        totalOnDoor++;
        if (changed) changedOnDoor++;
      }
    }
    // Mark occupies a proportionate fraction (~8%..32% of door), leaving surrounding wood grain byte-identical.
    expect(changedOnDoor / totalOnDoor).toBeGreaterThan(0.08);
    expect(changedOnDoor / totalOnDoor).toBeLessThan(0.32);
  }

  // 2. Angled mailbox front panel with vent holes excluded + fit:'mark' with box above vents:
  // places in perspective above the vents without refusal, with Keep-vs-cold-native parity.
  {
    const makeMailbox = (scale: number) => {
      const width = Math.round(240 * scale), height = Math.round(280 * scale);
      const corners: QuadCorners = [
        { x: 24 * scale, y: 24 * scale }, { x: 216 * scale, y: 24 * scale },
        { x: 216 * scale, y: 244 * scale }, { x: 24 * scale, y: 256 * scale },
      ];
      const inverse = invertHomography(homographyFromUnitSquare(corners)!)!;
      const allowed = new Uint8Array(width * height);
      const vents = new Uint8Array(width * height);
      const data = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = y * width + x;
          const pt = applyHomography(inverse, { x: x + 0.5, y: y + 0.5 });
          const inside = Boolean(pt && pt.x >= 0 && pt.x < 1 && pt.y >= 0 && pt.y < 1);
          const inVent = inside && x >= Math.round(72 * scale) && x < Math.round(168 * scale)
            && y >= Math.round(92 * scale) && y < Math.round(200 * scale);
          if (inVent) vents[i] = 255;
          else if (inside) allowed[i] = 255;
          const v = inVent ? 24 : inside ? Math.round(176 - (x / width) * 14) : 250;
          data.set([v, v - 4, v - 10, 255], i * 4);
        }
      }
      return { raster: { width, height, data }, allowed, vents };
    };
    const working = makeMailbox(1);
    const native = makeMailbox(1.5);
    const wideLogo = { width: 120, height: 45, data: new Uint8Array(120 * 45 * 4) };
    for (let i = 0; i < 120 * 45; i++) wideLogo.data.set([22, 42, 118, 255], i * 4);

    const atlas: PartAtlas = {
      workingSize: working.raster, nativeSize: native.raster,
      listParts: () => ['front', 'vents'], listPicks: () => [], isReliable: () => true,
      getMask: (ref, grid, roi) => {
        if (!('part' in ref)) return null;
        const sc = grid === 'working' ? working : native;
        return cropMask(ref.part === 'front' ? sc.allowed : sc.vents, sc.raster.width, roi);
      },
    };
    const program: LayerProgram = {
      programId: 'angled-above-vents', sourceSha256: 'd'.repeat(64), steerEpoch: 0,
      intent: [], queries: [], attempts: [], post: [], reframe: null,
      pre: [{
        id: 'place-logo', kind: 'patch',
        where: { part: 'front' }, protect: { part: 'vents' },
        source: {
          asset: 'northwind',
          fit: 'mark',
          box: { left: 1800, top: 1150, right: 8200, bottom: 3050 },
        },
        detail: 'none',
      }],
    };
    const run = (src: Parameters<typeof runSource>[0], crop: RgbCrop, alpha: Uint8Array, ring: Uint8Array, stage?: Parameters<Parameters<typeof executeLayerProgram>[0]['runSource']>[4]) =>
      runSourceWithContext(src, crop, alpha, ring, { resolveAsset: () => wideLogo, fullPhoto: stage?.raster });

    const draft = await executeLayerProgram({
      program, atlas, target: 'preview', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    const retained = buildLayerProgramOperationRaster(draft);
    expect(retained.programSteps?.[0]?.kind === 'masked-patch' && retained.programSteps[0].patch.nativeReplay?.kind).toBe('surface-asset');
    const publication = await renderNativeLayerProgramPublication(
      native.raster, retained.programSteps!, AbortSignal.timeout(10_000), native.allowed,
    );
    const cold = await executeLayerProgram({
      program, atlas, target: 'native-keep', workingSource: working.raster, nativeSource: native.raster,
      cache: createLayerRenderCache(), resolveMatte: adaptResolveMatteForRunner(), runSource: run,
      writePermissionMask: { size: native.raster, alpha: native.allowed },
    });
    expect(publication.after.data).toEqual(cold.raster.data);
    let placedAboveVents = 0;
    for (let y = 0; y < native.raster.height; y++) {
      for (let x = 0; x < native.raster.width; x++) {
        const i = y * native.raster.width + x;
        const p = i * 4;
        const changed = publication.after.data[p] !== native.raster.data[p]
          || publication.after.data[p + 1] !== native.raster.data[p + 1]
          || publication.after.data[p + 2] !== native.raster.data[p + 2];
        if (!native.allowed[i] || native.vents[i]) {
          expect(changed).toBe(false);
        } else if (changed) {
          expect(y).toBeLessThan(Math.round(92 * 1.5));
          placedAboveVents++;
        }
      }
    }
    expect(placedAboveVents).toBeGreaterThan(2_000);
  }

  // 3. Notched L-shaped corner matte on flat contain shifts/scales a circular badge into the clear pocket
  // rather than cutting away its upper-right quadrant.
  {
    const width = 160, height = 160;
    const allowed = new Uint8Array(width * height);
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const inBox = x >= 16 && x < 144 && y >= 16 && y < 144;
        const inFlower = x >= 88 && y < 74;
        if (inBox && !inFlower) allowed[y * width + x] = 255;
        data.set(inFlower ? [232, 206, 62, 255] : [146, 52, 118, 255], (y * width + x) * 4);
      }
    }
    const badge = { width: 64, height: 64, data: new Uint8Array(64 * 64 * 4) };
    for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
      if (Math.hypot(x - 31.5, y - 31.5) <= 29) badge.data.set([210, 26, 30, 255], (y * 64 + x) * 4);
    }
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
    const ring = computeRing(allowed, width, height, 6);
    const res = await runSourceWithContext({ asset: 'badge-new', fit: 'contain' }, crop, allowed, ring, {
      resolveAsset: () => badge,
    });
    // Find bounding box of placed red badge pixels (R > 190, G < 50): it must stay symmetric (square aspect, unclipped).
    let minX = width, maxX = -1, minY = height, maxY = -1, redCount = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const p = (y * width + x) * 4;
        if (res.data[p]! > 190 && res.data[p + 1]! < 50) {
          minX = Math.min(minX, x); maxX = Math.max(maxX, x);
          minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          redCount++;
        }
      }
    }
    const bw = maxX - minX + 1;
    const bh = maxY - minY + 1;
    expect(bw).toBeGreaterThanOrEqual(45);
    expect(Math.abs(bw - bh)).toBeLessThanOrEqual(2);
    // An unclipped disk covers ~pi/4 (~0.785) of its bounding square; a corner-cut disk drops well below 0.70.
    expect(redCount / (bw * bh)).toBeGreaterThan(0.73);
  }

  // 4. High-MP surface (1600x1600) with a small box mark stays fast because surface lighting
  // is measured on the placed mark's local neighbourhood instead of blurring the whole panel.
  {
    const width = 1600, height = 1600;
    const allowed = new Uint8Array(width * height).fill(255);
    const data = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i++) data.set([150, 62, 118, 255], i * 4);
    const badge = { width: 80, height: 80, data: new Uint8Array(80 * 80 * 4) };
    for (let i = 0; i < 80 * 80; i++) badge.data.set([210, 26, 30, 255], i * 4);
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
    const t0 = performance.now();
    const placed = await runSourceWithContext(
      { asset: 'badge-new', fit: 'mark', box: { left: 7200, top: 1200, right: 8200, bottom: 2200 } },
      crop,
      allowed,
      new Uint8Array(width * height),
      { resolveAsset: () => badge, fullPhoto: crop },
    );
    const elapsedMs = performance.now() - t0;
    expect(elapsedMs).toBeLessThan(1500);
    // Placed pixel inside box changed; distant corner pixel remained byte-identical.
    expect(placed.data[(270 * width + 1230) * 4]!).toBeGreaterThan(190);
    expect(placed.data[(40 * width + 40) * 4]!).toBe(150);
  }
});
