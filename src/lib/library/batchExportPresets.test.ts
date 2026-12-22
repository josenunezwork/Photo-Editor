import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  BATCH_EXPORT_PRESETS_PROBE_KEY,
  BATCH_EXPORT_PRESETS_STORAGE_KEY,
  BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY,
  MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS,
  MAX_BATCH_EXPORT_PRESETS,
  addBatchExportPreset,
  applyPresetToDraft,
  batchExportPresetsCanSave,
  checkPresetName,
  presetDiffersFromDraft,
  readBatchExportPresets,
  readRememberedSeveralPresetIds,
  removeBatchExportPreset,
  resolveRememberedSeveralPresets,
  updateBatchExportPreset,
  writeBatchExportPresets,
  writeRememberedSeveralPresetIds,
  type BatchExportPreset,
} from './batchExportPresets';
import { BATCH_EXPORT_SETTINGS_STORAGE_KEY, DEFAULT_BATCH_EXPORT_SETTINGS, type BatchExportSettings } from './batchExportSettings';

function memory(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => { map.set(k, v); },
  };
}

const FULL: BatchExportSettings = {
  format: 'webp', longEdgePreset: 'custom', customLongEdgePx: 1500, quality: 77, namingPattern: 'prefix-seq',
  customPrefix: 'shop', customSuffix: '-web', background: 'white', sourceChoice: 'originals',
  includeExportListCsv: true, includeExportAuditCsv: true, conflictPolicy: 'skip',
};

describe('batch export presets', () => {
  it('round-trips every settings field', () => {
    const store = memory();
    const added = addBatchExportPreset([], 'Site', FULL);
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(writeBatchExportPresets(added.presets, store)).toBe(true);
    const read = readBatchExportPresets(store);
    expect(read).toHaveLength(1);
    expect(read[0]!.settings).toEqual(FULL);
  });

  it('reads damaged or foreign values as an empty list', () => {
    for (const bad of ['{nope', '42', '{"a":1}', 'null', '[1,"x",null]']) {
      expect(readBatchExportPresets(memory({ [BATCH_EXPORT_PRESETS_STORAGE_KEY]: bad }))).toEqual([]);
    }
    expect(readBatchExportPresets(null)).toEqual([]);
    expect(readBatchExportPresets({ getItem: () => { throw new Error('refused'); } })).toEqual([]);
  });

  it('drops unknown fields and repairs bad settings values', () => {
    const store = memory({ [BATCH_EXPORT_PRESETS_STORAGE_KEY]: JSON.stringify([
      { id: 'a', name: 'A', settings: { format: 'png', evil: 1, destination: { kind: 'zip' }, quality: 'x' }, extra: true },
    ]) });
    const [preset] = readBatchExportPresets(store);
    expect(preset).toEqual({ id: 'a', name: 'A', settings: { ...DEFAULT_BATCH_EXPORT_SETTINGS, format: 'png' } });
    expect(Object.keys(preset!)).toEqual(['id', 'name', 'settings']);
    expect(Object.keys(preset!.settings)).not.toContain('evil');
    expect(Object.keys(preset!.settings)).not.toContain('destination');
  });

  it('never stores or loads replace (a stored replace loads as keep-both)', () => {
    const store = memory({ [BATCH_EXPORT_PRESETS_STORAGE_KEY]: JSON.stringify([
      { id: 'a', name: 'A', settings: { ...FULL, conflictPolicy: 'replace' } },
    ]) });
    expect(readBatchExportPresets(store)[0]!.settings.conflictPolicy).toBeUndefined();
    const added = addBatchExportPreset([], 'B', { ...FULL, conflictPolicy: 'replace' });
    if (!added.ok) throw new Error('expected ok');
    expect(added.preset.settings.conflictPolicy).toBeUndefined();
    const forced: BatchExportPreset = { id: 'c', name: 'C', settings: { ...FULL, conflictPolicy: 'replace' } };
    writeBatchExportPresets([forced], store);
    expect(store.map.get(BATCH_EXPORT_PRESETS_STORAGE_KEY)).not.toContain('replace');
  });

  it('refuses empty, over-long and duplicate names in words-ready codes', () => {
    const list = [{ id: '1', name: 'Site', settings: DEFAULT_BATCH_EXPORT_SETTINGS }];
    expect(checkPresetName('   ', list)).toEqual({ ok: false, problem: 'empty' });
    expect(checkPresetName('x'.repeat(41), list)).toEqual({ ok: false, problem: 'too-long' });
    expect(checkPresetName('x'.repeat(40), list).ok).toBe(true);
    expect(checkPresetName(' sITE ', list)).toEqual({ ok: false, problem: 'duplicate' });
    expect(checkPresetName('site', list, '1').ok).toBe(true);
    expect(checkPresetName('  Market  ', list)).toEqual({ ok: true, name: 'Market' });
  });

  it('caps the list at 24', () => {
    let list: BatchExportPreset[] = [];
    for (let i = 0; i < MAX_BATCH_EXPORT_PRESETS; i += 1) {
      const added = addBatchExportPreset(list, `P${i}`, FULL);
      if (!added.ok) throw new Error('expected ok');
      list = added.presets;
    }
    expect(addBatchExportPreset(list, 'One more', FULL)).toEqual({ ok: false, problem: 'full' });
    const oversized = Array.from({ length: 40 }, (_, i) => ({ id: `i${i}`, name: `N${i}`, settings: FULL }));
    expect(readBatchExportPresets(memory({ [BATCH_EXPORT_PRESETS_STORAGE_KEY]: JSON.stringify(oversized) }))).toHaveLength(24);
  });

  it('survives storage that is missing or refuses writes', () => {
    expect(writeBatchExportPresets([], null)).toBe(false);
    expect(writeBatchExportPresets([], { getItem: () => null, setItem: () => { throw new Error('quota'); } })).toBe(false);
  });

  it('leaves the remembered-settings key alone and still reads an old-shape value there', () => {
    const store = memory({ [BATCH_EXPORT_SETTINGS_STORAGE_KEY]: '{"format":"png"}' });
    writeBatchExportPresets([], store);
    expect(store.map.get(BATCH_EXPORT_SETTINGS_STORAGE_KEY)).toBe('{"format":"png"}');
    expect(readBatchExportPresets(store)).toEqual([]);
  });

  it('applies a preset without touching the draft conflict choice, and detects changes', () => {
    const added = addBatchExportPreset([], 'Site', { ...FULL, conflictPolicy: undefined });
    if (!added.ok) throw new Error('expected ok');
    const preset = added.preset;
    const draft: BatchExportSettings = { ...DEFAULT_BATCH_EXPORT_SETTINGS, conflictPolicy: 'replace' };
    const applied = applyPresetToDraft(draft, preset);
    expect(applied.conflictPolicy).toBe('replace');
    expect(applied.format).toBe('webp');
    expect(presetDiffersFromDraft(preset, applied)).toBe(false);
    expect(presetDiffersFromDraft(preset, { ...applied, quality: 50 })).toBe(true);
    expect(presetDiffersFromDraft(preset, { ...applied, conflictPolicy: 'skip' })).toBe(false);
  });

  it('updates and removes by id', () => {
    const a = addBatchExportPreset([], 'A', FULL);
    if (!a.ok) throw new Error('expected ok');
    const updated = updateBatchExportPreset(a.presets, a.preset.id, { ...FULL, quality: 40 });
    expect(updated[0]!.settings.quality).toBe(40);
    expect(removeBatchExportPreset(updated, a.preset.id)).toEqual([]);
  });
});

describe('batchExportPresetsCanSave', () => {
  function fullStorage(initial: Record<string, string>) {
    const map = new Map(Object.entries(initial));
    return {
      map,
      get length() { return map.size; },
      key: (i: number) => [...map.keys()][i] ?? null,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => { map.set(k, v); },
      removeItem: (k: string) => { map.delete(k); },
      clear: () => { map.clear(); },
    };
  }

  afterEach(() => { vi.unstubAllGlobals(); });

  it('leaves every record already in storage as it was, whatever its key', () => {
    const before = {
      'gimpshop.batchExportPresets.probe': 'user-record',
      [BATCH_EXPORT_PRESETS_STORAGE_KEY]: '[{"id":"a","name":"Site","settings":{}}]',
      'gimpshop.other': 'kept',
    };
    const storage = fullStorage(before);
    vi.stubGlobal('localStorage', storage);
    expect(batchExportPresetsCanSave()).toBe(true);
    for (const [key, value] of Object.entries(before)) expect(storage.map.get(key) ?? null).toBe(value);
  });

  it('keeps a damaged presets value byte for byte', () => {
    const storage = fullStorage({ [BATCH_EXPORT_PRESETS_STORAGE_KEY]: '{not json' });
    vi.stubGlobal('localStorage', storage);
    expect(batchExportPresetsCanSave()).toBe(true);
    expect(storage.map.get(BATCH_EXPORT_PRESETS_STORAGE_KEY)).toBe('{not json');
  });

  it('never writes the presets key, so a list another tab saves meanwhile is not overwritten', () => {
    const oldValue = '[{"id":"old","name":"Old","settings":{}}]';
    const newValue = '[{"id":"new","name":"New","settings":{}}]';
    const storage = fullStorage({ [BATCH_EXPORT_PRESETS_STORAGE_KEY]: oldValue });
    // Another tab saves its presets right after the probe's first storage call, whatever it is.
    let otherTabSaved = false;
    const afterFirstCall = () => {
      if (otherTabSaved) return;
      otherTabSaved = true;
      storage.map.set(BATCH_EXPORT_PRESETS_STORAGE_KEY, newValue);
    };
    const realGet = storage.getItem;
    const realSet = storage.setItem;
    storage.getItem = (k: string) => { const observed = realGet(k); afterFirstCall(); return observed; };
    storage.setItem = (k: string, v: string) => { realSet(k, v); afterFirstCall(); };
    vi.stubGlobal('localStorage', storage);
    expect(batchExportPresetsCanSave()).toBe(true);
    expect(otherTabSaved).toBe(true);
    expect(storage.map.get(BATCH_EXPORT_PRESETS_STORAGE_KEY)).toBe(newValue);
  });

  it('never touches the presets key and leaves no probe key behind', () => {
    const storage = fullStorage({ 'gimpshop.other': 'kept' });
    const touched: string[] = [];
    const realSet = storage.setItem;
    storage.setItem = (k: string, v: string) => { touched.push(k); realSet(k, v); };
    vi.stubGlobal('localStorage', storage);
    expect(batchExportPresetsCanSave()).toBe(true);
    expect(touched).not.toContain(BATCH_EXPORT_PRESETS_STORAGE_KEY);
    expect([...storage.map.entries()]).toEqual([['gimpshop.other', 'kept']]);
  });

  it('removes a probe key an interrupted earlier call left behind', () => {
    const storage = fullStorage({ 'gimpshop.other': 'kept' });
    const realRemove = storage.removeItem;
    // The first call's tab "closes" after the write and before the removal.
    storage.removeItem = () => { throw new Error('tab closed'); };
    vi.stubGlobal('localStorage', storage);
    expect(batchExportPresetsCanSave()).toBe(true);
    expect(storage.map.has(BATCH_EXPORT_PRESETS_PROBE_KEY)).toBe(true);
    storage.removeItem = realRemove;
    expect(batchExportPresetsCanSave()).toBe(true);
    expect([...storage.map.entries()]).toEqual([['gimpshop.other', 'kept']]);
  });

  it('says no when storage refuses writes or is missing', () => {
    const storage = fullStorage({});
    storage.setItem = () => { throw new Error('QuotaExceededError'); };
    vi.stubGlobal('localStorage', storage);
    expect(batchExportPresetsCanSave()).toBe(false);
    vi.stubGlobal('localStorage', undefined);
    expect(batchExportPresetsCanSave()).toBe(false);
  });
});

describe('remembered several-preset selection', () => {
  it('keeps each project its own deduplicated preset IDs and forgets one project on an empty list', () => {
    const store = memory();
    expect(writeRememberedSeveralPresetIds('shop-a', ['a', 'b', 'a', '', 'c'], store)).toBe(true);
    expect(writeRememberedSeveralPresetIds('shop-b', ['x', 'y'], store)).toBe(true);
    expect(store.map.get(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY)).toBe('[["shop-a",["a","b","c"]],["shop-b",["x","y"]]]');
    expect(readRememberedSeveralPresetIds('shop-a', store)).toEqual(['a', 'b', 'c']);
    expect(readRememberedSeveralPresetIds('shop-b', store)).toEqual(['x', 'y']);
    expect(readRememberedSeveralPresetIds('shop-c', store)).toEqual([]);
    // A one-preset export in another project leaves this project's choice alone.
    expect(writeRememberedSeveralPresetIds('shop-b', [], store)).toBe(true);
    expect(readRememberedSeveralPresetIds('shop-b', store)).toEqual([]);
    expect(readRememberedSeveralPresetIds('shop-a', store)).toEqual(['a', 'b', 'c']);
  });

  it('keeps at most the 50 most recently exported projects', () => {
    const store = memory();
    for (let index = 0; index < MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS + 5; index += 1) {
      writeRememberedSeveralPresetIds(`p${index}`, ['a', 'b'], store);
    }
    writeRememberedSeveralPresetIds('p2', [], store);
    const stored = JSON.parse(store.map.get(BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY)!) as unknown[];
    expect(stored).toHaveLength(MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS);
    expect(readRememberedSeveralPresetIds('p4', store)).toEqual([]);
    expect(readRememberedSeveralPresetIds('p5', store)).toEqual(['a', 'b']);
    expect(readRememberedSeveralPresetIds(`p${MAX_REMEMBERED_SEVERAL_PRESET_PROJECTS + 4}`, store)).toEqual(['a', 'b']);
  });

  it('reads damaged, foreign or refusing storage as empty and never throws', () => {
    for (const bad of ['{nope', '42', '{"ids":["a"]}', 'null', '[1,null,""]', '["a","b"]', '[["p",[1,null]]]']) {
      expect(readRememberedSeveralPresetIds('p', memory({ [BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY]: bad }))).toEqual([]);
    }
    expect(writeRememberedSeveralPresetIds('p', ['a', 'b'], memory({ [BATCH_EXPORT_SEVERAL_PRESETS_STORAGE_KEY]: '{nope' }))).toBe(true);
    expect(readRememberedSeveralPresetIds('p', null)).toEqual([]);
    expect(readRememberedSeveralPresetIds('p', { getItem: () => { throw new Error('denied'); } })).toEqual([]);
    expect(writeRememberedSeveralPresetIds('p', ['a', 'b'], null)).toBe(false);
    expect(writeRememberedSeveralPresetIds('p', ['a', 'b'], { getItem: () => null, setItem: () => { throw new Error('quota'); } })).toBe(false);
  });

  it('resolves saved presets in list order and returns empty when fewer than two match', () => {
    const saved: BatchExportPreset[] = [
      { id: 'large', name: 'Large', settings: DEFAULT_BATCH_EXPORT_SETTINGS },
      { id: 'thumb', name: 'Thumb', settings: DEFAULT_BATCH_EXPORT_SETTINGS },
      { id: 'square', name: 'Square', settings: DEFAULT_BATCH_EXPORT_SETTINGS },
    ];
    expect(resolveRememberedSeveralPresets(saved, ['square', 'large', 'deleted']).map(p => p.id)).toEqual(['large', 'square']);
    expect(resolveRememberedSeveralPresets(saved, ['large', 'deleted'])).toEqual([]);
    expect(resolveRememberedSeveralPresets(saved, ['large'])).toEqual([]);
  });
});
