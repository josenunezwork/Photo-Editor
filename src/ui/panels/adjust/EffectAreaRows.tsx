import { useRef } from 'react';
import { Layers, SquareDashed, SquareDashedMousePointer } from 'lucide-react';

import { adjustmentAreaSelection } from '@/model/AdjustmentArea';
import type { AdjustmentNode } from '@/model/AdjustmentNode';
import { findLayerById } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { ADJUSTMENT_LIST_COPY } from './adjustmentListCopy';
import { ManagementRow } from './SelectedEffectToolbar';

/** Where the adjustment applies: show that area as a selection, or move the adjustment somewhere else. */
export function EffectAreaRows({ admit, layerId, node }: { admit: () => boolean; layerId: string; node: AdjustmentNode }) {
  const rootRef = useRef<HTMLDivElement>(null);
  const hasSelection = useEditorStore((state) => Boolean(state.document?.selection?.bounds));
  const missing = node.disabledReason === 'missing-area';
  const run = (action: () => void) => () => {
    if (!admit()) return;
    action();
    rootRef.current?.closest('details')?.removeAttribute('open');
  };
  return (
    <div ref={rootRef}>
      <ManagementRow icon={SquareDashedMousePointer} label={ADJUSTMENT_LIST_COPY.selectThisArea} text={ADJUSTMENT_LIST_COPY.selectThisArea}
        onClick={run(() => {
          const { document, setSelectionDirect } = useEditorStore.getState();
          const layer = findLayerById(document?.layers, layerId);
          const live = layer?.effects.find((effect) => effect.id === node.id);
          const selection = document && layer && live ? adjustmentAreaSelection(document, layer, live) : null;
          if (selection) setSelectionDirect(selection, ADJUSTMENT_LIST_COPY.selectThisArea);
        })}
        refusal={missing ? ADJUSTMENT_LIST_COPY.missingAreaTooltip : node.area ? null : ADJUSTMENT_LIST_COPY.coversWholeLayer} />
      <ManagementRow icon={SquareDashed} label={ADJUSTMENT_LIST_COPY.useCurrentSelection} text={ADJUSTMENT_LIST_COPY.useCurrentSelection}
        onClick={run(() => useEditorStore.getState().setAdjustmentArea(layerId, node.id, 'selection'))}
        refusal={hasSelection ? null : ADJUSTMENT_LIST_COPY.selectSomethingFirst} />
      <ManagementRow icon={Layers} label={ADJUSTMENT_LIST_COPY.coverWholeLayer} text={ADJUSTMENT_LIST_COPY.coverWholeLayer}
        onClick={run(() => useEditorStore.getState().setAdjustmentArea(layerId, node.id, 'whole'))}
        refusal={node.area || missing ? null : ADJUSTMENT_LIST_COPY.coversWholeLayer} />
    </div>
  );
}
