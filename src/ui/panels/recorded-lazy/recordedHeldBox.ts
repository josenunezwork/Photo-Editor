/** Loaded with the sheet only (HistoryPanel imports recordedSheetModel eagerly; the compiler stays in the lazy chunk). */
import type { RecordedAutomationV1, RecordedBindingV1, RecordedConstraintV1, RecordedStepV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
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

/**
 * Step id to the box a saved pin moves it to. Replay applies only a box pin to a box step (a role or anchor pin on one is
 * ignored and the earlier box pin stands), so only box pins count here; the last one wins.
 */
function pinnedBindingsV1(constraints: readonly RecordedConstraintV1[]): ReadonlyMap<string, RecordedBindingV1> {
  const out = new Map<string, RecordedBindingV1>();
  for (const constraint of constraints) if (constraint.kind === 'pin' && 'binding' in constraint && constraint.binding.kind === 'relative-box') out.set(constraint.stepId, constraint.binding);
  return out;
}

/**
 * The steps judged at their effective place: a pinned box step carries its pin's place, so a pin that makes a box thin
 * (or moves a post-frame box onto a part) is judged where replay will put it. The compiler judges a thin box at its
 * pinned place itself, so a step it still holds is held there and is left alone.
 */
function withPinnedPlacesV1(steps: readonly RecordedStepV1[], pins: ReadonlyMap<string, RecordedBindingV1>, heldAtRecorded: ReadonlyMap<string, string>): readonly RecordedStepV1[] | null {
  let changed = false;
  const next = steps.map((step) => {
    const pin = pins.get(step.id);
    if (!pin || heldAtRecorded.has(step.id) || step.kind === 'reframe' || step.kind === 'document' || step.status === 'cannot-repeat' || pin.kind !== step.binding.kind) return step;
    changed = true;
    return { ...step, binding: structuredClone(pin) } as RecordedStepV1;
  });
  return changed ? next : null;
}

/**
 * True when one of the step's other places is one replay would not hold (judged exactly as the hold check judges the
 * steps, pins included: a pin that does not apply to the other place does not count against it).
 */
function otherPlaceClearsV1(steps: readonly RecordedStepV1[], step: RecordedStepV1, constraints: readonly RecordedConstraintV1[]): boolean {
  if (step.kind === 'reframe' || step.kind === 'document') return false;
  return stepBindingChoicesV1(step).slice(1).some((choice) => {
    try {
      return !holdsAtReplayV1(withStepBindingV1(steps, step.id, choice), constraints).has(step.id);
    } catch {
      return false;
    }
  });
}

/** The compiler's holds plus those found where saved box pins put their steps (never fewer than replay's own compile). */
function holdsAtReplayV1(steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[]): ReadonlyMap<string, string> {
  const held = heldWhyByStepV1(steps, constraints);
  const pinned = withPinnedPlacesV1(steps, pinnedBindingsV1(constraints), held);
  if (!pinned) return held;
  const merged = new Map(held);
  let atPins: ReadonlyMap<string, string>;
  try {
    atPins = heldWhyByStepV1(pinned, constraints);
  } catch {
    atPins = new Map();
  }
  for (const [stepId, why] of atPins) if (!merged.has(stepId)) merged.set(stepId, why);
  return merged;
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
    held = holdsAtReplayV1(steps, constraints);
  } catch {
    held = new Map(open.filter((step) => step.kind !== 'document').map((step) => [step.id, 'invalid']));
  }
  const out = open.filter((step) => held.has(step.id));
  for (const step of out) rememberHeldWhyV1(step, held.get(step.id)!, otherPlaceClearsV1(steps, step, constraints));
  return out.map((step) => step.id);
}

/**
 * The steering rules replay compiles to nothing (a tone rule with no tone step, an anchor pin on a canvas resize), read
 * from the same compile as the holds, so the sheet can show those chips as having nothing to apply to (rec-steerpin
 * F8a). Phrases nothing understood are left to the sheet's own line.
 */
export function ignoredSteerRulesV1(steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[]): readonly RecordedConstraintV1[] {
  if (constraints.length === 0) return [];
  try {
    const plan = compileRecordedForReplayV1({ schema: 'recorded-automation-v1', id: 'check', name: 'check', createdAt: '1970-01-01T00:00:00.000Z', steer: null, constraints, steps } as RecordedAutomationV1);
    return plan.ignoredConstraints.filter((constraint) => constraint.kind !== 'unmapped');
  } catch {
    return [];
  }
}
