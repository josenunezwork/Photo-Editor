import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { assessCutout, chooseMarketplaceCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { assessSubjectMatteConfidenceV1, refineSubjectCutout, subjectCutoutGrid } from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

export interface SubjectCutoutSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly documentId: string;
}

export interface ComputeSubjectCutoutOptions {
  readonly retainRuntime?: boolean;
  readonly onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void;
}

let retainedRuntime: LocalSegmentationRuntime | null = null;

export function resetRetainedSubjectCutoutRuntime(): void {
  retainedRuntime?.dispose();
  retainedRuntime = null;
}

/** The worker supplies the page's asset base without starting model work. */
export async function configureSubjectCutoutRuntime(wasmUrl: string): Promise<void> {
  const { LocalSegmentationRuntime } = await import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime');
  retainedRuntime ??= new LocalSegmentationRuntime({ wasmUrl });
}

export async function warmSubjectCutoutRuntime(signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  const { LocalSegmentationRuntime } = await import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime');
  const runtime = retainedRuntime ??= new LocalSegmentationRuntime();
  try { await runtime.initialize(signal); }
  catch (error) {
    if (!signal.aborted && retainedRuntime === runtime) resetRetainedSubjectCutoutRuntime();
    throw error;
  }
}

export type SubjectCutoutOutcome = (Omit<NonNullable<ReturnType<typeof chooseMarketplaceCutout>>, 'method'> & {
  readonly method: SubjectCutoutMethod;
  readonly faceGrid?: FaceConfidenceGridV1;
}) | null;

/** Shared inference and fallback; callers own source admission and publication. */
export async function computeSubjectCutout(
  pixels: SubjectCutoutSource,
  signal: AbortSignal,
  onInference: () => void = () => undefined,
  options?: ComputeSubjectCutoutOptions,
): Promise<SubjectCutoutOutcome> {
  signal.throwIfAborted();
  let alpha: Uint8Array | null = null;
  let faceGrid: FaceConfidenceGridV1 | null = null;
  let unavailable = false;
  const retain = options?.retainRuntime === true;
  try {
    const [{ LocalSegmentationRuntime }, { readLocalSegmentationSelectionCandidateAlpha8 }] = await Promise.all([
      import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'),
      import('@/lib/automation/spatial/localSegmentation'),
    ]);
    const runtime = retain ? (retainedRuntime ??= new LocalSegmentationRuntime()) : new LocalSegmentationRuntime();
    try {
      await runtime.initialize(signal);
      signal.throwIfAborted();
      const source = Object.freeze({});
      const binding = { source, document: source, documentId: pixels.documentId, revision: 0, generation: 0,
        sourceDigest: await sha256Bytes(pixels.rgba), width: pixels.width, height: pixels.height };
      signal.throwIfAborted();
      onInference();
      if (typeof runtime.segmentSubjectAndFace === 'function') {
        const both = await runtime.segmentSubjectAndFace({ binding, rgba: pixels.rgba, signal });
        faceGrid = both.face;
        alpha = both.subject ? readLocalSegmentationSelectionCandidateAlpha8(both.subject) : null;
      } else {
        const candidates = await runtime.segmentSelectionSet({ binding, rgba: pixels.rgba, kinds: ['subject'], signal });
        const candidate = candidates[0]?.candidate;
        alpha = candidate ? readLocalSegmentationSelectionCandidateAlpha8(candidate) : null;
      }
    } catch (error) {
      if (retain && !signal.aborted && retainedRuntime === runtime) {
        runtime.dispose();
        retainedRuntime = null;
      }
      throw error;
    } finally {
      if (!retain) runtime.dispose();
    }
  } catch { signal.throwIfAborted(); unavailable = true; }
  signal.throwIfAborted();
  options?.onFaceGrid?.(faceGrid);
  const withFace = (value: SubjectCutoutOutcome): SubjectCutoutOutcome =>
    value ? (faceGrid ? { ...value, faceGrid } : value) : null;
  const chosen = chooseMarketplaceCutout(
    { width: pixels.width, height: pixels.height, data: pixels.rgba },
    alpha,
    { hasFace: faceGrid !== null },
  );
  const recoverContrast = async (): Promise<SubjectCutoutOutcome> => {
    const [{ contrastSubjectCutout }, { maskSanity }] = await Promise.all([
      import('@/lib/marketplace/contrastSubjectCutout'),
      import('@/lib/marketplace/maskSanity'),
    ]);
    signal.throwIfAborted();
    const candidate = contrastSubjectCutout({ width: pixels.width, height: pixels.height, data: pixels.rgba }, alpha);
    if (candidate) {
      const refined = refineSubjectCutout(pixels, candidate.alpha, candidate);
      signal.throwIfAborted();
      if (maskSanity(refined, pixels).sane) return withFace({ alpha: refined, seedAlpha: refined, method: 'contrast' });
    }
    if (unavailable) throw new Error('subject-cutout-unavailable');
    return null;
  };
  if (!chosen) return recoverContrast();
  if (chosen.method === 'portrait') {
    const { cutoutBorderStatistics, cutoutDetailMask, preserveAttachedCutoutParts, removeEnclosedBackground } = await import('@/lib/marketplace/cutoutDetails');
    const source = { width: pixels.width, height: pixels.height, data: pixels.rgba };
    const refined = refineSubjectCutout(pixels, chosen.alpha);
    let detailed = preserveAttachedCutoutParts(source, refined);
    const statistics = cutoutBorderStatistics(source);
    if (statistics) {
      const normalized = new Float32Array(detailed.length);
      for (let i = 0; i < detailed.length; i += 1) normalized[i] = detailed[i]! / 255;
      if (removeEnclosedBackground(source, normalized, statistics)) {
        detailed = new Uint8Array(detailed.length);
        for (let i = 0; i < detailed.length; i += 1) detailed[i] = Math.round(normalized[i]! * 255);
      }
    }
    if (!assessCutout(detailed, pixels.width, pixels.height).valid) {
      if (assessCutout(refined, pixels.width, pixels.height).valid) return withFace({ alpha: refined, method: 'portrait' });
      const plain = chooseMarketplaceCutout(source, null);
      return plain ? withFace(plain) : recoverContrast();
    }
    if (!faceGrid && assessSubjectMatteConfidenceV1({ ...pixels, subjectAlpha: detailed, method: 'portrait', hasFace: false }) === 'low') {
      const recovered = await recoverContrast();
      if (recovered) return recovered;
    }
    const details = cutoutDetailMask(pixels.width, pixels.height, refined, detailed);
    if (!details) return withFace({ alpha: detailed, method: 'portrait' });
    const grid = subjectCutoutGrid(pixels.width, pixels.height), seedAlpha = new Uint8Array(grid.width * grid.height);
    for (let y = 0; y < grid.height; y += 1) for (let x = 0; x < grid.width; x += 1) {
      const px = Math.min(pixels.width - 1, Math.floor((x + 0.5) * pixels.width / grid.width));
      const py = Math.min(pixels.height - 1, Math.floor((y + 0.5) * pixels.height / grid.height));
      seedAlpha[y * grid.width + x] = refined[py * pixels.width + px]!;
    }
    return withFace({ alpha: detailed, method: 'portrait', seedAlpha, details });
  }
  return withFace(chosen);
}
