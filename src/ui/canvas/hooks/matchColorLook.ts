import { MATCH_COLOR_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import { createMatchColorCube, type ColorImage } from '@/lib/matchColor';
import { createSceneLightCube, isCutOut } from '@/lib/sceneLight';
import { createId } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import { sampleSeenThroughMask, standsInReference, type MatchColorReference, type MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';

/** Small samples of the layer and of the reference, as they look before the new adjustment. Null when either cannot be read. */
export type MatchColorSampler = (
  review: MatchColorReview, reference: MatchColorReference, signal: AbortSignal,
) => Promise<{ target: ColorImage; reference: ColorImage } | null>;

export interface MatchColorLook {
  reference: MatchColorReference;
  asset: LutAsset;
  /** What is seen of the layer and of the reference: what a mask hides is see-through. */
  targetSample: ColorImage;
  referenceSample: ColorImage;
}

/** The editable look that both Match Color commands give a layer. Null when a photo cannot be read or the work was stopped. */
export async function readMatchColorLook(
  review: MatchColorReview, reference: MatchColorReference, sample: MatchColorSampler, signal: AbortSignal,
): Promise<MatchColorLook | null> {
  const samples = await sample(review, reference, signal);
  if (!samples) return null;
  const { resourceBridge } = useEditorStore.getState();
  const [targetSample, referenceSample] = await Promise.all([
    sampleSeenThroughMask(samples.target, review.target, resourceBridge, signal),
    reference.kind === 'layer' ? sampleSeenThroughMask(samples.reference, reference.layer, resourceBridge, signal) : samples.reference,
  ]);
  if (!targetSample || !referenceSample || signal.aborted) return null;
  const title = matchColorLutTitle(reference.name);
  // A placed thing takes the light of its scene; a whole photo takes on the look of the other.
  const placed = isCutOut(targetSample) || standsInReference(review, reference);
  const cube = placed ? createSceneLightCube(referenceSample, title) : createMatchColorCube(targetSample, referenceSample, title);
  const asset = await createLutAsset(createId(MATCH_COLOR_LUT_ID), cube);
  return signal.aborted ? null : { reference, asset, targetSample, referenceSample };
}

/** The look of the nearest photo of `below` that is no cut-out: a cut-out stands in the same scene as the layer. */
export async function readLookOfPhotoBelow(
  review: MatchColorReview, below: readonly MatchColorReference[], sample: MatchColorSampler, signal = new AbortController().signal,
): Promise<MatchColorLook | null> {
  let nearest: MatchColorLook | null = null;
  for (const reference of below) {
    const look = await readMatchColorLook(review, reference, sample, signal);
    if (!look) return null;
    if (!isCutOut(look.referenceSample)) return look;
    nearest ??= look;
  }
  return nearest;
}
