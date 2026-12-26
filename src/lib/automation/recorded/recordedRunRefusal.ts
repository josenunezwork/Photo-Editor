/** Why a recorded automation cannot run on a project, naming the step in the way: read before a run is offered. */

import type { RecordedAutomationV1, RecordedStepV1 } from './recordedAutomationTypes';
import { recordedBatchRouteV1 } from './recordedBatch';
import type { RecordedCompiledPlanV1 } from './recordedCompile';
import { recordedDocumentStepRendersV1 } from './recordedDocumentRender';
import { compileRecordedForReplayV1 } from './recordedReplayPlan';

export type RecordedRunBlockerV1 = 'resizes-canvas' | 'needs-the-editor' | 'cannot-repeat' | 'nothing-to-do';
export interface RecordedRunRefusalV1 {
  readonly blocker: RecordedRunBlockerV1;
  readonly sentence: string;
  /** The step in the way and why, without its name; absent when it is no single step. */
  readonly step?: Readonly<{ id: string; reason: string }>;
}

type Program = NonNullable<RecordedCompiledPlanV1['roleProgram']>;
type Matte = Program['pre'][number]['where'];

/** What the step does, after its name, and what helps. */
const WHY = {
  'size-before-crop': { blocker: 'resizes-canvas', why: 'sets the size before a crop. Record the crop first, then the size.' },
  'size-set-again': { blocker: 'resizes-canvas', why: 'sets a size that is set again later. Keep one of the two.' },
  'needs-the-editor': { blocker: 'needs-the-editor', why: 'works only in the editor, on one photo at a time.' },
  'cannot-repeat': { blocker: 'cannot-repeat', why: "can't repeat on other photos." },
} as const satisfies Record<string, Readonly<{ blocker: RecordedRunBlockerV1; why: string }>>;
type Refused = Readonly<{ why: keyof typeof WHY; stepId: string | null }>;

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
 * The step whose part of the role tier the run can never draw: the CPU preview (`drawLayersV1`) has no straighten or
 * upscale, no layer that is not an adjustment, and no ring or hole mattes. Only on the recipe-batch route (role-only
 * automations go to the role methods, which draw these); optional layers are left to the run, since a photo without
 * their part drops them.
 */
function roleTierRefusal(compiled: RecordedCompiledPlanV1): Refused | null {
  const program = compiled.roleProgram;
  if (!program || recordedBatchRouteV1(compiled) !== 'recipe-batch') return null;
  if (program.reframe && program.reframe.kind !== 'frame') return { why: 'needs-the-editor', stepId: compiled.reframeStepId };
  const layer = [...program.pre, ...program.post].find((entry) => !entry.optional
    && (entry.kind !== 'adjust' || needsMatteResolver(entry.where) || (entry.protect !== undefined && needsMatteResolver(entry.protect))));
  if (!layer) return null;
  return { why: 'needs-the-editor', stepId: compiled.layerSteps.find((entry) => entry.layerId === layer.id)?.stepId
    ?? compiled.boxLayers.find((entry) => entry.layer.id === layer.id)?.stepId ?? null };
}

/** A canvas size that Ask set, on a step of its own; a frame step frames the product. */
const setsCanvas = (step: RecordedStepV1): boolean => step.kind === 'document' && step.literal.type === 'resize-canvas';

/** A size step of Ask's that cannot run in its place: a crop or a size set by hand comes after it, and a frame is made once, last of the sizes. */
function sizeRefusal({ steps, constraints }: RecordedAutomationV1): Refused | null {
  const runs = steps.filter((step) => step.status !== 'cannot-repeat'), kinds = runs.map((step) => step.kind);
  const lastCut = Math.max(kinds.lastIndexOf('crop'), kinds.lastIndexOf('canvas'));
  const early = runs.slice(0, Math.max(0, lastCut)).find((step) => step.kind === 'reframe' || setsCanvas(step));
  if (early) return { why: kinds[lastCut] === 'crop' ? 'size-before-crop' : 'size-set-again', stepId: early.id };
  const framed = constraints.some((entry) => entry.kind === 'frame') ? runs.length : kinds.indexOf('reframe');
  const again = runs.slice(0, Math.max(0, framed)).find(setsCanvas);
  return again ? { why: 'size-set-again', stepId: again.id } : null;
}

/** Null when a run can make Ready photos; otherwise every photo would be held, so no run is offered. */
export function recordedRunRefusalV1(automation: RecordedAutomationV1): RecordedRunRefusalV1 | null {
  const compiled = compileRecordedForReplayV1(automation), [unrepeatable] = compiled.unrepeatable;
  const editorOnly = compiled.documentSteps.find((entry) => !recordedDocumentStepRendersV1(entry.step, entry));
  const refused: Refused | null = editorOnly ? { why: 'needs-the-editor', stepId: editorOnly.stepId }
    : sizeRefusal(automation) ?? roleTierRefusal(compiled) ?? (unrepeatable ? { why: 'cannot-repeat', stepId: unrepeatable.stepId } : null);
  if (refused) {
    const { blocker, why } = WHY[refused.why], step = automation.steps.find(({ id }) => id === refused.stepId);
    return { blocker, sentence: (step ? `“${step.say}” ` : 'One of its steps ') + why,
      ...(step ? { step: { id: step.id, reason: why[0]!.toUpperCase() + why.slice(1) } } : {}) };
  }
  // Drawable document steps, a crop or a canvas size alone are something to do.
  if (!compiled.documentSteps.length && !compiled.crops && recordedBatchRouteV1(compiled) === 'recipe-batch') return { blocker: 'nothing-to-do', sentence: 'No step changes a photo.' };
  return null;
}
