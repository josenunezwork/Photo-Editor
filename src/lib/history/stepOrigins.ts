import { locksOn } from '@/lib/layer/layerLocks';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { Command, HistoryState } from '@/state/history';

/**
 * What one History step added that is still a thing of its own: a live effect, or a layer without pixels of its own.
 * Only such a step can be taken out from the middle honestly. Paint, crops and fills are part of the pixels every later
 * step was built on.
 */
export type StepOrigin =
  | { readonly kind: 'effect'; readonly layerId: string; readonly nodeId: string }
  | { readonly kind: 'layer'; readonly layerId: string };

const origins = new WeakMap<Command, StepOrigin>();

export const stepOriginOf = (command: Command | null): StepOrigin | null => (command && origins.get(command)) ?? null;

/** The one thing added between two states of a document; null as soon as anything else changed with it. */
export function originBetween(before: Document, after: Document): StepOrigin | null {
  if (before.width !== after.width || before.height !== after.height) return null;
  const earlier = new Map(before.layers.map((layer) => [layer.id, layer]));
  const added = after.layers.filter((layer) => !earlier.has(layer.id));
  const changed = after.layers.filter((layer) => earlier.has(layer.id) && earlier.get(layer.id) !== layer);
  if (after.layers.length - added.length !== before.layers.length) return null;
  if (added.length === 1 && changed.length === 0) {
    return added[0]!.type === 'raster' || added[0]!.type === 'group' ? null : { kind: 'layer', layerId: added[0]!.id };
  }
  if (added.length > 0 || changed.length !== 1) return null;
  const now = changed[0]!;
  const node = addedEffect(earlier.get(now.id)!, now);
  return node ? { kind: 'effect', layerId: now.id, nodeId: node } : null;
}

function addedEffect(before: Layer, after: Layer): string | null {
  const others = (Object.keys(after) as (keyof Layer)[]).filter((key) => key !== 'effects');
  if (others.some((key) => after[key] !== before[key])) return null;
  const fresh = after.effects.filter((effect) => !before.effects.includes(effect));
  return fresh.length === 1 && after.effects.length === before.effects.length + 1 ? fresh[0]!.id : null;
}

/** Ties a step just put on top of History to what it added. A step that a further press grew keeps what it had. */
export function noteStepOrigin(before: HistoryState, after: HistoryState, documentBefore: Document, documentAfter: Document): void {
  const top = after.undoStack.at(-1);
  if (!top || before.undoStack.includes(top) || before.redoStack.includes(top)) return;
  const grown = after.undoStack.length === before.undoStack.length ? stepOriginOf(before.undoStack.at(-1) ?? null) : null;
  const origin = originBetween(documentBefore, documentAfter) ?? (grown && top.coalesceKey !== undefined ? grown : null);
  if (origin) origins.set(top, origin);
}

export type TakeOutRefusal = 'other' | 'gone' | 'locked' | 'group-locked' | 'clipped';

/** Why a step cannot be taken out of the document as it is now; null when it can. */
export function takeOutRefusal(document: Document, origin: StepOrigin | null): TakeOutRefusal | null {
  if (!origin) return 'other';
  const at = document.layers.findIndex((layer) => layer.id === origin.layerId);
  const layer = document.layers[at];
  if (!layer || (origin.kind === 'effect' && !layer.effects.some((effect) => effect.id === origin.nodeId))) return 'gone';
  const [lock] = locksOn(document, layer);
  if (lock) return lock === layer ? 'locked' : 'group-locked';
  const above = document.layers.slice(at + 1).find((other) => other.parentId === layer.parentId);
  return origin.kind === 'layer' && !layer.clipToBelow && above?.clipToBelow ? 'clipped' : null;
}
