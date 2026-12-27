import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import { useEditorStore } from '@/state/editorStore';
import { commandWithValues } from '@/ui/layout/menuBar/commandWithValues';

/** One row, two ways in: with validated values add at once with no panel; otherwise run the normal menu path. */
export function adjustmentValueCommand(
  type: AdjustmentOpType,
  target: 'effect' | 'layer',
  open: () => unknown,
): (values?: unknown) => unknown {
  return commandWithValues(open, (values) => {
    const asked = useEditorStore.getState().document;
    return import('@/ui/layout/menuBar/adjustmentValueCommandRun').then(({ runAdjustmentWithValues }) =>
      runAdjustmentWithValues(type, asked, values, target));
  });
}
