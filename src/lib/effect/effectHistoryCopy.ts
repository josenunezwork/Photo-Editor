import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { countNoun } from '@/lib/shell/copyFormat';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { effectParamDisplayLabel } from './effectParamLabels';

export function effectParameterHistoryLabel(node: AdjustmentNode | null, parameterNames: readonly string[]): string {
  if (!node || !hasOp(node.type)) return 'Change effect parameter';
  const definition = getOpDefinition(node.type);
  const specs = parameterNames.map((name) => definition.params.find((parameter) => parameter.name === name));
  const labels = parameterNames.map((name, index) => {
    const spec = specs[index];
    return spec ? effectParamDisplayLabel(node.type, spec) : name;
  });
  const changed = labels.length ? linkedAxisLabel(labels) ?? labels.join(', ') : 'Parameters';
  // A graph named after its adjustment would say it twice ("Curves: Curves").
  const isGraph = specs.length === 1 && specs[0]?.kind !== 'slider';
  return isGraph && changed === definition.label ? `Change ${changed}` : `${definition.label}: ${changed}`;
}

/**
 * A "Horizontal radius" + "Vertical radius" change made together (the on-photo pill steps both)
 * reads as one "Radius", the word the pill itself shows.
 */
function linkedAxisLabel(labels: readonly string[]): string | null {
  if (labels.length !== 2) return null;
  const horizontal = labels.find((label) => label.startsWith('Horizontal '));
  const vertical = labels.find((label) => label.startsWith('Vertical '));
  if (!horizontal || !vertical) return null;
  const noun = horizontal.slice('Horizontal '.length);
  if (noun !== vertical.slice('Vertical '.length) || !noun) return null;
  return noun.charAt(0).toUpperCase() + noun.slice(1);
}

/** One adjustment shown, hidden or deleted, in the words its row uses: `Hide Gaussian Blur`. */
export function effectActionHistoryLabel(verb: 'Show' | 'Hide' | 'Delete', node: AdjustmentNode | null): string {
  return verb + ' ' + (node && hasOp(node.type) ? getOpDefinition(node.type).label : 'adjustment');
}

/** History label for an effect strength change: names the effect when every changed node shares one display name. */
export function effectOpacityHistoryLabel(nodes: readonly (AdjustmentNode | null | undefined)[]): string {
  const present = nodes.filter((node): node is AdjustmentNode => !!node);
  const registered = present.filter((node) => hasOp(node.type));
  const names = new Set(registered.map((node) => getOpDefinition(node.type).label));
  if (registered.length === present.length && names.size === 1) return `Change ${[...names][0]} opacity`;
  return present.length > 1 ? `Change opacity of ${countNoun(present.length, 'effect')}` : 'Change effect opacity';
}
