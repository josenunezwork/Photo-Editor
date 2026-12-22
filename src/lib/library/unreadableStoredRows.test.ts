import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadCustomLayerStylePresets, persistCustomLayerStylePresets } from '@/engine/layerStylePresets';
import { loadCustomPresets, persistCustomPresets } from '@/engine/ops/presets';
import { createRunScheduler, readRunSchedule, RUN_SCHEDULE_STORAGE_KEY, unreadableScheduledRuns } from '@/lib/automation/project/schedule/runSchedule';
import { loadCustomTextStylePresets, persistCustomTextStylePresets } from '@/lib/text/textStylePresets';
import {
  BATCH_EXPORT_PRESETS_STORAGE_KEY, readBatchExportPresets, unreadableBatchExportPresets, writeBatchExportPresets,
} from './batchExportPresets';
import { listJsonKeepingUnreadable, unreadableRowTexts } from './unreadableStoredRows';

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

/** One damaged row among good ones: the good ones load, and a save keeps the damaged text. */
const text = { align: 'left', bold: false, color: '#000000', fontFamily: 'Arial', fontSize: 12, italic: false, letterSpacing: 0, lineHeight: 1 };
it.each([
  ['effect presets', 'gimpshop:customPresets', { id: 'a', label: 'A', nodes: [] }, '{"id":"b","label":"B","nodes":null}',
    loadCustomPresets, () => persistCustomPresets(loadCustomPresets())],
  ['text style presets', null, { id: 'a', label: 'A', patch: text }, '{"id":"b","label":"B","patch":{"fontSize":1e999}}',
    loadCustomTextStylePresets, () => persistCustomTextStylePresets(loadCustomTextStylePresets())],
  ['layer style presets', 'gimpshop:customLayerStylePresets', { id: 'a', label: 'A', styles: [{ type: 'stroke', params: { size: 2 } }] },
    '{"id":"b","label":"B","styles":[null]}', loadCustomLayerStylePresets, () => persistCustomLayerStylePresets(loadCustomLayerStylePresets())],
  ['batch export presets', BATCH_EXPORT_PRESETS_STORAGE_KEY, { id: 'a', name: 'A', settings: {} }, '{"id":7,"name":"B","settings":{}}',
    readBatchExportPresets, () => writeBatchExportPresets(readBatchExportPresets())],
] as const)('%s keep a damaged row and load the rest', (_name, knownKey, good, bad, load, save) => {
  let key: string | null = knownKey;
  if (key === null) { persistCustomTextStylePresets([]); key = [...stored.keys()][0]!; }
  stored.set(key, `[${bad},${JSON.stringify(good)}]`);
  expect((load() as readonly { id: string }[]).map(row => row.id)).toEqual(['a']);
  save();
  expect(stored.get(key)).toContain(bad);
  expect((load() as readonly { id: string }[]).map(row => row.id)).toEqual(['a']);
});

it('keeps the steps a newer version of the editor saved in a preset when another preset is saved', () => {
  const newer = '{"id":"b","label":"B","nodes":[{"id":"n","type":"a-newer-step","params":{}}]}';
  stored.set('gimpshop:customPresets', `[${newer}]`);
  persistCustomPresets([...loadCustomPresets(), { id: 'c', label: 'C', nodes: [] }]);
  expect(stored.get('gimpshop:customPresets')).toContain(newer);
});

it('refuses to save over a value that is not a list', () => {
  const newer = '{"version":2,"items":[{"id":"a"}]}';
  for (const key of ['gimpshop:customPresets', BATCH_EXPORT_PRESETS_STORAGE_KEY]) stored.set(key, newer);
  expect(persistCustomPresets([])).toMatchObject({ code: 'refused' });
  expect(writeBatchExportPresets([])).toBe(false);
  expect(stored.get('gimpshop:customPresets')).toBe(newer);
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
