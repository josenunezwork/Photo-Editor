import type { Compositor } from '@/engine/Compositor';
import type { Layer } from '@/model/Layer';

type Box = ReturnType<Compositor['readLayerPixelBounds']>;
interface Known { readonly box: Box; readonly revision: number; readonly texture: object; readonly generation: number }

const keptBy = new WeakMap<Compositor, Map<string, Known>>();

/** False for a layer whose box is still to be measured, as when a photo comes to the front for the first time. */
export function pixelBoundsAreKept(compositor: Compositor, layerId: string): boolean {
  const kept = keptBy.get(compositor)?.get(layerId);
  return kept !== undefined && kept.revision === compositor.getSourceRevision(layerId);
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
