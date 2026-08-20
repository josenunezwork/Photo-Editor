/**
 * localStorage persistence for user-saved recipes.
 *
 * Split out of the 3,123-line `recipes.ts` at IMP55; `recipes.ts` re-exports
 * everything so no importer had to change in the same commit that moved it.
 */

import type { AutomationRecipe } from './recipeTypes';
import { cloneAutomationRecipe, parseStoredAutomationRecipeJson, validateAutomationRecipe } from './recipeValidation';

const CUSTOM_AUTOMATION_RECIPES_KEY = 'gimpshop:customAutomationRecipes';
export const CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT = 'gimpshop:customAutomationRecipesChanged';

export function loadCustomAutomationRecipes(): AutomationRecipe[] {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY) : null;

    if (!raw) {
      return [];
    }

    const parsed: unknown = JSON.parse(raw);

    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed
      // The library is a trusted device-local store: minted recipes saved by
      // the ADR 0028 offer must load back (ADR 0030), so this skips the
      // ingestion-path minted-step refusal while keeping full validation.
      .map((value) => parseStoredAutomationRecipeJson(JSON.stringify(value)).recipe)
      .filter((recipe): recipe is AutomationRecipe => recipe !== null);
  } catch {
    return [];
  }
}

export function persistCustomAutomationRecipes(recipes: readonly AutomationRecipe[]): void {
  persistCustomAutomationRecipesChecked(recipes);
}

export type CustomAutomationRecipePersistenceResult =
  | { readonly status: 'saved' }
  | { readonly status: 'rolled-back' }
  | { readonly status: 'uncertain' };

/** Returns false for unavailable/quota/security storage; callers can fail closed. */
export function persistCustomAutomationRecipesChecked(recipes: readonly AutomationRecipe[]): boolean {
  return persistCustomAutomationRecipesResult(recipes).status === 'saved';
}

/**
 * Persists only fully valid detached recipes. A failure either proves that the
 * exact prior bytes are back (`rolled-back`) or reports `uncertain`; it never
 * deletes a key whose prior value was not successfully read.
 */
export function persistCustomAutomationRecipesResult(recipes: readonly AutomationRecipe[]): CustomAutomationRecipePersistenceResult {
  let encoded: string;
  try {
    const detached = recipes.map((recipe) => cloneAutomationRecipe(recipe));
    if (detached.some((recipe) => !validateAutomationRecipe(recipe).ok)) return { status: 'rolled-back' };
    encoded = JSON.stringify(detached);
  } catch {
    return { status: 'rolled-back' };
  }

  let previous: string | null = null;
  let priorRead = false;
  try {
    if (typeof localStorage === 'undefined') return { status: 'uncertain' };
    previous = localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY);
    priorRead = true;
    if (previous === encoded) return { status: 'saved' };
    localStorage.setItem(CUSTOM_AUTOMATION_RECIPES_KEY, encoded);
    const readBack = localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY);
    if (readBack === null) throw new Error('Custom recipe storage did not retain the write.');
    const parsed = JSON.parse(readBack);
    if (!Array.isArray(parsed)) throw new Error('Custom recipe storage returned a non-array.');
    const restored = parsed.map((value) => parseStoredAutomationRecipeJson(JSON.stringify(value)).recipe);
    if (restored.some((recipe) => recipe === null)
      || JSON.stringify(restored.map((recipe) => cloneAutomationRecipe(recipe!))) !== encoded) {
      throw new Error('Custom recipe storage changed recipe semantics.');
    }
  } catch {
    // Restore the exact previously observed bytes; only remove the key when
    // the key was absent before this failed attempt. Verify the restoration
    // before returning a failure to the caller.
    try {
      if (!priorRead || typeof localStorage === 'undefined') return { status: 'uncertain' };
      if (typeof localStorage !== 'undefined') {
        if (previous === null) localStorage.removeItem(CUSTOM_AUTOMATION_RECIPES_KEY);
        else localStorage.setItem(CUSTOM_AUTOMATION_RECIPES_KEY, previous);
        if (localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY) !== previous) return { status: 'uncertain' };
      }
    } catch { return { status: 'uncertain' }; }
    return { status: 'rolled-back' };
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(CUSTOM_AUTOMATION_RECIPES_CHANGED_EVENT));
  }
  return { status: 'saved' };
}
