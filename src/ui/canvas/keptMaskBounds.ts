import type { Compositor } from '@/engine/Compositor';
import { layerSourceSize, type Layer } from '@/model/Layer';

export interface MaskBox { x: number; y: number; w: number; h: number }

/** Fine enough to put two cut-outs on one line, small enough to read between two frames. */
const LOOK_EDGE = 1536;
/** Coverage from which a mask counts as showing its layer, of 255: a soft edge belongs to the thing, a breath of its old shadow does not. */
const SHOWS = 64;

export function maskBoxIn({ data, height, width }: { readonly data: Uint8Array; readonly height: number; readonly width: number }): MaskBox | null {
  let x0 = width, y0 = height, x1 = -1, y1 = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width * 4;
    let from = 0;
    while (from < width && data[row + from * 4]! < SHOWS) from += 1;
    if (from === width) continue;
    let to = width - 1;
    while (data[row + to * 4]! < SHOWS) to -= 1;
    if (from < x0) x0 = from;
    if (to > x1) x1 = to;
    if (y < y0) y0 = y;
    y1 = y;
  }
  return x1 < 0 ? null : { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/**
 * What a layer's mask leaves of it, in top-left source pixels, so that a cut-out is measured, outlined and lined up by the
 * thing a person sees and not by the hidden photo around it. The mask is read once for each change of it, and not while a
 * brush is on it: the marks on the canvas ask on every frame. Reading waits for the graphics card, so while the photos
 * change nothing is read, and the box measured before the photo was left is taken over, as `keepPixelBounds` does.
 */
export function keepMaskBounds(compositor: Compositor, isBeingEdited: () => boolean, photosAreChanging: () => boolean): (layer: Layer) => MaskBox | null {
  const kept = new Map<string, { readonly box: MaskBox | null; readonly key: string }>();
  return (layer) => {
    const before = kept.get(layer.id);
    if (isBeingEdited() || compositor.resources.isLayerResourcePaged(layer.id)) return before?.box ?? null;
    const token = compositor.getMaskPixelRevisionToken(layer.id);
    if (token === null) return null;
    const { h, w } = layerSourceSize(layer), key = `${token}|${JSON.stringify(layer.maskProperties ?? null)}|${w.toString()}|${h.toString()}`;
    if (before?.key === key) return before.box;
    if (photosAreChanging()) {
      if (before) kept.set(layer.id, { box: before.box, key });
      return before?.box ?? null;
    }
    const sample = compositor.captureEffectiveMaskSample(layer, LOOK_EDGE), seen = sample && maskBoxIn(sample);
    const across = sample ? w / sample.width : 1, down = sample ? h / sample.height : 1;
    const box = seen && { x: seen.x * across, y: seen.y * down, w: seen.w * across, h: seen.h * down };
    kept.set(layer.id, { box, key });
    return box;
  };
}
