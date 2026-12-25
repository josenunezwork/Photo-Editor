/** Why a recorded automation cannot run on a project, naming the step in the way: read before a run is offered. */

import { describeRecordedConstraintV1 } from './recordedAutomationCopy';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { recordedBatchRouteV1 } from './recordedBatch';
import type { RecordedCompiledPlanV1 } from './recordedCompile';
import { recordedDocumentStepRendersV1 } from './recordedDocumentRender';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';

export type RecordedRunBlockerV1 = 'resizes-canvas' | 'needs-the-editor' | 'cannot-repeat' | 'nothing-to-do';
export interface RecordedRunRefusalV1 { readonly blocker: RecordedRunBlockerV1; readonly sentence: string }

type Program = NonNullable<RecordedCompiledPlanV1['roleProgram']>;
type Matte = Program['pre'][number]['where'];

const WHY = {
  'resizes-canvas': 'changes the canvas size, which needs the editor.',
  'needs-the-editor': 'works only in the editor, on one photo at a time.',
  'cannot-repeat': "can't repeat on other photos.",
} as const;

/** A ring or hole matte: the CPU preview has no resolver for them (useRecordedReplayDraft `matte`). */
function needsMatteResolver(expr: Matte): boolean {
  if ('ring' in expr || 'holesOf' in expr) return true;
  if ('union' in expr) return expr.union.some(needsMatteResolver);
  if ('intersect' in expr) return expr.intersect.some(needsMatteResolver);
  if ('minus' in expr) return expr.minus.some(needsMatteResolver);
  if ('not' in expr) return needsMatteResolver(expr.not);
  return false;
}

/**
 * The step whose part of the role tier the run can never draw: the CPU preview (`previewLayerProgram`) returns null for
 * any reframe, any layer that is not an adjustment, and ring or hole mattes. Only on the recipe-batch route (role-only
 * automations go to the role methods, which draw these); optional layers are left to the run, since a photo without
 * their part drops them.
 */
function roleTierRefusal(compiled: RecordedCompiledPlanV1): Readonly<{ blocker: keyof typeof WHY; stepId: string | null }> | null {
  const program = compiled.roleProgram;
  if (!program || recordedBatchRouteV1(compiled) !== 'recipe-batch') return null;
  if (program.reframe) return { blocker: program.reframe.kind === 'frame' ? 'resizes-canvas' : 'needs-the-editor', stepId: compiled.reframeStepId };
  const layer = [...program.pre, ...program.post].find((entry) => !entry.optional
    && (entry.kind !== 'adjust' || needsMatteResolver(entry.where) || (entry.protect !== undefined && needsMatteResolver(entry.protect))));
  if (!layer) return null;
  return { blocker: 'needs-the-editor', stepId: compiled.layerSteps.find((entry) => entry.layerId === layer.id)?.stepId
    ?? compiled.boxLayers.find((entry) => entry.layer.id === layer.id)?.stepId ?? null };
}

/** Null when a run can make Ready photos; otherwise every photo would be held, so no run is offered. */
export function recordedRunRefusalV1(automation: RecordedAutomationV1): RecordedRunRefusalV1 | null {
  const compiled = compileRecordedForReplayV1(automation);
  const refusal = (blocker: keyof typeof WHY, stepId: string | null): RecordedRunRefusalV1 => {
    // A size that no step set comes from a typed rule.
    const rule = stepId === null && blocker === 'resizes-canvas' ? automation.constraints.find((entry) => entry.kind === 'frame') : undefined;
    const say = rule ? describeRecordedConstraintV1(rule) : automation.steps.find((step) => step.id === stepId)?.say;
    return { blocker, sentence: (say === undefined ? 'One of its steps ' : `“${say}” `) + WHY[blocker] };
  };
  const refused = compiled.documentSteps.filter((entry) => !recordedDocumentStepRendersV1(entry.step))[0];
  if (refused) return refusal(refused.step.type === 'resize-canvas' ? 'resizes-canvas' : 'needs-the-editor', refused.stepId);
  const roleTier = roleTierRefusal(compiled);
  if (roleTier) return refusal(roleTier.blocker, roleTier.stepId);
  if (compiled.unrepeatable[0]) return refusal('cannot-repeat', compiled.unrepeatable[0].stepId);
  // Drawable document steps or a crop alone are something to do.
  if (!compiled.documentSteps.length && !compiled.crops && recordedBatchRouteV1(compiled) === 'recipe-batch') return { blocker: 'nothing-to-do', sentence: 'No step changes a photo.' };
  return null;
}
