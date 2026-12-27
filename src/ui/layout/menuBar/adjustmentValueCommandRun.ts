import {
  adjustmentNoOpReason,
  adjustmentSettingsFromCommandValues,
} from '@/lib/automation/recipe/commandValues/adjustments';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { AdjustmentOpType } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

const refused = (code: 'run-document-missing' | 'run-empty-result' | 'run-no-op', reason: string) =>
  ({ code, reason, status: 'no-op' } as const);

/**
 * Adds a non-destructive adjustment or adjustment layer with validated command values in one History step,
 * without opening the Adjust panel. Loaded on demand inside `menu-rare-automation-bridge`.
 */
export function runAdjustmentWithValues(
  type: AdjustmentOpType,
  asked: Document | null,
  values: EditorCommandParameters,
  target: 'effect' | 'layer',
): unknown {
  if (!asked) return refused('run-document-missing', 'Open a photo first.');
  const before = useEditorStore.getState().document;
  if (before !== asked) return refused('run-no-op', 'The photo changed meanwhile. Run the command again.');
  if (target === 'effect') {
    const layer = activeLayerOf(before);
    if (!layer || layer.type === 'group') return refused('run-no-op', 'Select a non-group layer first.');
  }
  const noOp = adjustmentNoOpReason(type, values);
  if (noOp) return refused('run-no-op', noOp);

  let refusalMessage = '';
  const unsubscribe = useEditorStore.subscribe((state, previous) => {
    if (state.documentByteAdmissionWarning && state.documentByteAdmissionWarning !== previous.documentByteAdmissionWarning) {
      refusalMessage = state.documentByteAdmissionWarning.message.trim();
    }
  });
  try {
    const settings = adjustmentSettingsFromCommandValues(type, values);
    const store = useEditorStore.getState();
    if (target === 'layer') store.addAdjustmentLayer(type, settings);
    else store.addEffectToActiveLayer(type, settings);
  } finally {
    unsubscribe();
  }

  const after = useEditorStore.getState().document;
  if (!after || after.revision <= before.revision) {
    return refused('run-empty-result', refusalMessage || 'The adjustment could not be added.');
  }
  return {
    documentRevisionAfter: after.revision,
    documentRevisionBefore: before.revision,
    sideEffect: 'document',
    status: 'applied',
  } as const;
}
