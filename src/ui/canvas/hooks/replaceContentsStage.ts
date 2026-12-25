import { REPLACE_CONTENTS_COPY } from './replaceContentsCopy';
import type { Compositor } from '@/engine/Compositor';
import { MAX_RAW_TEXTURE_SNAPSHOT_BYTES } from '@/engine/gl/rawTextureLimits';
import type { LayerResourceSnapshot } from '@/engine/ResourceManager';
import type { OpenedImage } from '@/lib/image/open';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';

/** Puts the opened picture into a private layer resource. */
export function installReplacement(compositor: Compositor, stage: Layer, opened: OpenedImage, width: number, height: number): void {
  if (opened.pixels) {
    if (opened.pixels.width !== width || opened.pixels.height !== height
      || !compositor.installLayerPixelsChecked(stage, width, height, opened.pixels.data)) {
      throw new Error(REPLACE_CONTENTS_COPY.imageStageFailed);
    }
    return;
  }
  compositor.uploadImageToLayer(stage.id, opened.bitmap);
  if (!compositor.layerResourceMatches(stage.id, width, height)) throw new Error(REPLACE_CONTENTS_COPY.imageStageFailed);
}

/** Prepare the replacement in private resources before touching the live layer. */
export function stageReplaceContents(
  compositor: Compositor,
  layer: Layer,
  before: LayerResourceSnapshot,
  opened: OpenedImage,
  width: number,
  height: number,
  assertOwner: () => void,
  /** The part of the old mask that lies over the new picture, in the old picture's pixels; all of it when absent. */
  maskRect?: { x: number; y: number; w: number; h: number },
): LayerResourceSnapshot {
  const imageId = createId('replace-image-stage');
  const maskId = createId('replace-mask-stage');
  const stages: string[] = [];
  let result: LayerResourceSnapshot | null = null;
  let failure: unknown;
  let failed = false;
  const cleanupErrors: unknown[] = [];
  try {
    if (!compositor.layerResourceAbsent(imageId)) throw new Error(REPLACE_CONTENTS_COPY.imageStageUnavailable);
    stages.push(imageId);
    installReplacement(compositor, { ...layer, id: imageId, hasMask: false, sourceSize: { w: width, h: height } }, opened, width, height);
    assertOwner();
    const image = compositor.captureLayerResourceSnapshot(imageId, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
    if (!image || image.id !== imageId || image.mask || image.source.width !== width || image.source.height !== height) {
      throw new Error(REPLACE_CONTENTS_COPY.imageCaptureFailed);
    }
    assertOwner();
    let mask = before.mask;
    const originalSize = layerSourceSize(layer);
    if (mask && (originalSize.w !== width || originalSize.h !== height)) {
      if (!compositor.layerResourceAbsent(maskId)) throw new Error(REPLACE_CONTENTS_COPY.maskStageUnavailable);
      stages.push(maskId);
      compositor.restoreLayerResourceSnapshotChecked({ ...before, id: maskId }, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      assertOwner();
      const rect = maskRect ?? { x: 0, y: 0, w: originalSize.w, h: originalSize.h };
      compositor.resampleDrawableToLayer(maskId, 'mask', rect, width, height);
      if (!compositor.layerResourceMatches(maskId, originalSize.w, originalSize.h)) throw new Error(REPLACE_CONTENTS_COPY.maskResizeFailed);
      assertOwner();
      const resized = compositor.captureLayerResourceSnapshot(maskId, MAX_RAW_TEXTURE_SNAPSHOT_BYTES);
      if (!resized?.mask || resized.id !== maskId || resized.source.width !== originalSize.w || resized.source.height !== originalSize.h
        || resized.mask.width !== width || resized.mask.height !== height) {
        throw new Error(REPLACE_CONTENTS_COPY.maskCaptureFailed);
      }
      mask = resized.mask;
      assertOwner();
    }
    result = { id: layer.id, source: image.source, mask };
  } catch (error) {
    failed = true;
    failure = error;
  } finally {
    for (const id of stages) {
      try { compositor.disposeLayerResource(id); } catch (error) { cleanupErrors.push(error); }
    }
  }
  if (cleanupErrors.length) throw new AggregateError(failed ? [failure, ...cleanupErrors] : cleanupErrors, REPLACE_CONTENTS_COPY.stageCleanupFailed);
  if (failed) throw failure;
  assertOwner();
  if (!result) throw new Error(REPLACE_CONTENTS_COPY.preparationFailed);
  return result;
}
