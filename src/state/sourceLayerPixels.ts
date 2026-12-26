import { TextureRefusedError } from '@/engine/gl/textureRefusedError';
import { renderTextToPixels } from '@/lib/text/text';
import { drawnOnPhoto } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels } from '@/lib/vector/vector';
import { createId, layerSourceSize, type Layer } from '@/model/Layer';
import type { LayerResourceBridge } from './layerResourceBridge';

/** What the canvas can do with text that has to be drawn again at another size. Without a canvas it is nothing. */
export function textRedrawAbilities(bridge: LayerResourceBridge | null): Readonly<{ rendered: boolean; allowMasked: boolean }> {
  return {
    rendered: Boolean(bridge?.replaceLayerPixelsChecked || bridge?.installLayerPixelsChecked),
    allowMasked: Boolean(bridge?.readMaskPixels && (bridge.uploadMaskTopDown ?? bridge.uploadMask)),
  };
}

/** Draws a text layer into a resized source texture atomically, staging when dimensions change. */
export function replaceResizedTextLayerPixels(bridge: LayerResourceBridge | null, layer: Layer, resized: boolean): void {
  if (!layer.text || !bridge) return;
  const sourceSize = layerSourceSize(layer);
  const pixels = renderTextToPixels(layer.text, sourceSize.w, sourceSize.h);
  if (!resized && bridge.replaceLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
  if (bridge.installLayerPixelsChecked && bridge.replaceLayer) {
    const stageId = createId('text-scale-stage');
    try {
      if (!bridge.installLayerPixelsChecked({ ...layer, id: stageId }, sourceSize.w, sourceSize.h, pixels)) {
        throw new TextureRefusedError('Text pixels could not be installed atomically.');
      }
      bridge.replaceLayer(stageId, layer.id);
      return;
    } finally {
      bridge.disposeBackup(stageId);
    }
  }
  if (bridge.replaceLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
  if (bridge.installLayerPixelsChecked?.(layer, sourceSize.w, sourceSize.h, pixels) === true) return;
  throw new TextureRefusedError('Text pixels could not be installed atomically.');
}

interface MaskSnapshot { readonly width: number; readonly height: number; readonly data: Float32Array }

function resampleMaskCoverage(src: Float32Array, sw: number, sh: number, dw: number, dh: number): Float32Array {
  const out = new Float32Array(dw * dh);
  if (sw < 1 || sh < 1 || dw < 1 || dh < 1) return out;
  for (let y = 0; y < dh; y += 1) {
    const sy = Math.max(0, Math.min(sh - 1, ((y + 0.5) * sh) / dh - 0.5));
    const y0 = Math.floor(sy);
    const y1 = Math.min(sh - 1, y0 + 1);
    const fy = sy - y0;
    for (let x = 0; x < dw; x += 1) {
      const sx = Math.max(0, Math.min(sw - 1, ((x + 0.5) * sw) / dw - 0.5));
      const x0 = Math.floor(sx);
      const x1 = Math.min(sw - 1, x0 + 1);
      const fx = sx - x0;
      const top = src[y0 * sw + x0]! * (1 - fx) + src[y0 * sw + x1]! * fx;
      const bottom = src[y1 * sw + x0]! * (1 - fx) + src[y1 * sw + x1]! * fx;
      out[y * dw + x] = top * (1 - fy) + bottom * fy;
    }
  }
  return out;
}

/**
 * Captures masks for uniformly scaled text layers before a geometry commit and returns one shared
 * apply/restore callback for initial draw, Undo, Redo and rollback.
 */
export function prepareScaledGeometryTextLayers(
  getBridge: () => LayerResourceBridge | null,
  rescaled: readonly Readonly<{ before: Layer; after: Layer }>[],
): (phase: 'before' | 'after') => void {
  const masks = new Map<string, Readonly<{ before: MaskSnapshot; after: MaskSnapshot }>>();
  const initialBridge = getBridge();
  if (initialBridge?.readMaskPixels) {
    for (const pair of rescaled) {
      if (!pair.before.hasMask) continue;
      const raw = initialBridge.readMaskPixels(pair.before);
      if (!raw || raw.width < 1 || raw.height < 1 || raw.data.length !== raw.width * raw.height * 4) continue;
      const beforeData = new Float32Array(raw.width * raw.height);
      for (let i = 0; i < beforeData.length; i += 1) beforeData[i] = raw.data[i * 4]! / 255;
      const afterSize = layerSourceSize(pair.after);
      const afterData = raw.width === afterSize.w && raw.height === afterSize.h
        ? beforeData
        : resampleMaskCoverage(beforeData, raw.width, raw.height, afterSize.w, afterSize.h);
      masks.set(pair.before.id, {
        before: { width: raw.width, height: raw.height, data: beforeData },
        after: { width: afterSize.w, height: afterSize.h, data: afterData },
      });
    }
  }
  return (phase: 'before' | 'after') => {
    if (rescaled.length === 0) return;
    const activeBridge = getBridge();
    if (!activeBridge?.replaceLayerPixelsChecked && !activeBridge?.installLayerPixelsChecked) return;
    for (const pair of rescaled) {
      const resized = pair.before.sourceSize.w !== pair.after.sourceSize.w || pair.before.sourceSize.h !== pair.after.sourceSize.h;
      replaceResizedTextLayerPixels(activeBridge, pair[phase], resized);
      const pairMask = masks.get(pair.before.id);
      if (pairMask) {
        const target = pairMask[phase];
        (activeBridge.uploadMaskTopDown ?? activeBridge.uploadMask)(pair[phase].id, target.width, target.height, target.data);
      }
    }
  };
}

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
