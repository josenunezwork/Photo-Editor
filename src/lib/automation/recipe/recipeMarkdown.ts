/**
 * Rendering one recipe as JSON or as the Markdown a user copies out of the app.
 *
 * Split out of the 3,123-line `recipes.ts` at IMP55; `recipes.ts` re-exports
 * everything so no importer had to change in the same commit that moved it.
 */

import type { AutomationRecipe } from './recipeTypes';
import { automationRecipeStats, automationRecipeStepLabel } from './recipeStats';

export function automationRecipeJson(recipe: AutomationRecipe): string {
  return JSON.stringify(recipe, null, 2);
}

export function automationRecipeMarkdown(recipe: AutomationRecipe): string {
  const stats = automationRecipeStats(recipe);
  const lines = [
    '# ' + recipe.name,
    '',
    recipe.description,
    '',
    '- Recipe id: ' + recipe.id,
    '- Loop: ' + recipe.loop,
    '- Steps: ' + stats.totalStepCount.toString() + ' total, ' + stats.editableStepCount.toString() + ' editable, ' + stats.exportStepCount.toString() + ' export',
    '- Tags: ' + recipe.tags.join(', '),
    '',
    '## Steps',
    '',
  ];

  recipe.steps.forEach((step, index) => {
    lines.push((index + 1).toString() + '. ' + automationRecipeStepLabel(step));
  });

  return lines.join('\n');
}
