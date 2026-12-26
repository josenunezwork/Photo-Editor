import type { AutomationRecipe } from './recipeTypes';
import { cloneAutomationRecipe } from './recipeValidation';

function recipeIdBase(id: string): string {
  const base = id.trim().toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');

  return base || 'custom-recipe';
}

function uniqueRecipeId(id: string, recipes: readonly Pick<AutomationRecipe, 'id'>[]): string {
  const ids = new Set(recipes.map((recipe) => recipe.id));
  const base = recipeIdBase(id);

  if (!ids.has(base)) {
    return base;
  }

  let index = 2;
  let candidate = base + '-' + index.toString();

  while (ids.has(candidate)) {
    index += 1;
    candidate = base + '-' + index.toString();
  }

  return candidate;
}

/** A copy of the recipe under an id that none of the others has. */
export function automationRecipeWithUniqueId(
  recipe: AutomationRecipe,
  existingRecipes: readonly Pick<AutomationRecipe, 'id'>[],
): AutomationRecipe {
  const cloned = cloneAutomationRecipe(recipe);

  return {
    ...cloned,
    id: uniqueRecipeId(cloned.id, existingRecipes),
  };
}
