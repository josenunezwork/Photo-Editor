import { sha256Bytes } from '@/lib/automation/core/digest';
import { chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { refineSubjectCutout } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';

export interface SubjectCutoutSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly documentId: string;
}

/** Shared inference and fallback; callers own source admission and publication. */
export async function computeSubjectCutout(
  pixels: SubjectCutoutSource,
  signal: AbortSignal,
  onInference: () => void = () => undefined,
): Promise<ReturnType<typeof chooseMarketplaceCutout>> {
  signal.throwIfAborted();
  let alpha: Uint8Array | null = null;
  let unavailable = false;
  try {
    const [{ LocalSegmentationRuntime }, { readLocalSegmentationSelectionCandidateAlpha8 }] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'),
      import('@/lib/automation/spatial/localSegmentation'),
    ]);
    const runtime = new LocalSegmentationRuntime();
    try {
      await runtime.initialize(signal);
      signal.throwIfAborted();
      const source = Object.freeze({});
      const binding = { source, document: source, documentId: pixels.documentId, revision: 0, generation: 0,
        sourceDigest: await sha256Bytes(pixels.rgba), width: pixels.width, height: pixels.height };
      signal.throwIfAborted();
      onInference();
      const candidates = await runtime.segmentSelectionSet({ binding, rgba: pixels.rgba, kinds: ['subject'], signal });
      const candidate = candidates[0]?.candidate;
      alpha = candidate ? readLocalSegmentationSelectionCandidateAlpha8(candidate) : null;
    } finally { runtime.dispose(); }
  } catch { signal.throwIfAborted(); unavailable = true; }
  signal.throwIfAborted();
  const chosen = chooseMarketplaceCutout({ width: pixels.width, height: pixels.height, data: pixels.rgba }, alpha);
  if (!chosen && unavailable) throw new Error('subject-cutout-unavailable');
  return chosen?.method === 'portrait'
    ? chooseMarketplaceCutout({ width: pixels.width, height: pixels.height, data: pixels.rgba }, refineSubjectCutout(pixels, chosen.alpha))
    : chosen;
}
