import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { effectRowMetaText } from '@/lib/effect/effectMeta';
import { effectName } from '@/lib/effect/effectName';
import { effectParamDisplayLabel } from '@/lib/effect/effectParamLabels';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { ADJUSTMENT_LIST_COPY } from './adjustmentListCopy';

export interface EffectStackResult {
  readonly node: AdjustmentNode;
  readonly index: number;
  readonly label: string;
  readonly known: boolean;
  readonly meta: string;
}

/** Project the installed stack without changing its canonical processing indexes. */
export function effectStackResults(nodes: readonly AdjustmentNode[], query: string): EffectStackResult[] {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return nodes.flatMap((node, index) => {
    const known = hasOp(node.type);
    const definition = known ? getOpDefinition(node.type) : null;
    const label = effectName(node);
    const searchText = [label, definition?.label ?? '', node.type, definition?.category ?? '', ...(definition?.params.flatMap((param) => [param.label, effectParamDisplayLabel(node.type, param)]) ?? [])]
      .join(' ').toLocaleLowerCase();
    if (!terms.every((term) => searchText.includes(term))) return [];
    return [{ node, index, label, known, meta: known ? effectRowMetaText(node) : ADJUSTMENT_LIST_COPY.unknownMeta }];
  });
}

export function inspectorNumericDraftActive(root: HTMLElement | null): boolean {
  return Boolean(root?.querySelector('[data-draft-active="true"]'));
}
