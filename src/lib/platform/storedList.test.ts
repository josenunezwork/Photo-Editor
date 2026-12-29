// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CUSTOM_LAYER_STYLE_PRESET_LIST } from '@/engine/layerStylePresets';
import { CUSTOM_PRESET_LIST } from '@/engine/ops/presets';
import { createRunScheduler, readRunSchedule, RUN_SCHEDULE_STORAGE_KEY, unreadableScheduledRuns } from '@/lib/automation/project/schedule/runSchedule';
import { CUSTOM_TEXT_STYLE_PRESET_LIST } from '@/lib/text/textStylePresets';
import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY, readBatchExportPresets, unreadableBatchExportPresets, writeBatchExportPresets,
} from '@/lib/library/batchExportPresets';
import { changeStoredList, followStoredList, listJsonKeepingUnreadable, readStoredList, unreadableRowTexts, type StoredList } from './storedList';

let stored: Map<string, string>;
const storage = {
  getItem: (key: string) => stored.get(key) ?? null,
  setItem: (key: string, value: string) => { stored.set(key, value); },
};
beforeEach(() => { stored = new Map(); vi.stubGlobal('localStorage', storage); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('rows a list could not read', () => {
  const readable = (row: unknown) => typeof row === 'number' && Number.isFinite(row);

  it('are written back as the same text, after the rows that could be read', () => {
    const raw = '[1, {"a":"],[","n":1e999} ,2,"x"]';
    expect(unreadableRowTexts(raw, readable)).toEqual(['{"a":"],[","n":1e999}', '"x"']);
    const parse = (row: unknown) => (readable(row) ? row : null);
    expect(listJsonKeepingUnreadable([3], raw, parse)).toBe('[3,{"a":"],[","n":1e999},"x"]');
    expect(listJsonKeepingUnreadable([], null, parse)).toBe('[]');
    expect(() => listJsonKeepingUnreadable([3], '{broken', parse)).toThrow();
  });
});

type Row = { readonly id: string };
const text = { align: 'left', bold: false, color: '#000000', fontFamily: 'Arial', fontSize: 12, italic: false, letterSpacing: 0, lineHeight: 1 };
const LISTS: readonly (readonly [string, StoredList<Row>, object, string])[] = [
  ['looks', CUSTOM_PRESET_LIST, { label: 'A', nodes: [{ type: 'vibrance', params: { vibrance: 0.4 }, opacity: 0.8 }] }, '{"id":"bad","label":"B","nodes":null}'],
  ['layer styles', CUSTOM_LAYER_STYLE_PRESET_LIST, { label: 'A', styles: [{ type: 'stroke', params: { size: 2 } }] }, '{"id":"bad","label":"B","styles":[null]}'],
  ['text styles', CUSTOM_TEXT_STYLE_PRESET_LIST, { label: 'A', patch: text }, '{"id":"bad","label":"B","patch":{"fontSize":1e999}}'],
];

describe.each(LISTS)('the stored list of %s', (_name, list, body, bad) => {
  const row = (id: string, label = id) => ({ ...body, id, label });
  const labels = () => readStoredList(list).map(entry => (entry as { label?: string }).label);

  it('takes one change at a time and keeps every other row, readable or not', () => {
    stored.set(list.key, `[${bad},${JSON.stringify(row('a'))}]`);
    expect(changeStoredList(list, { put: row('b') })).toEqual({ code: 'stored', rows: [row('a'), row('b')] });
    expect(readStoredList(list)).toEqual([row('a'), row('b')]);
    changeStoredList(list, { put: row('a', 'renamed') });
    expect(labels()).toEqual(['renamed', 'b']);
    changeStoredList(list, { remove: 'a' });
    expect(labels()).toEqual(['b']);
    expect(stored.get(list.key)).toContain(bad);
  });

  it('refuses when storage is missing or full, or holds something other than a list, and leaves it as it was', () => {
    const newer = '{"version":2,"items":[{"id":"a"}]}';
    stored.set(list.key, newer);
    expect(changeStoredList(list, { put: row('b') })).toEqual({ code: 'refused', reason: 'storage-write-failed' });
    vi.stubGlobal('localStorage', { ...storage, setItem: () => { throw new Error('quota'); } });
    expect(changeStoredList(list, { remove: 'a' })).toEqual({ code: 'refused', reason: 'storage-write-failed' });
    expect(stored.get(list.key)).toBe(newer);
    vi.stubGlobal('localStorage', undefined);
    expect(changeStoredList(list, { put: row('b') })).toEqual({ code: 'refused', reason: 'storage-unavailable' });
  });
});

it('keeps the steps a newer version of the editor saved in a look when another look is saved', () => {
  const newer = '{"id":"b","label":"B","nodes":[{"id":"n","type":"a-newer-step","params":{}}]}';
  stored.set(CUSTOM_PRESET_LIST.key, `[${newer}]`);
  changeStoredList(CUSTOM_PRESET_LIST, { put: { id: 'c', label: 'C', nodes: [] } });
  expect(stored.get(CUSTOM_PRESET_LIST.key)).toContain(newer);
});

it('shows the list another window changed, and no other list', () => {
  const shown: string[][] = [];
  followStoredList(CUSTOM_PRESET_LIST, rows => { shown.push(rows.map(row => row.id)); });
  stored.set(CUSTOM_PRESET_LIST.key, '[{"id":"a","label":"A","nodes":[]}]');
  window.dispatchEvent(new StorageEvent('storage', { key: 'another-list' }));
  window.dispatchEvent(new StorageEvent('storage', { key: CUSTOM_PRESET_LIST.key }));
  stored.clear();
  window.dispatchEvent(new StorageEvent('storage', { key: null }));
  expect(shown).toEqual([['a'], []]);
});

it('keeps a damaged batch export preset through a save, and refuses to save over a value that is not a list', () => {
  const bad = '{"id":7,"name":"B","settings":{}}';
  stored.set(BATCH_EXPORT_PRESETS_STORAGE_KEY, `[${bad},{"id":"a","name":"A","settings":{}}]`);
  expect(readBatchExportPresets().map(preset => preset.id)).toEqual(['a']);
  expect(writeBatchExportPresets(readBatchExportPresets())).toBe(true);
  expect(stored.get(BATCH_EXPORT_PRESETS_STORAGE_KEY)).toContain(bad);
  const newer = '{"version":2,"items":[{"id":"a"}]}';
  stored.set(BATCH_EXPORT_PRESETS_STORAGE_KEY, newer);
  expect(writeBatchExportPresets([])).toBe(false);
  expect(stored.get(BATCH_EXPORT_PRESETS_STORAGE_KEY)).toBe(newer);
});

it('counts batch export presets that could not be read', () => {
  stored.set(BATCH_EXPORT_PRESETS_STORAGE_KEY, '[{"id":"a","name":"A","settings":{}},{"id":7}]');
  expect(unreadableBatchExportPresets()).toBe(1);
});

describe('scheduled runs', () => {
  const run = (id: string, at: number) => ({ id, projectId: 'p', methodId: 'm', at, runIfMissed: true, state: 'waiting' as const });

  it('never starts a damaged run, keeps it through every save, and starts the others', async () => {
    const bad = '{"id":"bad","projectId":"p","methodId":"m","at":1e300,"runIfMissed":true,"state":"waiting"}';
    stored.set(RUN_SCHEDULE_STORAGE_KEY, `[${bad},${JSON.stringify(run('due', 1000))},${JSON.stringify(run('ahead', Date.UTC(2099, 0, 1)))}]`);
    const started: string[] = [];
    const scheduler = createRunScheduler({ storage, now: () => 2000, setTimer: () => 0, clearTimer: () => undefined, hold: () => Promise.resolve(null),
      start: entry => { started.push(entry.id); return Promise.resolve('started'); } });
    await scheduler.wake();
    scheduler.stop();
    expect(started).toEqual(['due']);
    expect(readRunSchedule(storage).map(entry => [entry.id, entry.state])).toEqual([['due', 'started'], ['ahead', 'waiting']]);
    expect(stored.get(RUN_SCHEDULE_STORAGE_KEY)).toContain(bad);
  });

  it('names a damaged run to its own project, or to every project when it no longer says whose it is', () => {
    const raw = '[{"projectId":"p"},{"projectId":"other"},null]';
    expect(unreadableScheduledRuns(raw, 'p')).toBe(2);
    expect(unreadableScheduledRuns(raw, 'third')).toBe(1);
  });
});
