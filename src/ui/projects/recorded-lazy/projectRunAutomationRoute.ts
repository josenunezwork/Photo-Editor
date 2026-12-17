/** Which batch path a saved automation goes to; loaded only once the picker is open (it pulls in the compiler). */

import { readRecordedAutomationInventory, type RecordedAutomationStorageLike } from '@/lib/automation/recorded/recordedAutomationStorage';
import { RECORDED_RENDERABLE_DOCUMENT_STEP_KINDS_V1 } from '@/lib/automation/recorded/recordedDocumentRender';
import { recordedBatchRouteV1 } from '@/lib/automation/recorded/recordedBatch';
import { compileRecordedForReplayV1 } from '@/lib/automation/recorded/recordedReplayPlan';
import type { RecordedCompiledPlanV1 } from '@/lib/automation/recorded/recordedCompile';
import type { RoleMatteExpr } from '@/lib/automation/generalImage/roleProgramTypes';
import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';

import type { ProjectRunAutomationBlockerV1, ProjectRunAutomationRouteV1 } from './projectRunAutomationCopy';

export function projectRunAutomationRouteV1(automation: RecordedAutomationV1): ProjectRunAutomationRouteV1 {
  return { route: recordedBatchRouteV1(compileRecordedForReplayV1(automation)), repeatGoal: automation.name, automationId: automation.id };
}

/**
 * Why the project runner would hold every photo for this automation, read from its compiled plan before any photo is
 * read; null when it can make Ready photos. Document steps the headless renderer cannot draw (any kind outside
 * RECORDED_RENDERABLE_DOCUMENT_STEP_KINDS_V1) always hold as needs-the-app, a role tier the CPU preview cannot draw
 * always holds (roleTierBlockerV1), unrepeatable steps always fail to bind, and no role program leaves nothing to do
 * (recordedProjectRunHoldsV1, bindRecordedToPhotoV1).
 */
export function projectRunAutomationBlockerV1(automation: RecordedAutomationV1): ProjectRunAutomationBlockerV1 | null {
  const compiled = compileRecordedForReplayV1(automation);
  if (compiled.documentSteps.length) {
    const types = compiled.documentSteps.map(entry => entry.step.type).filter(type => !RECORDED_RENDERABLE_DOCUMENT_STEP_KINDS_V1.has(type));
    if (types.includes('add-text-layer')) return 'adds-text';
    if (types.includes('resize-canvas')) return 'resizes-canvas';
    if (types.length) return 'needs-the-editor';
  }
  const roleTier = roleTierBlockerV1(compiled);
  if (roleTier) return roleTier;
  if (compiled.unrepeatable.length) return 'cannot-repeat';
  // Renderable document steps alone are something to do.
  if (!compiled.documentSteps.length && recordedBatchRouteV1(compiled) === 'recipe-batch') return 'nothing-to-do';
  return null;
}

/** A ring or hole matte: the CPU preview has no resolver for them (useRecordedReplayDraft `matte`). */
function needsMatteResolverV1(expr: RoleMatteExpr): boolean {
  if ('ring' in expr || 'holesOf' in expr) return true;
  if ('union' in expr) return expr.union.some(needsMatteResolverV1);
  if ('intersect' in expr) return expr.intersect.some(needsMatteResolverV1);
  if ('minus' in expr) return expr.minus.some(needsMatteResolverV1);
  if ('not' in expr) return needsMatteResolverV1(expr.not);
  return false;
}

/**
 * Why the recorded project runner can never draw this automation's role tier, read from its RoleProgram: the CPU
 * preview (`previewLayerProgram`) returns null for any reframe, any layer that is not an adjustment, and ring or
 * hole mattes. Only on the recipe-batch route (role-only automations go to the role methods, which draw these);
 * optional layers are left to the run, since a photo without their part drops them.
 */
function roleTierBlockerV1(compiled: RecordedCompiledPlanV1): ProjectRunAutomationBlockerV1 | null {
  const program = compiled.roleProgram;
  if (!program || recordedBatchRouteV1(compiled) !== 'recipe-batch') return null;
  if (program.reframe) return program.reframe.kind === 'frame' ? 'resizes-canvas' : 'needs-the-editor';
  for (const layer of [...program.pre, ...program.post]) {
    if (layer.optional) continue;
    if (layer.kind !== 'adjust') return 'needs-the-editor';
    if (needsMatteResolverV1(layer.where) || (layer.protect && needsMatteResolverV1(layer.protect))) return 'needs-the-editor';
  }
  return null;
}

/** The saved automation with this id; null when absent or the list cannot be read. Read only. */
export function recordedAutomationByIdV1(id: string, storage?: RecordedAutomationStorageLike | null): RecordedAutomationV1 | null {
  const inventory = storage === undefined ? readRecordedAutomationInventory() : readRecordedAutomationInventory(storage);
  if (inventory.status !== 'readable') return null;
  return inventory.automations.find(automation => automation.id === id) ?? null;
}
