import { isEditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { AdjustmentInitialSettings } from '@/lib/effect/patternSize';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';

/** One row, two ways in: with validated values add at once with no panel; otherwise run the normal menu path. */
export function adjustmentValueCommand(
  type: AdjustmentOpType,
  target: 'effect' | 'layer',
  apply: (type: AdjustmentOpType, settings?: AdjustmentInitialSettings) => void,
  open: () => unknown,
): (values?: unknown) => unknown {
  return (values) => {
    if (!isEditorCommandParameters(values)) return open();
    const asked = useEditorStore.getState().document;
    return import('@/ui/layout/menuBar/adjustmentValueCommandRun').then(({ runAdjustmentWithValues }) =>
      runAdjustmentWithValues(type, asked, values, target, apply));
  };
}
