import { analyseLookPhoto } from '@/lib/automation/agent/creativePartner/lookPhotoAnalysis';
import { analyseLightBackground, type LightBackgroundMask } from '@/lib/automation/agent/creativePartner/lightBackground';
import { expandLightBackgroundMask, lightBackgroundLookMaskV1, lookRequestsMood } from '@/lib/automation/agent/creativePartner/lightBackgroundProduct';
import { shouldYieldAskSlice, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import { borderCouldBeStudioSweep, fillsClearPixels, readAskPhotoFacts, type AskPhotoFacts } from './askPhotoFacts';
import { canShadowProductCutout, documentIsFlatProductRasterV1 } from './creativePartnerProductDraft';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { askPreparationWorkerAvailable, askPreparationWorkerClient } from './askPreparationWorkerClient';
import { subjectPhotoModelKey, subjectPhotoContentKey } from '@/lib/selection/subjectPhotoKey';
import { ASK_STARTER_THUMBNAIL_CSS_PX } from '@/engine/askDraftPreview';
import type { DraftThumbnailSampler, ReadbackPixels } from '@/engine/Compositor';
import { creativeStreamedSourceShapeIsEligibleV1 } from '@/lib/automation/agent/creative/regions/regionalCorrectionAdmission';
import { classifyCreativePartnerExistingGraphV1 } from '@/lib/automation/agent/creativePartner/existingGraphAdmission';
import { CREATIVE_ASSIGNMENT_COMPILER_V1 } from '@/lib/automation/agent/creativePartner/ownedGraphCompiler';
import { autoCorrectionKind } from '@/lib/automation/agent/creativePartner/autoCorrectionRequest';
import {
  analysePhotoStatistics,
  type PhotoStatistics,
} from '@/lib/automation/agent/creativePartner/photoStatistics';
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { autoCorrection } from '@/lib/automation/agent/creativePartner/photoCorrection';
import type {
  CreativeAssignmentAttemptV1,
  CreativeAssignmentGraphV1,
  CreativeAssignmentOperationValueV1,
  CreativeAssignmentRegionV1,
  CreativeAssignmentSourceV1,
} from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { issueSubjectBackgroundCapabilityV1 } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundCapability';
import type { SubjectBackgroundStatus } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';
import {
  isBackgroundBlurOnlyRequestV1,
  readSubjectBackgroundRequest,
} from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundRequest';
import type { Document } from '@/model/Document';
import { askOnDeviceGraphV1, askOnDeviceServesV1 } from '@/ui/automation/agentRun/creative/partner/askOnDevice';
import { isAskWordReaderWarmV1, waitForAskWordReaderWarmV1 } from '@/ui/automation/agentRun/creative/partner/askWordReaderWarmup';
import {
  createCreativePartnerSelectionNeutralCompilerV1,
  creativePartnerDocumentWithoutSelectionV1,
  creativePartnerSelectionIdentityV1,
} from '@/ui/canvas/agent/creativePartnerSelectionContext';

export interface CreativePartnerStarterThumbnailRenderer {
  createDraftThumbnailSampler(document: Document, longEdge: number): DraftThumbnailSampler | null;
  getSourceRevision(layerId: string): number;
  readonly resources: Readonly<{
    getTexture(layerId: string): unknown;
    getMaskGeneration(layerId: string): number;
  }>;
}

export interface CreativePartnerStarterThumbnailSourceV1 {
  readonly document: Document;
  readonly renderer: CreativePartnerStarterThumbnailRenderer;
  readonly contentKey: string;
}

export interface AskStarterThumbnailItemV1 {
  readonly text: string;
  readonly group?: 'fixes' | 'moods' | 'finishing' | 'background';
}

export interface AskStarterWorkingCutoutV1 {
  readonly width: number;
  readonly height: number;
  readonly alpha: Uint8Array;
  readonly backgroundFeatureless: boolean;
}

export interface RenderAskStarterThumbnailsBatchInputV1 {
  readonly source: CreativePartnerStarterThumbnailSourceV1;
  readonly starters: readonly AskStarterThumbnailItemV1[];
  readonly subjectStarters?: readonly AskStarterThumbnailItemV1[];
  readonly peekSubjectCutout?: () => AskStarterWorkingCutoutV1 | null;
  readonly prepareSubjectCutout?: (signal: AbortSignal) => Promise<AskStarterWorkingCutoutV1 | null>;
  readonly getSubjectStatus?: () => SubjectBackgroundStatus | null;
  /** True when execution would ask the person to pick among multiple/ambiguous subjects instead of drafting. */
  readonly isSubjectAmbiguous?: () => boolean;
  /** True when on-device color-fill background replacement ("White background") can draft on this photo. */
  readonly canReplaceBackground?: (signal: AbortSignal) => Promise<boolean>;
  /** Captures the same 896 px preview sample `readProductSource` uses for the contact-shadow backdrop gate. */
  readonly captureShadowBackdropSample?: (signal: AbortSignal) => Promise<ReadbackPixels | null>;
  readonly dpr?: number;
  readonly sliceSize?: number;
  readonly peekPhotoStatistics?: () => PhotoStatistics | null;
  /** Awaits the host's 256 px photo statistics so Clean up and looks match execution instead of reading the 160 px tile. */
  readonly getPhotoStatistics?: (signal: AbortSignal) => Promise<PhotoStatistics | null>;
  readonly isCurrent?: () => boolean;
  readonly signal: AbortSignal;
  readonly encodePixels?: (pixels: ReadbackPixels) => string | null | Promise<string | null>;
  readonly onPlain?: (plainUrl: string) => void;
  readonly onFacts?: (facts: AskPhotoFacts) => void;
  readonly onLook: (starterText: string, url: string | null) => void;
  readonly onRanked?: (texts: readonly string[]) => void;
  readonly onSubjectStatus?: (status: 'ready' | 'no-subject' | 'unavailable') => void;
}

const SELECTION_NEUTRAL_COMPILER = createCreativePartnerSelectionNeutralCompilerV1(CREATIVE_ASSIGNMENT_COMPILER_V1);
const PHOTO_STATISTICS_MAX_EDGE = 256;
const DEFAULT_SLICE_SIZE = 1;

export function askStarterModelKey(document: Document): string {
  return subjectPhotoModelKey(document, creativePartnerSelectionIdentityV1(document.selection));
}

export function askStarterPhotoContentKey(
  document: Document,
  renderer: Pick<CreativePartnerStarterThumbnailRenderer, 'getSourceRevision' | 'resources'>,
): string {
  return subjectPhotoContentKey(document, renderer, creativePartnerSelectionIdentityV1(document.selection));
}

function uniqueThumbId(existingIds: ReadonlySet<string>, base: string): string {
  let candidate = base;
  let suffix = 1;
  while (existingIds.has(candidate)) {
    candidate = `${base}-${suffix}`;
    suffix += 1;
  }
  return candidate;
}

/**
 * Compiles `starterText` through the exact local planner and selection-neutral
 * owned-graph compiler used when clicking a starting point, so tile parameters
 * and document-unit scaling match the draft pixel-for-pixel.
 */
export function compileAskStarterDocumentV1(
  document: Document,
  starterText: string,
  photoStatistics: PhotoStatistics | null = null,
): Document | null {
  const correctionKind = autoCorrectionKind(starterText);
  if (correctionKind && photoStatistics && autoCorrection(photoStatistics, correctionKind).length === 0) {
    return document;
  }

  const starterPhoto = { documentId: document.id, width: document.width, height: document.height };
  const graph = askOnDeviceGraphV1(starterText, starterPhoto, photoStatistics);
  if (!graph) {
    return photoStatistics && askOnDeviceServesV1(starterText, starterPhoto, photoStatistics) ? document : null;
  }

  return compileAskStarterGraphDocumentV1(document, graph);
}

function resolveStarterPlainTier(document: Document, allowS4: boolean) {
  if (document.layers.length === 0 || document.width < 1 || document.height < 1) return null;
  const plain = creativePartnerDocumentWithoutSelectionV1(document);
  const pristine = creativeStreamedSourceShapeIsEligibleV1(plain, Number.MAX_SAFE_INTEGER);
  const topology = pristine ? null : classifyCreativePartnerExistingGraphV1(plain);
  if (
    !pristine
    && (topology?.code !== 'topology-supported' || (!allowS4 && topology.tier === 'S4') || (topology.tier === 'S2' && plain.layers[0]!.locked))
  ) {
    return null;
  }
  const tier = pristine ? 'S0' : topology?.code === 'topology-supported' ? topology.tier : null;
  if (!tier) return null;
  const existingIds = new Set(plain.layers.flatMap(layer => [layer.id, ...layer.effects.map(effect => effect.id)]));
  return { plain, tier, existingIds } as const;
}

/** Compiles only mask-free local graphs; this render shape carries no publication authority. */
export function compileAskStarterGraphDocumentV1(document: Document, graph: CreativeAssignmentGraphV1): Document | null {
  if (graph.regions.length || graph.protection || graph.operations.some(operation => operation.scope.kind !== 'whole-photo')) return null;
  const resolved = resolveStarterPlainTier(document, true);
  if (!resolved) return null;
  const { plain, tier, existingIds } = resolved;
  const globals = graph.operations.filter(operation => operation.scope.kind === 'whole-photo');
  const compiled = SELECTION_NEUTRAL_COMPILER.compile({
    sourceDocument: document,
    anchorDocument: document,
    graph,
    regions: [],
    attemptOrigin: 'local',
    documentUnitInstanceIds: graph.operations.map(operation => operation.instanceId),
    ownedIds: {
      strategy: 'masked-adjustment-v1',
      baseLayerId: plain.layers[0]!.id,
      adjustmentLayerId: tier === 'S3' || tier === 'S4' ? uniqueThumbId(existingIds, 'ask-starter-thumb-adjustment') : null,
      protectionLayerId: null,
      globalEffects: globals.map((operation, index) => ({
        instanceId: operation.instanceId,
        effectId: uniqueThumbId(existingIds, `ask-starter-thumb-effect-${index}`),
      })),
      regionAdjustments: [],
    },
  });
  return compiled.code === 'compiled' ? compiled.document : null;
}

const THUMB_SOURCE_DIGEST = '0'.repeat(64);
const THUMB_SAFE_ID = /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/;

/**
 * Compiles a local background starter through the selection-neutral owned-graph
 * compiler with a private ephemeral capability ticket so blur scaling and
 * `subjectSafeMask` match the click draft without minting publication authority.
 */
export function compileAskBackgroundStarterDocumentV1(
  document: Document,
  starterText: string,
  lookOperations?: readonly CreativeAssignmentOperationValueV1[],
): Readonly<{ document: Document; maskLayerId: string }> | null {
  if (document.width > 65536 || document.height > 65536 || !THUMB_SAFE_ID.test(document.id)) return null;
  const resolved = resolveStarterPlainTier(document, lookOperations !== undefined);
  if (!resolved) return null;
  const { plain, tier, existingIds } = resolved;

  const requests = readSubjectBackgroundRequest(starterText, 'local', { width: document.width, height: document.height });
  if (!lookOperations && (!requests || requests.length !== 1 || requests[0]!.target !== 'background' || !requests[0]!.operations.length)) return null;
  const operations = lookOperations ?? requests![0]!.operations;

  const source: CreativeAssignmentSourceV1 = {
    documentId: plain.id,
    revision: Math.max(0, Math.trunc(plain.revision)),
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 0,
    rendererGeneration: 0,
    width: plain.width,
    height: plain.height,
    sourceDigest: THUMB_SOURCE_DIGEST,
    sourceDigestAlgorithm: 'sha256-native-source-v1',
    sourceTier: tier,
  };
  const attempt: CreativeAssignmentAttemptV1 = {
    sessionId: 'ask-thumb-s',
    assignmentId: 'ask-thumb-a',
    intentRevision: 1,
    workEpoch: 0,
    attemptId: 'ask-thumb-t',
    source,
    parentBranchId: null,
    origin: 'local',
  };
  const regionId = 'ask-thumb-bg-r';
  const region: CreativeAssignmentRegionV1 = {
    regionId,
    acceptanceId: 'ask-thumb-bg-k',
    source,
    referenceBranchId: 'ask-thumb-b',
    referenceFrameId: 'ask-thumb-f',
    width: plain.width,
    height: plain.height,
    mapping: 'identity-v1',
    maskGeneration: 0,
    maskDigest: [`a8:${plain.width}`, `${plain.height}:${plain.width * plain.height}:1:1`].join('x'),
    provenance: 'local-match',
    polarity: 'edit-inside',
  };
  const capability = issueSubjectBackgroundCapabilityV1(attempt, [region]);
  if (!capability) return null;

  const maskLayerId = uniqueThumbId(existingIds, 'ask-starter-thumb-bg-layer');
  existingIds.add(maskLayerId);
  const graphOperations = operations.map((operation, index) => ({
    ...operation,
    instanceId: `ask-thumb-op-${index}`,
    scope: { kind: 'region' as const, regionId },
  }));
  const compiled = SELECTION_NEUTRAL_COMPILER.compile({
    sourceDocument: document,
    anchorDocument: document,
    graph: {
      version: 'creative-assignment-graph-v1',
      sourceDigest: THUMB_SOURCE_DIGEST,
      operations: graphOperations,
      regions: [region],
      protection: null,
    },
    regions: [region],
    subjectBackgroundCapability: capability,
    attemptOrigin: 'local',
    documentUnitInstanceIds: graphOperations.map(operation => operation.instanceId),
    ownedIds: {
      strategy: 'masked-adjustment-v1',
      baseLayerId: plain.layers[0]!.id,
      adjustmentLayerId: tier === 'S3' || tier === 'S4' ? uniqueThumbId(existingIds, 'ask-starter-thumb-adjustment') : null,
      protectionLayerId: null,
      globalEffects: [],
      regionAdjustments: [{
        regionId,
        layerId: maskLayerId,
        effects: graphOperations.map((operation, index) => ({
          instanceId: operation.instanceId,
          effectId: uniqueThumbId(existingIds, `ask-starter-thumb-bg-effect-${index}`),
        })),
      }],
    },
  });
  return compiled.code === 'compiled' ? { document: compiled.document, maskLayerId } : null;
}

/** The thumbnail and hover paths use the same masked stack as an admitted local draft. */
export function compileAskLightBackgroundGraphDocumentV1(document: Document, graph: CreativeAssignmentGraphV1) {
  if (graph.regions.length || graph.protection || graph.operations.some(operation => operation.scope.kind !== 'whole-photo')) return null;
  return compileAskBackgroundStarterDocumentV1(document, '', graph.operations.map(({ instanceId: _id, scope: _scope, ...value }) => value));
}

/**
 * Box-averages a working subject alpha mask's background complement (`1 - alpha / 255`)
 * onto the thumbnail sampler's `(dstWidth, dstHeight)` grid so subject silhouettes stay smooth.
 */
export function resampleAskStarterBackgroundMaskV1(
  subjectAlpha: Uint8Array,
  srcWidth: number,
  srcHeight: number,
  dstWidth: number,
  dstHeight: number,
): Float32Array {
  const out = new Float32Array(dstWidth * dstHeight);
  if (srcWidth < 1 || srcHeight < 1 || dstWidth < 1 || dstHeight < 1 || subjectAlpha.length < srcWidth * srcHeight) {
    return out;
  }
  for (let dy = 0; dy < dstHeight; dy += 1) {
    const y0 = Math.floor((dy * srcHeight) / dstHeight);
    const y1 = Math.max(y0 + 1, Math.min(srcHeight, Math.ceil(((dy + 1) * srcHeight) / dstHeight)));
    for (let dx = 0; dx < dstWidth; dx += 1) {
      const x0 = Math.floor((dx * srcWidth) / dstWidth);
      const x1 = Math.max(x0 + 1, Math.min(srcWidth, Math.ceil(((dx + 1) * srcWidth) / dstWidth)));
      let sum = 0;
      let count = 0;
      for (let sy = y0; sy < y1; sy += 1) {
        const rowOffset = sy * srcWidth;
        for (let sx = x0; sx < x1; sx += 1) {
          sum += 255 - subjectAlpha[rowOffset + sx]!;
          count += 1;
        }
      }
      out[dy * dstWidth + dx] = count > 0 ? sum / (count * 255) : 0;
    }
  }
  return out;
}

/**
 * Bounds a thumbnail readback to `analysePhotoStatistics`'s 256 × 256 ceiling and
 * mirrors `creativePartnerPhotoStatistics` selection coverage when cached stats are absent.
 */
export function computeAskStarterFallbackStatistics(document: Document, sample: ReadbackPixels): PhotoStatistics | null {
  if (sample.width < 1 || sample.height < 1 || sample.data.length !== sample.width * sample.height * 4) {
    return null;
  }
  let width = sample.width;
  let height = sample.height;
  let rgba: Uint8Array = sample.data;

  if (width * height > PHOTO_STATISTICS_MAX_EDGE * PHOTO_STATISTICS_MAX_EDGE) {
    const scale = Math.min(1, PHOTO_STATISTICS_MAX_EDGE / Math.max(width, height));
    const nextWidth = Math.max(1, Math.floor(width * scale));
    const nextHeight = Math.max(1, Math.floor(height * scale));
    const resampled = new Uint8Array(nextWidth * nextHeight * 4);
    for (let y = 0; y < nextHeight; y += 1) {
      const sy = Math.min(height - 1, Math.floor(((y + 0.5) * height) / nextHeight));
      for (let x = 0; x < nextWidth; x += 1) {
        const sx = Math.min(width - 1, Math.floor(((x + 0.5) * width) / nextWidth));
        const srcOffset = (sy * width + sx) * 4;
        const dstOffset = (y * nextWidth + x) * 4;
        resampled[dstOffset] = rgba[srcOffset]!;
        resampled[dstOffset + 1] = rgba[srcOffset + 1]!;
        resampled[dstOffset + 2] = rgba[srcOffset + 2]!;
        resampled[dstOffset + 3] = rgba[srcOffset + 3]!;
      }
    }
    width = nextWidth;
    height = nextHeight;
    rgba = resampled;
  }

  const selection = document.selection;
  if (!selection) {
    return analyseLookPhoto({ width, height, data: rgba }, withExposureEvidence(analysePhotoStatistics(rgba, undefined, { width, height }), rgba, undefined, { width, height }));
  }
  const coverage = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const sy = Math.min(selection.height - 1, Math.floor(((y + 0.5) * selection.height) / height));
    for (let x = 0; x < width; x += 1) {
      const sx = Math.min(selection.width - 1, Math.floor(((x + 0.5) * selection.width) / width));
      coverage[y * width + x] = Math.round((selection.data[sy * selection.width + sx] ?? 0) * 255);
    }
  }
  return withExposureEvidence(analysePhotoStatistics(rgba, coverage), rgba, coverage);
}

export interface AskStarterCrop {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Finds the most changed window; transparent RGB and sub-byte noise cannot offer a fix. */
export function chooseAskStarterCrop(before: ReadbackPixels, after: ReadbackPixels): AskStarterCrop | null {
  const { width, height } = before;
  if (width < 1 || height < 1 || after.width !== width || after.height !== height
    || before.data.length !== width * height * 4 || after.data.length !== before.data.length) return null;
  const stride = width + 1;
  const sums = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      const offset = (y * width + x) * 4;
      const alpha = Math.min(before.data[offset + 3]!, after.data[offset + 3]!) / 255;
      const difference = Math.max(Math.abs(before.data[offset]! - after.data[offset]!), Math.abs(before.data[offset + 1]! - after.data[offset + 1]!), Math.abs(before.data[offset + 2]! - after.data[offset + 2]!)) * alpha;
      row += difference;
      sums[(y + 1) * stride + x + 1] = sums[y * stride + x + 1]! + row;
    }
  }
  const cropHeight = Math.max(1, Math.floor(Math.min(height * 0.65, width / 1.4)));
  const cropWidth = Math.max(1, Math.min(width, Math.round(cropHeight * 1.4)));
  let best: AskStarterCrop | null = null;
  let bestScore = -1;
  let bestDistance = Infinity;
  for (let y = 0; y <= height - cropHeight; y += 1) {
    for (let x = 0; x <= width - cropWidth; x += 1) {
      const sum = sums[(y + cropHeight) * stride + x + cropWidth]! - sums[y * stride + x + cropWidth]!
        - sums[(y + cropHeight) * stride + x]! + sums[y * stride + x]!;
      const score = sum / (cropWidth * cropHeight);
      const distance = (x + cropWidth / 2 - width / 2) ** 2 + (y + cropHeight / 2 - height / 2) ** 2;
      if (score > bestScore + 1e-6 || Math.abs(score - bestScore) <= 1e-6 && distance < bestDistance) {
        bestScore = score;
        bestDistance = distance;
        best = { x, y, width: cropWidth, height: cropHeight };
      }
    }
  }
  // Two display levels averaged over the best window excludes imperceptible corrections.
  return bestScore >= 2 ? best : null;
}

export interface AskStarterDifference {
  readonly score: number;
  readonly signature: Float32Array;
  readonly rawScore?: number;
}

const SIGNATURE_STRIDE = 4;

/**
 * Averages signed display changes and spatial smoothing into a common grid so
 * texture and crop windows cannot hide duplicate looks while background edits
 * score honestly on the background pixels they actually edit.
 */
export function measureAskStarterDifference(
  before: ReadbackPixels,
  after: ReadbackPixels,
  regionMask?: Float32Array | null,
): AskStarterDifference {
  const edge = 12;
  const cellCount = edge * edge;
  const signature = new Float32Array(cellCount * SIGNATURE_STRIDE);
  const counts = new Uint32Array(cellCount);
  const absDiffSum = new Float64Array(cellCount);
  const maskSum = regionMask && regionMask.length === before.width * before.height
    ? new Float64Array(cellCount)
    : null;
  const beforeSum = new Float64Array(cellCount * 3);
  const beforeSq = new Float64Array(cellCount * 3);
  const afterSum = new Float64Array(cellCount * 3);
  const afterSq = new Float64Array(cellCount * 3);
  const beforeLumaSq = new Float64Array(cellCount);
  const afterLumaSq = new Float64Array(cellCount);
  for (let y = 0; y < before.height; y += 1) {
    for (let x = 0; x < before.width; x += 1) {
      const pixelIndex = y * before.width + x;
      const pixel = pixelIndex * 4;
      const cell = Math.floor((y * edge) / before.height) * edge + Math.floor((x * edge) / before.width);
      const alpha = Math.min(before.data[pixel + 3]!, after.data[pixel + 3]!) / 255;
      counts[cell]!++;
      if (maskSum) {
        maskSum[cell]! += Math.max(0, Math.min(1, regionMask![pixelIndex]!));
      }
      const bR = before.data[pixel]! * alpha;
      const bG = before.data[pixel + 1]! * alpha;
      const bB = before.data[pixel + 2]! * alpha;
      const aR = after.data[pixel]! * alpha;
      const aG = after.data[pixel + 1]! * alpha;
      const aB = after.data[pixel + 2]! * alpha;
      const dR = aR - bR;
      const dG = aG - bG;
      const dB = aB - bB;
      signature[cell * SIGNATURE_STRIDE]! += dR;
      signature[cell * SIGNATURE_STRIDE + 1]! += dG;
      signature[cell * SIGNATURE_STRIDE + 2]! += dB;
      absDiffSum[cell]! += Math.max(Math.abs(dR), Math.abs(dG), Math.abs(dB));
      const base = cell * 3;
      beforeSum[base]! += bR;
      beforeSq[base]! += bR * bR;
      beforeSum[base + 1]! += bG;
      beforeSq[base + 1]! += bG * bG;
      beforeSum[base + 2]! += bB;
      beforeSq[base + 2]! += bB * bB;
      afterSum[base]! += aR;
      afterSq[base]! += aR * aR;
      afterSum[base + 1]! += aG;
      afterSq[base + 1]! += aG * aG;
      afterSum[base + 2]! += aB;
      afterSq[base + 2]! += aB * aB;
      const lumaB = 0.2126 * bR + 0.7152 * bG + 0.0722 * bB;
      const lumaA = 0.2126 * aR + 0.7152 * aG + 0.0722 * aB;
      beforeLumaSq[cell]! += lumaB * lumaB;
      afterLumaSq[cell]! += lumaA * lumaA;
    }
  }
  let rawTotal = 0;
  let cells = 0;
  let maskedTotal = 0;
  let maskedWeight = 0;
  const lumaWeights = [0.2126, 0.7152, 0.0722] as const;
  for (let cell = 0; cell < counts.length; cell += 1) {
    const n = counts[cell]!;
    if (!n) continue;
    let directional = 0;
    let totalVarB = 0;
    let totalVarA = 0;
    let meanLumaB = 0;
    let meanLumaA = 0;
    for (let channel = 0; channel < 3; channel += 1) {
      signature[cell * SIGNATURE_STRIDE + channel]! /= n;
      const absSigned = Math.abs(signature[cell * SIGNATURE_STRIDE + channel]!);
      if (absSigned > directional) directional = absSigned;
      const idx = cell * 3 + channel;
      const meanB = beforeSum[idx]! / n;
      const meanA = afterSum[idx]! / n;
      meanLumaB += meanB * lumaWeights[channel]!;
      meanLumaA += meanA * lumaWeights[channel]!;
      totalVarB += Math.max(0, beforeSq[idx]! / n - meanB * meanB);
      totalVarA += Math.max(0, afterSq[idx]! / n - meanA * meanA);
    }
    const lumaVarB = Math.max(0, beforeLumaSq[cell]! / n - meanLumaB * meanLumaB);
    const lumaVarA = Math.max(0, afterLumaSq[cell]! / n - meanLumaA * meanLumaA);
    const smoothing = totalVarA + 1e-4 < totalVarB && lumaVarA + 1e-4 < lumaVarB
      ? Math.max(0, absDiffSum[cell]! / n - directional)
      : 0;
    signature[cell * SIGNATURE_STRIDE + 3] = smoothing;
    const cellChange = Math.max(directional, smoothing);
    rawTotal += cellChange;
    cells += 1;
    if (maskSum) {
      const cellMask = maskSum[cell]! / n;
      maskedTotal += cellChange * cellMask;
      maskedWeight += cellMask;
    }
  }
  const rawScore = cells ? rawTotal / cells : 0;
  const score = maskSum
    ? maskedWeight >= cells * 0.05 ? maskedTotal / maskedWeight : 0
    : rawScore;
  return { score, rawScore, signature };
}

/** Looks that remove colour: at most one leads the row, and each counts for less when ranked. */
const MONOCHROME_STARTER_TEXTS: ReadonlySet<string> = new Set(['noir', 'sepia', 'Color pop']);

/** What the photo measurably needs: a dark photo wants light first, a product on a light backdrop wants true colour. */
export interface AskStarterNeed {
  /** Alpha-weighted mean Rec. 709 luma of the plain thumbnail, 0..1. */
  readonly meanLuma: number;
  /** A light, even backdrop was found behind the subject (a product shot). */
  readonly productLike: boolean;
}
/** Below this mean luma a photo reads as underexposed. */
export const ASK_STARTER_DARK_MEAN_LUMA = 0.35;
const LIGHT_STARTER_TEXTS: ReadonlySet<string> = new Set(['enhance', 'Make it brighter']);
const TINTED_STARTER_TEXTS: ReadonlySet<string> = new Set(['sepia', 'pastel']);

export function measureAskStarterNeed(plain: ReadbackPixels, productLike: boolean): AskStarterNeed | null {
  let weighted = 0;
  let coverage = 0;
  for (let offset = 0; offset + 3 < plain.data.length; offset += 4) {
    const alpha = plain.data[offset + 3]! / 255;
    weighted += alpha * (0.2126 * plain.data[offset]! + 0.7152 * plain.data[offset + 1]! + 0.0722 * plain.data[offset + 2]!) / 255;
    coverage += alpha;
  }
  return coverage > 0 ? { meanLuma: weighted / coverage, productLike } : null;
}

function askStarterNeedWeight(text: string, need: AskStarterNeed | null | undefined): number {
  if (!need) return 1;
  // Up to twice the weight for light on a dark photo, growing with how far below the threshold it sits.
  const dark = LIGHT_STARTER_TEXTS.has(text) && need.meanLuma < ASK_STARTER_DARK_MEAN_LUMA
    ? 1 + (ASK_STARTER_DARK_MEAN_LUMA - need.meanLuma) / ASK_STARTER_DARK_MEAN_LUMA
    : 1;
  const tinted = need.productLike && TINTED_STARTER_TEXTS.has(text) ? 0.5 : 1;
  return dark * tinted;
}

/**
 * Strongest useful member of each family first; at most one background tile enters the leading three. With a measured
 * need, light leads on a dark photo and tints step back on a product shot; without one the order is by change alone.
 */
export function rankAskStarterLooks<T extends AskStarterThumbnailItemV1 & AskStarterDifference>(candidates: readonly T[], need?: AskStarterNeed | null): T[] {
  // Removing colour is always the largest raw change, so unweighted it would win every photo's row.
  const weight = (item: T) => item.score * (MONOCHROME_STARTER_TEXTS.has(item.text) ? 0.4 : 1) * askStarterNeedWeight(item.text, need);
  const sorted = candidates.filter(item => item.score >= 2).sort((a, b) => weight(b) - weight(a) || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const rawMagnitude = (item: T) => item.rawScore ?? item.score;
  const coverageRatio = (item: T) => item.score > 0 ? Math.min(1, Math.max(0.05, rawMagnitude(item) / item.score)) : 1;
  const looksDistinctFrom = (candidate: T, others: readonly T[]) => !others.some(earlier => {
    const stride = candidate.signature.length === earlier.signature.length && candidate.signature.length % SIGNATURE_STRIDE === 0
      ? SIGNATURE_STRIDE
      : 3;
    let distance = 0;
    for (let i = 0; i < candidate.signature.length; i += stride) {
      let cellMax = 0;
      for (let channel = 0; channel < stride; channel += 1) {
        cellMax = Math.max(cellMax, Math.abs(candidate.signature[i + channel]! - earlier.signature[i + channel]!));
      }
      distance += cellMax;
    }
    const meanDistance = distance / (candidate.signature.length / stride);
    if (candidate.group === 'background' && earlier.group === 'background') {
      const sharedCoverage = Math.max(coverageRatio(candidate), coverageRatio(earlier));
      return meanDistance / sharedCoverage < Math.max(3, Math.min(candidate.score, earlier.score) * 0.5);
    }
    return meanDistance < Math.max(3, Math.min(rawMagnitude(candidate), rawMagnitude(earlier)) * 0.5);
  });
  const selected: T[] = [];
  const add = (candidate: T): boolean => {
    if (!looksDistinctFrom(candidate, selected)) return false;
    selected.push(candidate);
    return true;
  };
  const backgroundCandidates = sorted.filter(item => item.group === 'background');
  const primaryGroups = backgroundCandidates.length > 0
    ? (['fixes', 'moods', 'background', 'finishing'] as const)
    : (['fixes', 'moods', 'finishing'] as const);
  for (const group of primaryGroups) {
    if (selected.length >= 3) break;
    for (const candidate of sorted.filter(item => item.group === group)) {
      if (MONOCHROME_STARTER_TEXTS.has(candidate.text) && selected.some(item => MONOCHROME_STARTER_TEXTS.has(item.text))) continue;
      if (add(candidate)) break;
    }
  }
  for (const candidate of sorted.filter(item => item.group && item.group !== 'background')) {
    if (!selected.includes(candidate)) add(candidate);
  }
  for (const candidate of sorted.filter(item => !item.group)) {
    if (!selected.includes(candidate)) add(candidate);
  }
  for (const candidate of backgroundCandidates) {
    if (selected.includes(candidate)) continue;
    if (selected.length < 3 && selected.some(item => item.group === 'background')) continue;
    add(candidate);
  }
  return selected;
}

export function encodeAskStarterThumbnailUrl(
  pixels: ReadbackPixels,
  scratchCanvas?: HTMLCanvasElement | null,
): string | null {
  if (typeof document === 'undefined' || pixels.width < 1 || pixels.height < 1) {
    return null;
  }
  const expectedLength = pixels.width * pixels.height * 4;
  if (pixels.data.length !== expectedLength) {
    return null;
  }
  const canvas = scratchCanvas ?? document.createElement('canvas');
  if (canvas.width !== pixels.width) canvas.width = pixels.width;
  if (canvas.height !== pixels.height) canvas.height = pixels.height;
  let ctx: CanvasRenderingContext2D | null = null;
  try {
    ctx = canvas.getContext('2d');
  } catch {
    return null;
  }
  if (!ctx || typeof ImageData === 'undefined') {
    return null;
  }
  const clamped = new Uint8ClampedArray(expectedLength);
  clamped.set(pixels.data);
  ctx.putImageData(new ImageData(clamped, pixels.width, pixels.height), 0, 0);

  let opaque = true;
  for (let index = 3; index < pixels.data.length; index += 4) {
    if (pixels.data[index] !== 255) {
      opaque = false;
      break;
    }
  }
  return opaque ? canvas.toDataURL('image/jpeg', 0.88) : canvas.toDataURL('image/png');
}

let thumbnailEncodeWorker = null as Worker | null;
let thumbnailEncodeWorkerFailed = false;
let thumbnailEncodeNextId = 1;
const thumbnailEncodePending = new Map<number, (url: string | null) => void>();

function getThumbnailEncodeWorker(): Worker | null {
  if (thumbnailEncodeWorkerFailed) return null;
  if (thumbnailEncodeWorker) return thumbnailEncodeWorker;
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return null;
  try {
    const worker = new Worker(new URL('./askStarterThumbnailEncode.worker.ts', import.meta.url), { type: 'module' });
    worker.onmessage = (event: MessageEvent<{ id: number; url: string | null }>) => {
      const resolve = thumbnailEncodePending.get(event.data.id);
      thumbnailEncodePending.delete(event.data.id);
      resolve?.(event.data.url);
    };
    worker.onerror = () => {
      thumbnailEncodeWorkerFailed = true;
      thumbnailEncodeWorker = null;
      worker.terminate();
      for (const resolve of thumbnailEncodePending.values()) resolve(null);
      thumbnailEncodePending.clear();
    };
    thumbnailEncodeWorker = worker;
    return worker;
  } catch {
    thumbnailEncodeWorkerFailed = true;
    return null;
  }
}

/**
 * Same result as `encodeAskStarterThumbnailUrl` (JPEG 0.88 when opaque, else PNG, as a data URL), but the encode runs in a
 * worker through OffscreenCanvas. Without a worker or OffscreenCanvas it uses the main-thread path.
 */
export async function encodeAskStarterThumbnailUrlOffThread(
  pixels: ReadbackPixels,
  scratchCanvas?: HTMLCanvasElement | null,
): Promise<string | null> {
  const worker = pixels.width < 1 || pixels.height < 1 || pixels.data.length !== pixels.width * pixels.height * 4
    ? null
    : getThumbnailEncodeWorker();
  if (!worker) return encodeAskStarterThumbnailUrl(pixels, scratchCanvas);
  let opaque = true;
  for (let index = 3; index < pixels.data.length; index += 4) {
    if (pixels.data[index] !== 255) { opaque = false; break; }
  }
  const buffer = new Uint8ClampedArray(pixels.data).buffer as ArrayBuffer;
  const id = thumbnailEncodeNextId++;
  const url = await new Promise<string | null>(resolve => {
    thumbnailEncodePending.set(id, resolve);
    try {
      worker.postMessage({ id, width: pixels.width, height: pixels.height, buffer, opaque }, [buffer]);
    } catch {
      thumbnailEncodePending.delete(id);
      resolve(null);
    }
  });
  return url ?? encodeAskStarterThumbnailUrl(pixels, scratchCanvas);
}

const IDLE_QUIET_MS = 150;
const IDLE_TIMEOUT_MS = 600;

/**
 * Waits for a quiet moment after the latest edit before thumbnails regenerate. A burst of edits aborts each superseded
 * batch through its signal while it waits here, so only the batch after the last edit goes on. Resolves false on abort.
 * Without `requestIdleCallback` (tests, workers) it does not wait.
 */
export function waitForAskThumbnailIdle(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  const idleApi = globalThis as typeof globalThis & {
    requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
  };
  if (typeof idleApi.requestIdleCallback !== 'function') return Promise.resolve(true);
  return new Promise(resolve => {
    let timerId = null as ReturnType<typeof setTimeout> | null;
    let idleId = null as number | null;
    const finish = (ok: boolean) => {
      signal.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onAbort = () => {
      if (timerId !== null) clearTimeout(timerId);
      if (idleId !== null && typeof idleApi.cancelIdleCallback === 'function') idleApi.cancelIdleCallback(idleId);
      finish(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    timerId = setTimeout(() => {
      timerId = null;
      idleId = idleApi.requestIdleCallback!(() => {
        idleId = null;
        finish(!signal.aborted);
      }, { timeout: IDLE_TIMEOUT_MS });
    }, IDLE_QUIET_MS);
  });
}

function yieldToMain(signal: AbortSignal): Promise<boolean> {
  return yieldToAskInput(signal, { background: true });
}

function yieldAfterFirstTilesPaint(signal: AbortSignal): Promise<boolean> {
  if (signal.aborted) return Promise.resolve(false);
  if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
    return yieldToMain(signal);
  }
  return new Promise(resolve => {
    let rafId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let idleId: number | null = null;
    const idleApi = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };
    const finish = (ok: boolean) => {
      signal.removeEventListener('abort', onAbort);
      resolve(ok);
    };
    const onAbort = () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      if (timerId !== null) clearTimeout(timerId);
      if (idleId !== null && typeof idleApi.cancelIdleCallback === 'function') idleApi.cancelIdleCallback(idleId);
      finish(false);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    rafId = window.requestAnimationFrame(() => {
      rafId = null;
      if (signal.aborted) return;
      if (typeof idleApi.requestIdleCallback === 'function') {
        idleId = idleApi.requestIdleCallback(() => {
          idleId = null;
          finish(!signal.aborted);
        }, { timeout: 120 });
      } else {
        timerId = setTimeout(() => {
          timerId = null;
          finish(!signal.aborted);
        }, 0);
      }
    });
  });
}

type SampledLook = AskStarterThumbnailItemV1 & AskStarterDifference & { url: string };

async function sampleStarterVariant(
  sampler: DraftThumbnailSampler,
  variant: Document,
  signal: AbortSignal,
): Promise<ReadbackPixels | null> {
  if (typeof sampler.sampleAsync === 'function') {
    return sampler.sampleAsync(variant, signal);
  }
  return sampler.sample(variant);
}

async function sampleBackgroundStarterLooks(
  document: Document,
  sampler: DraftThumbnailSampler,
  subjectStarters: readonly AskStarterThumbnailItemV1[],
  cutout: AskStarterWorkingCutoutV1,
  plainPixels: ReadbackPixels,
  encode: (pixels: ReadbackPixels) => string | null | Promise<string | null>,
  stillCurrent: () => boolean,
  onNullLook: (text: string) => void,
  signal: AbortSignal,
  canReplaceBackground?: (signal: AbortSignal) => Promise<boolean>,
): Promise<SampledLook[]> {
  if (typeof sampler.setMask !== 'function') {
    for (const starter of subjectStarters) onNullLook(starter.text);
    return [];
  }
  const bgMask = resampleAskStarterBackgroundMaskV1(
    cutout.alpha,
    cutout.width,
    cutout.height,
    sampler.width,
    sampler.height,
  );
  const sampled: SampledLook[] = [];
  let replacementAllowed: boolean | null = null;
  for (const starter of subjectStarters) {
    if (!stillCurrent()) return sampled;
    if (cutout.backgroundFeatureless && isBackgroundBlurOnlyRequestV1(starter.text, 'local')) {
      onNullLook(starter.text);
      continue;
    }
    const requests = readSubjectBackgroundRequest(starter.text, 'local', { width: document.width, height: document.height });
    const isColorFillReplacement = requests?.some(request => request.target === 'background'
      && request.operations.some(op => op.kind === 'color-fill')) ?? false;
    if (isColorFillReplacement && canReplaceBackground) {
      if (replacementAllowed === null) {
        try { replacementAllowed = await canReplaceBackground(signal); }
        catch { replacementAllowed = false; }
      }
      if (!stillCurrent()) return sampled;
      if (!replacementAllowed) {
        onNullLook(starter.text);
        continue;
      }
    }
    const compiled = compileAskBackgroundStarterDocumentV1(document, starter.text);
    if (!compiled) {
      onNullLook(starter.text);
      continue;
    }
    sampler.setMask(compiled.maskLayerId, bgMask);
    let lookPixels: ReadbackPixels | null;
    try {
      lookPixels = await sampleStarterVariant(sampler, compiled.document, signal);
    } finally {
      sampler.setMask(compiled.maskLayerId, null);
    }
    if (!lookPixels || !stillCurrent()) return sampled;
    // The crop only admits a visible change; the tile shows the look on the whole photo.
    const visible = chooseAskStarterCrop(plainPixels, lookPixels) !== null || fillsClearPixels(plainPixels.data, lookPixels.data);
    const lookUrl = visible ? await encode(lookPixels) : null;
    if (!stillCurrent()) return sampled;
    if (lookUrl) {
      sampled.push({ ...starter, ...measureAskStarterDifference(plainPixels, lookPixels, bgMask), url: lookUrl });
    } else {
      onNullLook(starter.text);
    }
  }
  return sampled;
}

export async function renderAskStarterThumbnailsBatchV1(
  input: RenderAskStarterThumbnailsBatchInputV1,
): Promise<void> {
  const subjectStarters = input.subjectStarters ?? [];
  if (input.signal.aborted || (input.starters.length === 0 && subjectStarters.length === 0)) {
    return;
  }
  if (!(await waitForAskThumbnailIdle(input.signal)) || !(await yieldToMain(input.signal))) {
    return;
  }
  const stillCurrent = () => !input.signal.aborted && (!input.isCurrent || input.isCurrent());
  if (!stillCurrent()) {
    return;
  }

  const dpr = Number.isFinite(input.dpr) && (input.dpr ?? 0) > 0 ? Math.min(3, input.dpr!) : 1;
  const longEdge = Math.max(1, Math.round(ASK_STARTER_THUMBNAIL_CSS_PX * dpr));
  const sliceSize = Math.max(1, Math.floor(input.sliceSize ?? DEFAULT_SLICE_SIZE));
  const scratchCanvas = !input.encodePixels && typeof document !== 'undefined'
    ? document.createElement('canvas')
    : null;
  const encode = input.encodePixels ?? ((pixels: ReadbackPixels) => encodeAskStarterThumbnailUrlOffThread(pixels, scratchCanvas));

  const createStart = performance.now();
  const sampler = input.source.renderer.createDraftThumbnailSampler(input.source.document, longEdge);
  if (!sampler) {
    return;
  }

  let plainPixels: ReadbackPixels | null = null;
  let photoFacts: AskPhotoFacts | null = null;
  const looks: SampledLook[] = [];
  let cachedCutoutHandled = false;
  const onNullLook = (text: string) => input.onLook(text, null);
  let need: AskStarterNeed | null = null;
  const publishRanked = (items: readonly SampledLook[]) => {
    const ranked = rankAskStarterLooks(items, need);
    input.onRanked?.(ranked.map(item => item.text));
    for (const look of items) {
      if (!stillCurrent()) return;
      input.onLook(look.text, ranked.includes(look) ? look.url : null);
    }
  };

  try {
    if (
      input.source.document.width * input.source.document.height >= 4_000_000
      || shouldYieldAskSlice(createStart, { budgetMs: 6, typingBudgetMs: 3 })
    ) {
      if (!(await yieldToMain(input.signal)) || !stillCurrent()) {
        return;
      }
    }
    let sliceStart = performance.now();
    plainPixels = await sampleStarterVariant(sampler, input.source.document, input.signal);
    if (!plainPixels || !stillCurrent()) return;
    if (shouldYieldAskSlice(sliceStart, { budgetMs: 6, typingBudgetMs: 3 })) {
      if (!(await yieldToMain(input.signal)) || !stillCurrent()) return;
      sliceStart = performance.now();
    }
    const plainUrl = await encode(plainPixels);
    if (!plainUrl || !stillCurrent()) return;
    input.onPlain?.(plainUrl);
    const flatRaster = documentIsFlatProductRasterV1(input.source.document);
    let backdropSample: ReadbackPixels | null = null;
    if (
      flatRaster
      && input.captureShadowBackdropSample
      && input.source.document.width >= 160
      && input.source.document.height >= 160
      && (cutoutBorderStatistics(plainPixels) !== null || borderCouldBeStudioSweep(plainPixels))
    ) {
      backdropSample = await input.captureShadowBackdropSample(input.signal).catch(() => null);
      if (!stillCurrent()) return;
    }
    photoFacts = readAskPhotoFacts(plainPixels, { flatRaster, backdropSample });
    input.onFacts?.(photoFacts);
    if (!(await yieldToMain(input.signal)) || !stillCurrent()) return;

    let statistics = input.peekPhotoStatistics?.() ?? null;
    let statisticsComputed = statistics !== null;
    let lookAnalysed = statistics !== null;
    if (!statisticsComputed && input.getPhotoStatistics) {
      const hostStats = await input.getPhotoStatistics(input.signal).catch(() => null);
      if (!stillCurrent()) return;
      if (hostStats) {
        statistics = hostStats;
        statisticsComputed = true;
        lookAnalysed = true;
      }
    }
    let renderedInSlice = 0;
    let lightMask: LightBackgroundMask | null = null;
    if (askPreparationWorkerAvailable()) {
      let selectionCoverage: Uint8Array | null = null;
      const sel = input.source.document.selection;
      if (!statisticsComputed && sel) {
        selectionCoverage = new Uint8Array(plainPixels.width * plainPixels.height);
        for (let y = 0; y < plainPixels.height; y += 1) {
          for (let x = 0; x < plainPixels.width; x += 1) {
            const sx = Math.min(sel.width - 1, Math.floor(((x + 0.5) * sel.width) / plainPixels.width));
            const sy = Math.min(sel.height - 1, Math.floor(((y + 0.5) * sel.height) / plainPixels.height));
            selectionCoverage[y * plainPixels.width + x] = Math.round((sel.data[sy * sel.width + sx] ?? 0) * 255);
          }
        }
      }
      const workerStats = await askPreparationWorkerClient.analysePhotoStatistics({
        width: plainPixels.width,
        height: plainPixels.height,
        rgba: plainPixels.data,
        selectionCoverage,
        includeLightBackground: true,
        cachedLightMask: input.peekSubjectCutout?.() ?? null,
        signal: input.signal,
      });
      if (!stillCurrent()) return;
      if (workerStats) {
        if (!statisticsComputed) {
          // The same evidence the photo's own statistics carry, so the preview is the edit the press makes.
          statistics = sel ? withExposureEvidence(workerStats.selection, plainPixels.data, selectionCoverage ?? undefined)
            : withExposureEvidence(workerStats.whole, plainPixels.data, undefined, plainPixels);
          statisticsComputed = true;
        }
        lightMask = workerStats.lightMask;
      }
    } else {
      const lightReference = analyseLightBackground(plainPixels);
      lightMask = lightReference ? lightBackgroundLookMaskV1(plainPixels, lightReference, input.peekSubjectCutout?.()) : null;
    }
    need = measureAskStarterNeed(plainPixels, lightMask !== null);
    if (!isAskWordReaderWarmV1()) {
      if (!(await waitForAskWordReaderWarmV1(input.signal)) || !stillCurrent()) return;
    }

    sliceStart = performance.now();
    for (let index = 0; index < input.starters.length; index += 1) {
      if (!stillCurrent()) return;
      const starter = input.starters[index]!;
      if (!statisticsComputed) {
        statistics = computeAskStarterFallbackStatistics(input.source.document, plainPixels);
        statisticsComputed = true;
      }
      // Once per photo, not per starter: the subject framing it adds does not change between starters.
      if (!lookAnalysed) { statistics = analyseLookPhoto(plainPixels, statistics, input.peekSubjectCutout?.()); lookAnalysed = true; }
      const compiled = compileAskStarterDocumentV1(input.source.document, starter.text, statistics);
      if (!compiled || compiled === input.source.document) {
        onNullLook(starter.text);
        continue;
      }
      let protectedLook: ReturnType<typeof compileAskLightBackgroundGraphDocumentV1> = null;
      let protectedMask: LightBackgroundMask | null = null;
      if (lightMask && !lookRequestsMood(starter.text) && typeof sampler.setMask === 'function') {
        const graph = askOnDeviceGraphV1(starter.text, { documentId: input.source.document.id, width: input.source.document.width, height: input.source.document.height }, statistics);
        protectedLook = graph ? compileAskLightBackgroundGraphDocumentV1(input.source.document, graph) : null;
        if (protectedLook) {
          protectedMask = lightMask;
          sampler.setMask(protectedLook.maskLayerId, Float32Array.from(expandLightBackgroundMask(protectedMask, sampler.width, sampler.height, input.source.document.selection), value => value / 255));
        }
      }
      let lookPixels: ReadbackPixels | null;
      try { lookPixels = await sampleStarterVariant(sampler, protectedLook?.document ?? compiled, input.signal); }
      finally { if (protectedLook) sampler.setMask!(protectedLook.maskLayerId, null); }
      if (!lookPixels || !stillCurrent()) return;
      if (shouldYieldAskSlice(sliceStart, { budgetMs: 8, typingBudgetMs: 4 })) {
        if (!(await yieldToMain(input.signal)) || !stillCurrent()) return;
        sliceStart = performance.now();
      }
      const lookUrl = chooseAskStarterCrop(plainPixels, lookPixels) ? await encode(lookPixels) : null;
      if (!stillCurrent()) return;
      if (lookUrl) looks.push({ ...starter, ...measureAskStarterDifference(plainPixels, lookPixels), url: lookUrl });
      else onNullLook(starter.text);
      renderedInSlice += 1;
      if ((renderedInSlice >= sliceSize || shouldYieldAskSlice(sliceStart, { budgetMs: 8, typingBudgetMs: 4 })) && index + 1 < input.starters.length) {
        renderedInSlice = 0;
        if (!(await yieldToMain(input.signal))) return;
        sliceStart = performance.now();
      }
    }
    if (!stillCurrent()) return;

    const needsShadowCutout = Boolean(photoFacts?.shadowEligible && !photoFacts.transparent);
    const needsCutout = subjectStarters.length > 0 || needsShadowCutout;
    const cachedCutout = needsCutout ? input.peekSubjectCutout?.() ?? null : null;
    if (cachedCutout) {
      cachedCutoutHandled = true;
      const ambiguous = input.isSubjectAmbiguous?.() === true;
      if (ambiguous) {
        input.onSubjectStatus?.('no-subject');
        if (photoFacts?.shadowEligible) {
          photoFacts = { ...photoFacts, shadowEligible: false };
          input.onFacts?.(photoFacts);
        }
        for (const starter of subjectStarters) onNullLook(starter.text);
      } else {
        input.onSubjectStatus?.('ready');
        if (photoFacts?.shadowEligible && !canShadowProductCutout(cachedCutout)) {
          photoFacts = { ...photoFacts, shadowEligible: false };
          input.onFacts?.(photoFacts);
        }
        if (subjectStarters.length > 0) {
          const subjectLooks = await sampleBackgroundStarterLooks(
            input.source.document, sampler, subjectStarters, cachedCutout, plainPixels, encode, stillCurrent, onNullLook, input.signal, input.canReplaceBackground,
          );
          if (!stillCurrent()) return;
          for (const look of subjectLooks) {
            if (!stillCurrent()) return;
            input.onLook(look.text, look.url);
          }
        }
      }
    }

    publishRanked(looks);
  } finally {
    sampler.dispose();
  }

  const needsShadowCutout = Boolean(photoFacts?.shadowEligible && !photoFacts.transparent);
  const needsCutout = subjectStarters.length > 0 || needsShadowCutout;
  if (cachedCutoutHandled || !needsCutout || !input.prepareSubjectCutout || !plainPixels || !stillCurrent()) {
    return;
  }
  if (!(await yieldAfterFirstTilesPaint(input.signal)) || !stillCurrent()) return;
  let cutout: AskStarterWorkingCutoutV1 | null = null;
  let cutoutFailed = false;
  try {
    cutout = await input.prepareSubjectCutout(input.signal);
  } catch {
    cutoutFailed = true;
  }
  if (!stillCurrent()) return;
  if (!cutout) {
    // Only a finished search may say there is no subject. A photo that was never searched (another route, too large, a
    // layer it cannot read) is unknown, and a job that needs a subject stays on offer for it.
    const rawStatus = input.getSubjectStatus ? input.getSubjectStatus() : 'no-subject';
    const refusedForPhoto = !cutoutFailed && (rawStatus === 'no-subject' || rawStatus === 'translucent' || rawStatus === 'too-large' || rawStatus === 'unsupported');
    const status = !cutoutFailed && (rawStatus === 'no-subject' || rawStatus === 'translucent') ? 'no-subject' : 'unavailable';
    input.onSubjectStatus?.(status);
    if (refusedForPhoto) {
      if (photoFacts?.shadowEligible) {
        photoFacts = { ...photoFacts, shadowEligible: false };
        input.onFacts?.(photoFacts);
      }
      for (const starter of subjectStarters) onNullLook(starter.text);
    }
    return;
  }
  if (input.isSubjectAmbiguous?.() === true) {
    input.onSubjectStatus?.('no-subject');
    if (photoFacts?.shadowEligible) {
      photoFacts = { ...photoFacts, shadowEligible: false };
      input.onFacts?.(photoFacts);
    }
    for (const starter of subjectStarters) onNullLook(starter.text);
    return;
  }
  input.onSubjectStatus?.('ready');
  if (photoFacts?.shadowEligible && !canShadowProductCutout(cutout)) {
    photoFacts = { ...photoFacts, shadowEligible: false };
    input.onFacts?.(photoFacts);
  }
  if (subjectStarters.length === 0) return;

  const bgSampler = input.source.renderer.createDraftThumbnailSampler(input.source.document, longEdge);
  if (!bgSampler) return;
  try {
    const subjectLooks = await sampleBackgroundStarterLooks(
      input.source.document, bgSampler, subjectStarters, cutout, plainPixels, encode, stillCurrent, onNullLook, input.signal, input.canReplaceBackground,
    );
    if (!stillCurrent() || subjectLooks.length === 0) return;
    for (const look of subjectLooks) {
      if (!stillCurrent()) return;
      input.onLook(look.text, look.url);
    }
  } finally {
    bgSampler.dispose();
  }
}

export interface RenderAskQuickVersionInputV1 {
  readonly source: CreativePartnerStarterThumbnailSourceV1;
  /** The on-device words, as Ask would draft them. */
  readonly text: string;
  readonly longEdge: number;
  readonly peekPhotoStatistics?: () => PhotoStatistics | null;
  readonly peekSubjectCutout?: () => AskStarterWorkingCutoutV1 | null;
  readonly prepareSubjectCutout?: (signal: AbortSignal) => Promise<AskStarterWorkingCutoutV1 | null>;
  readonly isCurrent?: () => boolean;
  readonly signal: AbortSignal;
  readonly encodePixels?: (pixels: ReadbackPixels) => string | null | Promise<string | null>;
}

/**
 * The whole photo with Ask's on-device version of `text` applied, at `longEdge`, for display beside slower work on the
 * same request. It compiles through the same documents as the starter tiles and renders off-screen: it changes no
 * document, History or canvas, and carries no authority to keep. Null when the device cannot draft it here.
 */
export async function renderAskQuickVersionV1(input: RenderAskQuickVersionInputV1): Promise<string | null> {
  const stillCurrent = () => !input.signal.aborted && (!input.isCurrent || input.isCurrent());
  const { document } = input.source;
  const encode = input.encodePixels ?? ((pixels: ReadbackPixels) => encodeAskStarterThumbnailUrlOffThread(pixels));
  const background = readSubjectBackgroundRequest(input.text, 'local', { width: document.width, height: document.height });
  let cutout: AskStarterWorkingCutoutV1 | null = null;
  if (background) {
    cutout = input.peekSubjectCutout?.() ?? null;
    if (!cutout && input.prepareSubjectCutout) {
      try { cutout = await input.prepareSubjectCutout(input.signal); } catch { cutout = null; }
    }
    if (!cutout || !stillCurrent()) return null;
  }
  const sampler = input.source.renderer.createDraftThumbnailSampler(document, Math.max(1, Math.round(input.longEdge)));
  if (!sampler) return null;
  try {
    let variant: Document | null;
    let mask: Readonly<{ layerId: string; coverage: Float32Array }> | null = null;
    if (cutout) {
      const compiled = compileAskBackgroundStarterDocumentV1(document, input.text);
      if (!compiled || typeof sampler.setMask !== 'function') return null;
      variant = compiled.document;
      mask = { layerId: compiled.maskLayerId, coverage: resampleAskStarterBackgroundMaskV1(cutout.alpha, cutout.width, cutout.height, sampler.width, sampler.height) };
    } else {
      const statistics = input.peekPhotoStatistics?.() ?? null;
      variant = compileAskStarterDocumentV1(document, input.text, statistics);
      if (!variant || variant === document) return null;
      // A light backdrop stays as it is, as it does in the draft this stands in for.
      const graph = typeof sampler.setMask === 'function' && !lookRequestsMood(input.text)
        ? askOnDeviceGraphV1(input.text, { documentId: document.id, width: document.width, height: document.height }, statistics) : null;
      const plain = graph ? await sampleStarterVariant(sampler, document, input.signal) : null;
      if (graph && (!plain || !stillCurrent())) return null;
      const reference = plain ? analyseLightBackground(plain) : null;
      const protectedLook = plain && reference && graph ? compileAskLightBackgroundGraphDocumentV1(document, graph) : null;
      if (plain && reference && protectedLook) {
        variant = protectedLook.document;
        mask = { layerId: protectedLook.maskLayerId, coverage: Float32Array.from(expandLightBackgroundMask(
          lightBackgroundLookMaskV1(plain, reference, input.peekSubjectCutout?.()), sampler.width, sampler.height, document.selection), value => value / 255) };
      }
    }
    if (mask) sampler.setMask!(mask.layerId, mask.coverage);
    let pixels: ReadbackPixels | null;
    try { pixels = await sampleStarterVariant(sampler, variant, input.signal); }
    finally { if (mask) sampler.setMask!(mask.layerId, null); }
    return pixels && stillCurrent() ? await encode(pixels) : null;
  } finally {
    sampler.dispose();
  }
}
