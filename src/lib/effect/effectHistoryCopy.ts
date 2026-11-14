import { getOpDefinition } from '@/engine/ops/registry';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export function effectParameterHistoryLabel(node: AdjustmentNode | null, parameterNames: readonly string[]): string {
  if (!node) return 'Change effect parameter';
  const definition = getOpDefinition(node.type);
  const labels = parameterNames.map((name) => definition.params.find((parameter) => parameter.name === name)?.label ?? name);
  return `${definition.label}: ${labels.length ? labels.join(', ') : 'Parameters'}`;
}
