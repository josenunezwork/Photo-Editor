import { getOpDefinition, opUsesSeed, splitOpVersionedParams, stableParamHash } from '@/engine/ops/registry';
import { adjustmentAreaKey, stampAdjustmentArea } from '@/model/AdjustmentArea';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { newNodeForPhoto } from './patternSize';

/**
 * The active layer's top effect when it is a `type` node nobody has touched since it was added:
 * enabled, full strength, every visible parameter still where it starts on this photo. Such a node sits at its
 * shipped initial settings, so invoking the command again reopens it instead of stacking another
 * copy, and Escape cancels it cleanly. One made in another area is not reopened: the command means the area selected now.
 */
export function untouchedTopEffectId(document: Document | null, type: AdjustmentOpType): string | null {
  const layer = activeLayerOf(document);
  const top = layer?.effects.at(-1);
  if (!top || top.type !== type || !top.enabled || top.disabledReason || top.selection || (top.opacity ?? 1) !== 1) return null;
  const fresh = stampAdjustmentArea(document!, layer!, top);
  if (!fresh.ok || adjustmentAreaKey(fresh.node.area) !== adjustmentAreaKey(top.area)) return null;
  const { settings } = splitOpVersionedParams(type, top.params);
  const seeded = opUsesSeed(getOpDefinition(type));
  const defaults = splitOpVersionedParams(type, newNodeForPhoto(type, document!).params).settings;
  const keys = Object.keys(defaults);
  if (keys.length !== Object.keys(settings).length) return null;
  return keys.every((key) => (seeded && key === 'seed' && typeof settings[key] === 'number' && Number.isFinite(settings[key]))
    || stableParamHash(settings[key]) === stableParamHash(defaults[key])) ? top.id : null;
}
