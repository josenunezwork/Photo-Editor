/** Loaded with the sheet only (HistoryPanel imports recordedSheetModel eagerly; the compiler stays in the lazy chunk). */
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';

import { rememberHeldWhyV1, stepBindingChoicesV1, withStepBindingV1 } from './recordedSheetModel';

/**
 * The compiler's holds for these steps, step id to cause, with the saved steering applied as replay applies it (a frame
 * constraint judges a canvas box on the constrained grid; a pin that cannot repeat holds its step).
 */
function heldWhyByStepV1(steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = []): ReadonlyMap<string, string> {
  const plan = compileRecordedForReplayV1({ schema: 'recorded-automation-v1', id: 'check', name: 'check', createdAt: '1970-01-01T00:00:00.000Z', steer: null, constraints, steps } as RecordedAutomationV1);
  return new Map(plan.unrepeatable.map((entry) => [entry.stepId, entry.why]));
}

/** True when one of the step's other places is one the compiler would not hold (judged by compiling with it). */
function otherPlaceClearsV1(steps: readonly RecordedStepV1[], step: RecordedStepV1, constraints: readonly RecordedConstraintV1[]): boolean {
  if (step.kind === 'reframe' || step.kind === 'document') return false;
  return stepBindingChoicesV1(step).slice(1).some((choice) => {
    try {
      return !heldWhyByStepV1(withStepBindingV1(steps, step.id, choice), constraints).has(step.id);
    } catch {
      return false;
    }
  });
}

/**
 * Steps the engine holds on every photo (a thin box, a box after a frame or a straighten, one step too many, a program
 * that does not validate), read from the compiler's own `unrepeatable` list so Save is off for exactly what would not
 * repeat. Steps already marked cannot-repeat are left to the sheet's own line. Each held step's cause is remembered for
 * `recordedSaveBlockedReasonV1`. `constraints` are the automation's saved steering, so the hold matches replay.
 */
export function heldBoxStepIdsV1(steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[] = []): string[] {
  const open = steps.filter((step) => step.status !== 'cannot-repeat');
  if (open.length === 0) return [];
  let held: ReadonlyMap<string, string>;
  try {
    held = heldWhyByStepV1(steps, constraints);
  } catch {
    held = new Map(open.filter((step) => step.kind !== 'document').map((step) => [step.id, 'invalid']));
  }
  const out = open.filter((step) => held.has(step.id));
  for (const step of out) rememberHeldWhyV1(step, held.get(step.id)!, otherPlaceClearsV1(steps, step, constraints));
  return out.map((step) => step.id);
}
