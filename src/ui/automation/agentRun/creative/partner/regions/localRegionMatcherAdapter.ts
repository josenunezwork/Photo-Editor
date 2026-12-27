import type { CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { RegionLocalMatchPortV1 } from '@/lib/automation/agent/creativePartner/regions/regionReviewController';
import { regionGridIsAdmittedV1 } from '@/lib/automation/agent/creativePartner/regions/regionMaskAlgebra';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';
import {
  circleItPreviewSelectionV1,
  isCircleItCandidateVisibleV1,
  rankCircleItCandidatesV1,
  scoreCircleItCandidateV1,
} from '@/ui/canvas/segmentation-lazy/circleItCandidateModel';

/** Created only inside the on-demand Ask graph; first inference still requires a labeled click. */
export function createLocalRegionMatcherAdapterV1(options: {
  readonly frame: CreativeAssignmentFrameV1;
  readonly isFrameCurrent: (frame: CreativeAssignmentFrameV1) => boolean;
  readonly capturePixels: (frame: CreativeAssignmentFrameV1, signal: AbortSignal, retainedBytes: number) => Promise<Uint8Array | null>;
  readonly includeSky?: boolean;
  readonly createRuntime?: () => Promise<Pick<LocalSegmentationRuntime, 'initialize' | 'segmentSelectionSet' | 'dispose'>>;
}): RegionLocalMatchPortV1 {
  let runtime: Awaited<ReturnType<NonNullable<typeof options.createRuntime>>> | null = null;
  let loading: Promise<Pick<LocalSegmentationRuntime, 'initialize' | 'segmentSelectionSet' | 'dispose'>> | null = null;
  let disposed = false;
  const { width, height } = options.frame.attempt.source;
  const current = (signal: AbortSignal) => !disposed && !signal.aborted && options.isFrameCurrent(options.frame);
  return Object.freeze<RegionLocalMatchPortV1>({
    async match(ring, signal) {
      if (!regionGridIsAdmittedV1(width, height) || ring.length !== width * height || !current(signal)) return { code: 'stale' };
      try {
        const hardRing = Uint8Array.from(ring, value => value >= 128 ? 255 : 0);
        // Reserve caller masks, RGB copies, candidate storage/readback/intersection/feather
        // scratch and fixed six-class logits. Native frame capture has its own accounting.
        const scratchBytes = width * height * 64 + 256 * 256 * 9 * 4;
        const captured = await options.capturePixels(options.frame, signal, scratchBytes);
        if (!current(signal)) return { code: 'stale' };
        if (!captured || captured.length !== width * height * 4) return { code: 'unavailable' };
        const rgba = captured.slice();
        const sourceDigest = await sha256Bytes(rgba, { domain: 'gimpshop-web:cp-region-local-source:v1' });
        if (!current(signal)) return { code: 'stale' };
        if (!runtime) {
          if (!loading) loading = (async () => {
            const created = options.createRuntime ? await options.createRuntime()
              : new (await import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')).LocalSegmentationRuntime();
            if (disposed) { created.dispose(); throw new Error('Local region matcher is disposed.'); }
            runtime = created; return created;
          })().finally(() => { loading = null; });
          await loading;
        }
        if (!runtime || !current(signal)) return { code: 'stale' };
        await runtime.initialize(signal);
        if (!current(signal)) return { code: 'stale' };
        const source = options.frame.attempt.source;
        const candidates = await runtime.segmentSelectionSet({ binding: { source: Object.freeze({}), document: options.frame,
          documentId: source.documentId, revision: source.revision, generation: source.rendererGeneration,
          sourceDigest, width, height }, rgba,
          kinds: options.includeSky ? ['subject', 'background', 'skin', 'sky-estimate'] : ['subject', 'background', 'skin'], signal });
        if (!current(signal)) return { code: 'stale' };
        const results = candidates.flatMap(({ kind, candidate }) => {
          const mask = readLocalSegmentationSelectionCandidateAlpha8(candidate);
          if (!mask || mask.length !== hardRing.length) return [];
          const score = scoreCircleItCandidateV1(kind, hardRing, mask);
          if (!isCircleItCandidateVisibleV1(score)) return [];
          const preview = circleItPreviewSelectionV1({ ring: hardRing, candidate: mask, width, height });
          if (!preview) return [];
          return [{ kind, score, alpha8: Uint8Array.from(preview.data, value => Math.round(value * 255)) }];
        });
        const ranking = rankCircleItCandidatesV1(results.map(result => result.score));
        return { code: 'matched', candidates: results.map(({ kind, alpha8, score }) => ({ kind, alpha8, ringCoverageBps: score.ringCoverageBps })),
          suggested: ranking.suggested === 'ring' || ranking.suggested === 'thing' ? null : ranking.suggested };
      } catch { return { code: current(signal) ? 'unavailable' : 'stale' }; }
    },
    dispose() { disposed = true; runtime?.dispose(); runtime = null; },
  });
}
