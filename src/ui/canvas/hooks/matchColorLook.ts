import { MATCH_COLOR_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import type { ColorImage } from '@/lib/matchColor';
import { isCutOut } from '@/lib/sceneLight';
import { createId, type Layer } from '@/model/Layer';
import { createLutAsset, type LutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';
import type { MatchColorReference, MatchColorReview } from '@/ui/canvas/hooks/matchColorReference';
import { computeMatchColorCubeAsync } from '@/ui/canvas/overlay/matchColorCubeWorkerClient';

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

/** The reference to begin with: the only one, or the photo at the bottom, on which what lies above it was placed. */
export function firstMatchColorReference({ references, source, target }: MatchColorReview): MatchColorReference | undefined {
  if (references.length === 1) return references[0];
  return [...references].reverse().find(reference => reference.kind === 'layer'
    && source.layers.indexOf(reference.layer) < source.layers.indexOf(target));
}

/** Whether the layer is a thing placed in the photo it is matched to, and not a photo of its own beside it. */
function standsInReference({ source, target }: MatchColorReview, reference: MatchColorReference): boolean {
  return reference.kind === 'layer' && source.layers.indexOf(reference.layer) < source.layers.indexOf(target)
    && target.size.w * target.size.h < source.width * source.height * 0.8;
}

/** `image`, a sample of all of `layer`, with what its mask hides see-through. Null when the mask cannot be read. */
export async function sampleSeenThroughMask(
  image: ColorImage, layer: Layer, bridge: Pick<LayerResourceBridge, 'readEffectiveMaskPixelsAsync'> | null, signal: AbortSignal,
): Promise<ColorImage | null> {
  if (!layer.hasMask || !layer.maskEnabled) return image;
  const mask = await bridge?.readEffectiveMaskPixelsAsync?.(layer, signal);
  if (!mask) return null;
  const { width, height } = image;
  const data = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height)) * mask.width;
    for (let x = 0; x < width; x += 1) {
      const at = (row + Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width))) * 4;
      data[(y * width + x) * 4 + 3] *= mask.data[at]! / 255;
    }
  }
  return { width, height, data };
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
  const cube = await computeMatchColorCubeAsync(
    placed
      ? { kind: 'scene-light', reference: referenceSample, title }
      : { kind: 'match', target: targetSample, reference: referenceSample, title },
    signal,
  );
  if (!cube || signal.aborted) return null;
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
