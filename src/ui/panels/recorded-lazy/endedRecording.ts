import type { RecordedFromHistoryResultV1 } from '@/lib/automation/recorded/recordedFromHistory';
import type { RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { parseStoredRecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationValidation';

import { ENDED_RECORDING_KEY } from '@/ui/panels/HistoryPanelRecording';
import { recordedAutomationFromDraftV1, recordedAutomationIdV1, type RecordedUnrecordedV1 } from './recordedSheetModel';

export interface EndedRecordingV1 {
  readonly documentId: string;
  readonly steps: readonly RecordedStepV1[];
  readonly unrecorded: readonly RecordedUnrecordedV1[];
  readonly truncated: boolean;
}

/** Called as the page goes away, so it cannot wait. Kept for this window only, on this device. */
export function writeEndedRecordingV1(documentId: string, { steps, truncated, unrecorded }: RecordedFromHistoryResultV1): void {
  try { sessionStorage.setItem(ENDED_RECORDING_KEY, JSON.stringify({ documentId, steps, truncated, unrecorded })); } catch { /* No room or no storage: the page is already leaving. */ }
}

export function forgetEndedRecordingV1(): void {
  try { sessionStorage.removeItem(ENDED_RECORDING_KEY); } catch { /* Nothing was kept. */ }
}

/** What a reload left behind; `forgetEndedRecordingV1` once it is shown. The steps pass the same check as a stored automation; anything else is dropped. */
export function readEndedRecordingV1(): EndedRecordingV1 | null {
  try {
    const kept = JSON.parse(sessionStorage.getItem(ENDED_RECORDING_KEY) ?? 'null') as Partial<EndedRecordingV1> | null;
    if (!kept || typeof kept.documentId !== 'string' || !Array.isArray(kept.steps) || !Array.isArray(kept.unrecorded)) return null;
    const unrecorded = kept.unrecorded.filter((entry) => typeof entry?.historyIndex === 'number' && typeof entry.label === 'string');
    const rest = { documentId: kept.documentId, unrecorded, truncated: kept.truncated === true };
    if (kept.steps.length === 0) return unrecorded.length > 0 ? { ...rest, steps: [] } : null;
    const parsed = parseStoredRecordedAutomationV1(recordedAutomationFromDraftV1({
      id: recordedAutomationIdV1(Date.now(), Math.random()), name: '', createdAt: new Date().toISOString(), steerText: '', constraints: [], steps: kept.steps,
    }));
    return parsed.ok ? { ...rest, steps: parsed.automation.steps } : null;
  } catch {
    return null;
  }
}
