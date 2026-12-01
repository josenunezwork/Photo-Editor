import { createAdjustmentNode } from '@/engine/ops/registry';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';

/**
 * The active layer's top effect when it is a `type` node nobody has touched since it was added:
 * enabled, full strength, every parameter still at its default. Such a node changes nothing, so a
 * second Levels, Curves or Hue-Saturation shortcut has nothing to add on top of it.
 */
export function untouchedTopEffectId(document: Document | null, type: AdjustmentOpType): string | null {
  const layer = activeLayerOf(document);
  const top = layer?.effects.at(-1);
  if (!top || top.type !== type || !top.enabled || top.disabledReason || (top.opacity ?? 1) !== 1) return null;
  const defaults = createAdjustmentNode(type).params;
  const keys = Object.keys(defaults);
  if (keys.length !== Object.keys(top.params).length) return null;
  return keys.every((key) => JSON.stringify(top.params[key]) === JSON.stringify(defaults[key])) ? top.id : null;
}
