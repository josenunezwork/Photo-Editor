import { getLayerStylePreset } from '@/engine/layerStylePresets';
import { getPreset, loadCustomPresets } from '@/engine/ops/presets';
import { hasOp, opDisplayLabel } from '@/engine/ops/registry';
import { automationRecipeStepLabel } from '@/lib/automation/recipe/recipeStats';
import type { AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';

/** One saved step in the words the editor uses for it; steps saved from History otherwise read as replay records. */
export function recordedStepLabel(step: AutomationRecipeStep): string {
  if (step.type === 'minted-effect-add' || step.type === 'minted-adjustment-add') {
    return hasOp(step.op) ? opDisplayLabel(step.op) : step.op;
  }
  if (step.type === 'minted-layer-property') {
    const parts = [
      ...(step.visible === undefined ? [] : [step.visible ? 'Show layer' : 'Hide layer']),
      ...(step.opacityBps === undefined ? [] : [`Layer opacity ${(step.opacityBps / 100).toString()}%`]),
      ...(step.blendMode === undefined ? [] : [`Layer blend mode ${step.blendMode}`]),
    ];
    return parts.join(' · ') || 'Layer settings';
  }
  if (step.type === 'apply-look-preset') {
    const label = getPreset(step.presetId)?.label ?? loadCustomPresets().find((entry) => entry.id === step.presetId)?.label ?? step.presetId;
    return `Look: ${label}`;
  }
  if (step.type === 'apply-layer-style-preset') return `Layer style: ${getLayerStylePreset(step.presetId)?.label ?? step.presetId}`;
  if (step.type === 'add-text-layer') return `Text: ${step.text.content}`;
  return automationRecipeStepLabel(step);
}
