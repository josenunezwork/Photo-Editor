import { useRef } from 'react';

import { arrangedBounds, arrangeRefusal, placeLayers } from '@/lib/layer/layerArrange';
import { dimensionText } from '@/lib/shell/copyFormat';
import { transformGeometryCopy } from '@/lib/shell/transformGeometryCopy';
import { useEditorStore } from '@/state/editorStore';
import { useCanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { inlineTextDraftAdmission } from '@/ui/canvas/inlineTextDraftAdmission';

import { LayerTransformNumberInput } from './LayerTransformNumberInput';
import { useSelectedUnits } from './MoveArrangeControls';
import { moveArrangeCopy } from './moveArrangeCopy';
import { toolOptionsBarCopy } from './toolOptionsBarCopy';

/** The Move tool's X and Y for a group or several selected layers: where they sit together, and typing there moves them all, as a drag does. */
export function MoveSetPosition() {
  const actions = useCanvasActions();
  const { document, selectedIds, units } = useSelectedUnits();
  const typedIn = useRef(document);
  const bounds = arrangedBounds(units);
  const refusal = document ? arrangeRefusal(document, selectedIds, units, 'left', 'canvas') : 'no-layer';

  const place = (axis: 'x' | 'y', value: number) => inlineTextDraftAdmission(actions).runEdit(() => {
    const { commitDocumentChange, document: before, selectedLayerIds } = useEditorStore.getState();
    // The field commits as it loses focus, and by then the click that took the focus may have chosen other layers.
    if (!before || before !== typedIn.current || selectedLayerIds !== selectedIds) return;
    const group = selectedLayerIds.length === 1;
    commitDocumentChange(group ? 'Move group' : 'Move layers', before, placeLayers(before, selectedLayerIds, axis, value));
  });

  return (
    <div className="flex items-center gap-2">
      {(['x', 'y'] as const).map((axis) => (
        <div className="w-[88px] max-[1180px]:w-[80px]" data-geometry-position-field="true" key={axis}>
          <LayerTransformNumberInput
            aria-label={transformGeometryCopy.set[axis]}
            disabled={refusal !== null}
            disabledTooltip={refusal ? moveArrangeCopy.refusals[refusal] : undefined}
            label={axis.toUpperCase()}
            math
            onCommit={(value) => place(axis, value)}
            onFocus={() => { typedIn.current = useEditorStore.getState().document; }}
            unit="px"
            value={bounds?.[axis] ?? 0}
          />
        </div>
      ))}
    </div>
  );
}

/** The size of all of them together, where one layer's size stands. */
export function MoveSetSize() {
  const { units } = useSelectedUnits();
  const bounds = arrangedBounds(units);
  return bounds ? (
    <span className="flex shrink-0 items-center gap-2 text-[11px] text-secondary">
      <span>{toolOptionsBarCopy.geometrySizeCaption}</span>
      <span className="numeric">{dimensionText(Math.round(bounds.w), Math.round(bounds.h))}</span>
    </span>
  ) : null;
}
