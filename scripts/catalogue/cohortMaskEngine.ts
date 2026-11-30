import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { outsideWrites, removalMaskAtlas } from '../engine-eval/removalMaskAtlas';
import {
  groundCase, rehearseCase, replayRehearsalCandidate, type RehearsalCase, type RemovalGroundingMode,
} from '../engine-eval/rehearseStructuredRemoval';

export interface CohortSupport {
  readonly mask: Uint8Array;
  readonly protectedPixels?: Uint8Array;
}

export async function groundCatalogueRemoval(item: RehearsalCase, directory: string, path: string,
  mode: RemovalGroundingMode = { kind: 'classical' }) {
  return groundCase(item, directory, mode, path);
}

export async function runCatalogueRemoval(
  item: RehearsalCase, directory: string, worker: GeneralImageWorkerPort,
  ground: Awaited<ReturnType<typeof groundCatalogueRemoval>>, support?: CohortSupport, signal?: AbortSignal,
) {
  const { native, working } = ground;
  let result: Raster | undefined;
  let substitutions = 0;
  let previewOutsideWrites = 0, nativeOutsideWrites = 0;
  let previewAudits = 0, nativeAudits = 0, nativeReplays = 0;
  const workerCalls: string[] = [];
  const measuredWorker: GeneralImageWorkerPort = {
    ...worker,
    async runLayerSource(request, signal) {
      signal.throwIfAborted();
      workerCalls.push(request.kind);
      const outcome = await worker.runLayerSource!(request, signal);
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
    competition(competition, matte, scope) {
      const { winner } = competition;
      candidates = competition.candidates.length;
      hardChecks = winner.score.passedHardChecks;
      route = winner.proposal.sourceKind;
      const fullSize = sameGrid(native, working);
      const replay = (candidate: typeof winner) => {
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
        if (previewOutsideWrites || nativeOutsideWrites) throw new Error('Engine candidate wrote outside the supplied mask.');
      }
    },
  }).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === 'TimeoutError') {
      return { routed: { reason: 'The local removal competition exceeded its time limit.' } };
    }
    throw error;
  });
  const stats = { wallSeconds: (performance.now() - started) / 1000, substitutions, candidates, workerCalls, hardChecks,
    route, previewAudits, nativeAudits, nativeReplays, previewOutsideWrites, nativeOutsideWrites, refusal: attempts.routed?.reason };
  return { result, stats };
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
