import type { LayerResourceBridge } from './layerResourceBridge';

interface PixelRect { readonly x: number; readonly y: number; readonly w: number; readonly h: number }

/** The pixel half of Crop layer: `redo` cuts the layer and its mask from their Undo copies, `undo` puts both back whole. */
export function createLayerCropReplay(bridge: () => LayerResourceBridge | null, plan: {
  readonly layerId: string;
  readonly layerBackup: string;
  readonly maskBackup: string | null;
  readonly sourceRect: PixelRect;
  readonly maskSourceRect: PixelRect;
  readonly size: { readonly w: number; readonly h: number };
}): { readonly redo: () => void; readonly undo: () => void } {
  const { layerId, layerBackup, maskBackup, sourceRect, maskSourceRect, size } = plan;
  const undo = () => bridge()?.replaceLayer(layerBackup, layerId, maskBackup ?? undefined);
  const redo = () => {
    const live = bridge();
    if (!live) return;
    try {
      live.replaceLayer(layerBackup, layerId);
      live.resampleDrawable(layerId, 'layer', sourceRect, size.w, size.h);
      if (maskBackup) {
        live.replaceMask(maskBackup, layerId);
        live.resampleDrawable(layerId, 'mask', maskSourceRect, size.w, size.h);
      }
    } catch (error) {
      // The layer may be cropped and its mask not; the document still says neither is.
      undo();
      throw error;
    }
  };
  return { redo, undo };
}
