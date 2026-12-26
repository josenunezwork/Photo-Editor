import { useRef, useState } from 'react';

import { BUILT_IN_AUTOMATION_RECIPES } from '@/lib/automation/recipe/builtInRecipes';
import { appendCustomAutomationRecipeStrict, readStrictCustomAutomationRecipeInventory } from '@/lib/automation/recipe/recipeStorage';
import { cloneAutomationRecipe } from '@/lib/automation/recipe/recipeValidation';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { automationRecipeWithUniqueId } from '@/lib/automation/recipe/uniqueRecipeId';

export type HistoryRecorderSaveStatus = 'saved' | 'unreadable' | 'drifted' | 'conflict' | 'rolledBack' | 'uncertain' | 'readable' | 'absent' | 'refused';
interface Attempt {
  readonly recipe: AutomationRecipe;
  readonly encoded: string;
}
interface SaveOutcome {
  readonly status: HistoryRecorderSaveStatus;
  readonly name: string | null;
  readonly id: string | null;
  readonly stepCount: number;
}

/** One retained detached attempt supplies identity for every explicit reconciliation gesture. */
export function useHistoryRecorderSave(admit: () => AutomationRecipe | null) {
  const attemptRef = useRef<Attempt | null>(null);
  const busyRef = useRef(false);
  const statusRef = useRef<HistoryRecorderSaveStatus | null>(null);
  const [outcome, setOutcome] = useState<SaveOutcome | null>(null);
  const publish = (status: HistoryRecorderSaveStatus) => {
    statusRef.current = status;
    const recipe = attemptRef.current?.recipe;
    setOutcome({ status, name: recipe?.name ?? null, id: recipe?.id ?? null, stepCount: recipe?.steps.length ?? 0 });
  };
  const append = (retry: boolean) => {
    if (busyRef.current || Boolean(attemptRef.current) !== retry
      || statusRef.current === 'saved' || statusRef.current === 'readable' || statusRef.current === 'conflict') return;
    busyRef.current = true;
    try {
      const current = admit();
      if (!current) return;
      const inventory = readStrictCustomAutomationRecipeInventory();
      if (inventory.status !== 'readable') { publish('unreadable'); return; }
      if (!attemptRef.current) {
        const recipe = automationRecipeWithUniqueId(current, [...BUILT_IN_AUTOMATION_RECIPES, ...inventory.recipes]);
        attemptRef.current = { recipe, encoded: JSON.stringify(cloneAutomationRecipe(recipe)) };
      }
      const attempt = attemptRef.current;
      // Retry retains the complete admitted content; changing the mounted fields does not rename the attempt.
      const result = appendCustomAutomationRecipeStrict(attempt.recipe, inventory.raw, () => admit() !== null);
      publish(result.status === 'rolled-back' ? 'rolledBack' : result.status === 'already-readable' ? 'readable' : result.status);
    } catch {
      publish(attemptRef.current ? 'uncertain' : 'refused');
    } finally {
      busyRef.current = false;
    }
  };
  const check = () => {
    const attempt = attemptRef.current;
    if (!attempt || busyRef.current || statusRef.current === 'saved') return;
    busyRef.current = true;
    try {
      const inventory = readStrictCustomAutomationRecipeInventory();
      if (inventory.status !== 'readable') { publish('unreadable'); return; }
      const matches = inventory.recipes.filter((recipe) => recipe.id === attempt.recipe.id);
      publish(matches.length === 0 ? 'absent'
        : matches.length === 1 && JSON.stringify(cloneAutomationRecipe(matches[0]!)) === attempt.encoded ? 'readable' : 'conflict');
    } catch { publish('unreadable'); }
    finally { busyRef.current = false; }
  };
  return { outcome, attempted: attemptRef.current !== null, save: () => append(false), retry: () => append(true), check };
}
