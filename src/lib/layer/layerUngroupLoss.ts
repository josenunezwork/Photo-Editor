import { hasOp, opDisplayLabel } from '@/engine/ops/registry';
import { blendModeOptionGroupsForLayerType } from '@/lib/shell/blendModeOptions';
import { countNoun, percentText } from '@/lib/shell/copyFormat';
import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { findLayerById, isDefaultBlendIf, type Layer } from '@/model/Layer';
import { clippingBaseForLayer } from '@/model/LayerClipping';
import { joinCopyList } from './layerCopyList';
import { LAYER_STYLE_LABELS } from './layerStyleMeta';
import { layerUngroupLockedReason, projectLayerUngroup } from './layerUngroup';

const quoted = (layer: Layer) => '“' + layer.name + '”';

/** One sentence per kind of change; past the first, layers are counted, never listed. */
function named(layers: readonly Layer[], one: (name: string) => string, many: (count: string) => string): string[] {
  const [first] = layers;
  return !first ? [] : [layers.length === 1 ? one(quoted(first)) : many(countNoun(layers.length, 'layer'))];
}

/** Whether the group mixes with what is below it as one picture, so its layers would mix differently on their own. */
function mixesOnItsOwn(document: Document, group: Layer, inside: ReadonlySet<string>): boolean {
  if (group.blendMode === 'pass-through') return false;
  return document.layers.some((layer) => layer.id !== group.id && inside.has(layer.id) && layer.visible
    && (layer.type === 'adjustment' || (layer.blendMode !== 'normal' && layer.blendMode !== 'pass-through') || !isDefaultBlendIf(layer.blendIf)));
}

function belongings(document: Document, group: Layer, inside: ReadonlySet<string>): string[] {
  const off = (label: string, enabled: boolean) => enabled ? label : label + ' (off)';
  const blendLabel = blendModeOptionGroupsForLayerType('group').flatMap((entry) => entry.options)
    .find((entry) => entry.value === group.blendMode)?.label ?? group.blendMode;
  return [
    ...(group.hasMask ? [off('mask', group.maskEnabled)] : []),
    ...group.effects.map((effect) => off(hasOp(effect.type) ? opDisplayLabel(effect.type) : effect.type, effect.enabled)),
    ...group.styles.map((style) => off(LAYER_STYLE_LABELS[style.type] ?? style.type, style.enabled)),
    ...(group.opacity !== 1 ? [percentText(group.opacity) + ' opacity'] : []),
    ...(group.blendMode !== 'pass-through' && (group.blendMode !== 'normal' || mixesOnItsOwn(document, group, inside))
      ? [blendLabel + ' blending'] : []),
    ...(isDefaultBlendIf(group.blendIf) ? [] : ['Blend If ranges']),
    ...(clippingBaseForLayer(document.layers, group.id) ? ['clipping'] : []),
  ];
}

/**
 * What Ungroup would lose or make look different, as sentences for the question it then asks. Empty means the layers
 * only move out of the group, which one Undo reverses, so nothing is asked. Null when the group cannot be ungrouped.
 */
export function layerUngroupLosses(document: Document | null, groupId: string | null): string[] | null {
  const group = document ? findLayerById(document.layers, groupId) : null;
  if (!document || group?.type !== 'group' || layerUngroupLockedReason(document, group)) return null;
  const inside = getLayerAndDescendantIds(document, group.id);
  if (inside.size === 1) return [];
  const after = projectLayerUngroup(document, group.id);
  const lost = belongings(document, group, inside);
  const wider: Layer[] = [], reclipped: Layer[] = [];
  for (const layer of after.layers) {
    const before = findLayerById(document.layers, layer.id);
    if (!before) continue;
    if (before.type === 'adjustment' && before.adjustmentScope !== layer.adjustmentScope) wider.push(layer);
    else if (clippingBaseForLayer(document.layers, layer.id)?.id !== clippingBaseForLayer(after.layers, layer.id)?.id) reclipped.push(layer);
  }
  return [
    ...(!group.visible && document.layers.some((layer) => layer.parentId === group.id && layer.visible) ? ['The group is hidden, so its layers will show.'] : []),
    ...(lost.length > 0 ? ['Ungrouping takes away the group’s ' + joinCopyList(lost) + '.'] : []),
    ...named(wider, (name) => name + ' will change everything below it, not only this group.',
      (count) => count + ' will change everything below them, not only this group.'),
    ...named(reclipped, (name) => name + ' will be clipped differently.', (count) => count + ' will be clipped differently.'),
  ];
}
