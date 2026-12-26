import type { Compositor } from '@/engine/Compositor';
import type { OpenedImage } from '@/lib/image/open';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import { REPLACE_CONTENTS_COPY } from './replaceContentsCopy';

/**
 * A picture and its mask on the graphics card under ids that nothing shows: the new one until it goes into the layer,
 * and afterwards whichever of the two History holds. The mask has an id of its own, because only a picture without one
 * can be handed over without copying it.
 */
export interface HeldContents {
  readonly pixels: string;
  readonly mask: string | null;
}

export function heldContentsIds(name: string, hasMask: boolean): HeldContents {
  return { pixels: createId(name), mask: hasMask ? createId(`${name}-mask`) : null };
}

export function heldContentsIdList({ mask, pixels }: HeldContents): string[] {
  return mask ? [pixels, mask] : [pixels];
}

/** Frees what is still held under these ids. What has gone into the layer meanwhile stays there. */
export function releaseHeldContents(compositor: Compositor, held: HeldContents): void {
  const errors: unknown[] = [];
  for (const id of heldContentsIdList(held)) {
    try { compositor.disposeBackupResource(id); } catch (error) { errors.push(error); }
  }
  if (errors.length) throw new AggregateError(errors, REPLACE_CONTENTS_COPY.stageCleanupFailed);
}

const isHeld = (compositor: Compositor, held: HeldContents) => heldContentsIdList(held).every((id) => !compositor.layerResourceAbsent(id));

/** Copies the layer's picture and mask; the layer is not touched. When there is no room for it, nothing is left behind. */
export function holdContents(compositor: Compositor, layerId: string, held: HeldContents): void {
  try {
    compositor.copyLayerForUndo(layerId, held.pixels);
    if (held.mask) compositor.copyMaskTexture(layerId, held.mask);
    if (!isHeld(compositor, held)) throw new Error(REPLACE_CONTENTS_COPY.sourceNotRetained);
  } catch (error) {
    releaseHeldContents(compositor, held);
    throw error;
  }
}

/**
 * Puts held contents into the layer in place of what it showed. They change owner and are not copied, so a full
 * graphics card cannot refuse it. Throws before anything is changed when they are gone.
 */
export function showHeldContents(compositor: Compositor, layerId: string, held: HeldContents): void {
  if (!isHeld(compositor, held)) throw new Error(REPLACE_CONTENTS_COPY.historyRetired);
  compositor.returnLayerFromBackup(held.pixels, layerId, held.mask);
}

export function closeOpenedPicture({ bitmap }: OpenedImage): void {
  if (typeof ImageBitmap !== 'undefined' && bitmap instanceof ImageBitmap) bitmap.close();
}

/** Puts the opened picture into a layer of its own, and lets go of the decoded one: the rest is made from the layer. */
export function installReplacement(compositor: Compositor, stage: Layer, opened: OpenedImage, width: number, height: number): void {
  if (opened.pixels) {
    if (opened.pixels.width !== width || opened.pixels.height !== height
      || !compositor.installLayerPixelsChecked(stage, width, height, opened.pixels.data)) {
      throw new Error(REPLACE_CONTENTS_COPY.imageStageFailed);
    }
  } else {
    compositor.uploadImageToLayer(stage.id, opened.bitmap);
    if (!compositor.layerResourceMatches(stage.id, width, height)) throw new Error(REPLACE_CONTENTS_COPY.imageStageFailed);
  }
  closeOpenedPicture(opened);
}

/** Moves the mask made on a held picture to the id it is held under. */
export function takeMaskOff(compositor: Compositor, { mask, pixels }: HeldContents): void {
  if (!mask) return;
  compositor.copyMaskTexture(pixels, mask);
  if (compositor.layerResourceAbsent(mask)) throw new Error(REPLACE_CONTENTS_COPY.maskCaptureFailed);
  compositor.deleteMaskResource(pixels);
}

/** Prepares the new picture and its mask under the ids of `held`, before anything touches the live layer. */
export function stageReplaceContents(
  compositor: Compositor,
  layer: Layer,
  held: HeldContents,
  opened: OpenedImage,
  width: number,
  height: number,
  assertOwner: () => void,
  /** The part of the old mask that lies over the new picture, in the old picture's pixels; all of it when absent. */
  maskRect?: { x: number; y: number; w: number; h: number },
): void {
  if (!compositor.layerResourceAbsent(held.pixels)) throw new Error(REPLACE_CONTENTS_COPY.imageStageUnavailable);
  try {
    installReplacement(compositor, { ...layer, id: held.pixels, hasMask: false, sourceSize: { w: width, h: height } }, opened, width, height);
    assertOwner();
    if (held.mask) {
      compositor.copyMaskTexture(layer.id, held.mask);
      if (compositor.layerResourceAbsent(held.mask)) throw new Error(REPLACE_CONTENTS_COPY.maskCaptureFailed);
      const { w, h } = layerSourceSize(layer);
      if (w !== width || h !== height) {
        // Only on a picture is it resized as a mask.
        compositor.replaceMaskTexture(held.mask, held.pixels);
        compositor.resampleDrawableToLayer(held.pixels, 'mask', maskRect ?? { x: 0, y: 0, w, h }, width, height);
        takeMaskOff(compositor, held);
      }
      assertOwner();
    }
  } catch (error) {
    releaseHeldContents(compositor, held);
    throw error;
  }
}
