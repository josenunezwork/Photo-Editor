import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';

/**
 * Durable project batches do not retain per-target selection, layer topology,
 * or workspace witnesses. Keep actions that depend on those transient editor
 * facts out of every generic project-batch authority boundary.
 */
export const PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS = [
  'content-aware-fill',
  'match-color-to-below',
  'extract-palette',
] as const;

const PROJECT_BATCH_FORBIDDEN_PHOTO_ACTIONS = new Set<string>(PROJECT_BATCH_FORBIDDEN_PHOTO_ACTION_IDS);

export const PROJECT_BATCH_ACTION_POLICY_ERROR = 'Project batch automation cannot run Content-Aware Fill, Match Color To Below, or Extract Palette without durable per-target selection, layer-topology, and workspace evidence. Use the reviewed local region treatment for spatial edits, or choose a context-free photo action.';

/** Returns one stable, actionable error without silently changing the recipe. */
export function projectBatchActionPolicyErrors(recipe: Pick<AutomationRecipe, 'steps'>): string[] {
  return recipe.steps.some((step) => step.type === 'apply-photo-action' && PROJECT_BATCH_FORBIDDEN_PHOTO_ACTIONS.has(step.action))
    ? [PROJECT_BATCH_ACTION_POLICY_ERROR]
    : [];
}

export function assertProjectBatchActionPolicy(recipe: Pick<AutomationRecipe, 'steps'>): void {
  const errors = projectBatchActionPolicyErrors(recipe);
  if (errors.length > 0) throw new Error(errors[0]);
}
