import { captureLookPreset } from '@/lib/effect/lookPresetCapture';
import { readStrictCustomAutomationRecipeInventory, appendCustomAutomationRecipeStrict } from '@/lib/automation/recipe/recipeStorage';
import type { AutomationRecipe } from '@/lib/automation/recipe/recipeTypes';
import { createBlankDocument } from '@/model/Document';
import { useEditorStore } from '@/state/editorStore';
import { compileAskSetDocument, type KeptAskLook } from './askSetLook';

const pendingIds = new WeakMap<KeptAskLook, Map<string, { preset: string; recipe: string }>>();

/** Saves through the existing checked preset and recipe stores; recipe replay uses this device's preset registry. */
export function saveAskSetRecipe(look: KeptAskLook, name: string): AutomationRecipe | null {
  if (!name.trim()) return null;
  const inventory = readStrictCustomAutomationRecipeInventory();
  if (inventory.status !== 'readable') return null;
  let names = pendingIds.get(look);
  if (!names) { names = new Map(); pendingIds.set(look, names); }
  const key = name.trim();
  let ids = names.get(key);
  if (!ids) { ids = { preset: `ask-set-${crypto.randomUUID()}`, recipe: `ask-set-recipe-${crypto.randomUUID()}` }; names.set(key, ids); }
  const compiled = compileAskSetDocument(createBlankDocument(look.sourceLongEdge, look.sourceLongEdge), look, look.operations);
  const rows = captureLookPreset(compiled.layers.at(-1)!.effects);
  if (rows.some(row => !row.node)) return null;
  const existing = useEditorStore.getState().customPresets.find(preset => preset.id === ids.preset);
  const saved = useEditorStore.getState().saveLookPreset(existing ?? { id: ids.preset, label: key, nodes: rows.flatMap(row => row.node ? [row.node] : []) });
  if (saved.code !== 'stored') return null;
  const recipe: AutomationRecipe = {
    id: ids.recipe, name: saved.preset.label, description: name.trim(), loop: 'product-cleanup',
    tags: ['on-device', 'ask'], steps: [{ type: 'apply-look-preset', presetId: saved.preset.id }, { type: 'export', export: { format: 'png', fileSuffix: 'edited' } }],
  };
  const result = appendCustomAutomationRecipeStrict(recipe, inventory.raw);
  if (result.status === 'saved' || result.status === 'already-readable') return recipe;
  // An uncertain write may already reference the preset; only proven failures may compensate a new Look.
  if (!existing && result.status !== 'uncertain') useEditorStore.getState().deleteCustomPreset(saved.preset.id);
  return null;
}
