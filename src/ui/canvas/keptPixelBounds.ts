import type { Compositor } from '@/engine/Compositor';
import type { Layer } from '@/model/Layer';

type Box = ReturnType<Compositor['readLayerPixelBounds']>;
interface Known { readonly box: Box; readonly revision: number; readonly texture: object; readonly generation: number }

const keptBy = new WeakMap<Compositor, Map<string, Known>>();

/** False for a layer whose box is still to be measured, as when a photo comes to the front for the first time. */
export function pixelBoundsAreKept(compositor: Compositor, layerId: string): boolean {
  const kept = keptBy.get(compositor)?.get(layerId);
  return !!kept?.box && kept.revision === compositor.getSourceRevision(layerId);
}

/**
 * Exact non-transparent bounding box of straight/premultiplied RGBA8 pixels. Checks the four perimeter edges first so
 * full-frame photos resolve in O(w + h) without touching interior pixels or forcing a GPU readback during React render.
 */
export function computePixelBoundsFromRgba(width: number, height: number, data: ArrayLike<number>): Box {
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return null;
  const rowStride = width * 4;
  let topHas = false;
  for (let o = 3; o < rowStride; o += 4) if (data[o]! > 0) { topHas = true; break; }
  let bottomHas = false;
  const lastRow = (height - 1) * rowStride;
  for (let o = lastRow + 3, end = lastRow + rowStride; o < end; o += 4) if (data[o]! > 0) { bottomHas = true; break; }
  let leftHas = false;
  for (let y = 0; y < height; y += 1) if (data[y * rowStride + 3]! > 0) { leftHas = true; break; }
  let rightHas = false;
  const rightOff = rowStride - 1;
  for (let y = 0; y < height; y += 1) if (data[y * rowStride + rightOff]! > 0) { rightHas = true; break; }
  if (topHas && bottomHas && leftHas && rightHas) return { x: 0, y: 0, w: width, h: height };

  let minY = topHas ? 0 : height;
  if (!topHas) {
    outerTop: for (let y = 1; y < height; y += 1) {
      for (let o = y * rowStride + 3, end = o + rowStride; o < end; o += 4) {
        if (data[o]! > 0) { minY = y; break outerTop; }
      }
    }
    if (minY === height) return null;
  }
  let maxY = bottomHas ? height - 1 : minY;
  if (!bottomHas) {
    outerBottom: for (let y = height - 2; y >= minY; y -= 1) {
      for (let o = y * rowStride + 3, end = o + rowStride; o < end; o += 4) {
        if (data[o]! > 0) { maxY = y; break outerBottom; }
      }
    }
  }
  let minX = leftHas ? 0 : width;
  if (!leftHas) {
    outerLeft: for (let x = 1; x < width; x += 1) {
      const col = x * 4 + 3;
      for (let y = minY; y <= maxY; y += 1) {
        if (data[y * rowStride + col]! > 0) { minX = x; break outerLeft; }
      }
    }
    if (minX === width) return null;
  }
  let maxX = rightHas ? width - 1 : minX;
  if (!rightHas) {
    outerRight: for (let x = width - 2; x >= minX; x -= 1) {
      const col = x * 4 + 3;
      for (let y = minY; y <= maxY; y += 1) {
        if (data[y * rowStride + col]! > 0) { maxX = x; break outerRight; }
      }
    }
  }
  return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

/** Seeds the cached bounds for a freshly uploaded layer texture so the next UI render avoids a synchronous GPU readback. */
export function seedKeptPixelBounds(compositor: Compositor | null | undefined, layerId: string, box: Box): void {
  if (!compositor) return;
  const known = keptBy.get(compositor);
  if (!known || !compositor.resources?.getTexture || compositor.resources.isLayerResourcePaged?.(layerId)) return;
  const texture = compositor.resources.getTexture(layerId);
  if (!texture) return;
  known.set(layerId, {
    box,
    revision: compositor.getSourceRevision(layerId),
    texture,
    generation: texture.storageMutationGeneration,
  });
}

/** Copies already-measured pixel bounds from `sourceLayerId` onto a GPU-duplicated `targetLayerId`. */
export function copyKeptPixelBounds(compositor: Compositor | null | undefined, sourceLayerId: string, targetLayerId: string): void {
  if (!compositor) return;
  const known = keptBy.get(compositor);
  const prior = known?.get(sourceLayerId);
  if (!prior || prior.revision !== compositor.getSourceRevision(sourceLayerId)) return;
  seedKeptPixelBounds(compositor, targetLayerId, prior.box);
}

/**
 * The box of a layer's visible pixels. Measuring it makes the page wait until the graphics card has drawn everything asked
 * for before, and a photo that has just come back has all its pixels on the way: seconds on a busy computer. So the box
 * measured before the photo was left is kept, and taken over once, while the change of photos still holds off every edit:
 * the pixels read back from the local page are the ones that were written there.
 */
export function keepPixelBounds(compositor: Compositor, photosAreChanging: () => boolean): (layer: Layer) => Box {
  const known = new Map<string, Known>();
  keptBy.set(compositor, known);
  return (layer) => {
    // Asking for the texture of a photo that is being put aside throws, and the canvas marks ask on every frame until the
    // next one is up.
    const texture = compositor.resources.isLayerResourcePaged(layer.id) ? null : compositor.resources.getTexture(layer.id);
    if (!texture) return compositor.readLayerPixelBounds(layer);
    const revision = compositor.getSourceRevision(layer.id);
    const generation = texture.storageMutationGeneration;
    const before = known.get(layer.id);
    // No box may also mean that it could not be measured just now, so the compositor, which knows its empty layers, is asked again.
    if (before?.revision === revision && before.texture === texture && before.generation === generation && (before.box || photosAreChanging())) return before.box;
    const box = before?.revision === revision && before.texture !== texture && photosAreChanging() ? before.box : compositor.readLayerPixelBounds(layer);
    known.set(layer.id, { box, revision, texture, generation });
    return box;
  };
}
