/**
 * localStorage persistence for user-saved recipes.
 */

import { listJsonKeepingUnreadable } from '@/lib/library/unreadableStoredRows';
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
  return persistRecipeInventory(recipes);
}

export type StrictCustomAutomationRecipeInventory =
  | { readonly status: 'readable'; readonly raw: string | null; readonly recipes: readonly AutomationRecipe[] }
  | { readonly status: 'unreadable' };

/** Unlike the forgiving catalog loader, append admission must preserve every stored row. */
export function readStrictCustomAutomationRecipeInventory(): StrictCustomAutomationRecipeInventory {
  try {
    if (typeof localStorage === 'undefined') return { status: 'unreadable' };
    const raw = localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY);
    if (raw === null) return { status: 'readable', raw, recipes: [] };
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return { status: 'unreadable' };
    const recipes: AutomationRecipe[] = [];
    const ids = new Set<string>();
    for (const value of parsed) {
      const recipe = parseStoredAutomationRecipeJson(JSON.stringify(value)).recipe;
      if (!recipe || ids.has(recipe.id)) return { status: 'unreadable' };
      ids.add(recipe.id);
      recipes.push(recipe);
    }
    return { status: 'readable', raw, recipes };
  } catch {
    return { status: 'unreadable' };
  }
}

export type StrictCustomAutomationRecipeAppendResult = CustomAutomationRecipePersistenceResult
  | { readonly status: 'unreadable' | 'drifted' | 'conflict' | 'already-readable' | 'refused' };

/** Expected-prior admission is observational; localStorage has no cross-window transaction. */
export function appendCustomAutomationRecipeStrict(
  recipe: AutomationRecipe,
  expectedPrior: string | null,
  stillAdmitted?: () => boolean,
): StrictCustomAutomationRecipeAppendResult {
  const inventory = readStrictCustomAutomationRecipeInventory();
  if (inventory.status !== 'readable') return { status: 'unreadable' };
  if (inventory.raw !== expectedPrior) return { status: 'drifted' };
  try {
    const detached = cloneAutomationRecipe(recipe);
    if (!validateAutomationRecipe(detached).ok) return { status: 'conflict' };
    const existing = inventory.recipes.find((entry) => entry.id === detached.id);
    if (existing) return {
      status: JSON.stringify(cloneAutomationRecipe(existing)) === JSON.stringify(detached)
        ? 'already-readable' : 'conflict',
    };
    return persistRecipeInventory([...inventory.recipes, detached], { raw: expectedPrior, stillAdmitted });
  } catch {
    return { status: 'uncertain' };
  }
}

function readStoredRecipe(row: unknown): AutomationRecipe | null {
  const { recipe } = parseStoredAutomationRecipeJson(JSON.stringify(row));
  return recipe && cloneAutomationRecipe(recipe);
}

function persistRecipeInventory(recipes: readonly AutomationRecipe[]): CustomAutomationRecipePersistenceResult;
function persistRecipeInventory(recipes: readonly AutomationRecipe[], expectedPrior: { readonly raw: string | null; readonly stillAdmitted?: () => boolean }):
  CustomAutomationRecipePersistenceResult | { readonly status: 'drifted' | 'refused' };
function persistRecipeInventory(
  recipes: readonly AutomationRecipe[],
  expectedPrior?: { readonly raw: string | null; readonly stillAdmitted?: () => boolean },
): CustomAutomationRecipePersistenceResult | { readonly status: 'drifted' | 'refused' } {
  let detached: AutomationRecipe[];
  try {
    detached = recipes.map((recipe) => cloneAutomationRecipe(recipe));
    if (detached.some((recipe) => !validateAutomationRecipe(recipe).ok
      || JSON.stringify(readStoredRecipe(recipe)) !== JSON.stringify(recipe))) return { status: 'rolled-back' };
  } catch {
    return { status: 'rolled-back' };
  }

  let previous: string | null = null;
  let priorRead = false;
  try {
    if (typeof localStorage === 'undefined') return { status: 'uncertain' };
    previous = localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY);
    priorRead = true;
    if (expectedPrior && previous !== expectedPrior.raw) return { status: 'drifted' };
    try {
      if (expectedPrior?.stillAdmitted && !expectedPrior.stillAdmitted()) return { status: 'refused' };
    } catch { return { status: 'refused' }; }
    let encoded: string;
    // Recipes this build cannot read are written back as they were. A stored value that is not a list stays: nothing is written.
    try { encoded = listJsonKeepingUnreadable(detached, previous, readStoredRecipe); } catch { return { status: 'rolled-back' }; }
    if (previous === encoded) return { status: 'saved' };
    localStorage.setItem(CUSTOM_AUTOMATION_RECIPES_KEY, encoded);
    if (localStorage.getItem(CUSTOM_AUTOMATION_RECIPES_KEY) !== encoded) throw new Error('Custom recipe storage did not keep the write.');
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
