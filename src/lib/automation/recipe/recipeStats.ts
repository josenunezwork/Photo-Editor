/**
 * Derived counts and the human-readable label for one step.
 *
 * Split out of the 3,123-line `recipes.ts` at IMP55; `recipes.ts` re-exports
 * everything so no importer had to change in the same commit that moved it.
 */

import { AUTOMATION_PHOTO_ACTIONS, type AutomationRecipe, type AutomationRecipeStats, type AutomationRecipeStep } from './recipeTypes';
import { dimensionText } from '@/lib/shell/copyFormat';

export function automationRecipeStats(recipe: Pick<AutomationRecipe, 'parameters' | 'steps'>): AutomationRecipeStats {
  let exportStepCount = 0;
  let noteCount = 0;

  for (const step of recipe.steps) {
    if (step.type === 'export') {
      exportStepCount += 1;
    } else if (step.type === 'operator-note') {
      noteCount += 1;
    }
  }

  return {
    editableStepCount: recipe.steps.length - exportStepCount - noteCount,
    exportStepCount,
    noteCount,
    parameterCount: recipe.parameters?.length ?? 0,
    totalStepCount: recipe.steps.length,
  };
}

export function automationRecipeStepLabel(step: AutomationRecipeStep): string {
  if (step.type === 'apply-photo-action') {
    const action = AUTOMATION_PHOTO_ACTIONS.find((candidate) => candidate.id === step.action);

    return 'Apply photo action: ' + (action?.label ?? step.action);
  }

  if (step.type === 'apply-look-preset') {
    return 'Apply look preset: ' + step.presetId;
  }

  if (step.type === 'apply-layer-style-preset') {
    return 'Apply layer style preset: ' + step.presetId;
  }

  if (step.type === 'apply-text-style-preset') {
    return 'Apply text style preset: ' + step.presetId;
  }

  if (step.type === 'add-text-layer') {
    return 'Add text layer: ' + step.text.content;
  }

  if (step.type === 'set-foreground-color') {
    return 'Set foreground color: ' + step.color;
  }

  if (step.type === 'set-background-color') {
    return 'Set background color: ' + step.color;
  }

  if (step.type === 'resize-canvas') {
    return 'Resize canvas: ' + dimensionText(step.width, step.height, '');
  }

  if (step.type === 'fit-to-window') {
    return 'Fit document to window';
  }

  if (step.type === 'export') {
    return 'Export ' + step.export.fileSuffix + ' as ' + step.export.format.toUpperCase();
  }

  if (step.type === 'minted-effect-add') {
    return 'Replay reviewed agent-run effect: ' + step.op;
  }

  if (step.type === 'minted-adjustment-add') {
    return 'Replay reviewed agent-run adjustment: ' + step.op;
  }

  if (step.type === 'minted-layer-property') {
    const parts = [
      ...(step.visible !== undefined ? [step.visible ? 'visible' : 'hidden'] : []),
      ...(step.opacityBps !== undefined ? ['opacity ' + (step.opacityBps / 100).toString() + '%'] : []),
      ...(step.blendMode !== undefined ? ['blend ' + step.blendMode] : []),
    ];

    return 'Replay reviewed agent-run layer properties: ' + parts.join(', ');
  }

  return 'Note: ' + step.note;
}
