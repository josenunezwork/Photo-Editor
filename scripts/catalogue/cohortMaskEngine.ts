import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RailCompetitionAttempt, RenderedLayerCandidate } from '@/lib/automation/generalImage/sources/compete';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import {
  groundCase, rehearseCase, replayRehearsalCandidate, type RehearsalCase, type RemovalGroundingMode,
} from '../engine-eval/rehearseStructuredRemoval';
import { continueCatalogueEdges } from './catalogueEdgeContinuation';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL } from '@/lib/automation/generalImage/layerSourceProtocol';

export interface CohortSupport {
  readonly mask: Uint8Array;
  readonly protectedPixels?: Uint8Array;
}

type ContinuationMetrics = Omit<ReturnType<typeof continueCatalogueEdges>, 'raster'>;
type RailMetrics = Omit<RailCompetitionAttempt, 'control'> & {
  controlRoute?: string;
  controlPassed: boolean;
  nativeChanged: number;
};

interface CatalogueRemovalOptions {
  readonly continueEdges?: boolean;
  readonly railExtrusion?: boolean;
}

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
  let railAttempt: RailCompetitionAttempt | undefined;
  let railExtrusion: RailMetrics | undefined;
  let edgeContinuation: { preview: ContinuationMetrics; native: ContinuationMetrics; seconds: number } | undefined;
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
  const started = performance.now();
  let hardChecks = false;
  let route: string | undefined;
  let candidates = 0;
  const attempts = await rehearseCase(item, directory, measuredWorker, { kind: 'classical' }, undefined, {
    ground, signal,
    ...(atlases ? { substitute: () => { substitutions++; return atlases.atlas; } } : {}),
    ...(atlases && options.railExtrusion ? { railExtrusion: { onAttempt(attempt: RailCompetitionAttempt) {
      railAttempt = attempt;
      const { control, ...fit } = attempt;
      railExtrusion = { ...fit, nativeChanged: 0, controlRoute: control?.proposal.sourceKind,
        controlPassed: control?.score.passedHardChecks ?? false };
    } } } : {}),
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
      if (atlases) {
        for (const candidate of competition.candidates) {
          const full = candidate === winner ? result : replay(candidate);
          previewOutsideWrites += outsideWrites(working, candidate.raster, atlases.work);
          nativeOutsideWrites += outsideWrites(native, full, atlases.limit);
          previewAudits++;
          nativeAudits++;
        }
        if (railAttempt && railExtrusion) {
          const { control, outcome } = railAttempt;
          if (outcome === 'selected') {
            reference = control ? replay(control) : undefined;
            if (control && reference && (outsideWrites(working, control.raster, atlases.work)
                || outsideWrites(native, reference, atlases.limit))) {
              throw new Error('Rail control wrote outside the supplied mask.');
            }
            railExtrusion.nativeChanged = changedPixels(reference ?? native, result);
          } else {
            reference = result;
          }
          // An independent alpha audit includes pixels inside the admitted footprint.
          for (let i = 3; i < native.data.length; i += 4) {
            if (result.data[i] !== native.data[i]) throw new Error('Rail comparison changed source alpha.');
          }
        }
        if (previewOutsideWrites || nativeOutsideWrites) throw new Error('Engine candidate wrote outside the supplied mask.');
        if (options.continueEdges && hardChecks && route === 'op:remove-mark') {
          const edgeStart = performance.now();
          reference = result;
          const { raster: preview, ...previewMetrics } = continueCatalogueEdges(
            working, winner.raster, atlases.work, atlases.workProtected,
          );
          const { raster: repaired, ...nativeMetrics } = fullSize
            ? { raster: preview, ...previewMetrics }
            : continueCatalogueEdges(native, result, atlases.limit, support?.protectedPixels);
          if (outsideWrites(winner.raster, preview, atlases.work) || outsideWrites(result, repaired, atlases.limit)) {
            throw new Error('Edge continuation wrote outside the supplied mask.');
          }
          edgeContinuation = { preview: previewMetrics, native: nativeMetrics, seconds: (performance.now() - edgeStart) / 1000 };
          result = repaired;
        }
      }
    },
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return { routed: { reason: 'The local removal competition exceeded its time limit.' } };
    }
    throw error;
  });
  const stats = { wallSeconds: (performance.now() - started) / 1000, substitutions, candidates, workerCalls, hardChecks,
    route, previewAudits, nativeAudits, nativeReplays, previewOutsideWrites, nativeOutsideWrites,
    excludedDonorRequests, donorPhaseRefusals, removalMethods, edgeContinuation, railExtrusion, refusal: attempts.routed?.reason };
  return { result, reference, stats };
}

function changedPixels(before: Raster, after: Raster): number {
  let changed = 0;
  for (let i = 0; i < before.data.length; i += 4) {
    if (before.data[i] !== after.data[i] || before.data[i + 1] !== after.data[i + 1]
        || before.data[i + 2] !== after.data[i + 2] || before.data[i + 3] !== after.data[i + 3]) changed++;
  }
  return changed;
}

function sameGrid(a: Raster, b: Raster) {
  return a.width === b.width && a.height === b.height;
}

export function unpackCohortSupport(raster: Raster): CohortSupport {
  const pixels = raster.width * raster.height;
  return {
    mask: Uint8Array.from({ length: pixels }, (_, i) => raster.data[4 * i] || raster.data[4 * i + 1] ? 255 : 0),
    protectedPixels: Uint8Array.from({ length: pixels }, (_, i) => raster.data[4 * i + 3] === 255 ? 0 : 255),
  };
}
