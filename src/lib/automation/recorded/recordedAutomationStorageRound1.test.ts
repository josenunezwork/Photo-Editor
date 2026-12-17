import { describe, expect, it } from 'vitest';
import { sampleRecordedAutomation, sampleRecordedAutomationJson } from './recordedAutomationFixtures';
import {
  readRecordedAutomationInventory,
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  saveRecordedAutomation,
  type RecordedAutomationStorageLike,
} from './recordedAutomationStorage';
import type { RecordedAutomationV1 } from './recordedAutomationTypes';
import { importRecordedAutomationFileV1 } from './recordedAutomationValidation';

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
