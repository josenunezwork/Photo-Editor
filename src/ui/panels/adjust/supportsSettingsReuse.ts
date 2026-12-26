import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export function supportsSettingsReuse(type: AdjustmentNode['type']): boolean {
  const definition = getOpDefinition(type);
  return type !== '3d-lut' && definition.params.length > 0 && definition.params.length <= 32
    && definition.params.every((spec) => spec.kind !== 'curve' && spec.kind !== 'levels' && spec.kind !== 'gradient');
}
