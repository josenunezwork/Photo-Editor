/**
 * The one place a saved automation is compiled for replay: the recorded plan with the automation's steering
 * constraints applied. Try on photos, Project Run Automation's recipe batch and role methods, and the sheet's hold
 * check compile through here. What each path then honours differs: a role method carries tone sync and the
 * one-product rule in its program, but whole-photo holds other than those (and the set median itself, which needs a
 * set summary) are applied only where the path can read them. An automation without constraints gets the bare
 * compile unchanged.
 */
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { applyConstraintsV1, compileRecordedV1, type RecordedCompiledPlanV1 } from './recordedCompile';

export function compileRecordedForReplayV1(automation: RecordedAutomationV1): RecordedCompiledPlanV1 {
  const plan = compileRecordedV1(automation);
  return automation.constraints.length === 0 ? plan : applyConstraintsV1(plan, automation.constraints);
}
