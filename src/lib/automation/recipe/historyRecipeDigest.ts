/**
 * Stable identity for a fully resolved local recipe.
 *
 * This deliberately lives apart from the optional History recorder UI and
 * traversal/persistence implementation. Minted-step replay needs the same
 * canonical digest on the eager execution path, but must not make opening an
 * ordinary recipe pull recorder presentation or storage code into the graph.
 */
import { AUTOMATION_CORE_BUDGETS, digestCanonicalJson } from '@/lib/automation/core';
import type { AutomationRecipe } from './recipeTypes';

export type HistoryRecipeDigestInputV1 = Pick<
  AutomationRecipe,
  'description' | 'id' | 'loop' | 'name' | 'parameters' | 'steps' | 'tags'
>;

export async function historyRecipeDigestV1(recipe: HistoryRecipeDigestInputV1): Promise<string> {
  return digestCanonicalJson(recipe, AUTOMATION_CORE_BUDGETS.parser, { domain: 'gimpshop:history-recipe:v1' });
}
