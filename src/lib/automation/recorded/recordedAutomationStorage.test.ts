import { describe, expect, it, vi } from 'vitest';
import { readStrictCustomAutomationRecipeInventory } from '@/lib/automation/recipe/recipeStorage';
import { sampleRecordedAutomation, sampleRecordedAutomationJson } from './recordedAutomationFixtures';
import {
  readRecordedAutomationInventory,
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  saveRecordedAutomation,
  type RecordedAutomationStorageLike,
} from './recordedAutomationStorage';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { importRecordedAutomationFileV1 } from './recordedAutomationValidation';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import type { RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';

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

describe('recordedAutomationStorageRound1', () => {
  class Mem implements RecordedAutomationStorageLike {
    readonly values = new Map<string, string>();
    onGet: (() => void) | null = null;
    onSet: (() => void) | null = null;
    getItem(key: string): string | null {
      const value = this.values.get(key) ?? null;
      const cb = this.onGet;
      this.onGet = null;
      cb?.();
      return value;
    }
    setItem(key: string, value: string): void {
      const cb = this.onSet;
      this.onSet = null;
      if (cb) {
        cb();
        throw new DOMException('Quota exceeded', 'QuotaExceededError');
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

  function ids(storage: Mem): string[] | null {
    const inventory = readRecordedAutomationInventory(storage);
    return inventory.status === 'readable' ? inventory.automations.map((entry) => entry.id) : null;
  }

  function otherTabAdds(storage: Mem, id: string): void {
    const raw = storage.values.get(RECORDED_AUTOMATIONS_STORAGE_KEY) ?? '[]';
    storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([...(JSON.parse(raw) as unknown[]), JSON.parse(JSON.stringify(withId(id)))]));
  }

  describe('rec-model review round 1', () => {
    it('F1: saving an opened file never replaces a local automation with the same id', () => {
      const storage = new Mem();
      expect(saveRecordedAutomation({ ...withId('automation-1'), name: 'Mine' }, storage).status).toBe('saved');
      const theirs = sampleRecordedAutomationJson();
      theirs.id = 'automation-1';
      theirs.name = 'Someone else';
      (theirs.steps as unknown[]).splice(2, 1);
      delete theirs.compiled;
      const opened = importRecordedAutomationFileV1(JSON.stringify(theirs));
      expect(opened.status).toBe('imported');
      if (opened.status !== 'imported') return;
      expect(saveRecordedAutomation(opened.automation, storage).status).toBe('saved');
      const inventory = readRecordedAutomationInventory(storage);
      expect(inventory.status === 'readable' && inventory.automations.map((entry) => entry.name)).toEqual(['Mine', 'Someone else']);
    });

    it('F2: a save is refused when another tab saved after the inventory was read', () => {
      const storage = new Mem();
      expect(saveRecordedAutomation(withId('a'), storage).status).toBe('saved');
      storage.onGet = () => otherTabAdds(storage, 'b');
      expect(saveRecordedAutomation(withId('c'), storage).status).not.toBe('saved');
      expect(ids(storage)).toEqual(['a', 'b']);
    });

    it('F2: a failed write does not restore stale bytes over another tab', () => {
      const storage = new Mem();
      expect(saveRecordedAutomation(withId('a'), storage).status).toBe('saved');
      storage.onSet = () => otherTabAdds(storage, 'b');
      expect(saveRecordedAutomation(withId('c'), storage).status).not.toBe('saved');
      expect(ids(storage)).toEqual(['a', 'b']);
    });
  });
});

// One unreadable stored row never hides the others or blocks saving (post-review LOW-1, lane u-steerrows).
describe('recordedAutomationStorageRows', () => {
  const BUDGET = { maxDepth: 64, maxNodes: 10_000_000, maxStringCodeUnits: 100_000_000, maxUtf8Bytes: 100_000_000 };

  class Mem implements RecordedAutomationStorageLike {
    readonly values = new Map<string, string>();
    setCalls = 0;
    failFirstSet = false;
    getItem(key: string): string | null {
      return this.values.get(key) ?? null;
    }
    setItem(key: string, value: string): void {
      this.setCalls += 1;
      if (this.failFirstSet && this.setCalls === 1) throw new DOMException('Quota exceeded', 'QuotaExceededError');
      this.values.set(key, value);
    }
    removeItem(key: string): void {
      this.values.delete(key);
    }
  }

  // The P4 repro shapes: a frame then a canvas box step, pinned onto a part (valid before rec-steerapply2).
  const brighten = {
    id: 's1', say: 'Brighten the product', from: { historyIndex: 1, producer: 'operator-add-adjustment' }, kind: 'role-layer',
    literal: { id: 's1', kind: 'adjust', intent: 'Brighten', where: { role: 'subject' }, node: { type: 'brightness-contrast', params: { brightness: 0.4 } } },
    binding: { kind: 'role', where: { role: 'subject' } }, status: 'decided',
  } as unknown as RecordedStepV1;
  const boxStep = (id: string, say = 'Box ' + id) => ({
    ...brighten, id, say, literal: { ...(brighten as unknown as { literal: object }).literal, id },
    binding: { kind: 'relative-box', of: 'canvas', x0: 0.2, y0: 0.1, x1: 0.6, y1: 0.9 },
  }) as unknown as RecordedStepV1;
  const frame = { kind: 'frame' as const, width: 128, height: 128, square: true, margin: 0.1, marginPixels: null, subject: { role: 'subject' as const }, padding: 'auto' as const };
  const frameStep = { id: 'f', say: 'Frame', from: { historyIndex: 0, producer: 'operator-resize-canvas' }, kind: 'reframe', literal: frame, binding: { kind: 'frame', frame }, status: 'decided' } as unknown as RecordedStepV1;
  const automationOf = (steps: readonly RecordedStepV1[], constraints: readonly RecordedConstraintV1[], name: string, id: string): RecordedAutomationV1 =>
    ({ schema: 'recorded-automation-v1', id, name, createdAt: '2026-12-12T00:00:00.000Z', steer: null, constraints, steps });
  const pinToPart = { kind: 'pin', stepId: 'b1', binding: { kind: 'relative-box', of: { role: 'subject' }, x0: 0, y0: 0, x1: 1, y1: 1 } } as RecordedConstraintV1;
  // Strings full of JSON punctuation, so a naive splitter would cut the row apart.
  const oldRow = (id = 'a2') => automationOf([frameStep, boxStep('b1', 'Tricky "],[{}\\ say, é')], [pinToPart], 'Old ], [ "row" {', id);
  const fine = (id = 'a1') => automationOf([brighten], [], 'Fine', id);
  const withId = (id: string): RecordedAutomationV1 => ({ ...sampleRecordedAutomation(), id });

  function ids(storage: Mem): readonly string[] | null {
    const inventory = readRecordedAutomationInventory(storage);
    return inventory.status === 'readable' ? inventory.automations.map((entry) => entry.id) : null;
  }

  describe('recorded automation storage: unreadable rows', () => {
    it('P4: a post-frame part-box pin row no longer hides the readable rows', () => {
      const storage = new Mem();
      storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify([fine(), oldRow()]));
      const inventory = readRecordedAutomationInventory(storage);
      expect(inventory.status).toBe('readable');
      if (inventory.status !== 'readable') return;
      expect(inventory.automations.map((entry) => entry.id)).toEqual(['a1']);
      expect(inventory.unreadableRows).toEqual([{ index: 1, id: 'a2' }]);
    });

    it('keeps an unreadable row byte-for-byte, in place, through new saves and replacements', () => {
      const storage = new Mem();
      // Hand-written spacing: the kept row's exact bytes, not a re-encoding, must survive.
      const keptText = JSON.stringify(oldRow(), null, 1);
      const raw = '[ ' + canonicalStableJson([fine()], BUDGET).slice(1, -1) + ' ,\n  ' + keptText + '\n]';
      storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, raw);

      expect(saveRecordedAutomation(withId('new'), storage)).toEqual({ status: 'saved' });
      let stored = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)!;
      expect(stored.split(keptText).length).toBe(2);
      expect((JSON.parse(stored) as { id: string }[]).map((row) => row.id)).toEqual(['a1', 'a2', 'new']);
      expect(ids(storage)).toEqual(['a1', 'new']);

      // Replacing a readable row in place keeps the kept row where it was.
      expect(saveRecordedAutomation({ ...fine(), name: 'Renamed' }, storage)).toEqual({ status: 'saved' });
      stored = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)!;
      expect(stored.split(keptText).length).toBe(2);
      expect((JSON.parse(stored) as { id: string; name: string }[]).map((row) => [row.id, row.name]))
        .toEqual([['a1', 'Renamed'], ['a2', oldRow().name], ['new', 'Bright product with sale text']]);
      expect(stored).toBe('[' + canonicalStableJson([{ ...fine(), name: 'Renamed' }], BUDGET).slice(1, -1) + ',' + keptText + ',' + canonicalStableJson([withId('new')], BUDGET).slice(1, -1) + ']');
    });

    it('an inventory written as main writes it today reads unchanged and saves to the same bytes', () => {
      const storage = new Mem();
      const rows = [withId('a'), withId('b')];
      const mainBytes = canonicalStableJson(rows, BUDGET);
      storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, mainBytes);
      const inventory = readRecordedAutomationInventory(storage);
      expect(inventory).toMatchObject({ status: 'readable', raw: mainBytes, unreadableRows: [] });
      expect(ids(storage)).toEqual(['a', 'b']);
      expect(saveRecordedAutomation(withId('c'), storage)).toEqual({ status: 'saved' });
      expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(canonicalStableJson([...rows, withId('c')], BUDGET));
    });

    it('counts kept rows toward the 50 limit', () => {
      const storage = new Mem();
      const rows: unknown[] = Array.from({ length: 49 }, (_, index) => withId('a' + index.toString()));
      rows.push(oldRow());
      storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, JSON.stringify(rows));
      const before = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY);
      expect(saveRecordedAutomation(withId('extra'), storage)).toEqual({ status: 'full' });
      expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(before);
    });

    it('a failed write puts back the earlier bytes, kept row included', () => {
      const storage = new Mem();
      const raw = JSON.stringify([fine(), oldRow()]);
      storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, raw);
      storage.failFirstSet = true;
      expect(saveRecordedAutomation(withId('new'), storage)).toEqual({ status: 'rolled-back' });
      expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(raw);
    });

    it('keeps a future-schema row and a repeated id as unreadable rows, never dropping them', () => {
      const storage = new Mem();
      const future = { schema: 'recorded-automation-v2', id: 'future', extra: [1, { a: '"]' }] };
      const raw = '[' + canonicalStableJson([fine()], BUDGET).slice(1, -1) + ',' + JSON.stringify(future) + ',' + JSON.stringify(fine()) + ',7]';
      storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, raw);
      const inventory = readRecordedAutomationInventory(storage);
      expect(inventory.status === 'readable' && inventory.unreadableRows).toEqual([{ index: 1, id: 'future' }, { index: 2, id: 'a1' }, { index: 3, id: null }]);
      expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'saved' });
      const stored = storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)!;
      expect(stored.startsWith(raw.slice(0, -1) + ',')).toBe(true);
      expect(ids(storage)).toEqual(['a1', 'b']);
    });

    it('still refuses a list it cannot read as a list', () => {
      const storage = new Mem();
      for (const raw of ['{', '{"a":1}', JSON.stringify(Array.from({ length: 51 }, (_, index) => withId('x' + index.toString())))]) {
        storage.values.set(RECORDED_AUTOMATIONS_STORAGE_KEY, raw);
        expect(readRecordedAutomationInventory(storage)).toEqual({ status: 'unreadable' });
        expect(saveRecordedAutomation(withId('b'), storage)).toEqual({ status: 'unreadable' });
        expect(storage.getItem(RECORDED_AUTOMATIONS_STORAGE_KEY)).toBe(raw);
      }
    });
  });
});
