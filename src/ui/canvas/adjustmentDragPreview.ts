import type { Document } from '@/model/Document';
import type { EffectDraft } from '@/state/effectDraft';

/** Only the current native gesture uses reduced display resources; other previews keep their own renderer. */
export function usesAdjustmentDragPreview(draft: EffectDraft | null, document: Document | null, rendered: Document): boolean {
  return rendered === document && draft?.phase === 'active' && draft.document?.deref() === document;
}

/** Above this photo size the compositor keeps no cached picture of the layers below the edited one. */
const LAYERS_BELOW_CACHED_MAX_PIXELS = 24_000_000;
/** Layer pixels a full-size drag frame may blend before the screen-size renderer repays its set-up. */
const GEOMETRY_DRAG_MAX_BLENDED_PIXELS = 96_000_000;

/**
 * Whether a frame of a Move or Free Transform drag draws at screen size. A full-size frame blends the dragged layer
 * and everything above it again, so a drag deep in a tall stack costs photo size times layers on every move. The
 * pointer coming to rest, and the release, hand the document to the store, which draws it at full size.
 */
export function usesGeometryDragPreview({ before, preview }: Readonly<{ before: Document; preview: Document }>): boolean {
  const lowest = preview.layers.findIndex((layer, index) => layer !== before.layers[index]);
  const drawn = (from: number) => preview.layers.slice(from).filter((layer) => layer.visible && layer.opacity > 0 && layer.type !== 'group').length;
  const above = lowest < 0 ? 0 : drawn(lowest);
  // A top layer blends over the kept picture of the rest at any size.
  if (above <= 1) return false;
  const pixels = preview.width * preview.height;
  return pixels * (pixels > LAYERS_BELOW_CACHED_MAX_PIXELS ? drawn(0) : above) >= GEOMETRY_DRAG_MAX_BLENDED_PIXELS;
}
