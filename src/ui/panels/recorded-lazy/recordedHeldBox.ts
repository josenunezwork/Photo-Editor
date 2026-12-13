/** Loaded with the sheet only (HistoryPanel imports recordedSheetModel eagerly; the compiler stays in the lazy chunk). */
import type { RecordedAutomationV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedV1 } from '@/lib/automation/recorded/recordedCompile';

import { rememberHeldWhyV1 } from './recordedSheetModel';

/**
 * Steps the engine holds on every photo (a thin box, a box after a frame or a straighten, one step too many, a program
 * that does not validate), read from the compiler's own `unrepeatable` list so Save is off for exactly what would not
 * repeat. Steps already marked cannot-repeat are left to the sheet's own line. Each held step's cause is remembered for
 * `recordedSaveBlockedReasonV1`.
 */
export function heldBoxStepIdsV1(steps: readonly RecordedStepV1[]): string[] {
  const open = steps.filter((step) => step.status !== 'cannot-repeat');
  if (open.length === 0) return [];
  let held: ReadonlyMap<string, string>;
  try {
    const plan = compileRecordedV1({ schema: 'recorded-automation-v1', id: 'check', name: 'check', createdAt: '1970-01-01T00:00:00.000Z', steer: null, constraints: [], steps } as RecordedAutomationV1);
    held = new Map(plan.unrepeatable.map((entry) => [entry.stepId, entry.why]));
  } catch {
    held = new Map(open.filter((step) => step.kind !== 'document').map((step) => [step.id, 'invalid']));
  }
  const out = open.filter((step) => held.has(step.id));
  for (const step of out) rememberHeldWhyV1(step, held.get(step.id)!);
  return out.map((step) => step.id);
}
