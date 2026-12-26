import { PLACED_LIGHT_LUT_ID, matchColorLutTitle } from '@/lib/effect/effectName';
import { CONTACT_SHADOW_COPY } from '@/lib/layer/contactShadowCopy';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { maskPixelBounds, placedLayerSampleRect } from '@/lib/layer/placedPhotoGeometry';
import { createPlacedLightCube, hasUsableDestinationLight } from '@/lib/layer/placedPhotoLight';
import { shopReadyPort } from '@/lib/shell/shopReadyState';
import type { Document } from '@/model/Document';
import { createId, findLayerById, type Layer } from '@/model/Layer';
import { createLutAsset } from '@/model/LutAsset';
import { useEditorStore } from '@/state/editorStore';

const SAMPLE_EDGE = 1024;

/**
 * Finds any Contact Shadow vector layer sitting directly beneath `layer` in the same group
 * so it can also be excluded when sampling the background light where `layer` now stands.
 */
function adjacentShadowLayerId(document: Document, layer: Layer): string | null {
  const index = document.layers.indexOf(layer);
  if (index <= 0) return null;
  const below = document.layers[index - 1];
  if (
    below
    && below.parentId === layer.parentId
    && below.vector
    && below.name.startsWith(CONTACT_SHADOW_COPY.layer)
  ) {
    return below.id;
  }
  return null;
}

/**
 * Re-matches light and color on `layerId` to the spot where it currently stands in the photo,
 * in a single Undo step while preserving the adjustment's current strength slider.
 */
export async function rematchPlacedLayerLight(layerId: string): Promise<boolean> {
  const store = useEditorStore.getState();
  const sourceDoc = store.document;
  const layer = sourceDoc ? findLayerById(sourceDoc.layers, layerId) : null;
  if (!sourceDoc || !layer || layer.type !== 'raster' || layer.locked) return false;

  const shadowId = adjacentShadowLayerId(sourceDoc, layer);
  // Refuse early if nothing else is visible in the document (e.g., a 1-layer photo).
  const hasOtherVisibleLayer = sourceDoc.layers.some((candidate) => (
    candidate.id !== layer.id
    && candidate.id !== shadowId
    && candidate.visible
    && candidate.opacity > 0
    && candidate.type !== 'group'
  ));
  if (!hasOtherVisibleLayer) return false;

  const port = shopReadyPort();
  const renderer = port?.renderer() ?? null;
  const controller = new AbortController();

  // Read destination background without this layer (and without its contact shadow directly beneath).
  let destinationSample: { width: number; height: number; data: Uint8Array } | null = null;
  if (renderer) {
    const withoutPlaced: Document = {
      ...sourceDoc,
      selection: null,
      revision: nextTransientRenderRevision(sourceDoc.revision),
      layers: sourceDoc.layers.map((candidate) => (
        candidate.id === layer.id || candidate.id === shadowId
          ? { ...candidate, visible: false }
          : candidate
      )),
    };
    destinationSample = typeof renderer.captureCompositeSampleAsync === 'function'
      ? await renderer.captureCompositeSampleAsync(withoutPlaced, SAMPLE_EDGE, controller.signal)
      : renderer.captureCompositeSample(withoutPlaced, SAMPLE_EDGE);
    port?.markDirty();
  } else {
    destinationSample = store.resourceBridge?.captureCompositeSample(SAMPLE_EDGE) ?? null;
  }

  if (!destinationSample || useEditorStore.getState().document !== sourceDoc) return false;

  // Read the layer's own source pixels (without its existing Match Color LUT) and effective mask so repeated
  // clicks never compound darkness or warmth and always sample where the masked object actually stands.
  let sourceSample: { width: number; height: number; data: Uint8Array } | null = null;
  let maskBytes: Uint8Array | null = null;
  let maskSize: { readonly width: number; readonly height: number } | null = null;
  if (renderer) {
    sourceSample = renderer.readLayerSampleSrgb(layer, 512)?.pixels ?? null;
    if (layer.hasMask && layer.maskEnabled && sourceSample) {
      const maskSample = renderer.captureEffectiveMaskSample(layer, 512);
      if (maskSample && maskSample.width === sourceSample.width && maskSample.height === sourceSample.height) {
        maskBytes = new Uint8Array(maskSample.width * maskSample.height);
        for (let i = 0; i < maskBytes.length; i += 1) maskBytes[i] = maskSample.data[i * 4]!;
        maskSize = { width: maskSample.width, height: maskSample.height };
      }
    }
    port?.markDirty();
  } else {
    const raw = store.resourceBridge?.readLayerPixels?.(layer) ?? null;
    if (raw) sourceSample = raw;
  }
  if (!sourceSample) return false;

  const maskBounds = maskBytes && maskSize
    ? maskPixelBounds(maskBytes, maskSize.width, maskSize.height, 64)
    : null;
  if (maskBytes && !maskBounds) return false;

  const placeRect = placedLayerSampleRect(
    layer,
    maskBounds,
    maskSize,
    { w: sourceDoc.width, h: sourceDoc.height },
    { width: destinationSample.width, height: destinationSample.height },
  );
  if (!placeRect || !hasUsableDestinationLight(destinationSample, placeRect)) return false;

  const title = matchColorLutTitle(sourceDoc.name || 'Scene light');
  const light = createPlacedLightCube(
    {
      destination: destinationSample,
      placeRect,
      source: sourceSample,
      sourceMask: maskBytes,
    },
    title,
  );
  const asset = await createLutAsset(createId(PLACED_LIGHT_LUT_ID), light.cube);
  if (useEditorStore.getState().document !== sourceDoc) return false;
  return useEditorStore.getState().replaceLayerMatchColor(layer.id, asset, 'Match light again');
}
