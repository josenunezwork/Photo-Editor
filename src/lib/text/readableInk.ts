import type { TextContent } from '@/model/Layer';

/** The ink Readable replaced, so turning it off gives it back while nobody has changed the words or their ink since. */
export const inkBefore = new Map<string, { readonly before: TextContent; readonly chosen: TextContent }>();

/** Words added since took the same ink; letters inked one by one are only known by the words they were in. */
export const sameInk = (a: TextContent, b: TextContent) => a.color === b.color && (a.content === b.content || (!a.runs && !b.runs)) && JSON.stringify(a.runs) === JSON.stringify(b.runs);

/** Words made readable while they were typed become a layer of their own, which can still give their first ink back. */
export function carryReadableInk(draftId: string, layerId: string): void {
  const earlier = inkBefore.get(draftId);
  inkBefore.delete(draftId);
  if (earlier) inkBefore.set(layerId, earlier);
}

type LayerPosition = { readonly x: number; readonly y: number };
type PositionedLayer = { readonly id: string; readonly offset: LayerPosition; readonly text?: unknown };

/**
 * Text layers a person moved by hand, mapped to their offset before the first hand move (or `null` when placed by
 * dragging inside Words on Photo). Checking the current offset against that origin reverts automatically on Undo.
 */
const movedByHand = new Map<string, LayerPosition | null>();

export function markTextMovedByHand(layerId: string, beforeOffset?: LayerPosition | null): void {
  if (movedByHand.has(layerId)) return;
  if (movedByHand.size >= 512) {
    const oldest = movedByHand.keys().next().value;
    if (oldest !== undefined) movedByHand.delete(oldest);
  }
  movedByHand.set(layerId, beforeOffset ? { x: beforeOffset.x, y: beforeOffset.y } : null);
}

/** Records any text layer whose offset changed between `before` and `after`, keeping its pre-move origin for Undo. */
export function markMovedTextLayers(before: readonly PositionedLayer[], after: readonly PositionedLayer[]): void {
  const beforeById = new Map(before.map((layer) => [layer.id, layer]));
  for (const layer of after) {
    if (!layer.text) continue;
    const prev = beforeById.get(layer.id);
    if (prev && (Math.abs(layer.offset.x - prev.offset.x) > 0.5 || Math.abs(layer.offset.y - prev.offset.y) > 0.5)) {
      markTextMovedByHand(layer.id, prev.offset);
    }
  }
}

export function isTextMovedByHand(layerId: string, currentOffset?: LayerPosition): boolean {
  if (!movedByHand.has(layerId)) return false;
  const origin = movedByHand.get(layerId);
  if (!origin || !currentOffset) return true;
  return Math.hypot(currentOffset.x - origin.x, currentOffset.y - origin.y) > 0.5;
}
