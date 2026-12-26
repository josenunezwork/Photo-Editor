/**
 * Recorded automation → existing batch paths (draft ADR rec-automate,
 * decision 10). Pure: no new runner, no new job kind, no store access.
 *
 * - `role-method`: a role-tier-only automation goes to `synthesizeProjectRoleMethod`
 *   as the RoleProgram `toProjectRoleMethodProgram` returns, and runs in the
 *   existing ProjectRoleMethods queue with its own review. Not when it sets a
 *   size with looks alone: the project run draws that as Try on shows it, and
 *   keeps a small photo at its size when asked to. Nor when an adjustment
 *   covers an oval or a lasso: a RoleProgram knows only boxes.
 * - `recipe-batch`: anything with document steps goes to `project-batch-v1`
 *   with one bound `AutomationRecipe` per photo from `toPerPhotoRecipes`. A
 *   recipe batch runs recipe steps only, so role-tier steps in it are held as
 *   "needs the app" instead of being silently skipped.
 *
 * A photo with any failed precondition is held with one row per failed step
 * and gets no recipe at all (never a partial one).
 */

import { projectRoleProgram } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RoleLayer, RoleMatteExpr, RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { RecordedHoldReasonKeyV1 } from './recordedAutomationCopy';
import { bindRecordedToPhotoV1, type RecordedCompiledPlanV1, type RecordedPhotoFactsV1 } from './recordedCompile';
import { recordedHoldsOfV1, type RecordedReplayHoldV1, type RecordedReplayPlanV1 } from './recordedReplay';

export type RecordedBatchRouteV1 = 'role-method' | 'recipe-batch';

/** The RoleProgram `synthesizeProjectRoleMethod` accepts, or null when the role tier cannot be a project method. */
export function toProjectRoleMethodProgram(compiled: RecordedCompiledPlanV1): RoleProgram | null {
  return compiled.roleProgram ? projectRoleProgram(compiled.roleProgram) : null;
}

/** A ring or hole matte: the CPU preview has no resolver for them (useRecordedReplayDraft `matte`). */
function needsMatteResolver(expr: RoleMatteExpr): boolean {
  if ('ring' in expr || 'holesOf' in expr) return true;
  if ('union' in expr) return expr.union.some(needsMatteResolver);
  if ('intersect' in expr) return expr.intersect.some(needsMatteResolver);
  if ('minus' in expr) return expr.minus.some(needsMatteResolver);
  if ('not' in expr) return needsMatteResolver(expr.not);
  return false;
}

/** Whether the project run and Try on draw this layer: the CPU preview (`drawLayersV1`) has only adjustments, and no ring or hole mattes. */
export function recordedRunDrawsLayerV1({ kind, protect, where }: RoleLayer): boolean {
  return kind === 'adjust' && !needsMatteResolver(where) && !(protect && needsMatteResolver(protect));
}

/** A size with looks alone. One brightness for the whole set, and logos taken off, are for a role method to make. */
function setsSizeOfLooks({ policies, post, pre, reframe }: RoleProgram): boolean {
  return reframe?.kind === 'frame' && policies.toneSync !== 'set-median' && (policies.logos ?? 'keep') === 'keep' && [...pre, ...post].every(recordedRunDrawsLayerV1);
}

/**
 * Role-method only when every step is carried by the RoleProgram (box-placed steps included, but not one that covers a
 * part of its box) and the run does not draw it itself; otherwise the recipe batch with holds.
 */
export function recordedBatchRouteV1(compiled: RecordedCompiledPlanV1): RecordedBatchRouteV1 {
  const program = compiled.documentSteps.length === 0
    && !compiled.crops
    && !compiled.sizeLineStyle
    && !compiled.boxLayers.some(({ shape }) => shape)
    && compiled.unrepeatable.length === 0
    ? toProjectRoleMethodProgram(compiled) : null;
  return program && !setsSizeOfLooks(program) ? 'role-method' : 'recipe-batch';
}

export interface RecordedBatchPhotoV1 {
  readonly photoId: string;
  readonly facts: RecordedPhotoFactsV1;
}

export interface RecordedBatchHoldRowV1 {
  readonly photoId: string;
  /** `'*'` for a whole-photo steering hold. */
  readonly stepId: string;
  readonly reason: RecordedHoldReasonKeyV1;
}

export interface RecordedPerPhotoRecipesV1 {
  /** Photos ready to submit, in input order. */
  readonly bound: readonly Readonly<{ photoId: string; recipe: AutomationRecipe }>[];
  readonly held: readonly RecordedBatchHoldRowV1[];
}

/** Steps a recipe batch cannot run: the role tier and box-placed role steps. */
function roleTierStepIds(compiled: RecordedCompiledPlanV1): string[] {
  return [
    ...compiled.layerSteps.map((entry) => entry.stepId),
    ...(compiled.reframeStepId ? [compiled.reframeStepId] : []),
    ...compiled.boxLayers.map((entry) => entry.stepId),
  ];
}

/** One bound recipe per photo for `project-batch-v1`, with hold rows for every failed precondition. */
export function toPerPhotoRecipes(compiled: RecordedCompiledPlanV1, photos: readonly RecordedBatchPhotoV1[]): RecordedPerPhotoRecipesV1 {
  const bound: { photoId: string; recipe: AutomationRecipe }[] = [];
  const held: RecordedBatchHoldRowV1[] = [];
  const appOnly = new Set(roleTierStepIds(compiled));
  for (const photo of photos) {
    const binding = bindRecordedToPhotoV1(compiled, photo.facts);
    const rows: RecordedBatchHoldRowV1[] = recordedHoldsOfV1(binding).map((hold) => ({ photoId: photo.photoId, ...hold }));
    const failed = new Set(rows.map((row) => row.stepId));
    for (const stepId of appOnly) {
      if (!failed.has(stepId)) rows.push({ photoId: photo.photoId, stepId, reason: 'needs-the-app' });
    }
    if (rows.length > 0) {
      held.push(...rows);
      continue;
    }
    if (binding.recipe) bound.push({ photoId: photo.photoId, recipe: binding.recipe });
  }
  return { bound, held };
}

/**
 * Holds for the client-side project runner (`runRecordedProjectBatchV1`, rec-batchrun2). Unlike
 * `toPerPhotoRecipes`, role-tier steps are not held when the runner rendered them; `needs-the-app` stays only for
 * steps with no headless runner: document steps unless `documentHolds` says what the document renderer
 * (`renderRecordedDocumentStepsV1`) did, role-tier steps (and only those) when the role tier was tried and could not be rendered. `roleTier` is `'not-tried'` when the photo is already held for a document step. Precondition holds
 * are returned exactly as the replay plan has them.
 */
export function recordedProjectRunHoldsV1(compiled: RecordedCompiledPlanV1, replay: RecordedReplayPlanV1,
  roleTier: 'rendered' | 'unrendered' | 'not-tried', documentHolds: readonly RecordedReplayHoldV1[] | null = null): RecordedReplayHoldV1[] {
  if (replay.status === 'held') return [...replay.holds];
  const holds: RecordedReplayHoldV1[] = [];
  if (roleTier === 'unrendered') {
    // The document renderer never ran: the role tier is what failed, so only its steps are held (rec-runblocker).
    for (const stepId of roleTierStepIds(compiled)) holds.push({ stepId, reason: 'needs-the-app' });
    // A typed size has no step, and a photo without a picture never goes without a reason.
    return holds.length > 0 ? holds : [{ stepId: '*', reason: 'needs-the-app' }];
  }
  // The document renderer's own holds when it ran (rec-textrun); otherwise every document step needs the app.
  if (documentHolds) holds.push(...documentHolds);
  else for (const entry of compiled.documentSteps) holds.push({ stepId: entry.stepId, reason: 'needs-the-app' });
  return holds;
}
