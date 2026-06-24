import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode, AdjustmentOpType } from '@/model/AdjustmentNode';

export interface EffectQuickStartOption {
  category: string;
  label: string;
  type: AdjustmentOpType;
}

export const EMPTY_EFFECT_QUICK_START_TYPES = ['brightness-contrast', 'levels', 'curves'] as const satisfies AdjustmentOpType[];

export function effectOpacityPercent(node: Pick<AdjustmentNode, 'opacity'>): number {
  return Math.round((node.opacity ?? 1) * 100);
}

export function effectRowMetaText(node: AdjustmentNode): string {
  const definition = getOpDefinition(node.type);
  const parts = [definition.category, effectOpacityPercent(node).toString() + '%'];

  if (!node.enabled) {
    parts.push('Disabled');
  }

  return parts.join(' · ');
}

export function emptyEffectQuickStartOptions(): EffectQuickStartOption[] {
  return EMPTY_EFFECT_QUICK_START_TYPES.map((type) => {
    const definition = getOpDefinition(type);

    return {
      category: definition.category,
      label: definition.label,
      type,
    };
  });
}
