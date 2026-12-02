import { finishCohortFill } from './cohortFill';
import { sliceDestinationRoi } from '@/lib/automation/generalImage/detailTransfer';
import { GeneralImageImageServiceError } from '@/lib/automation/generalImage/errors';
import type { MatteWriteScope, PixelRect, Raster, ResolvedMatte } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { completePaidMarkFootprint } from '@/lib/automation/generalImage/paidMarkFootprint';
import { paidPatchPrompt } from '@/lib/automation/generalImage/paidPatchPrompt';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { RenderedLayerCandidate } from '@/lib/automation/generalImage/sources/compete';
import {
  evaluateGeneratedVsLocalDraft,
  type GeneratedVsLocalSelection,
} from '@/lib/automation/generalImage/sources/generatedDraftSelection';
import {
  evaluateRemovalFloorTrigger,
  type RemovalFloorTriggerDecision,
} from '@/lib/automation/generalImage/sources/removalFloorTrigger';
import { layerSourceVerificationMatte } from '@/lib/automation/generalImage/sources/layerSourceComposite';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageImageReceipt,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
  type GeneralImageWorkerPort,
} from '@/lib/automation/generalImage/types';
import { maskCrop, outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import {
  groundCase, rehearseCase, replayRehearsalCandidate, type RehearsalCase, type RemovalGroundingMode,
} from '../engine-eval/rehearseStructuredRemoval';
import { ImageServiceFailure } from '../generalImageWorker/imageServiceFailure';
import { continueCatalogueEdges } from './catalogueEdgeContinuation';
import { extrudeCatalogueCrossings, measureCatalogueRails } from './catalogueRailCrossings';
import { suppressCatalogueInkGhosts, type CohortInk } from './cohortGhostSuppression';
import { harmoniseCatalogueTone } from './cohortToneHarmonise';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL } from '@/lib/automation/generalImage/layerSourceProtocol';
import { projectCatalogueFootprint, reconcileCatalogueReviews, reviewCatalogueDraft } from './shopReadyRubric';

export interface CohortSupport {
  readonly mask: Uint8Array;
  readonly protectedPixels?: Uint8Array;
  readonly ink?: CohortInk;
  readonly footprint?: Uint8Array;
}

type ContinuationMetrics = Omit<ReturnType<typeof continueCatalogueEdges>, 'raster'>;
type RailMetrics = ReturnType<typeof extrudeCatalogueCrossings>['metrics'] & {
  controlRoute?: string;
  controlPassed: boolean;
};

export interface CataloguePaidCleanPlateReceipt {
  readonly caseId: string;
  readonly triggered: boolean;
  readonly triggerReasons: readonly string[];
  readonly triggerScore: number;
  readonly dispatched: boolean;
  readonly status:
    | 'not-triggered'
    | 'no-admitted-mask'
    | 'refused-budget'
    | 'provider-failed'
    | 'pixel-lock-violated'
    | 'paid-accepted'
    | 'paid-kept-local';
  readonly winner: 'paid' | 'local';
  readonly selectionReason: string | null;
  readonly selectionImprovement: number | null;
  readonly chargedMicros: number;
  readonly costStatus: GeneralImageImageReceipt['costStatus'] | null;
  readonly failureReason: string | null;
  readonly disclosure?: GeneralImageImageReceipt['disclosure'];
  readonly measurements?: Readonly<Record<string, number>>;
}

export interface CataloguePaidCleanPlateOptions {
  readonly enabled: boolean;
  readonly imageEdit: NonNullable<GeneralImageWorkerPort['imageEdit']>;
  readonly imageService: NonNullable<GeneralImageServiceRequest['imageService']>;
  readonly maxCostMicros: number;
  readonly remainingBudgetMicros?: () => number;
  readonly onReceipt?: (receipt: CataloguePaidCleanPlateReceipt) => void;
}

interface CatalogueRemovalOptions {
  readonly continueEdges?: boolean;
  readonly railExtrusion?: boolean;
  readonly ghostSuppression?: boolean;
  readonly toneHarmonisation?: boolean;
  readonly verifyCohortFill?: boolean;
  readonly shopReadyReview?: CohortSupport & { readonly ink: CohortInk };
  readonly paidCleanPlate?: CataloguePaidCleanPlateOptions;
}

type GhostMetrics = ReturnType<typeof suppressCatalogueInkGhosts>['stats'];
type ToneMetrics = ReturnType<typeof harmoniseCatalogueTone>['metrics'];

export async function groundCatalogueRemoval(item: RehearsalCase, directory: string, path: string,
  mode: RemovalGroundingMode = { kind: 'classical' }) {
  return groundCase(item, directory, mode, path);
}

export async function runCatalogueRemoval(
  item: RehearsalCase, directory: string, worker: GeneralImageWorkerPort,
  ground: Awaited<ReturnType<typeof groundCatalogueRemoval>>, support?: CohortSupport, signal?: AbortSignal,
  options: CatalogueRemovalOptions = {},
) {
  const { native, working } = ground;
  let result: Raster | undefined;
  let reference: Raster | undefined;
  let pendingReview: ((draft: Raster) => Promise<{
    preview: Awaited<ReturnType<typeof reviewCatalogueDraft>>;
    native: Awaited<ReturnType<typeof reviewCatalogueDraft>>;
  }>) | undefined;
  let railExtrusion: RailMetrics | undefined;
  let ghostSuppression: { preview: GhostMetrics; native: GhostMetrics } | undefined;
  let edgeContinuation: { preview: ContinuationMetrics; native: ContinuationMetrics; seconds: number } | undefined;
  let toneHarmonisation: { preview: ToneMetrics; native: ToneMetrics; seconds: number } | undefined;
  let cohortFinish: { preview: GhostMetrics; native: GhostMetrics } | undefined;
  let cohortRefusal: string | undefined;
  let substitutions = 0;
  let previewOutsideWrites = 0, nativeOutsideWrites = 0;
  let previewAudits = 0, nativeAudits = 0, nativeReplays = 0;
  const workerCalls: string[] = [];
  let excludedDonorRequests = 0, donorPhaseRefusals = 0;
  const removalMethods: Record<number, number> = {};
  const measuredWorker: GeneralImageWorkerPort = {
    ...worker,
    async runLayerSource(request, signal) {
      signal.throwIfAborted();
      workerCalls.push(request.kind);
      if (request.kind === 'donor' && request.donorExclusion8Base64) excludedDonorRequests++;
      const outcome = await worker.runLayerSource!(request, signal);
      if (request.kind === 'donor' && outcome.kind === 'refused' && outcome.reason === GENERAL_IMAGE_DONOR_PHASE_REFUSAL) {
        donorPhaseRefusals++;
      }
      if (request.kind === 'remove-mark' && outcome.kind === 'pixels') {
        const method = outcome.measurements.removalMethod;
        if (method !== undefined) removalMethods[method] = (removalMethods[method] ?? 0) + 1;
      }
      signal.throwIfAborted();
      return outcome;
    },
  };
  const atlases = support && removalMaskAtlas(ground.scene.toPartAtlas(), 'planted-mark', native, working,
    support.mask, support.protectedPixels);
  const reviewSupport = options.shopReadyReview;
  const reviewAtlases = reviewSupport && (reviewSupport === support ? atlases
    : removalMaskAtlas(ground.scene.toPartAtlas(), 'planted-mark', native, working, reviewSupport.mask, reviewSupport.protectedPixels));
  const started = performance.now();
  let hardChecks = false;
  let route: string | undefined;
  let candidates = 0;
  let capturedMatte: ResolvedMatte | undefined;
  let capturedTriggerMatte: ResolvedMatte | undefined;
  let capturedScope: MatteWriteScope | undefined;
  let capturedCore: Uint8Array | undefined;
  let capturedDonorRefused = false;
  let capturedPreview: Raster | undefined;
  let paidCleanPlate: CataloguePaidCleanPlateReceipt | undefined;
  const attempts = await rehearseCase(item, directory, measuredWorker, { kind: 'classical' }, undefined, {
    ground, signal,
    ...(atlases ? { substitute: () => { substitutions++; return atlases.atlas; } } : {}),
    competition(competition, matte, scope) {
      const { winner } = competition;
      candidates = competition.candidates.length;
      hardChecks = winner.score.passedHardChecks;
      route = winner.proposal.sourceKind;
      capturedMatte = matte;
      capturedTriggerMatte = layerSourceVerificationMatte(winner.proposal.source, matte);
      capturedScope = scope;
      const activeAtlas = (atlases?.atlas ?? ground.scene.toPartAtlas()) as {
        getMarkCore?(ref: { part: string }, grid: 'working', r: PixelRect): Uint8Array | null;
      };
      // A substituted cohort atlas replaces the mark footprint; never pair it with a stale pre-substitution markCore.
      capturedCore = atlases
        ? maskCrop(atlases.work, working.width, matte.roi)
        : (activeAtlas.getMarkCore?.({ part: 'planted-mark' }, 'working', matte.roi) ?? matte.alpha);
      capturedDonorRefused = competition.refused.some(entry => entry.proposal.sourceKind === 'inpaint:donor');
      const fullSize = sameGrid(native, working);
      const replay = (candidate: RenderedLayerCandidate) => {
        if (fullSize) return candidate.raster;
        nativeReplays++;
        return replayRehearsalCandidate(candidate, matte, working, native, scope).result;
      };
      result = replay(winner);
      let previewResult = winner.raster;
      let railMeasurements: ReturnType<typeof measureCatalogueRails> | undefined;
      if (atlases) {
        for (const candidate of competition.candidates) {
          const full = candidate === winner ? result : replay(candidate);
          previewOutsideWrites += outsideWrites(working, candidate.raster, atlases.work);
          nativeOutsideWrites += outsideWrites(native, full, atlases.limit);
          previewAudits++;
          nativeAudits++;
        }
        if (options.railExtrusion) {
          const repair = extrudeCatalogueCrossings({ working, draft: winner.raster, matte, permission: atlases.work,
            protectedPixels: atlases.workProtected, ...(fullSize ? {} : { native: {
              source: native, draft: result, permission: atlases.limit, protectedPixels: support?.protectedPixels,
            } }) });
          if (outsideWrites(winner.raster, repair.preview, atlases.work) || outsideWrites(result, repair.result, atlases.limit)) {
            throw new Error('Rail crossings wrote outside the supplied mask.');
          }
          reference ??= result;
          previewResult = repair.preview;
          result = repair.result;
          railMeasurements = repair;
          railExtrusion = { ...repair.metrics, controlRoute: route, controlPassed: hardChecks };
        }
        if (previewOutsideWrites || nativeOutsideWrites) throw new Error('Engine candidate wrote outside the supplied mask.');
        if (options.continueEdges && hardChecks && route === 'op:remove-mark') {
          const edgeStart = performance.now();
          reference ??= result;
          const { raster: preview, ...previewMetrics } = continueCatalogueEdges(
            working, previewResult, atlases.work, atlases.workProtected,
          );
          const { raster: repaired, ...nativeMetrics } = fullSize
            ? { raster: preview, ...previewMetrics }
            : continueCatalogueEdges(native, result, atlases.limit, support?.protectedPixels);
          if (outsideWrites(winner.raster, preview, atlases.work) || outsideWrites(result, repaired, atlases.limit)) {
            throw new Error('Edge continuation wrote outside the supplied mask.');
          }
          edgeContinuation = { preview: previewMetrics, native: nativeMetrics, seconds: (performance.now() - edgeStart) / 1000 };
          previewResult = preview;
          result = repaired;
        }
        if (!options.verifyCohortFill && options.ghostSuppression && options.railExtrusion && support?.ink) {
          const preview = suppressCatalogueInkGhosts(working, previewResult, atlases.work, support.ink, atlases.workProtected);
          const nativeGhost = fullSize && previewResult === result ? preview
            : suppressCatalogueInkGhosts(native, result, atlases.limit, support.ink, support.protectedPixels);
          if (outsideWrites(previewResult, preview.raster, atlases.work) || outsideWrites(result, nativeGhost.raster, atlases.limit)) {
            throw new Error('Ink suppression wrote outside the supplied mask.');
          }
          ghostSuppression = { preview: preview.stats, native: nativeGhost.stats };
          previewResult = preview.raster;
          result = nativeGhost.raster;
        }
        if (options.toneHarmonisation && hardChecks) {
          signal?.throwIfAborted();
          const toneStart = performance.now();
          const preview = harmoniseCatalogueTone({ source: working, draft: previewResult,
            permission: atlases.work, protectedPixels: atlases.workProtected });
          const nativeTone = fullSize && previewResult === result ? preview
            : harmoniseCatalogueTone({ source: native, draft: result,
              permission: atlases.limit, protectedPixels: support?.protectedPixels });
          if (outsideWrites(previewResult, preview.raster, atlases.work) || outsideWrites(result, nativeTone.raster, atlases.limit)) {
            throw new Error('Tone harmonisation wrote outside the supplied mask.');
          }
          toneHarmonisation = { preview: preview.metrics, native: nativeTone.metrics, seconds: (performance.now() - toneStart) / 1000 };
          reference ??= result;
          previewResult = preview.raster;
          result = nativeTone.raster;
        }
        if (options.verifyCohortFill && support?.ink && hardChecks) {
          const preview = finishCohortFill(working, previewResult, atlases.work, support.ink, atlases.workProtected);
          const full = fullSize && previewResult === result ? preview
            : finishCohortFill(native, result, atlases.limit, support.ink, support.protectedPixels);
          if (outsideWrites(previewResult, preview.raster, atlases.work) || outsideWrites(result, full.raster, atlases.limit)) {
            throw new Error('Cohort blend exceeded the authorized write scope.');
          }
          reference ??= result;
          previewResult = preview.raster;
          result = full.raster;
          cohortFinish = { preview: preview.stats, native: full.stats };
        }
      }
      capturedPreview = previewResult;
      if (reviewSupport && reviewAtlases) {
        const nativePermission = reviewAtlases.limit;
        const workingPermission = reviewAtlases.work;
        const rails = railMeasurements ?? measureCatalogueRails({
          working, draft: previewResult, matte, permission: workingPermission, protectedPixels: reviewAtlases.workProtected,
          ...(fullSize ? {} : { native: { source: native, draft: result, permission: nativePermission,
            protectedPixels: reviewSupport.protectedPixels } }),
        });
        pendingReview = async nativeDraft => {
          const activePreview = capturedPreview ?? previewResult;
          const preview = await reviewCatalogueDraft({
            source: working, draft: activePreview, permission: workingPermission, protectedPixels: reviewAtlases.workProtected,
            ink: reviewSupport.ink, footprint: projectCatalogueFootprint(reviewSupport.footprint, native, working),
            rails: rails.measurePreview, recover: !!support, signal,
          });
          const full = fullSize && activePreview === nativeDraft ? preview : await reviewCatalogueDraft({
            source: native, draft: nativeDraft, permission: nativePermission, protectedPixels: reviewSupport.protectedPixels,
            ink: reviewSupport.ink, footprint: reviewSupport.footprint,
            rails: rails.measureNative, recover: !!support, signal,
          });
          return reconcileCatalogueReviews(preview, full, activePreview, nativeDraft);
        };
      }
    },
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return { routed: { reason: 'The local removal competition exceeded its time limit.' } };
    }
    throw error;
  });
  if (options.paidCleanPlate?.enabled && result && capturedPreview && capturedMatte && capturedCore) {
    const paidOutcome = await runCataloguePaidCleanPlate({
      caseId: item.id,
      working,
      native,
      localPreview: capturedPreview,
      localNative: result,
      matte: capturedMatte,
      triggerMatte: capturedTriggerMatte ?? capturedMatte,
      core: capturedCore,
      donorRefused: capturedDonorRefused,
      scope: capturedScope,
      workingPermission: atlases?.work,
      workingProtected: atlases?.workProtected,
      nativePermission: atlases?.limit,
      nativeProtected: support?.protectedPixels,
      options: options.paidCleanPlate,
      signal: signal ?? new AbortController().signal,
    });
    paidCleanPlate = paidOutcome.receipt;
    options.paidCleanPlate.onReceipt?.(paidOutcome.receipt);
    if (paidOutcome.accepted && paidOutcome.working && paidOutcome.native) {
      reference ??= result;
      capturedPreview = paidOutcome.working;
      result = paidOutcome.native;
      route = 'source:generative:clean-plate';
    }
  }
  let shopReady: { preview: Omit<Awaited<ReturnType<typeof reviewCatalogueDraft>>, 'raster'>;
    native: Omit<Awaited<ReturnType<typeof reviewCatalogueDraft>>, 'raster'> } | undefined;
  if (pendingReview && result) {
    const reviewed = await pendingReview(result);
    const { raster: nativeRaster, ...nativeReview } = reviewed.native;
    const { raster: _previewRaster, ...previewReview } = reviewed.preview;
    if (nativeRaster !== result) reference ??= result;
    result = nativeRaster;
    shopReady = { preview: previewReview, native: nativeReview };
  }
  if (options.verifyCohortFill && hardChecks && result
    && (!cohortFinish || !shopReady?.preview.reached || !shopReady.native.reached
      || !shopReady.preview.final.gates.hardwareAndLabels || !shopReady.native.final.gates.hardwareAndLabels)) {
    cohortRefusal = 'The finished fill did not pass the hardware inventory check.';
    hardChecks = false;
    result = undefined;
  }
  const stats = { wallSeconds: (performance.now() - started) / 1000, substitutions, candidates, workerCalls, hardChecks,
    route, previewAudits, nativeAudits, nativeReplays, previewOutsideWrites, nativeOutsideWrites,
    excludedDonorRequests, donorPhaseRefusals, removalMethods, edgeContinuation, railExtrusion, ghostSuppression,
    ...(toneHarmonisation ? { toneHarmonisation } : {}), ...(shopReady ? { shopReady } : {}),
    ...(cohortFinish ? { cohortFinish } : {}), ...(paidCleanPlate ? { paidCleanPlate } : {}),
    refusal: cohortRefusal ?? attempts.routed?.reason };
  return { result, reference, stats };
}

function alphaChanged(before: Raster, after: Raster): boolean {
  for (let i = 3; i < before.data.length; i += 4) {
    if (before.data[i] !== after.data[i]) return true;
  }
  return false;
}

async function runCataloguePaidCleanPlate(input: {
  readonly caseId: string;
  readonly working: Raster;
  readonly native: Raster;
  readonly localPreview: Raster;
  readonly localNative: Raster;
  readonly matte: ResolvedMatte;
  readonly triggerMatte: ResolvedMatte;
  readonly core: Uint8Array;
  readonly donorRefused: boolean;
  readonly scope: MatteWriteScope | undefined;
  readonly workingPermission?: Uint8Array;
  readonly workingProtected?: Uint8Array;
  readonly nativePermission?: Uint8Array;
  readonly nativeProtected?: Uint8Array;
  readonly options: CataloguePaidCleanPlateOptions;
  readonly signal: AbortSignal;
}): Promise<{
  readonly accepted: boolean;
  readonly working?: Raster;
  readonly native?: Raster;
  readonly receipt: CataloguePaidCleanPlateReceipt;
}> {
  const {
    caseId, working, native, localPreview, matte, triggerMatte, core, donorRefused, scope,
    workingPermission, workingProtected, nativePermission, nativeProtected, options, signal,
  } = input;
  const trigger: RemovalFloorTriggerDecision = evaluateRemovalFloorTrigger({
    before: working,
    incumbent: localPreview,
    matte: triggerMatte,
    core,
    donorRefused,
    nativeSize: { width: native.width, height: native.height },
  });
  const baseReceipt = {
    caseId,
    triggered: trigger.trigger,
    triggerReasons: trigger.reasons,
    triggerScore: trigger.score,
  };
  if (!trigger.trigger) {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: false,
        status: 'not-triggered',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros: 0,
        costStatus: null,
        failureReason: null,
      }),
    };
  }

  const { roi, alpha } = matte;
  const roiPermission = workingPermission
    ? maskCrop(workingPermission, working.width, roi)
    : scope
      ? scope('working', roi, working)
      : alpha.slice();
  let protectedClipped = false;
  if (workingProtected) {
    const roiProtected = maskCrop(workingProtected, working.width, roi);
    for (let i = 0; i < roiPermission.length; i += 1) {
      if (roiProtected[i]) {
        if (core[i]) protectedClipped = true;
        roiPermission[i] = 0;
      }
    }
  }
  const workingRoiSource = sliceDestinationRoi(working, roi);
  const completed = completePaidMarkFootprint({
    width: roi.width,
    height: roi.height,
    fittedMark: core,
    source: workingRoiSource,
    permission: roiPermission,
  });
  const admittedAlpha = Uint8Array.from(completed.alpha, (value, index) => (
    value > 0 || (alpha[index]! > 0 && roiPermission[index]! > 0) ? roiPermission[index]! : 0
  ));
  if (protectedClipped || !admittedAlpha.some(Boolean)) {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: false,
        status: 'no-admitted-mask',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros: 0,
        costStatus: null,
        failureReason: 'no-admitted-mask',
      }),
    };
  }

  const remaining = options.remainingBudgetMicros ? options.remainingBudgetMicros() : options.maxCostMicros;
  const effectiveCeiling = Math.min(
    options.maxCostMicros,
    options.imageService.maxCostMicrosPerCall,
    remaining,
  );
  if (!Number.isSafeInteger(effectiveCeiling) || effectiveCeiling <= 0) {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: false,
        status: 'refused-budget',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros: 0,
        costStatus: null,
        failureReason: 'allowance-insufficient',
      }),
    };
  }

  const fullAdmittedAlpha = new Uint8Array(working.width * working.height);
  for (let row = 0; row < roi.height; row += 1) {
    fullAdmittedAlpha.set(
      admittedAlpha.subarray(row * roi.width, (row + 1) * roi.width),
      (roi.y + row) * working.width + roi.x,
    );
  }
  const maskRgba = new Uint8Array(fullAdmittedAlpha.length * 4);
  for (let i = 0; i < fullAdmittedAlpha.length; i += 1) {
    maskRgba.fill(fullAdmittedAlpha[i]!, i * 4, i * 4 + 4);
  }
  const encodedSource = encodeGeneralImagePixels(working.width, working.height, working.data);
  const encodedMask = encodeGeneralImagePixels(working.width, working.height, maskRgba);
  if (!encodedSource || !encodedMask) {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: false,
        status: 'no-admitted-mask',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros: 0,
        costStatus: null,
        failureReason: 'encode-failed',
      }),
    };
  }

  const sourceAsset: GeneralImageAsset = {
    id: `${caseId}-source`,
    name: `${caseId}.png`,
    role: 'source',
    ...encodedSource,
  };
  const maskAsset: GeneralImageAsset = {
    id: `${caseId}-mask`,
    name: `${caseId}-mask.png`,
    role: 'mask',
    ...encodedMask,
  };
  const prompt = paidPatchPrompt('', { kind: 'clean-plate', width: working.width, height: working.height });
  let serviceResult: GeneralImageServiceResult;
  try {
    serviceResult = await options.imageEdit({
      version: GENERAL_IMAGE_PROTOCOL,
      taskId: caseId,
      intentEpoch: 0,
      prompt,
      source: sourceAsset,
      mask: maskAsset,
      cropOnly: true,
      quality: 'low',
      patchKind: 'clean-plate',
      maskOrigin: 'engine',
      maxCostMicros: effectiveCeiling,
      imageService: options.imageService,
    }, signal);
  } catch (error: unknown) {
    const failure = error instanceof ImageServiceFailure || error instanceof GeneralImageImageServiceError ? error : null;
    const isBudgetRefusal = failure?.reason === 'allowance-insufficient'
      || (failure?.kind === 'billing' && failure?.dispatch === 'notSent');
    const settled = failure?.receipt?.chargedMicros ?? 0;
    const costStatus = failure?.receipt?.costStatus ?? null;
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: failure?.dispatch !== 'notSent',
        status: isBudgetRefusal ? 'refused-budget' : 'provider-failed',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros: settled,
        costStatus,
        failureReason: failure?.reason ?? (error instanceof Error ? error.message : 'provider-failed'),
        ...(failure?.receipt?.disclosure ? { disclosure: failure.receipt.disclosure } : {}),
      }),
    };
  }

  const decoded = decodeGeneralImagePixels(serviceResult.pixels);
  const chargedMicros = serviceResult.chargedMicros ?? 0;
  const costStatus = serviceResult.costStatus ?? null;
  if (!decoded || serviceResult.pixels.width !== working.width || serviceResult.pixels.height !== working.height) {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: true,
        status: 'provider-failed',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros,
        costStatus,
        failureReason: 'invalid-service-pixels',
        ...(serviceResult.disclosure ? { disclosure: serviceResult.disclosure } : {}),
        ...(serviceResult.measurements ? { measurements: serviceResult.measurements } : {}),
      }),
    };
  }

  const generatedWorking: Raster = { width: working.width, height: working.height, data: decoded };
  if (outsideWrites(working, generatedWorking, fullAdmittedAlpha) > 0 || alphaChanged(working, generatedWorking)) {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: true,
        status: 'pixel-lock-violated',
        winner: 'local',
        selectionReason: null,
        selectionImprovement: null,
        chargedMicros,
        costStatus,
        failureReason: 'pixel-lock-violated',
        ...(serviceResult.disclosure ? { disclosure: serviceResult.disclosure } : {}),
        ...(serviceResult.measurements ? { measurements: serviceResult.measurements } : {}),
      }),
    };
  }

  const selectionMatte: ResolvedMatte = { roi, alpha: admittedAlpha, band: matte.band, reliable: true };
  const selection: GeneratedVsLocalSelection = evaluateGeneratedVsLocalDraft({
    taskKind: 'clean-plate',
    before: working,
    local: localPreview,
    generated: generatedWorking,
    matte: selectionMatte,
    core,
  });
  if (selection.winner !== 'paid') {
    return {
      accepted: false,
      receipt: Object.freeze({
        ...baseReceipt,
        dispatched: true,
        status: 'paid-kept-local',
        winner: 'local',
        selectionReason: selection.reason,
        selectionImprovement: selection.improvement,
        chargedMicros,
        costStatus,
        failureReason: null,
        ...(serviceResult.disclosure ? { disclosure: serviceResult.disclosure } : {}),
        ...(serviceResult.measurements ? { measurements: serviceResult.measurements } : {}),
      }),
    };
  }

  let generatedNative: Raster = generatedWorking;
  if (!sameGrid(native, working)) {
    const nativeLimitMask = nativePermission
      ? nativePermission.map((value, i) => (nativeProtected?.[i] ? 0 : value))
      : undefined;
    const nativeWriteLimit = nativeLimitMask
      ? (targetRoi: PixelRect) => maskCrop(nativeLimitMask, native.width, targetRoi)
      : scope
        ? (targetRoi: PixelRect) => scope('native-roi', targetRoi, native)
        : undefined;
    generatedNative = applyRetainedMaskedPatch(native, {
      sourceSize: { width: working.width, height: working.height },
      roi,
      patch: { width: roi.width, height: roi.height, data: sliceDestinationRoi(generatedWorking, roi) },
      workingSource: { width: roi.width, height: roi.height, data: workingRoiSource },
      mask: admittedAlpha,
      band: matte.band,
      detail: 'match-grain',
      featherPx: 0,
      ...(nativeWriteLimit ? { nativeWriteLimit } : {}),
    });
    if ((nativeLimitMask && outsideWrites(native, generatedNative, nativeLimitMask) > 0) || alphaChanged(native, generatedNative)) {
      return {
        accepted: false,
        receipt: Object.freeze({
          ...baseReceipt,
          dispatched: true,
          status: 'pixel-lock-violated',
          winner: 'local',
          selectionReason: selection.reason,
          selectionImprovement: selection.improvement,
          chargedMicros,
          costStatus,
          failureReason: 'native-pixel-lock-violated',
          ...(serviceResult.disclosure ? { disclosure: serviceResult.disclosure } : {}),
          ...(serviceResult.measurements ? { measurements: serviceResult.measurements } : {}),
        }),
      };
    }
  }

  return {
    accepted: true,
    working: generatedWorking,
    native: generatedNative,
    receipt: Object.freeze({
      ...baseReceipt,
      dispatched: true,
      status: 'paid-accepted',
      winner: 'paid',
      selectionReason: selection.reason,
      selectionImprovement: selection.improvement,
      chargedMicros,
      costStatus,
      failureReason: null,
      ...(serviceResult.disclosure ? { disclosure: serviceResult.disclosure } : {}),
      ...(serviceResult.measurements ? { measurements: serviceResult.measurements } : {}),
    }),
  };
}

function sameGrid(a: Raster, b: Raster) {
  return a.width === b.width && a.height === b.height;
}

export function unpackCohortSupport(raster: Raster): CohortSupport {
  const pixels = raster.width * raster.height;
  return {
    mask: Uint8Array.from({ length: pixels }, (_, i) => raster.data[4 * i] || raster.data[4 * i + 1] ? 255 : 0),
    protectedPixels: Uint8Array.from({ length: pixels }, (_, i) => raster.data[4 * i + 3] === 255 ? 0 : 255),
    footprint: Uint8Array.from({ length: pixels }, (_, i) => raster.data[4 * i] ? 255 : raster.data[4 * i + 1] ? 128 : 0),
  };
}
