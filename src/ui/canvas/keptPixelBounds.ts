import type { Compositor } from '@/engine/Compositor';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import type { Layer } from '@/model/Layer';

type Box = ReturnType<Compositor['readLayerPixelBounds']>;
interface Known { readonly box: Box; readonly revision: number; readonly texture: object; readonly generation: number }

const keptBy = new WeakMap<Compositor, Map<string, Known>>();

/** False for a layer whose box is still to be measured, as when a photo comes to the front for the first time. */
export function pixelBoundsAreKept(compositor: Compositor, layerId: string): boolean {
  const kept = keptBy.get(compositor)?.get(layerId);
  return !!kept?.box && kept.revision === compositor.getSourceRevision(layerId);
}

/** Whether each of the four sides holds a pixel with any opacity: the box of the visible pixels is then the whole frame. */
function reachesEverySide({ data, height, width }: PixelBuffer): boolean {
  const seen = (from: number, step: number, count: number) => {
    for (let at = from, left = count; left > 0; at += step, left -= 1) if (data[at * 4 + 3]! > 0) return true;
    return false;
  };
  return seen(0, 1, width) && seen((height - 1) * width, 1, width) && seen(0, width, height) && seen(width - 1, width, height);
}

/** Notes that the picture just put on a layer fills its frame, so nobody has to wait for the graphics card to measure its box. */
export function noteFullFrame(compositor: Compositor, layerId: string): void {
  const known = keptBy.get(compositor);
  const texture = known && compositor.resources.getTexture(layerId);
  if (!texture) return;
  const box = { x: 0, y: 0, w: texture.width, h: texture.height };
  known.set(layerId, { box, revision: compositor.getSourceRevision(layerId), texture, generation: texture.storageMutationGeneration });
}

/** Puts a merged picture on its layer, and notes when it fills the frame. */
export function uploadMergedPixels(compositor: Compositor, layerId: string, pixels: PixelBuffer): void {
  compositor.uploadPixelsToLayer(layerId, pixels.width, pixels.height, pixels.data);
  if (reachesEverySide(pixels)) noteFullFrame(compositor, layerId);
}

/** A JPEG has no see-through pixels, so it always fills its frame. Read from its first bytes: a name may say anything. */
export async function fillsItsFrame(file: Blob): Promise<boolean> {
  try {
    const [first, second, third] = new Uint8Array(await file.slice(0, 3).arrayBuffer());
    return first === 0xff && second === 0xd8 && third === 0xff;
  } catch {
    // A file that cannot be read is told about by the decoder.
    return false;
  }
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
