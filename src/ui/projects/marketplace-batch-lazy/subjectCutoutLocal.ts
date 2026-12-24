import type { SubjectCutoutMethod } from '@/lib/selection/subjectMask';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { asModelStartFailure } from '@/lib/segmentation/modelStart';
import { assessCutout, chooseMarketplaceCutout, plainBackgroundCutout } from '@/lib/marketplace/plainBackgroundCutout';
import { contrastSubjectCutout } from '@/lib/marketplace/contrastSubjectCutout';
import {
  guidedMaskIsolatesSingleProduct,
  isBusySceneOrMultiObject,
  segmentBusySceneSubject,
  type BusySubjectSceneEvidence,
  type SubjectCutoutHint,
  type SubjectCutoutRefusalReason,
} from '@/lib/marketplace/busySceneCutout';
import { cutoutBorderStatistics, cutoutDetailMask, preserveAttachedCutoutParts, removeEnclosedBackground } from '@/lib/marketplace/cutoutDetails';
import { litBackdropCutout } from '@/lib/marketplace/litBackdropCutout';
import { maskSanity } from '@/lib/marketplace/maskSanity';
import { dilate, labelComponents } from '@/lib/marketplace/morphology';
import {
  assessSubjectMatteConfidenceV1,
  assessSubjectMattePlacementV1,
  refineSubjectCutout,
  subjectCutoutGrid,
} from '@/lib/automation/agent/creativePartner/regions/subjectCutoutRefinement';
import { faceGridIsProductMarkV1, type FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

export type { SubjectCutoutHint, SubjectCutoutRefusalReason } from '@/lib/marketplace/busySceneCutout';

export interface SubjectCutoutSource {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly documentId: string;
  readonly hint?: SubjectCutoutHint;
}

export interface ComputeSubjectCutoutOptions {
  /** The native raster is the one being delivered, so it needs no GPU matte replay. */
  readonly refineNativeEdge?: boolean;
  readonly retainRuntime?: boolean;
  readonly onFaceGrid?: (face: FaceConfidenceGridV1 | null) => void;
  /**
   * The selfie model's own subject matte (`width × height`, a copy taken before any hint or fallback uses it), or null
   * when the model was unavailable. Only callers that ask for it pay for the copy.
   */
  readonly onPersonMatte?: (matte: Uint8Array | null) => void;
  readonly onRefusalReason?: (reason: SubjectCutoutRefusalReason | null) => void;
  /** The model did not run, so a null face grid does not mean there is nobody. A plain-backdrop cut-out can still follow. */
  readonly onFaceUnchecked?: () => void;
  readonly onBusyScene?: (scene: BusySubjectSceneEvidence) => void;
  /**
   * Also solves the photo as one product on an unevenly lit backdrop, and answers with that outline when it follows the
   * photo's edges better. Left out where results are compared with earlier ones: catalogue runs and saved methods.
   */
  readonly litBackdrop?: boolean;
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
  const runtime = (retainedRuntime ??= new LocalSegmentationRuntime());
  try {
    await runtime.initialize(signal);
  } catch (error) {
    if (!signal.aborted && retainedRuntime === runtime) resetRetainedSubjectCutoutRuntime();
    throw signal.aborted ? error : asModelStartFailure(error);
  }
}

export type SubjectCutoutOutcome = (Omit<NonNullable<ReturnType<typeof chooseMarketplaceCutout>>, 'method'> & {
  readonly method: SubjectCutoutMethod;
  readonly faceGrid?: FaceConfidenceGridV1;
  readonly guidedByRegion?: boolean;
  /** `litBackdropCutout` ran and produced a valid outline, so its enclosed-area decisions stand. */
  readonly litBackdropChecked?: true;
}) | null;

function hasHint(hint: SubjectCutoutHint | undefined): boolean {
  if (!hint) return false;
  if (hint.point && Number.isFinite(hint.point.x) && Number.isFinite(hint.point.y)) return true;
  if (hint.regionMask && hint.regionMask.length > 0) return true;
  return false;
}

/**
 * Restricts an existing clean matte to the pointed component or selected region when the matte already
 * separates that object cleanly; returns `null` when guided segmentation should re-solve from image edges.
 */
function constrainAlphaWithHint(
  alpha: Uint8Array,
  source: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  hint: SubjectCutoutHint,
): Uint8Array | null {
  const { width, height } = source;
  const n = width * height;
  if (alpha.length !== n) return null;

  if (hint.point && Number.isFinite(hint.point.x) && Number.isFinite(hint.point.y)) {
    const px = Math.max(0, Math.min(width - 1, Math.round(hint.point.x * (width - 1))));
    const py = Math.max(0, Math.min(height - 1, Math.round(hint.point.y * (height - 1))));
    if (alpha[py * width + px]! < 96) return null;
    const solid = Uint8Array.from(alpha, v => (v >= 96 ? 1 : 0));
    const { labels, components } = labelComponents(solid, width, height, 8);
    const targetId = labels[py * width + px]!;
    if (!targetId) return null;
    let out = alpha;
    if (components.length > 1) {
      const keep = dilate(Uint8Array.from(labels, id => (id === targetId ? 1 : 0)), width, height, 2);
      out = new Uint8Array(n);
      for (let i = 0; i < n; i += 1) out[i] = keep[i] ? alpha[i]! : 0;
    }
    // Reject any connected matte that still spans multiple touching products so busy-scene isolation can split them.
    return guidedMaskIsolatesSingleProduct(source, out, hint.point) ? out : null;
  }

  if (hint.regionMask && hint.regionMask.length > 0) {
    const rw = hint.regionWidth ?? width;
    const rh = hint.regionHeight ?? height;
    if (rw <= 0 || rh <= 0 || hint.regionMask.length !== rw * rh) return alpha;
    let maxVal = 0;
    for (let i = 0; i < hint.regionMask.length; i += 1) {
      if (hint.regionMask[i]! > maxVal) maxVal = hint.regionMask[i]!;
    }
    const thr = maxVal > 1 ? 32 : 1;
    const regionAt = (x: number, y: number): boolean => {
      const sx = Math.min(rw - 1, Math.floor(((x + 0.5) * rw) / width));
      const sy = Math.min(rh - 1, Math.floor(((y + 0.5) * rh) / height));
      return hint.regionMask![sy * rw + sx]! >= thr;
    };
    const solid = Uint8Array.from(alpha, v => (v >= 128 ? 1 : 0));
    const { labels, components } = labelComponents(solid, width, height, 8);
    const keepIds = new Uint8Array(components.length + 1);
    let keptPixels = 0;
    let crossedBoundary = false;
    for (const part of components) {
      let inside = 0;
      for (let y = part.box.y; y < part.box.y + part.box.height; y += 1) {
        for (let x = part.box.x; x < part.box.x + part.box.width; x += 1) {
          if (labels[y * width + x] === part.id && regionAt(x, y)) inside += 1;
        }
      }
      const insideShare = inside / Math.max(1, part.pixels);
      if (insideShare >= 0.80) {
        keepIds[part.id] = 1;
        keptPixels += inside;
      } else if (insideShare >= 0.15) {
        crossedBoundary = true;
      }
    }
    if (keptPixels < Math.max(16, n * 0.002) || crossedBoundary) return null;
    const keep = dilate(Uint8Array.from(labels, id => keepIds[id]!), width, height, 2);
    const out = new Uint8Array(n);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = y * width + x;
        out[i] = keep[i] && regionAt(x, y) ? alpha[i]! : 0;
      }
    }
    return out;
  }

  return alpha;
}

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
  /** Why the model is unavailable when it never started: said instead of a plain failure if no fallback answers. */
  let startFailure: Error | null = null;
  let started = false;
  let refusalReason: SubjectCutoutRefusalReason | null = null;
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
      started = true;
      const source = Object.freeze({});
      const binding = {
        source,
        document: source,
        documentId: pixels.documentId,
        revision: 0,
        generation: 0,
        sourceDigest: await sha256Bytes(pixels.rgba),
        width: pixels.width,
        height: pixels.height,
      };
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
  } catch (error) {
    signal.throwIfAborted();
    unavailable = true;
    if (!started) startFailure = asModelStartFailure(error);
  }
  signal.throwIfAborted();
  if (options?.onPersonMatte) {
    options.onPersonMatte(!unavailable && alpha && alpha.length === pixels.width * pixels.height ? alpha.slice() : null);
  }
  // A weak face-skin speck on a plain-backdrop product (a watch dial, jewellery) is not a person: it must not mark
  // the photo as a portrait or switch the cutout to person safety.
  if (faceGrid?.portraitEvidence === false) {
    const product = plainBackgroundCutout({ width: pixels.width, height: pixels.height, data: pixels.rgba });
    if (product && faceGridIsProductMarkV1(faceGrid, pixels.width, pixels.height, product, alpha)) faceGrid = null;
  }
  options?.onFaceGrid?.(faceGrid);
  if (unavailable) options?.onFaceUnchecked?.();

  const finish = (found: SubjectCutoutOutcome): SubjectCutoutOutcome => {
    const outcome = onLitBackdrop(found);
    const reported = outcome ? null : refusalReason;
    options?.onRefusalReason?.(reported);
    return outcome;
  };
  const withFace = (value: SubjectCutoutOutcome, usedRegion = false): SubjectCutoutOutcome =>
    value ? { ...value, ...(faceGrid ? { faceGrid } : {}), ...(usedRegion ? { guidedByRegion: true } : {}) } : null;

  /** A colour cutout keeps a hot spot behind the product; its outline then runs where the photo has no edge. */
  const onLitBackdrop = (found: SubjectCutoutOutcome): SubjectCutoutOutcome => {
    // A photo refused for holding several products still asks which one.
    if (!options?.litBackdrop || hasFace || guided || refusalReason) return found;
    const lit = litBackdropCutout(sourceBuffer);
    signal.throwIfAborted();
    if (!lit || !maskSanity(lit.alpha, pixels).sane) return found;
    if (found && !lit.beats(found.alpha)) return { ...found, litBackdropChecked: true };
    return { alpha: lit.alpha, method: 'plain-background', litBackdropChecked: true };
  };

  const hasFace = faceGrid !== null;
  const sourceBuffer = { width: pixels.width, height: pixels.height, data: pixels.rgba };
  const refine = (seed: Uint8Array, grid?: Parameters<typeof refineSubjectCutout>[2]) =>
    refineSubjectCutout(pixels, seed, grid, options?.refineNativeEdge === true);
  const region = pixels.hint?.regionMask;
  const regionWidth = pixels.hint?.regionWidth ?? pixels.width;
  const regionHeight = pixels.hint?.regionHeight ?? pixels.height;
  let regionMax = 0;
  if (region) for (const value of region) regionMax = Math.max(regionMax, value);
  const regionThreshold = regionMax > 1 ? 32 : 1;
  const validRegion = Boolean(region && region.length === regionWidth * regionHeight && Number.isSafeInteger(regionWidth) && Number.isSafeInteger(regionHeight) && regionWidth > 0 && regionHeight > 0
    && region.some(v => v >= regionThreshold) && region.some(v => v < regionThreshold));
  if (region && !validRegion) pixels = { ...pixels, hint: pixels.hint?.point ? { point: pixels.hint.point } : undefined };
  const guided = hasHint(pixels.hint);

  const chosen = chooseMarketplaceCutout(sourceBuffer, alpha, { hasFace });

  const recoverContrast = (): SubjectCutoutOutcome => {
    signal.throwIfAborted();
    if (hasFace) {
      const candidate = contrastSubjectCutout(sourceBuffer, alpha);
      if (candidate) {
        const refined = refine(candidate.alpha, candidate);
        const constrained = guided && pixels.hint ? constrainAlphaWithHint(refined, sourceBuffer, pixels.hint) : refined;
        if (constrained && maskSanity(constrained, pixels).sane) return withFace({ alpha: constrained, seedAlpha: constrained, method: 'contrast' }, validRegion && !pixels.hint?.point);
      }
      if (unavailable) throw startFailure ?? new Error('subject-cutout-unavailable');
      return null;
    }
    if (guided) {
      const hinted = segmentBusySceneSubject(sourceBuffer, alpha, pixels.hint);
      signal.throwIfAborted();
      if (
        hinted?.status === 'cutout'
        && maskSanity(hinted.alpha, pixels).sane
        && (!pixels.hint?.point || guidedMaskIsolatesSingleProduct(sourceBuffer, hinted.alpha, pixels.hint.point))
      ) {
        return withFace({ alpha: hinted.alpha, seedAlpha: hinted.alpha, method: 'contrast' }, hinted.guidedByRegion === true);
      }
      if (hinted?.status === 'ambiguous') {
        refusalReason = hinted.reason;
        return null;
      }
      const fallback = pixels.hint?.point ? contrastSubjectCutout(sourceBuffer, alpha) : null;
      if (fallback) {
        const refined = refine(fallback.alpha, fallback);
        const constrained = constrainAlphaWithHint(refined, sourceBuffer, pixels.hint!);
        if (constrained && maskSanity(constrained, pixels).sane) {
          return withFace({ alpha: constrained, seedAlpha: constrained, method: 'contrast' });
        }
      }
      if (unavailable) throw startFailure ?? new Error('subject-cutout-unavailable');
      return null;
    }

    const candidate = contrastSubjectCutout(sourceBuffer, alpha);
    const busyScene = candidate
      ? isBusySceneOrMultiObject(sourceBuffer, candidate, options?.onBusyScene)
      : options?.onBusyScene && isBusySceneOrMultiObject(sourceBuffer, null, options.onBusyScene);
    if (candidate && !busyScene) {
      const refined = refine(candidate.alpha, candidate);
      signal.throwIfAborted();
      if (maskSanity(refined, pixels).sane) {
        return withFace({ alpha: refined, seedAlpha: refined, method: 'contrast' });
      }
    }

    const busy = segmentBusySceneSubject(sourceBuffer, alpha);
    signal.throwIfAborted();
    if (busy?.status === 'ambiguous') {
      refusalReason = busy.reason;
      return null;
    }
    if (busy?.status === 'cutout' && maskSanity(busy.alpha, pixels).sane) {
      return withFace({ alpha: busy.alpha, seedAlpha: busy.alpha, method: 'contrast' });
    }
    if (candidate) {
      const refined = refine(candidate.alpha, candidate);
      if (maskSanity(refined, pixels).sane) return withFace({ alpha: refined, seedAlpha: refined, method: 'contrast' });
    }
    if (unavailable) throw startFailure ?? new Error('subject-cutout-unavailable');
    return null;
  };

  if (!chosen) return finish(recoverContrast());

  if (chosen.method === 'portrait') {
    let usedRegion = false;
    const refined = refine(chosen.alpha);
    let detailed = preserveAttachedCutoutParts(sourceBuffer, refined);
    const statistics = cutoutBorderStatistics(sourceBuffer);
    if (statistics) {
      const normalized = new Float32Array(detailed.length);
      for (let i = 0; i < detailed.length; i += 1) normalized[i] = detailed[i]! / 255;
      if (removeEnclosedBackground(sourceBuffer, normalized, statistics)) {
        detailed = new Uint8Array(detailed.length);
        for (let i = 0; i < detailed.length; i += 1) detailed[i] = Math.round(normalized[i]! * 255);
      }
    }
    if (!assessCutout(detailed, pixels.width, pixels.height).valid) {
      if (!guided && assessCutout(refined, pixels.width, pixels.height).valid) {
        return finish(withFace({ alpha: refined, method: 'portrait' }));
      }
      const plain = chooseMarketplaceCutout(sourceBuffer, null);
      if (plain && !guided) return finish(withFace(plain));
      return finish(recoverContrast());
    }

    if (guided && pixels.hint) {
      const constrained = constrainAlphaWithHint(detailed, sourceBuffer, pixels.hint);
      if (!constrained) return finish(recoverContrast());
      // When the person model bridged products or background into one weak blob, let the pointed
      // busy-scene solver separate the clicked product from image edges instead.
      if (
        !hasFace
        && pixels.hint.point
        && assessSubjectMatteConfidenceV1({ ...pixels, subjectAlpha: constrained, method: 'plain-background', hasFace: false }) === 'low'
      ) {
        const recovered = recoverContrast();
        if (recovered || refusalReason) return finish(recovered);
      }
      detailed = constrained;
      usedRegion = validRegion && !pixels.hint.point;
    } else if (
      !hasFace
      && assessSubjectMattePlacementV1({ ...pixels, subjectAlpha: detailed, method: 'portrait', hasFace: false }) === 'low'
    ) {
      const recovered = recoverContrast();
      if (recovered || refusalReason) return finish(recovered);
    } else if (!guided && faceGrid?.portraitEvidence === false
      && assessSubjectMattePlacementV1({ ...pixels, subjectAlpha: detailed, method: 'portrait', hasFace: false }) === 'low') {
      // Weak face logits can come from printed packaging or food. Only an enclosing contrast matte
      // may expand this model result; busy-scene object ranking must never replace a detected person or pet.
      let modelOn = 0;
      for (let i = 0; i < detailed.length; i += 1) {
        if (detailed[i]! >= 128) modelOn += 1;
      }
      const modelCov = modelOn / Math.max(1, detailed.length);
      if (modelCov < 0.36) {
        const candidate = contrastSubjectCutout(sourceBuffer, alpha);
        const refined = candidate ? refine(candidate.alpha, candidate) : null;
        const recovered = refined && maskSanity(refined, pixels).sane
          ? withFace({ alpha: refined, seedAlpha: refined, method: 'contrast' }) : null;
        if (recovered) {
          let recOn = 0;
          let overlap = 0;
          for (let i = 0; i < recovered.alpha.length; i += 1) {
            if (recovered.alpha[i]! >= 128) {
              recOn += 1;
              if (detailed[i]! >= 128) overlap += 1;
            }
          }
          const binary = Uint8Array.from(recovered.alpha, value => value >= 128 ? 1 : 0);
          const { components } = labelComponents(binary, pixels.width, pixels.height, 8);
          const enclosure = components.reduce<(typeof components)[number] | null>((largest, part) =>
            !largest || part.pixels > largest.pixels ? part : largest, null);
          const aspect = enclosure ? enclosure.box.width / enclosure.box.height : 0;
          const compactEnclosure = enclosure && !enclosure.touchesFrame && enclosure.pixels >= recOn * 0.98
            && enclosure.pixels / (enclosure.box.width * enclosure.box.height) >= 0.72 && aspect >= 0.65 && aspect <= 1.8;
          if (compactEnclosure && recOn >= modelOn * 1.25 && recOn <= modelOn * 3 && overlap >= modelOn * 0.85) {
            return finish(recovered);
          }
        }
      }
    }

    const details = cutoutDetailMask(pixels.width, pixels.height, refined, detailed);
    if (!details) return finish(withFace({ alpha: detailed, method: 'portrait' }, usedRegion));
    const grid = subjectCutoutGrid(pixels.width, pixels.height);
    const seedAlpha = new Uint8Array(grid.width * grid.height);
    for (let y = 0; y < grid.height; y += 1) {
      for (let x = 0; x < grid.width; x += 1) {
        const px = Math.min(pixels.width - 1, Math.floor(((x + 0.5) * pixels.width) / grid.width));
        const py = Math.min(pixels.height - 1, Math.floor(((y + 0.5) * pixels.height) / grid.height));
        seedAlpha[y * grid.width + x] = detailed[py * pixels.width + px]! > 0 ? refined[py * pixels.width + px]! : 0;
      }
    }
    return finish(withFace({ alpha: detailed, method: 'portrait', seedAlpha, details }, usedRegion));
  }

  if (guided && pixels.hint) {
    const constrained = constrainAlphaWithHint(chosen.alpha, sourceBuffer, pixels.hint);
    if (!constrained) return finish(recoverContrast());
    return finish(withFace({ ...chosen, alpha: constrained, seedAlpha: constrained }, validRegion && !pixels.hint.point));
  }

  return finish(withFace(chosen));
}
