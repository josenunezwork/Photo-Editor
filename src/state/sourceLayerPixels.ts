import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { renderTextToPixels } from '@/lib/text/text';
import { drawnOnPhoto } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { LayerResourceBridge } from './layerResourceBridge';

/** Draws a text or shape layer from its source and installs the pixels in the layer. */
export function createSourceLayerPixels(resourceBridge: () => LayerResourceBridge | null) {
  const renderTextLayerPixels = (layer: Layer): void => {
    if (!layer.text) {
      return;
    }

    const sourceSize = layerSourceSize(layer);
    const bridge = resourceBridge();
    if (!bridge) return;
    const pixels = renderTextToPixels(layer.text, sourceSize.w, sourceSize.h);
    if (bridge.replaceLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
    if (bridge.installLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
    throw new TextureRefusedError('Text pixels could not be installed atomically.');
  };
  // Authored vector sources can predate the current rasterizer/backend. History
  // retains native sources; only new content is rasterized through this helper.
  const renderVectorLayerPixels = (layer: Layer): void => {
    if (!layer.vector) {
      return;
    }

    const bridge = resourceBridge();

    if (!bridge) {
      return;
    }

    const sourceSize = layerSourceSize(layer);
    const rendered = drawnOnPhoto(renderVectorToPixels, layer)(layer.vector, sourceSize.w, sourceSize.h);
    const pixels = new Uint8Array(rendered.buffer, rendered.byteOffset, rendered.byteLength);
    // Vector rasterization supplies straight sRGB bytes. Checked installation
    // converts them into source storage before replacing the live, masked layer.
    if (bridge.replaceLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
    if (bridge.installLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
    throw new TextureRefusedError('Vector pixels could not be installed atomically.');
  };

  return { renderTextLayerPixels, renderVectorLayerPixels };
}
