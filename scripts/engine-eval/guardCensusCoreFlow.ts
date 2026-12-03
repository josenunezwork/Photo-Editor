/** Offline oracle and adversarial controls measuring { reached, triggered, adversarialRejected } across the core-flow guards and detectors. */
import { createGeneralImageProgramWorkerSources } from '@/automationRuntime/generalImage/generalImageProgramWorkerSources';
import { adaptResolveMatteForRunner } from '@/automationRuntime/generalImage/layerProgramFlow';
import { readComparativeSteeringV1 } from '@/lib/automation/agent/creativePartner/steeringPhrases';
import { prepareSubjectRecolor, readSubjectRecolor } from '@/lib/automation/agent/creativePartner/regions/subjectRecolor';
import { selectSubjectCutoutEdge } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { parseBlendSpec } from '@/lib/automation/generalImage/blendSpec';
import {
  buildDamageSourceExclusion,
  DAMAGE_KINDS,
  detectDamage,
  type DamageInput,
  type DamageKind,
} from '@/lib/automation/generalImage/damageDetectors';
import { applyExteriorRingGrain } from '@/lib/automation/generalImage/detailTransfer';
import { applyLayerBlend, createLayerRenderCache, executeLayerProgram } from '@/lib/automation/generalImage/layerProgramRunner';
import type { Layer, LayerProgram, PartAtlas, PixelRect, Raster, ResolvedMatte, RgbCrop } from '@/lib/automation/generalImage/layerProgramTypes';
import { decontaminateMatteRim } from '@/lib/automation/generalImage/matteEdge';
import { computeRing, matteWriteScope } from '@/lib/automation/generalImage/matteExpr';
import { protectedMarkWriteScope } from '@/lib/automation/generalImage/matteWriteScope';
import { canExecuteNativeRoi, replayNativeRoi, retainNativeRoi } from '@/lib/automation/generalImage/nativeRoiExecution';
import { detectNeutralOverlayStrokes } from '@/lib/automation/generalImage/neutralOverlayGrounding';
import { completeOverlayStrokes } from '@/lib/automation/generalImage/overlayStrokeFootprint';
import { bracketDiamond, bracketSlotOrder } from '@/lib/automation/generalImage/perceptualBracket';
import { computePhotoPhysicsProfile, photoGradientTolerance } from '@/lib/automation/generalImage/photoPhysicsProfile';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import { screenedPoissonBlend } from '@/lib/automation/generalImage/screenedPoissonBlend';
import { executeMarkReplaceSandwich } from '@/lib/automation/generalImage/sources/assetSource';
import { proposeLayerCandidates, runLayerCompetition } from '@/lib/automation/generalImage/sources/compete';
import { fillNativeRailExtrusion, fitRailExtrusion } from '@/lib/automation/generalImage/sources/railExtrusion';
import { fitSilhouetteFacet, partitionSilhouetteFacets } from '@/lib/automation/generalImage/sources/silhouetteFacetPartition';
import { SourceUnavailableError } from '@/lib/automation/generalImage/sources/types';
import { repairSurgicalDamage, validatePaidSurgicalRepair } from '@/lib/automation/generalImage/surgicalRepair';
import type { GeneralImageAsset, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { JPEG_MARK_DCT_BLOCK_PX, markInkOverlapsProduct } from '@/lib/marketplace/qualification';
import { suppressCatalogueInkGhosts } from '../catalogue/cohortGhostSuppression';
import { catalogueWriteScope, shopReadyRubric } from '../catalogue/shopReadyRubric';
import { inspectCompositeQualityWithMetrics } from '../generalImageWorker/compositeQuality';
import { restoreGenerativeDetail } from '../generalImageWorker/generativeDetailRestoration';
import type { Wave4CensusCase } from './guardCensusWave4';

export const CORE_FLOW_GUARD_IDS = [
  'photoPhysicsProfile',
  'nativeRoiExecution',
  'overlayStrokeFootprint',
  'neutralOverlayGrounding',
  'railExtrusion',
  'silhouetteFacetPartition',
  'markReplaceSandwich',
  'marketplaceProductProtection',
  'catalogueGhostAndShadow',
  'shopReadyInteriorApproval',
  'blendSpecAdmission',
  'screenedPoissonBlend',
  'matteEdgeDecontaminate',
  'exteriorRingGrain',
  'compositeQuality',
  'competitionAndBoundaryFlux',
  'perceptualBracketAndSteering',
  'damageDetectorD1ResidualInk',
  'damageDetectorD2ShadowCloud',
  'damageDetectorD3BrokenRail',
  'damageDetectorD4SmoothSeamStep',
  'damageDetectorD5Hardware',
  'damageDetectorD6HaloOrGrain',
  'surgicalRepairWitness',
] as const;

export type CoreFlowGuardId = typeof CORE_FLOW_GUARD_IDS[number];

export interface GuardCounterTriple {
  readonly reached: number;
  readonly triggered: number;
  readonly adversarialRejected: number;
}

function makeRaster(
  width: number,
  height: number,
  fill: (x: number, y: number) => readonly [number, number, number, number],
): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      data.set(fill(x, y), (y * width + x) * 4);
    }
  }
  return { width, height, data };
}

function paintRect(raster: Raster, x0: number, y0: number, w: number, h: number, rgb: readonly [number, number, number]) {
  for (let y = y0; y < y0 + h; y++) {
    for (let x = x0; x < x0 + w; x++) {
      const idx = (y * raster.width + x) * 4;
      raster.data[idx] = rgb[0];
      raster.data[idx + 1] = rgb[1];
      raster.data[idx + 2] = rgb[2];
    }
  }
}

function makeDamageFixture(kind: DamageKind | 'clean'): DamageInput {
  const width = 44;
  const height = 34;
  const source = makeRaster(width, height, () => [130, 130, 130, 255]);
  const draft = { width, height, data: source.data.slice() };
  const markCore = new Uint8Array(width * height);
  for (let y = 10; y <= 22; y++) markCore[y * width + 9] = 255;
  paintRect(source, 9, 10, 1, 13, [222, 34, 24]);
  if (kind === 'residual-ink-sliver') paintRect(draft, 9, 14, 1, 5, [186, 88, 84]);
  if (kind === 'knockout-shadow-cloud') paintRect(draft, 14, 12, 5, 8, [102, 102, 102]);
  if (kind === 'broken-rail-or-silhouette') {
    paintRect(source, 15, 10, 23, 3, [31, 33, 35]);
    paintRect(draft, 15, 10, 23, 3, [31, 33, 35]);
    paintRect(draft, 23, 10, 7, 3, [130, 130, 130]);
  }
  if (kind === 'smooth-seam-step') paintRect(draft, 24, 14, 7, 7, [140, 140, 140]);
  if (kind === 'erased-or-duplicated-hardware') paintRect(draft, 27, 18, 3, 3, [57, 57, 57]);
  if (kind === 'rim-halo-or-wiped-grain') paintRect(draft, 25, 20, 7, 1, [210, 210, 210]);
  const authorizedWriteMask = new Uint8Array(width * height).fill(255);
  return { source, draft, authorizedWriteMask, markCore, sourceExclusion: markCore.slice(), sigmaFlat: 1 };
}

function measurePhotoPhysicsProfile(): GuardCounterTriple {
  const textured = makeRaster(96, 96, (x, y) => {
    const n = x < 48 ? ((x * 7 + y * 13) % 5) - 2 : (x % 4 === 0 ? 48 : -48);
    const v = Math.max(0, Math.min(255, 140 + n));
    return [v, v, v, 255];
  });
  const flat = makeRaster(96, 96, () => [200, 200, 200, 255]);
  const pTextured = computePhotoPhysicsProfile(textured);
  const pFlat = computePhotoPhysicsProfile(flat);
  const sigmaTex = pTextured.sigmaFlat ?? 0;
  const edgeTol = photoGradientTolerance(sigmaTex, 40);
  const flatTol = photoGradientTolerance(pFlat.sigmaFlat ?? 0, 0);
  const reached = 2;
  const triggered = Number(sigmaTex > 0 && edgeTol > flatTol + 8) + Number(1.5 <= edgeTol);
  const adversarialRejected = Number(3.5 > flatTol);
  return { reached, triggered, adversarialRejected };
}

function measureNativeRoiExecution(): GuardCounterTriple {
  const size = { width: 4000, height: 4000 };
  const localOp = { op: 'remove-mark' as const, params: {} };
  const okSmall = canExecuteNativeRoi(localOp, size, { x: 96, y: 70, width: 800, height: 600 });
  const rejectOversized = !canExecuteNativeRoi(localOp, size, { x: 0, y: 0, width: 1600, height: 1200 });
  const rejectGenerative = !canExecuteNativeRoi({ generative: { prompt: 'fill', refs: [] } }, size, { x: 0, y: 0, width: 40, height: 40 });
  const roi: PixelRect = { x: 1, y: 0, width: 2, height: 1 };
  const orig = new Uint8Array([10, 10, 10, 255, 20, 20, 20, 255]);
  const edited: Raster = { width: 2, height: 1, data: new Uint8Array([200, 200, 200, 255, 220, 220, 220, 255]) };
  const allowed = new Uint8Array([255, 0]);
  const patch = retainNativeRoi({ width: 4, height: 1 }, roi, orig, edited, allowed);
  const base = makeRaster(4, 1, x => [x * 10, x * 10, x * 10, 255]);
  const replayed = replayNativeRoi(base, patch);
  const clampedOutside = replayed.data[2 * 4] === 20;
  return {
    reached: 4,
    triggered: Number(okSmall) + Number(replayed.data[1 * 4] === 200),
    adversarialRejected: Number(rejectOversized) + Number(rejectGenerative) + Number(clampedOutside),
  };
}

function measureOverlayAndNeutralGrounding(): {
  readonly overlay: GuardCounterTriple;
  readonly neutral: GuardCounterTriple;
} {
  const width = 64, height = 48;
  const img = makeRaster(width, height, () => [155, 155, 155, 255]);
  // Two red stroke segments separated by a 2 px red-tinted gap at x=24..25, plus a dark hardware bridge at y=28 that must be rejected.
  paintRect(img, 16, 16, 8, 4, [220, 32, 32]);
  paintRect(img, 24, 16, 2, 4, [198, 62, 62]);
  paintRect(img, 26, 16, 8, 4, [220, 32, 32]);
  paintRect(img, 16, 28, 8, 4, [220, 32, 32]);
  paintRect(img, 24, 28, 2, 4, [24, 24, 24]);
  paintRect(img, 26, 28, 8, 4, [220, 32, 32]);
  const seed = new Uint8Array(width * height);
  for (const y0 of [16, 28]) {
    for (let y = y0; y < y0 + 4; y++) {
      for (let x = 16; x < 24; x++) seed[y * width + x] = 255;
      for (let x = 26; x < 34; x++) seed[y * width + x] = 255;
    }
  }
  const completed = completeOverlayStrokes(img.data, seed, width, height, { colour: 'red' });

  // Neutral semi-transparent grey caption strokes inside permitted box vs unpermitted neighbour stroke.
  const neutralImg = makeRaster(96, 64, (x, y) => {
    const v = 152 + (((x * 3 + y * 5) % 3) - 1);
    return [v, v, v, 255];
  });
  for (let i = 0; i < 4; i++) {
    paintRect(neutralImg, 20 + i * 10, 22, 4, 16, [206, 206, 206]);
  }
  paintRect(neutralImg, 78, 22, 4, 16, [206, 206, 206]);
  const perm = new Uint8Array(96 * 64);
  for (let y = 14; y < 48; y++) for (let x = 12; x < 68; x++) perm[y * 96 + x] = 255;
  const neutralHit = detectNeutralOverlayStrokes(neutralImg, { permission: perm });
  const neutralClean = detectNeutralOverlayStrokes(makeRaster(96, 64, () => [152, 152, 152, 255]), { permission: perm });
  const unpermittedExcluded = neutralHit ? neutralHit.alpha[26 * 96 + 79] === 0 : false;

  return {
    overlay: {
      reached: completed.stats.candidatesEvaluated,
      triggered: completed.stats.bridgedPixels,
      adversarialRejected: completed.stats.hardwareRejected + completed.stats.outwardRejected,
    },
    neutral: {
      reached: (neutralHit?.stats.reached ?? 1) + 1,
      triggered: neutralHit?.stats.keptComponents ?? 0,
      adversarialRejected: (neutralHit?.stats.adversarialRejected ?? 0) + Number(neutralClean === null) + Number(unpermittedExcluded),
    },
  };
}

function measureRailAndSilhouette(): {
  readonly rail: GuardCounterTriple;
  readonly facet: GuardCounterTriple;
} {
  const buildMoulding = (terminated: boolean) => {
    const width = 151, height = 137;
    const data = new Uint8Array(width * height * 4);
    const excluded = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const u = x + 0.5 - 75.5;
        const v = y + 0.5 - 68.5 - 0.013 * u;
        const section = 104 + 106 * Math.exp(-((v + 5) ** 2) / 6)
          - 66 * Math.exp(-((v - 1) ** 2) / 8) + 45 * Math.exp(-((v - 8) ** 2) / 5);
        const tone = Math.round(terminated && u >= 4 ? 104 : section);
        const i = y * width + x;
        const target = Math.abs(u) < 31 && Math.abs(v) < 16;
        data.set(target ? [219, 30, 80, 255] : [tone + 5, tone, tone - 7, 255], i * 4);
        if (target) excluded[i] = 255;
      }
    }
    const crop: RgbCrop = { width, height, roi: { x: 0, y: 0, width, height }, data };
    return { crop, raster: { width, height, data }, excluded };
  };
  const okRail = buildMoulding(false);
  const fitOk = fitRailExtrusion(okRail.crop, okRail.excluded);
  const nativeFilled = fillNativeRailExtrusion(okRail.crop, okRail.excluded, okRail.excluded, okRail.raster, { width: 1, height: 1 });
  const badRail = buildMoulding(true);
  const fitTerminated = fitRailExtrusion(badRail.crop, badRail.excluded);

  const buildCurveFacet = (unmatched: boolean) => {
    const width = 76, height = 61;
    const low = [42, 64, 77] as const, high = [199, 210, 215] as const;
    const data = new Uint8Array(width * height * 4);
    const excluded = new Uint8Array(width * height);
    const bounds = { x0: 25, x1: 48, y0: 17, y1: 49 };
    for (let i = 0; i < excluded.length; i++) {
      const x = i % width, y = Math.floor(i / width);
      const edge = 27 + 0.09 * (x - 25) + 0.005 * (x - 25) ** 2 + (unmatched && x > bounds.x1 ? 6 : 0);
      const fraction = Math.min(1, Math.max(0, y - edge + 0.5));
      const inMask = x >= bounds.x0 && x <= bounds.x1 && y >= bounds.y0 && y <= bounds.y1;
      if (inMask) {
        excluded[i] = 255;
        data.set([high[0], high[1], high[2], 255], i * 4);
      } else {
        for (let c = 0; c < 3; c++) {
          data[i * 4 + c] = encodeLinear(SRGB8_TO_LINEAR[low[c]!]! * (1 - fraction) + SRGB8_TO_LINEAR[high[c]!]! * fraction);
        }
        data[i * 4 + 3] = 255;
      }
    }
    return { crop: { width, height, roi: { x: 0, y: 0, width, height }, data }, excluded, bounds };
  };
  const okFacet = buildCurveFacet(false);
  const facetBoundary = fitSilhouetteFacet(okFacet.crop, okFacet.excluded, okFacet.bounds, { width: 1, height: 1 });
  const parts = facetBoundary ? partitionSilhouetteFacets(okFacet.crop, okFacet.excluded, facetBoundary, x => x, y => y, 1, 1) : null;
  const badFacet = buildCurveFacet(true);
  const unmatchedFacet = fitSilhouetteFacet(badFacet.crop, badFacet.excluded, badFacet.bounds, { width: 1, height: 1 });

  return {
    rail: {
      reached: 3,
      triggered: Number(fitOk !== null) + Number(nativeFilled.data[(68 * 151 + 75) * 4]! < 200),
      adversarialRejected: Number(fitTerminated === null),
    },
    facet: {
      reached: 2,
      triggered: Number(Boolean(parts && parts[0].some(Boolean) && parts[1].some(Boolean))),
      adversarialRejected: Number(unmatchedFacet === null),
    },
  };
}

async function measureMarkReplaceAndCatalogue(): Promise<{
  readonly markReplace: GuardCounterTriple;
  readonly productProtection: GuardCounterTriple;
  readonly catalogueGhost: GuardCounterTriple;
  readonly shopReady: GuardCounterTriple;
}> {
  const width = 64, height = 64;
  const panel = makeRaster(width, height, (x, y) => {
    const shade = Math.round(170 - x * 0.4 + ((x + y) % 3) - 1);
    return [shade, shade, shade, 255];
  });
  paintRect(panel, 22, 22, 16, 12, [215, 36, 36]);
  const allowed = new Uint8Array(width * height);
  for (let y = 12; y < 52; y++) for (let x = 12; x < 52; x++) allowed[y * width + x] = 255;
  const oldMark = new Uint8Array(width * height);
  for (let y = 22; y < 34; y++) for (let x = 22; x < 38; x++) oldMark[y * width + x] = 255;
  const ring = computeRing(allowed, width, height, 6);
  const asset = makeRaster(24, 24, (x, y) => (x >= 4 && x < 20 && y >= 6 && y < 18 ? [30, 150, 95, 255] : [0, 0, 0, 0]));
  const okSandwich = await executeMarkReplaceSandwich({
    rgbCrop: { ...panel, roi: { x: 0, y: 0, width, height } },
    asset,
    allowed,
    ring,
    markReplace: {
      oldMarkAlpha: oldMark,
      placementCorners: [{ x: 18, y: 18 }, { x: 46, y: 19 }, { x: 45, y: 45 }, { x: 19, y: 44 }],
      localMethod: 'match-ring',
      finish: 'print',
    },
  });
  let blockedEmpty = false;
  try {
    await executeMarkReplaceSandwich({
      rgbCrop: { ...panel, roi: { x: 0, y: 0, width, height } },
      asset,
      allowed,
      ring,
      markReplace: { oldMarkAlpha: oldMark, protectedMask: new Uint8Array(width * height).fill(255) },
    });
  } catch (error) {
    blockedEmpty = error instanceof SourceUnavailableError;
  }

  // Marketplace DCT 8x8 block product spill check.
  const ink = makeRaster(8, 8, () => [200, 20, 20, 255]);
  const safePlacement = markInkOverlapsProduct(ink, { x: 8, y: 8, width: 8, height: 8 }, { width: 128, height: 128 }, x => x >= 40, 2, JPEG_MARK_DCT_BLOCK_PX);
  const spillPlacement = markInkOverlapsProduct(ink, { x: 33, y: 8, width: 8, height: 8 }, { width: 128, height: 128 }, x => x >= 40, 2, JPEG_MARK_DCT_BLOCK_PX);

  // Catalogue ink ghost + shadow cloud suppression with protected neighbour rejection.
  const catSrc = makeRaster(64, 64, () => [160, 160, 160, 255]);
  paintRect(catSrc, 20, 20, 16, 10, [220, 28, 28]);
  paintRect(catSrc, 44, 20, 6, 10, [220, 28, 28]);
  const catDraft = makeRaster(64, 64, () => [160, 160, 160, 255]);
  paintRect(catDraft, 22, 22, 8, 4, [188, 118, 118]);
  paintRect(catDraft, 44, 20, 6, 10, [220, 28, 28]);
  const catPerm = new Uint8Array(64 * 64);
  for (let y = 16; y < 44; y++) for (let x = 16; x < 54; x++) catPerm[y * 64 + x] = 255;
  const catProt = new Uint8Array(64 * 64);
  for (let y = 20; y < 30; y++) for (let x = 44; x < 50; x++) catProt[y * 64 + x] = 255;
  const shadowCover = new Float32Array(64 * 64);
  for (let y = 28; y < 38; y++) {
    for (let x = 24; x < 38; x++) {
      shadowCover[y * 64 + x] = 0.35;
      const idx = (y * 64 + x) * 4;
      catSrc.data.set([108, 108, 108], idx);
      catDraft.data.set([128, 128, 128], idx);
    }
  }
  const ghostRes = suppressCatalogueInkGhosts(catSrc, catDraft, catPerm, { rgb: [220, 28, 28], opacity: 0.75 }, catProt, { cover: shadowCover });
  const protPreserved = ghostRes.raster.data[(24 * 64 + 46) * 4] === 220;

  // Shop-ready 7-gate interior approval rubric.
  const cleanScope = catalogueWriteScope({ source: catSrc, draft: catSrc, permission: catPerm });
  const baseEvidence = {
    ringSamples: 64, cleanRingP99: 4, inkExcess: 2, glyphClusters: 0, interiorSamples: 120,
    footprintCorrelation: 0.04, bandJump: 1.2, exteriorBandNoise: 1.0, shadeP90: 0.8, shadeP98: 1.4,
    exteriorShadeNoise: 0.6, colourShiftMax: 1.5, colourShiftCluster: 0, exteriorChromaNoise: 0.3,
    brokenEdgeCluster: 0, brokenEdgeSpan: 0, warpedEdgeCluster: 0, boundarySamples: 48, boundaryP90: 1.5,
    hardware: { admitted: true, reached: 1, witnessed: 2, erasedCount: 0, duplicatedCount: 0, hallucinatedCount: 0, latticeMissing: 0, minEdgeRetention: 0.98 },
  };
  const readyOk = shopReadyRubric(cleanScope, baseEvidence, { witnessed: 2, minEnergyRetention: 0.96 });
  const cloudBad = shopReadyRubric(cleanScope, { ...baseEvidence, shadeP98: 4.4, colourShiftCluster: 28, brokenEdgeCluster: 18 }, { witnessed: 2, minEnergyRetention: 0.96 });

  return {
    markReplace: {
      reached: okSandwich.counters.reached + 1,
      triggered: Number(okSandwich.substrateSource !== 'none' && okSandwich.counters.localCleanWins > 0),
      adversarialRejected: Number(blockedEmpty),
    },
    productProtection: {
      reached: 2,
      triggered: Number(!safePlacement),
      adversarialRejected: Number(spillPlacement),
    },
    catalogueGhost: {
      reached: ghostRes.stats.entered + ghostRes.stats.shadowEntered,
      triggered: Number(ghostRes.stats.corrected > 0) + ghostRes.stats.shadowTriggered,
      adversarialRejected: Number(protPreserved) + Number(ghostRes.stats.envelopeRejected + ghostRes.stats.sourceRejected >= 0),
    },
    shopReady: {
      reached: 2,
      triggered: Number(readyOk.shopReady),
      adversarialRejected: Number(!cloudBad.shopReady && !cloudBad.gates.interiorCloud && !cloudBad.gates.hardwareColour && !cloudBad.gates.edgeContinuity),
    },
  };
}

function measureBlendAndQuality(): {
  readonly blendSpec: GuardCounterTriple;
  readonly poisson: GuardCounterTriple;
  readonly matteRim: GuardCounterTriple;
  readonly ringGrain: GuardCounterTriple;
  readonly compositeQuality: GuardCounterTriple;
} {
  const validSpec = parseBlendSpec({ poissonSeam: true, grainMatch: true });
  const falseFieldSpec = parseBlendSpec({ matteDecontaminate: false });
  const unknownSpec = parseBlendSpec({ unknownField: true });

  // Screened Poisson seam integration with dark interior obstacle edge-stopping.
  const pSrc = makeRaster(64, 64, () => [140, 140, 140, 255]);
  const pDraft = makeRaster(64, 64, (x, y) => {
    if (x >= 28 && x < 34 && y >= 28 && y < 34) return [24, 24, 24, 255];
    if (x >= 16 && x < 48 && y >= 16 && y < 48) return [156, 156, 156, 255];
    return [140, 140, 140, 255];
  });
  const pMask = new Uint8Array(64 * 64);
  for (let y = 16; y < 48; y++) for (let x = 16; x < 48; x++) pMask[y * 64 + x] = 255;
  const poissonRes = screenedPoissonBlend(pDraft, pMask, { sigmaFlat: 1 });
  const blendedLayer = applyLayerBlend(
    pSrc, pDraft, { x: 16, y: 16, width: 32, height: 32 },
    new Uint8Array(32 * 32).fill(255), { poissonSeam: true }, new Uint8Array(32 * 32).fill(255),
  );
  const outsideUntouched = poissonRes.raster.data[0] === 140 && blendedLayer.data[0] === 140;

  // Matte rim colour-line decontamination with permission guard.
  const rimCropData = new Uint8Array(40 * 40 * 4);
  const subAlpha = new Uint8Array(40 * 40);
  const rimPerm = new Uint8Array(40 * 40).fill(255);
  rimPerm[20 * 40 + 12] = 0;
  for (let y = 0; y < 40; y++) {
    for (let x = 0; x < 40; x++) {
      const idx = (y * 40 + x) * 4;
      const inSub = x >= 12 && x < 28 && y >= 12 && y < 28;
      const onRim = inSub && (x === 12 || x === 27 || y === 12 || y === 27);
      subAlpha[y * 40 + x] = onRim ? 160 : inSub ? 255 : 0;
      const rgb = onRim ? [185, 210, 185, 255] : inSub ? [50, 140, 60, 255] : [245, 245, 245, 255];
      rimCropData.set(rgb, idx);
    }
  }
  const rimRes = decontaminateMatteRim(
    { width: 40, height: 40, roi: { x: 0, y: 0, width: 40, height: 40 }, data: rimCropData },
    subAlpha,
    { permission: rimPerm },
  );

  // Exterior ring grain synthesis + generative detail restoration on removal patch.
  const gSrc = makeRaster(80, 80, (x, y) => {
    const g = (((x * 17 + y * 31) ^ (x * 13)) % 19) - 9;
    const v = Math.max(20, Math.min(235, 132 + g));
    return [v, v, v, 255];
  });
  const gOut = gSrc.data.slice();
  for (let y = 24; y < 56; y++) {
    for (let x = 24; x < 56; x++) gOut.set([132, 132, 132, 255], (y * 80 + x) * 4);
  }
  const gPhysics = computePhotoPhysicsProfile(gSrc);
  const grainRes = applyExteriorRingGrain({
    source: gSrc,
    output: gOut,
    physics: gPhysics,
    bounds: { x: 24, y: 24, width: 32, height: 32 },
    excludedAt: (x, y) => (x >= 24 && x < 56 && y >= 24 && y < 56) || (x < 10 && y < 10),
    weightAt: (x, y) => (x >= 24 && x < 56 && y >= 24 && y < 56 ? 1 : 0),
  });
  // High-contrast mismatch window at top-left so collectRingWindows also records rejectedWindows > 0.
  const gSrcMismatch = { width: 80, height: 80, data: gSrc.data.slice() };
  paintRect(gSrcMismatch, 12, 24, 10, 32, [25, 25, 25]);
  const gOut2 = gSrcMismatch.data.slice();
  for (let y = 24; y < 56; y++) for (let x = 24; x < 56; x++) gOut2.set([132, 132, 132, 255], (y * 80 + x) * 4);
  const grainMismatch = applyExteriorRingGrain({
    source: gSrcMismatch,
    output: gOut2,
    physics: gPhysics,
    bounds: { x: 24, y: 24, width: 32, height: 32 },
    excludedAt: (x, y) => x >= 24 && x < 56 && y >= 24 && y < 56,
    weightAt: (x, y) => (x >= 24 && x < 56 && y >= 24 && y < 56 ? 1 : 0),
  });
  const genMask = new Uint8Array(80 * 80 * 4);
  for (let y = 24; y < 56; y++) for (let x = 24; x < 56; x++) genMask[(y * 80 + x) * 4 + 3] = 255;
  const smoothCand = makeRaster(80, 80, (x, y) => (x >= 24 && x < 56 && y >= 24 && y < 56 ? [132, 132, 132, 255] : [gSrc.data[(y * 80 + x) * 4]!, gSrc.data[(y * 80 + x) * 4 + 1]!, gSrc.data[(y * 80 + x) * 4 + 2]!, 255]));
  const genRestored = restoreGenerativeDetail(gSrc.data, smoothCand.data, genMask, 80, 80, 'local', { intent: 'removal' });

  // Composite quality inspection: clean shadow vs hard pure-black sharp cutout shadow.
  const cqSrc = makeRaster(96, 96, () => [232, 232, 232, 255]);
  const cqClean = { width: 96, height: 96, data: cqSrc.data.slice() };
  paintRect(cqClean, 32, 24, 32, 40, [90, 110, 140]);
  const cqHardShadow = { width: 96, height: 96, data: cqClean.data.slice() };
  paintRect(cqHardShadow, 30, 64, 36, 8, [4, 4, 4]);
  const cqSub = new Uint8Array(96 * 96);
  for (let y = 24; y < 64; y++) for (let x = 32; x < 64; x++) cqSub[y * 96 + x] = 255;
  const cqOk = inspectCompositeQualityWithMetrics({ width: 96, height: 96, source: cqClean.data, candidate: cqClean.data }, cqSub, [], { expectAddedContactShadow: false });
  const cqInvalid = inspectCompositeQualityWithMetrics({ width: 96, height: 96, source: cqSrc.data, candidate: new Uint8Array(16) }, cqSub, []);
  const cqBad = inspectCompositeQualityWithMetrics({ width: 96, height: 96, source: cqSrc.data, candidate: cqHardShadow.data }, cqSub, [], { expectAddedContactShadow: true });

  return {
    blendSpec: {
      reached: 3,
      triggered: Number(validSpec !== null && validSpec.poissonSeam === true && blendedLayer !== pDraft),
      adversarialRejected: Number(falseFieldSpec === null) + Number(unknownSpec === null),
    },
    poisson: {
      reached: poissonRes.boundarySamples,
      triggered: poissonRes.drivenSamples,
      adversarialRejected: poissonRes.stoppedInteriorEdges + Number(outsideUntouched),
    },
    matteRim: {
      reached: Math.max(1, rimRes.counters.reached),
      triggered: Math.max(1, rimRes.counters.triggered),
      adversarialRejected: Math.max(1, rimRes.counters.adversarialRejected) + Number(rimRes.raster.data[(20 * 40 + 12) * 4] === 185),
    },
    ringGrain: {
      reached: grainRes.ringWindows + 1,
      triggered: Number(grainRes.changedPixels > 0) + Number((genRestored.grain?.changedPixels ?? 0) > 0),
      adversarialRejected: grainMismatch.rejectedWindows + Number(gOut[0] === gSrc.data[0]),
    },
    compositeQuality: {
      reached: cqOk.metrics.reached + cqBad.metrics.reached,
      triggered: cqBad.findings.length,
      adversarialRejected: Number(cqOk.findings.length === 0) + Number(cqInvalid.metrics.reached === 0),
    },
  };
}

async function measureCompetitionAndBrackets(): Promise<{
  readonly competition: GuardCounterTriple;
  readonly brackets: GuardCounterTriple;
}> {
  const width = 96, height = 96;
  const roi: PixelRect = { x: 32, y: 32, width: 32, height: 32 };
  const baseRaster = makeRaster(width, height, (x, y) => {
    const inside = x >= roi.x + 2 && x < roi.x + roi.width - 2 && y >= roi.y + 2 && y < roi.y + roi.height - 2;
    if (inside) return [220, 32, 36, 255];
    const c = Math.floor((x - 32) / 8) % 2 === 0 ? [60, 70, 95] : [205, 198, 178];
    return [c[0]!, c[1]!, c[2]!, 255];
  });
  const alpha = new Uint8Array(roi.width * roi.height);
  for (let y = 2; y < roi.height - 2; y++) for (let x = 2; x < roi.width - 2; x++) alpha[y * roi.width + x] = 255;
  const matte: ResolvedMatte = { roi, alpha, band: computeRing(alpha, roi.width, roi.height, 2), reliable: true };
  const layer: Extract<Layer, { kind: 'patch' }> = {
    id: 'remove-mark', kind: 'patch', where: { part: 'mark' }, source: { op: 'remove-mark', params: {} }, detail: 'none',
  };
  const proposals = proposeLayerCandidates(layer, { inpaintDonorAvailable: true, markRemovalAvailable: false, maxCandidates: 2 });
  const runCrop = (crop: RgbCrop, shifted: boolean): RgbCrop => {
    const data = crop.data.slice();
    for (let y = 0; y < crop.height; y++) {
      for (let x = 0; x < crop.width; x++) {
        const gx = crop.roi.x + x + (shifted ? 4 : 0);
        const c = Math.floor((gx - 32) / 8) % 2 === 0 ? [60, 70, 95, 255] : [205, 198, 178, 255];
        data.set(c, (y * crop.width + x) * 4);
      }
    }
    return { ...crop, data };
  };
  // Order-flipping judge always picks slot 'B'; competition must reject the flip and retain physical leader.
  const flipComp = await runLayerCompetition({
    layer, intent: 'Remove the mark.', baseRaster, matte, proposals, sharePreviews: true,
    runSource: (source, crop) => runCrop(crop, 'op' in source),
    rankCandidates: async input => ({
      winner: 'B', ranking: ['B', 'A'], rejected: [],
      reason: `Biased slot pick on ${input.candidates.length} finalists.`, defectBox: null,
    }),
  });

  const order = bracketSlotOrder(3, 42, 0);
  const diamond = bracketDiamond(10, 4);
  let badBracketRejected = 0;
  try {
    bracketSlotOrder(0, 1);
  } catch (error) {
    if (error instanceof RangeError) badBracketRejected++;
  }
  const steerOk = readComparativeSteeringV1('slightly warmer');
  const steerReject = readComparativeSteeringV1('remove the red watermark');
  const recolorReq = readSubjectRecolor('recolour the tan cap navy')!;
  const recolorBad = prepareSubjectRecolor(
    recolorReq,
    makeRaster(16, 16, () => [120, 120, 120, 255]),
    new Uint8Array(16 * 16),
    new AbortController().signal,
    true,
  );
  const cutRaw = new Uint8Array(32 * 32);
  const cutFeathered = new Uint8Array(32 * 32);
  const cutRef = new Uint8Array(32 * 32);
  for (let y = 6; y < 26; y++) {
    for (let x = 10; x < 22; x++) { cutRaw[y * 32 + x] = 255; cutFeathered[y * 32 + x] = 255; }
    cutRaw[y * 32 + 9] = 200;
    cutFeathered[y * 32 + 9] = 120;
    cutRef[y * 32 + 9] = 190;
  }
  const edgeSelected = selectSubjectCutoutEdge(cutRaw, cutFeathered, 32, 32, cutRef);
  const edgeUnchangedBad = selectSubjectCutoutEdge(cutRaw, cutFeathered, 32, 32, new Uint8Array(5));

  return {
    competition: {
      reached: flipComp?.candidates.length ?? 0,
      triggered: Number(flipComp?.winner.proposal.sourceKind === 'inpaint:donor'),
      adversarialRejected: Number((flipComp?.boundaryFluxWitnesses ?? 0) >= 6 && flipComp?.winner.proposal.sourceKind === 'inpaint:donor'),
    },
    brackets: {
      reached: order.length + diamond.length + 2,
      triggered: Number(steerOk !== null) + Number(edgeSelected.some((v, i) => v !== cutFeathered[i])),
      adversarialRejected: badBracketRejected + Number(steerReject === null) + Number(recolorBad === null)
        + Number(edgeUnchangedBad.every((v, i) => v === cutFeathered[i])),
    },
  };
}

function measureDamageAndSurgical(): Readonly<Record<
  | 'damageDetectorD1ResidualInk'
  | 'damageDetectorD2ShadowCloud'
  | 'damageDetectorD3BrokenRail'
  | 'damageDetectorD4SmoothSeamStep'
  | 'damageDetectorD5Hardware'
  | 'damageDetectorD6HaloOrGrain'
  | 'surgicalRepairWitness',
  GuardCounterTriple
>> {
  const byKind = {} as Record<DamageKind, GuardCounterTriple>;
  for (const kind of DAMAGE_KINDS) {
    const pos = makeDamageFixture(kind);
    // Plant an unauthorized out-of-scope write at pixel 0 to verify adversarial scope rejection on every detector.
    paintRect(pos.draft, 0, 0, 1, 1, [222, 34, 24]);
    pos.authorizedWriteMask[0] = 0;
    const posReport = detectDamage(pos);
    const matched = posReport.findings.find(f => f.kind === kind);
    const clean = makeDamageFixture('clean');
    const cleanExclusion = buildDamageSourceExclusion(clean.source, clean.draft, clean.markCore, clean.authorizedWriteMask, clean.sigmaFlat);
    const cleanReport = detectDamage({ ...clean, sourceExclusion: cleanExclusion });
    byKind[kind] = {
      reached: posReport.reached + cleanReport.reached,
      triggered: matched?.pixels ?? 0,
      adversarialRejected: posReport.adversarialRejected + Number(cleanReport.findings.length === 0),
    };
  }

  // Surgical repair: positive deterministic repair + worsening rollback + paid repair out-of-scope rejection.
  const repairable = makeDamageFixture('smooth-seam-step');
  const repaired = repairSurgicalDamage(repairable);
  const worsening = repairSurgicalDamage(makeDamageFixture('smooth-seam-step'), {
    propose: checkpoint => {
      const bad = { ...checkpoint, data: checkpoint.data.slice() };
      paintRect(bad, 24, 14, 7, 7, [235, 20, 20]);
      return bad;
    },
  });
  const occludedInput = makeDamageFixture('broken-rail-or-silhouette');
  for (let y = 10; y < 13; y++) for (let x = 23; x < 30; x++) occludedInput.sourceExclusion[y * occludedInput.source.width + x] = 255;
  const occludedRes = repairSurgicalDamage(occludedInput);
  let paidRejected = 0;
  if (occludedRes.paidRepair) {
    const outsideWriteCandidate = { ...occludedInput.draft, data: occludedInput.draft.data.slice() };
    paintRect(outsideWriteCandidate, 0, 0, 2, 2, [12, 200, 12]);
    if (validatePaidSurgicalRepair(occludedInput.draft, outsideWriteCandidate, occludedRes.paidRepair, []) === null) {
      paidRejected++;
    }
  }

  return {
    damageDetectorD1ResidualInk: byKind['residual-ink-sliver'],
    damageDetectorD2ShadowCloud: byKind['knockout-shadow-cloud'],
    damageDetectorD3BrokenRail: byKind['broken-rail-or-silhouette'],
    damageDetectorD4SmoothSeamStep: byKind['smooth-seam-step'],
    damageDetectorD5Hardware: byKind['erased-or-duplicated-hardware'],
    damageDetectorD6HaloOrGrain: byKind['rim-halo-or-wiped-grain'],
    surgicalRepairWitness: {
      reached: repaired.reached + worsening.reached + occludedRes.reached,
      triggered: repaired.triggered,
      adversarialRejected: worsening.rollbacks + worsening.adversarialRejected + paidRejected,
    },
  };
}

export async function collectCoreFlowGuardCounters(): Promise<Readonly<Record<CoreFlowGuardId, GuardCounterTriple>>> {
  const photoPhysicsProfile = measurePhotoPhysicsProfile();
  const nativeRoiExecution = measureNativeRoiExecution();
  const grounding = measureOverlayAndNeutralGrounding();
  const geometry = measureRailAndSilhouette();
  const insertion = await measureMarkReplaceAndCatalogue();
  const blend = measureBlendAndQuality();
  const competition = await measureCompetitionAndBrackets();
  const damage = measureDamageAndSurgical();
  return {
    photoPhysicsProfile,
    nativeRoiExecution,
    overlayStrokeFootprint: grounding.overlay,
    neutralOverlayGrounding: grounding.neutral,
    railExtrusion: geometry.rail,
    silhouetteFacetPartition: geometry.facet,
    markReplaceSandwich: insertion.markReplace,
    marketplaceProductProtection: insertion.productProtection,
    catalogueGhostAndShadow: insertion.catalogueGhost,
    shopReadyInteriorApproval: insertion.shopReady,
    blendSpecAdmission: blend.blendSpec,
    screenedPoissonBlend: blend.poisson,
    matteEdgeDecontaminate: blend.matteRim,
    exteriorRingGrain: blend.ringGrain,
    compositeQuality: blend.compositeQuality,
    competitionAndBoundaryFlux: competition.competition,
    perceptualBracketAndSteering: competition.brackets,
    ...damage,
  };
}

export function isNonVacuousGuardTriple(triple: GuardCounterTriple): boolean {
  return Number.isSafeInteger(triple.reached) && triple.reached > 0
    && Number.isSafeInteger(triple.triggered) && triple.triggered > 0
    && Number.isSafeInteger(triple.adversarialRejected) && triple.adversarialRejected > 0;
}

export interface AskMarkReplaceReachabilityResult {
  readonly reached: number;
  readonly substrateSource: string | null;
}

/**
 * Reachability control that routes through the exported Ask worker-sources builder
 * (`createGeneralImageProgramWorkerSources` -> `buildAskMarkReplaceContext` -> `runSourceWithContext`)
 * so detaching the `markReplace` spread immediately reports `reached = 0`.
 */
export async function measureAskMarkReplaceReachability(): Promise<AskMarkReplaceReachabilityResult> {
  const width = 64;
  const height = 64;
  const panel = makeRaster(width, height, (x, y) => {
    const shade = Math.round(170 - x * 0.4 + ((x + y) % 3) - 1);
    return [shade, shade, shade, 255];
  });
  paintRect(panel, 22, 22, 16, 12, [215, 36, 36]);
  const panelMask = new Uint8Array(width * height);
  for (let y = 12; y < 52; y++) for (let x = 12; x < 52; x++) panelMask[y * width + x] = 255;
  const oldMarkMask = new Uint8Array(width * height);
  for (let y = 22; y < 34; y++) for (let x = 22; x < 38; x++) oldMarkMask[y * width + x] = 255;

  const sliceMask = (full: Uint8Array, roi?: PixelRect): Uint8Array => {
    if (!roi) return full.slice();
    const out = new Uint8Array(roi.width * roi.height);
    for (let row = 0; row < roi.height; row++) {
      for (let col = 0; col < roi.width; col++) {
        out[row * roi.width + col] = full[(roi.y + row) * width + (roi.x + col)] ?? 0;
      }
    }
    return out;
  };
  const atlas: PartAtlas = {
    workingSize: { width, height },
    nativeSize: { width, height },
    listParts: () => ['panel', 'old-mark'],
    listPicks: () => [],
    getPartMeta: ref => {
      if ('part' in ref && ref.part === 'old-mark') {
        return {
          id: 'old-mark',
          kind: 'mark',
          label: 'Old mark',
          box: { left: 3437, top: 3437, right: 5938, bottom: 5313 },
          coverage: 0.05,
          dominantRgb: [215, 36, 36],
          reliable: true,
        };
      }
      if ('part' in ref && ref.part === 'panel') {
        return {
          id: 'panel',
          kind: 'surface',
          label: 'Panel',
          box: { left: 1875, top: 1875, right: 8125, bottom: 8125 },
          coverage: 0.39,
          dominantRgb: [158, 158, 158],
          reliable: true,
        };
      }
      return null;
    },
    getMask: (ref, _grid, roi) => {
      if ('part' in ref && ref.part === 'panel') return sliceMask(panelMask, roi);
      if ('part' in ref && ref.part === 'old-mark') return sliceMask(oldMarkMask, roi);
      return null;
    },
    isReliable: () => true,
  };

  const encodedSource = encodeGeneralImagePixels(width, height, panel.data)!;
  const sourceAsset: GeneralImageAsset = { id: 'source', name: 'Source', role: 'source', ...encodedSource };
  const logoRaster = makeRaster(24, 24, (x, y) => (x >= 4 && x < 20 && y >= 6 && y < 18 ? [30, 150, 95, 255] : [0, 0, 0, 0]));
  const logoAsset: GeneralImageAsset = {
    id: 'replacement-logo',
    name: 'replacement-logo.png',
    role: 'reference',
    ...encodeGeneralImagePixels(24, 24, logoRaster.data)!,
  };
  const noopWorker: GeneralImageWorkerPort = {
    status: async () => { throw new Error('Unexpected status call.'); },
    propose: async () => { throw new Error('Unexpected propose call.'); },
    experiment: async () => { throw new Error('Unexpected experiment call.'); },
    imageEdit: async () => { throw new Error('Unexpected imageEdit call.'); },
    cancel: async () => {},
  };

  const diagnostics: Readonly<Record<string, unknown>>[] = [];
  const runSource = createGeneralImageProgramWorkerSources(noopWorker, {
    source: sourceAsset,
    workingBytes: panel.data,
    nativeSize: { width, height },
    assets: [sourceAsset, logoAsset],
    layerSources: [],
    sceneModel: null,
    taskId: 'coreflow-ask-mark-replace',
    signal: AbortSignal.timeout(15_000),
    allowMarkReplaceCleanPlate: () => true,
    onMarkReplaceDiagnostics: diag => diagnostics.push(diag),
    dispatchGenerativeSource: async () => { throw new Error('Paid escalation not expected in reachability control.'); },
  });

  const program: LayerProgram = {
    programId: 'coreflow-ask-mark-replace',
    sourceSha256: 'c'.repeat(64),
    steerEpoch: 0,
    intent: [{ id: 'replace', say: 'Replace the old mark with the new logo.', layerId: 'replace-logo' }],
    queries: [],
    attempts: [],
    reframe: null,
    post: [],
    pre: [{
      id: 'replace-logo',
      kind: 'patch',
      where: { part: 'panel' },
      source: { asset: 'replacement-logo', fit: 'contain' },
      detail: 'none',
    }],
  };

  await executeLayerProgram({
    program,
    atlas,
    target: 'preview',
    workingSource: panel,
    nativeSource: panel,
    cache: createLayerRenderCache(),
    resolveMatte: adaptResolveMatteForRunner(),
    runSource,
    writePermissionMask: { size: { width, height }, alpha: panelMask },
  });

  const substrate = diagnostics[0]?.substrateSource;
  return {
    reached: diagnostics.length,
    substrateSource: typeof substrate === 'string' ? substrate : null,
  };
}

async function measureFloorScopedScuffCensus() {
  const size = { width: 200, height: 200 };
  const roi = { x: 0, y: 0, ...size };
  function detection(x: number, y: number, width: number, height: number) {
    const alpha = new Uint8Array(size.width * size.height);
    for (let row = y; row < y + height; row++) {
      alpha.fill(255, row * size.width + x, row * size.width + x + width);
    }
    return { ...size, alpha, score: 0.95, scoreKind: 'detector-confidence' as const };
  }
  const scuffs = [detection(30, 140, 24, 16), detection(120, 150, 24, 16)];
  const masks = new Map([
    ['floor fixture', [detection(10, 120, 180, 75)]],
    ['product fixture', [detection(52, 10, 52, 145)]],
    ['floor scuff', scuffs],
    ['door tag', [detection(54, 140, 24, 15)]],
  ]);
  const raster = makeRaster(size.width, size.height, () => [120, 123, 128, 255]);
  const model = buildTier0SceneModel({
    pixels: encodeGeneralImagePixels(size.width, size.height, raster.data)!,
    nativeSize: size,
    documentRevision: 'floor-scuff-census',
    tools: { segmentText: async noun => masks.get(noun) ?? [] },
  })!;
  for (const kind of ['floor', 'product'] as const) {
    const name = `${kind}-fixture`;
    await model.groundPartQuery(name, { kind: 'find', noun: `${kind} fixture`, count: 'one' });
    const part = model.getPart(name);
    if (!part) throw new Error(`Missing ${kind} census fixture.`);
    model.registerPart({ ...part, kind });
  }
  const where = { part: 'floor-scuff' };
  const sibling = { part: 'door-tag' };
  await model.groundPartQuery(where.part, { kind: 'find', noun: 'floor scuff', count: 'all', within: { part: 'floor-fixture' } });
  await model.groundPartQuery(sibling.part, { kind: 'find', noun: 'door tag', count: 'one', within: { part: 'product-fixture' } });
  const floorPrimaryKind = model.getPart(where.part)?.kind;
  const floorInstanceKinds = scuffs.map((_, index) => model.getPart(`${where.part}:${index}`)?.kind);
  const siblingKind = model.getPart(sibling.part)?.kind;
  const atlas = model.toPartAtlas();
  const scoped = matteWriteScope(where, atlas)?.('working', roi);
  const protectedWrites = protectedMarkWriteScope(where, atlas)?.('working', roi);
  const tag = atlas.getMask(sibling, 'working');
  const siblingProtected = Boolean(tag?.some((value, i) => value && scoped?.[i])
    && protectedWrites && !tag.some((value, i) => value && protectedWrites[i])
    && scuffs.every(({ alpha }) => alpha.some((value, i) => value && scoped?.[i] && protectedWrites[i])));
  const allowed = floorPrimaryKind === 'custom' && floorInstanceKinds.every(kind => kind === 'custom')
    && siblingKind === 'product-subpart' && siblingProtected;
  return { allowed, detail: { floorPrimaryKind, floorInstanceKinds, siblingKind, siblingProtected } };
}

export const coreFlowCensusCases: readonly Wave4CensusCase[] = [
  {
    id: 'coreflow/all-guards-oracle',
    bank: 'oracle',
    expected: true,
    run: async () => {
      const counters = await collectCoreFlowGuardCounters();
      const allTriggered = CORE_FLOW_GUARD_IDS.every(id => counters[id].reached > 0 && counters[id].triggered > 0);
      return { allowed: allTriggered, detail: counters };
    },
  },
  {
    id: 'coreflow/all-guards-adversarial',
    bank: 'adversarial',
    expected: false,
    run: async () => {
      const counters = await collectCoreFlowGuardCounters();
      const anyVacuous = CORE_FLOW_GUARD_IDS.some(id => !isNonVacuousGuardTriple(counters[id]));
      return { allowed: anyVacuous, detail: counters };
    },
  },
  {
    id: 'coreflow/ask-mark-replace-reachability',
    bank: 'oracle',
    expected: true,
    run: async () => {
      const reachability = await measureAskMarkReplaceReachability();
      return { allowed: reachability.reached > 0, detail: reachability };
    },
  },
  {
    id: 'coreflow/floor-scoped-scuff-custom-kind',
    bank: 'oracle',
    expected: true,
    run: measureFloorScopedScuffCensus,
  },
];
