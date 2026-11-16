import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OpPreset } from '@/engine/ops/presets';
import { analysePhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { KeptAskLook } from './askSetLook';
import { saveAskSetRecipe } from './askSetRecipe';

const state = vi.hoisted(() => ({ customPresets: [] as OpPreset[], saveLookPreset: vi.fn(), deleteCustomPreset: vi.fn() }));
const storage = vi.hoisted(() => ({ readStrictCustomAutomationRecipeInventory: vi.fn(), appendCustomAutomationRecipeStrict: vi.fn() }));
vi.mock('@/state/editorStore', () => ({ useEditorStore: { getState: () => state } }));
vi.mock('@/lib/automation/recipe/recipeStorage', () => storage);
const look = (): KeptAskLook => ({ name: 'Warm', sourceDocumentId: 'source', sourceLongEdge: 4000, operations: [{ kind: 'temperature', temperaturePermille: 200, tintPermille: 0 }],
  target: analysePhotoStatistics(Uint8Array.from([128, 128, 128, 255]))! });

describe('set look recipe handoff', () => {
  beforeEach(() => {
    vi.clearAllMocks(); state.customPresets = [];
    storage.readStrictCustomAutomationRecipeInventory.mockReturnValue({ status: 'readable', raw: null, recipes: [] });
    storage.appendCustomAutomationRecipeStrict.mockReturnValue({ status: 'saved' });
    state.saveLookPreset.mockImplementation((preset: OpPreset) => { if (!state.customPresets.some(entry => entry.id === preset.id)) state.customPresets.push(preset); return { code: 'stored', preset }; });
    state.deleteCustomPreset.mockImplementation((id: string) => { state.customPresets = state.customPresets.filter(preset => preset.id !== id); return { code: 'deleted' }; });
  });
  it('saves the existing recipe format referencing a checked device-local preset', () => {
    const recipe = saveAskSetRecipe(look(), 'My catalogue');
    expect(recipe?.name).toBe('My catalogue');
    expect(recipe?.steps).toEqual([{ type: 'apply-look-preset', presetId: state.customPresets[0]!.id }, { type: 'export', export: { format: 'png', fileSuffix: 'edited' } }]);
    expect(state.customPresets[0]?.nodes[0]?.params).toMatchObject({ temperature: .2, tint: 0 });
  });
  it('compensates proven append failures, and uncertain retries reuse one preset identity', () => {
    const kept = look();
    storage.appendCustomAutomationRecipeStrict.mockReturnValue({ status: 'rolled-back' });
    expect(saveAskSetRecipe(kept, 'My catalogue')).toBeNull();
    expect(state.customPresets).toHaveLength(0);
    storage.appendCustomAutomationRecipeStrict.mockReturnValue({ status: 'uncertain' });
    expect(saveAskSetRecipe(kept, 'My catalogue')).toBeNull();
    expect(saveAskSetRecipe(kept, 'My catalogue')).toBeNull();
    expect(state.customPresets).toHaveLength(1);
    const ids = storage.appendCustomAutomationRecipeStrict.mock.calls.map(call => call[0].id);
    expect(new Set(ids).size).toBe(1);
  });
  it('writes nothing when the recipe inventory cannot be read', () => {
    storage.readStrictCustomAutomationRecipeInventory.mockReturnValue({ status: 'unreadable' });
    expect(saveAskSetRecipe(look(), 'My catalogue')).toBeNull();
    expect(state.saveLookPreset).not.toHaveBeenCalled();
  });
});
