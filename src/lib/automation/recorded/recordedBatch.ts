/**
 * Recorded automation → existing batch paths (draft ADR rec-automate,
 * decision 10). Pure: no new runner, no new job kind, no store access.
 *
 * - `role-method`: a role-tier-only automation goes to `synthesizeProjectRoleMethod`
 *   as the RoleProgram `toProjectRoleMethodProgram` returns, and runs in the
 *   existing ProjectRoleMethods queue with its own review.
 * - `recipe-batch`: anything with document steps goes to `project-batch-v1`
 *   with one bound `AutomationRecipe` per photo from `toPerPhotoRecipes`. A
 *   recipe batch runs recipe steps only, so role-tier steps in it are held as
 *   "needs the app" instead of being silently skipped.
 *
 * A photo with any failed precondition is held with one row per failed step
 * and gets no recipe at all (never a partial one).
 */

import { projectRoleProgram } from '@/lib/automation/generalImage/projectMethodSynthesis';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import type { RecordedHoldReasonKeyV1 } from './recordedAutomationCopy';
import { bindRecordedToPhotoV1, type RecordedCompiledPlanV1, type RecordedPhotoFactsV1 } from './recordedCompile';
import { recordedHoldsOfV1 } from './recordedReplay';

export type RecordedBatchRouteV1 = 'role-method' | 'recipe-batch';

/** The RoleProgram `synthesizeProjectRoleMethod` accepts, or null when the role tier cannot be a project method. */
export function toProjectRoleMethodProgram(compiled: RecordedCompiledPlanV1): RoleProgram | null {
  return compiled.roleProgram ? projectRoleProgram(compiled.roleProgram) : null;
}

/** Role-method only when every step is carried by the RoleProgram; otherwise the recipe batch with holds. */
export function recordedBatchRouteV1(compiled: RecordedCompiledPlanV1): RecordedBatchRouteV1 {
  const roleOnly = compiled.documentSteps.length === 0
    && compiled.boxLayers.length === 0
    && compiled.unrepeatable.length === 0
    && toProjectRoleMethodProgram(compiled) !== null;
  return roleOnly ? 'role-method' : 'recipe-batch';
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
