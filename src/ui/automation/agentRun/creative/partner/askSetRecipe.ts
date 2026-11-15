import { captureLookPreset } from '@/lib/effect/lookPresetCapture';
import { readStrictCustomAutomationRecipeInventory, appendCustomAutomationRecipeStrict } from '@/lib/automation/recipe/recipeStorage';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { compileAskSetDocument, type KeptAskLook } from './askSetLook';

/** Saves through the existing checked preset and recipe stores; recipe replay uses this device's preset registry. */
export function saveAskSetRecipe(look: KeptAskLook, name: string): AutomationRecipe | null {
  if (!name.trim()) return null;
  const inventory = readStrictCustomAutomationRecipeInventory();
  if (inventory.status !== 'readable') return null;
  const compiled = compileAskSetDocument(createBlankDocument(look.sourceLongEdge, look.sourceLongEdge), look, look.operations);
  const rows = captureLookPreset(compiled.layers.at(-1)!.effects);
  if (rows.some(row => !row.node)) return null;
  const saved = useEditorStore.getState().saveLookPreset({ id: `ask-set-${crypto.randomUUID()}`, label: name.trim(), nodes: rows.flatMap(row => row.node ? [row.node] : []) });
  if (saved.code !== 'stored') return null;
  const recipe: AutomationRecipe = {
    id: `ask-set-recipe-${crypto.randomUUID()}`, name: saved.preset.label, description: name.trim(), loop: 'product-cleanup',
    tags: ['on-device', 'ask'], steps: [{ type: 'apply-look-preset', presetId: saved.preset.id }],
  };
  const result = appendCustomAutomationRecipeStrict(recipe, inventory.raw);
  return result.status === 'saved' || result.status === 'already-readable' ? recipe : null;
}
