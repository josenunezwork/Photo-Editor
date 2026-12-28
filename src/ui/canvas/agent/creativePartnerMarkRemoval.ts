import type { MarkRemovalPatch } from '@/lib/automation/agent/creativePartner/markRemovalPatch';
import { MARK_REMOVAL_LAYER_NAME } from '@/lib/layer/photoPatch';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, createId, createRasterLayer } from '@/model/Layer';

export function markRemovalLayer(patch: MarkRemovalPatch) {
  return createRasterLayer({ name: MARK_REMOVAL_LAYER_NAME, width: patch.width, height: patch.height,
    offset: { x: patch.x, y: patch.y } });
}

/**
 * A removal drafted with looks: its patch is made from the photo as it shows, so it lies right above everything the photo
 * has, and below what the draft adds. A look that sits on the photo's own layer moves to a layer above the patch, or
 * the patch would keep the old light. Null where the draft changes a look that is on the photo already: the patch holds
 * that look as it was.
 */
export function layMarkRemovalUnderLooks(drafted: Document, photo: Document, patch: ReturnType<typeof markRemovalLayer>): Document | null {
  const count = photo.layers.length, added = [];
  const own = drafted.layers.slice(0, count);
  for (const [at, layer] of photo.layers.entries()) {
    const now = own[at];
    if (now?.id !== layer.id || JSON.stringify(now.effects.slice(0, layer.effects.length)) !== JSON.stringify(layer.effects)) return null;
    if (now.effects.length === layer.effects.length) continue;
    if (count > 1) return null;
    added.push(...now.effects.slice(layer.effects.length));
    own[at] = { ...now, effects: layer.effects };
  }
  const looks = added.length ? [createAdjustmentLayer({ id: createId('cp-over-removal'), name: photo.name, width: drafted.width, height: drafted.height, effects: added })] : [];
  return { ...drafted, layers: [...own, patch, ...looks, ...drafted.layers.slice(count)] };
}

/** The place an earlier removal of the same draft filled, added to a new one: both are filled as one, so that nothing of either is copied back. */
export function withEarlierRemoval(area: Uint8Array, width: number, earlier: MarkRemovalPatch): Uint8Array {
  const both = area.slice();
  for (let i = 0; i < earlier.width * earlier.height; i += 1) {
    const at = (earlier.y + Math.floor(i / earlier.width)) * width + earlier.x + i % earlier.width;
    both[at] = Math.max(both[at]!, earlier.rgba[i * 4 + 3]!);
  }
  return both;
}
