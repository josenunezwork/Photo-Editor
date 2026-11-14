import { sha256Bytes } from '@/lib/automation/core/digest';
import { readLocalSegmentationSelectionCandidateAlpha8 } from '@/lib/automation/spatial/localSegmentation';
import { chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { LocalSegmentationRuntime } from './localSegmentationRuntime';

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
  const runtime = new LocalSegmentationRuntime();
  try {
    await runtime.initialize(signal);
    signal.throwIfAborted();
    const source = Object.freeze({});
    const binding = { source, document: source, documentId: pixels.documentId, revision: 0, generation: 0,
      sourceDigest: await sha256Bytes(pixels.rgba), width: pixels.width, height: pixels.height };
    signal.throwIfAborted();
    onInference();
    const candidate = await runtime.segmentSelection({ binding, rgba: pixels.rgba, kind: 'subject', signal });
    alpha = readLocalSegmentationSelectionCandidateAlpha8(candidate);
  } catch { signal.throwIfAborted(); }
  finally { runtime.dispose(); }
  signal.throwIfAborted();
  return chooseMarketplaceCutout({ width: pixels.width, height: pixels.height, data: pixels.rgba }, alpha);
}
