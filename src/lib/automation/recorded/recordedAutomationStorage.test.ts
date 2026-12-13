import { describe, expect, it, vi } from 'vitest';
import { readStrictCustomAutomationRecipeInventory } from '@/lib/automation/recipe/recipeStorage';
import { sampleRecordedAutomation } from './recordedAutomationFixtures';
import {
  readRecordedAutomationInventory,
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  saveRecordedAutomation,
  type RecordedAutomationStorageLike,
} from './recordedAutomationStorage';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';

class MemoryStorage implements RecordedAutomationStorageLike {
  readonly values = new Map<string, string>();
  setItemCalls = 0;
  failSetItem: 'none' | 'throw' | 'corrupt' = 'none';

  getItem(key: string): string | null {
    return this.values.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.setItemCalls += 1;
    // Only the new inventory write fails; the restore of earlier bytes succeeds.
    if (this.failSetItem === 'throw' && this.setItemCalls === 1) throw new DOMException('Quota exceeded', 'QuotaExceededError');
    if (this.failSetItem === 'corrupt' && this.setItemCalls === 1) {
      this.values.set(key, value.slice(0, Math.floor(value.length / 2)));
      return;
    }
    this.values.set(key, value);
  }

  removeItem(key: string): void {
    this.values.delete(key);
  }
}

function withId(id: string): RecordedAutomationV1 {
  return { ...sampleRecordedAutomation(), id };
}

describe('recorded automation storage', () => {
  it('saves, reads back and replaces by id', () => {
    const storage = new MemoryStorage();
    expect(saveRecordedAutomation(withId('a'), storage)).toEqual({ status: 'saved' });
    expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'saved' });
    expect(saveRecordedAutomation({ ...withId('a'), name: 'Renamed' }, storage)).toEqual({ status: 'saved' });
    const inventory = readRecordedAutomationInventory(storage);
    expect(inventory.status).toBe('readable');
    if (inventory.status !== 'readable') return;
    expect(inventory.automations.map((entry) => [entry.id, entry.name])).toEqual([['a', 'Renamed'], ['b', 'Bright product with sale text']]);
  });

  it('refuses a throwing setItem (quota) without losing the earlier inventory', () => {
    const storage = new MemoryStorage();
    expect(saveRecordedAutomation(withId('a'), storage).status).toBe('saved');
    const before = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
    storage.setItemCalls = 0;
    storage.failSetItem = 'throw';
    expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'rolled-back' });
    expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(before);
    const inventory = readRecordedAutomationInventory(storage);
    expect(inventory.status === 'readable' && inventory.automations.map((entry) => entry.id)).toEqual(['a']);
  });

  it('restores the earlier bytes when the write is not kept intact', () => {
    const storage = new MemoryStorage();
    expect(saveRecordedAutomation(withId('a'), storage).status).toBe('saved');
    const before = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
    storage.setItemCalls = 0;
    storage.failSetItem = 'corrupt';
    expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'rolled-back' });
    expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(before);
  });

  it('removes the key again when a first save fails, leaving nothing half-written', () => {
    const storage = new MemoryStorage();
    storage.failSetItem = 'corrupt';
    expect(saveRecordedAutomation(withId('a'), storage)).toEqual({ status: 'rolled-back' });
    expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBeNull();
  });

  it('refuses the 51st automation instead of trimming the list', () => {
    const storage = new MemoryStorage();
    for (let index = 0; index < 50; index += 1) expect(saveRecordedAutomation(withId('a' + index.toString()), storage).status).toBe('saved');
    const before = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
    expect(saveRecordedAutomation(withId('extra'), storage)).toEqual({ status: 'full' });
    expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(before);
    // Replacing one of the 50 is still allowed.
    expect(saveRecordedAutomation({ ...withId('a7'), name: 'Seven' }, storage).status).toBe('saved');
  });

  it('keeps rows it cannot read and never overwrites a list it cannot read', () => {
    const storage = new MemoryStorage();
    const good = JSON.parse(JSON.stringify(withId('a'))) as unknown;
    const futureRow = { schema: 'recorded-automation-v2', id: 'future' };
    storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([good, futureRow]));
    const inventory = readRecordedAutomationInventory(storage);
    expect(inventory.status === 'readable' && [inventory.automations.map((entry) => entry.id), inventory.unreadableRows])
      .toEqual([['a'], [{ index: 1, id: 'future' }]]);
    expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'saved' });
    expect(JSON.parse(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)!)).toEqual([good, futureRow, JSON.parse(JSON.stringify(withId('b')))]);
    const notAList = JSON.stringify({ rows: [good] });
    storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, notAList);
    expect(readRecordedAutomationInventory(storage)).toEqual({ status: 'unreadable' });
    expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'unreadable' });
    expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(notAList);
  });

  it('refuses an invalid automation without touching storage', () => {
    const storage = new MemoryStorage();
    const result = saveRecordedAutomation({ ...withId('a'), name: '' }, storage);
    expect(result.status).toBe('invalid');
    expect(storage.setItemCalls).toBe(0);
  });

  it('leaves the existing custom recipe store byte-identical and readable', () => {
    const storage = new MemoryStorage();
    // A recipe row exactly as main writes it today under its own key.
    const recipeRow = JSON.stringify([{ id: 'r1', name: 'Recipe', description: 'Saved recipe.', loop: 'product-cleanup', tags: [], steps: [{ type: 'fit-to-window' }] }]);
    storage.values.set('gimpshop:customAutomationRecipes', recipeRow);
    expect(saveRecordedAutomation(withId('a'), storage).status).toBe('saved');
    expect(storage.getItem('gimpshop:customAutomationRecipes')).toBe(recipeRow);
    vi.stubGlobal('localStorage', storage);
    try {
      const recipes = readStrictCustomAutomationRecipeInventory();
      expect(recipes.status === 'readable' && recipes.recipes.map((recipe) => recipe.id)).toEqual(['r1']);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
