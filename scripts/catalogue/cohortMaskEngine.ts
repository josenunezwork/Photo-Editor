import { finishCohortFill } from './cohortFill';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RenderedLayerCandidate } from '@/lib/automation/generalImage/sources/compete';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import {
  groundCase, rehearseCase, replayRehearsalCandidate, type RehearsalCase, type RemovalGroundingMode,
} from '../engine-eval/rehearseStructuredRemoval';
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

interface CatalogueRemovalOptions {
  readonly continueEdges?: boolean;
  readonly railExtrusion?: boolean;
  readonly ghostSuppression?: boolean;
  readonly toneHarmonisation?: boolean;
  readonly verifyCohortFill?: boolean;
  readonly shopReadyReview?: CohortSupport & { readonly ink: CohortInk };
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
  const attempts = await rehearseCase(item, directory, measuredWorker, { kind: 'classical' }, undefined, {
    ground, signal,
    ...(atlases ? { substitute: () => { substitutions++; return atlases.atlas; } } : {}),
    competition(competition, matte, scope) {
      const { winner } = competition;
      candidates = competition.candidates.length;
      hardChecks = winner.score.passedHardChecks;
      route = winner.proposal.sourceKind;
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
      if (reviewSupport && reviewAtlases) {
        const nativePermission = reviewAtlases.limit;
        const workingPermission = reviewAtlases.work;
        const rails = railMeasurements ?? measureCatalogueRails({
          working, draft: previewResult, matte, permission: workingPermission, protectedPixels: reviewAtlases.workProtected,
          ...(fullSize ? {} : { native: { source: native, draft: result, permission: nativePermission,
            protectedPixels: reviewSupport.protectedPixels } }),
        });
        pendingReview = async nativeDraft => {
          const preview = await reviewCatalogueDraft({
            source: working, draft: previewResult, permission: workingPermission, protectedPixels: reviewAtlases.workProtected,
            ink: reviewSupport.ink, footprint: projectCatalogueFootprint(reviewSupport.footprint, native, working),
            rails: rails.measurePreview, recover: !!support, signal,
          });
          const full = fullSize && previewResult === nativeDraft ? preview : await reviewCatalogueDraft({
            source: native, draft: nativeDraft, permission: nativePermission, protectedPixels: reviewSupport.protectedPixels,
            ink: reviewSupport.ink, footprint: reviewSupport.footprint,
            rails: rails.measureNative, recover: !!support, signal,
          });
          return reconcileCatalogueReviews(preview, full, previewResult, nativeDraft);
        };
      }
    },
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return { routed: { reason: 'The local removal competition exceeded its time limit.' } };
    }
    throw error;
  });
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
    ...(cohortFinish ? { cohortFinish } : {}), refusal: cohortRefusal ?? attempts.routed?.reason };
  return { result, reference, stats };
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
