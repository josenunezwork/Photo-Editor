import { getOpDefinition, hasOp } from '@/engine/ops/registry';
import { automationRecipeStepLabel } from '@/lib/automation/recipe/recipeStats';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';

/** One saved step in the words the editor uses for it; steps saved from History otherwise read as replay records. */
export function recordedStepLabel(step: AutomationRecipeStep): string {
  if (step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add') {
    return hasOp(step.op) ? getOpDefinition(step.op).label : step.op;
  }
  if (step.type === 'minted-layer-property') {
    const parts = [
      ...(step.visible === undefined ? [] : [step.visible ? 'Show layer' : 'Hide layer']),
      ...(step.opacityBps === undefined ? [] : [`Layer opacity ${(step.opacityBps / 100).toString()}%`]),
      ...(step.blendMode === undefined ? [] : [`Layer blend mode ${step.blendMode}`]),
    ];
    return parts.join(' · ') || 'Layer settings';
  }
  return automationRecipeStepLabel(step);
}
