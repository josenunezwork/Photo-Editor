/**
 * The one place a saved automation is compiled for replay: the recorded plan with the automation's steering
 * constraints applied. Every replay path (Try on photos, Project Run Automation's recipe batch and role methods, the
 * sheet's hold check) goes through here, so saved steering is never dropped on one path and kept on another.
 * An automation without constraints gets the bare compile unchanged.
 */
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { applyConstraintsV1, compileRecordedV1, type RecordedCompiledPlanV1 } from './recordedCompile';

export function compileRecordedForReplayV1(automation: RecordedAutomationV1): RecordedCompiledPlanV1 {
  const plan = compileRecordedV1(automation);
  return automation.constraints.length === 0 ? plan : applyConstraintsV1(plan, automation.constraints);
}
