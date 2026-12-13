import { getOpDefinition } from '@/engine/ops/registry';
import { countNoun } from '@/lib/shell/copyFormat';
import type { AdjustmentNode } from '@/model/AdjustmentNode';

export function effectParameterHistoryLabel(node: AdjustmentNode | null, parameterNames: readonly string[]): string {
  if (!node) return 'Change effect parameter';
  const definition = getOpDefinition(node.type);
  const labels = parameterNames.map((name) => definition.params.find((parameter) => parameter.name === name)?.label ?? name);
  return `${definition.label}: ${labels.length ? labels.join(', ') : 'Parameters'}`;
}

/** History label for an effect strength change: names the effect when every changed node shares one display name. */
export function effectOpacityHistoryLabel(nodes: readonly (AdjustmentNode | null | undefined)[]): string {
  const present = nodes.filter((node): node is AdjustmentNode => !!node);
  const names = new Set(present.map((node) => getOpDefinition(node.type).label));
  if (names.size === 1) return `Change ${[...names][0]} opacity`;
  return present.length > 1 ? `Change opacity of ${countNoun(present.length, 'effect')}` : 'Change effect opacity';
}
