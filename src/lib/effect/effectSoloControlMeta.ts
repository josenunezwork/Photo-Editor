import { adjustmentUnavailable } from '@/model/AdjustmentNode';
import { hasOp } from '@/engine/ops/registry';
import { effectName } from '@/lib/effect/effectName';
import type { EffectSoloControlMeta } from '@/lib/effect/effectSoloPreview';
import { EFFECT_SOLO_UNAVAILABLE_AREA_COPY, EFFECT_SOLO_UNAVAILABLE_LUT_COPY } from '@/lib/effect/effectSoloPreviewCopy';
import type { Layer } from '@/model/Layer';

export function effectSoloControlMeta(
  layer: Pick<Layer, 'effects' | 'name'>,
  nodeId: string | null,
  active: boolean
): EffectSoloControlMeta {
  const matches = nodeId ? layer.effects.filter((effect) => effect.id === nodeId) : [];
  const node = matches.length === 1 ? matches[0] ?? null : null;
  if (nodeId && matches.length > 1) {
    return {
      ariaLabel: 'Solo preview unavailable because this adjustment is duplicated',
      disabled: true,
      tooltip: 'Two adjustments on this layer share an ID, so neither can be soloed',
    };
  }

  if (node && !hasOp(node.type)) {
    return {
      ariaLabel: 'Solo preview unavailable for this unsupported adjustment',
      disabled: true,
      tooltip: 'This adjustment is not available in this version, so it cannot be soloed',
    };
  }

  if (!node) {
    return {
      ariaLabel: 'Select an adjustment to use Solo preview',
      disabled: true,
      tooltip: 'Select an adjustment to preview it alone',
    };
  }

  const label = effectName(node);
  const bypassedEnabledCount = layer.effects.filter((effect) => effect.id !== node.id && effect.enabled).length;

  if (active) {
    return {
      ariaLabel: 'Exit ' + label + ' solo preview',
      disabled: false,
      tooltip: 'Exit ' + label + ' solo preview · Esc shows every adjustment again',
    };
  }

  if (adjustmentUnavailable(node)) {
    return {
      ...(node.disabledReason === 'missing-area' ? EFFECT_SOLO_UNAVAILABLE_AREA_COPY : EFFECT_SOLO_UNAVAILABLE_LUT_COPY),
      disabled: true,
    };
  }

  if (node.enabled && bypassedEnabledCount === 0) {
    return {
      ariaLabel: label + ' is already the only adjustment showing on ' + layer.name,
      disabled: true,
      tooltip: label + ' is already the only adjustment showing on ' + layer.name,
    };
  }

  const bypassCopy = bypassedEnabledCount === 0
    ? ' without changing history'
    : ' and hide ' + bypassedEnabledCount.toString() + ' other '
    + (bypassedEnabledCount === 1 ? 'adjustment' : 'adjustments') + ' without changing history';

  return {
    ariaLabel: 'Solo preview ' + label + ' adjustment',
    disabled: false,
    tooltip: 'Solo ' + label + ' · temporarily ' + (node.enabled ? 'show it alone' : 'show it') + bypassCopy,
  };
}
