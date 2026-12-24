import { useEditorStore } from '@/state/editorStore';
import { createCanvasActionOutcome, type CanvasActionOutcome } from './CanvasActionsContext';

export function canvasActionNoOp(reason: string, revision: number | null, sideEffect: CanvasActionOutcome['sideEffect'] = 'document'): CanvasActionOutcome {
  return createCanvasActionOutcome({
    documentRevisionAfter: revision,
    documentRevisionBefore: revision,
    reason,
    sideEffect,
    status: 'no-op',
  });
}

export function canvasActionAppliedAtRevision(
  historyLabel: string,
  revisionBefore: number | null,
  revisionAfter: number,
  sideEffect: CanvasActionOutcome['sideEffect'] = 'document',
): CanvasActionOutcome {
  return createCanvasActionOutcome({
    documentRevisionAfter: revisionAfter,
    documentRevisionBefore: revisionBefore,
    historyLabel,
    sideEffect,
    status: 'applied',
  });
}

export function canvasActionApplied(
  historyLabel: string,
  revisionBefore: number | null,
  sideEffect: CanvasActionOutcome['sideEffect'] = 'document',
): CanvasActionOutcome {
  return createCanvasActionOutcome({
    documentRevisionAfter: useEditorStore.getState().document?.revision ?? null,
    documentRevisionBefore: revisionBefore,
    historyLabel,
    sideEffect,
    status: 'applied',
  });
}
