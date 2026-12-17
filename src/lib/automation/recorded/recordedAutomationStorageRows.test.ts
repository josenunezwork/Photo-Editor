// One unreadable stored row never hides the others or blocks saving (post-review LOW-1, lane u-steerrows).
import { describe, expect, it } from 'vitest';
import { canonicalStableJson } from '@/lib/automation/core/canonicalJson';
import { sampleRecordedAutomation } from './recordedAutomationFixtures';
import {
  readRecordedAutomationInventory,
  RECORDED_AUTOMATIONS_STORAGE_KEY,
  saveRecordedAutomation,
  type RecordedAutomationStorageLike,
} from './recordedAutomationStorage';
import type { RecordedAutomationV1, RecordedConstraintV1, RecordedStepV1 } from './recordedAutomationTypes';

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
