/** Loaded with the sheet only (HistoryPanel imports recordedSheetModel eagerly; the compiler stays in the lazy chunk). */
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';

/**
 * Box steps the engine still holds on every photo (today: a box on a part recorded after a frame step), read from the
 * compiler's own `unrepeatable` list so Save is off for exactly what would not repeat. A canvas box saves and runs.
 */
export function heldBoxStepIdsV1(steps: readonly RecordedStepV1[]): string[] {
  const boxes = steps.filter((step) => step.status !== 'cannot-repeat' && step.kind === 'role-layer' && step.binding.kind === 'relative-box');
  if (boxes.length === 0) return [];
  let held: ReadonlySet<string>;
  try {
    const plan = compileRecordedV1({ schema: 'recorded-automation-v1', id: 'check', name: 'check', createdAt: '1970-01-01T00:00:00.000Z', steer: null, constraints: [], steps } as RecordedAutomationV1);
    held = new Set(plan.unrepeatable.map((entry) => entry.stepId));
  } catch {
    return boxes.map((step) => step.id);
  }
  return boxes.filter((step) => held.has(step.id)).map((step) => step.id);
}
