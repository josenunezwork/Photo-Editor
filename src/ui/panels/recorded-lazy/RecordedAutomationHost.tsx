import { useEffect, useState } from 'react';

import { recordedFromHistoryV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import type { RecordedStepContextsV1 } from '@/lib/automation/recorded/recordedGeneralize';
import { useEditorStore } from '@/state/editorStore';

import { RecordedAutomationSheet } from './RecordedAutomationSheet';
import { observeRecordedTransitionV1, recordedContextsOfV1, startRecordedContextCaptureV1 } from './recordedContextCapture';
import {
  RECORDED_SHEET_COPY,
  recordedSessionStatusV1,
  recordingStepsLabelV1,
  stopRecordedSessionV1,
  type RecordedSessionV1,
  type RecordedStopRefusalV1,
} from './recordedSheetModel';

export interface RecordedAutomationHostProps {
  readonly session: RecordedSessionV1;
  readonly onEnd: () => void;
}

const BUTTON_CLASS = 'focus-ring rounded border border-border bg-input px-2 py-0.5 text-[11px] text-secondary hover:bg-hover hover:text-primary';

/** The recording bar (red dot, step count, Stop) and, after Stop, the Automation sheet. */
export default function RecordedAutomationHost({ session, onEnd }: RecordedAutomationHostProps) {
  const documentId = useEditorStore((state) => state.document?.id ?? null);
  const undoStack = useEditorStore((state) => state.history.undoStack);
  const [steps, setSteps] = useState<readonly RecordedStepV1[] | null>(null);
  const [contexts, setContexts] = useState<RecordedStepContextsV1>(() => new Map());
  const [refusal, setRefusal] = useState<RecordedStopRefusalV1 | null>(null);
  const [capture] = useState(() => startRecordedContextCaptureV1(session.documentId));

  useEffect(() => useEditorStore.subscribe((state, previous) => {
    if (state.history.undoStack === previous.history.undoStack) return;
    observeRecordedTransitionV1(
      capture,
      { document: previous.document, length: previous.history.undoStack.length, entries: previous.history.undoStack },
      { document: state.document, length: state.history.undoStack.length, entries: state.history.undoStack },
    );
  }), [capture]);

  if (steps) return <RecordedAutomationSheet contexts={contexts} documentId={session.documentId} initialSteps={steps} onClose={onEnd} />;

  const status = recordedSessionStatusV1(session, documentId, undoStack);
  const reason = refusal ?? (status.ok ? null : status.reason);
  if (reason) {
    return (
      <div className="flex items-center gap-2" role="status">
        <span className="text-[11px] text-secondary">{RECORDED_SHEET_COPY[reason]}</span>
        <button className={BUTTON_CLASS} onClick={onEnd} type="button">{RECORDED_SHEET_COPY.close}</button>
      </div>
    );
  }

  const stop = () => {
    const live = useEditorStore.getState();
    const result = stopRecordedSessionV1(session, live.document?.id ?? null, live.history.undoStack);
    if (!result.ok) {
      setRefusal(result.reason);
      return;
    }
    const captured = recordedContextsOfV1(capture);
    setContexts(captured);
    setSteps(recordedFromHistoryV1(live.history.undoStack, result.range, captured).steps);
  };

  return (
    <div className="flex items-center gap-2" role="status">
      <span aria-hidden="true" className="h-2 w-2 rounded-full bg-danger-action" />
      <span className="text-[11px] text-primary">{recordingStepsLabelV1(status.ok ? status.count : 0)}</span>
      <button className={BUTTON_CLASS} onClick={stop} type="button">{RECORDED_SHEET_COPY.stop}</button>
      <button className={BUTTON_CLASS} onClick={onEnd} type="button">{RECORDED_SHEET_COPY.cancel}</button>
    </div>
  );
}
