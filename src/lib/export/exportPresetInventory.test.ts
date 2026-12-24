import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { exportPresetDelivery } from './exportDeliveryPreset';
import { editExportPresetInventory, readExportPresetInventory, type ScopedExportPreset } from './exportPresetInventory';
import { createExportWorkspacePreset, EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, type ExportWorkspacePreset } from './exportSizePresets';

const preset: ExportWorkspacePreset = {
  name: 'Delivery', format: 'jpeg', background: 'white', previewBackdrop: 'transparent', quality: 0.82,
  sizes: [{ scale: 1, suffix: '-1x' }, { scale: 2, suffix: '-2x' }],
  delivery: { version: 1, companions: ['png', 'webp'], included: [true, false], authoredBackground: 'transparent', maxBytes: 1000 },
};

let stored: Map<string, string>;
let failWrites: boolean;
const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');

beforeEach(() => {
  stored = new Map();
  failWrites = false;
  const storage: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: (key) => stored.get(key) ?? null,
    setItem: (key, value) => {
      if (failWrites) throw new Error('quota');
      stored.set(key, value);
    },
  };
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage });
});

afterEach(() => {
  if (previousStorage) Object.defineProperty(globalThis, 'localStorage', previousStorage);
  else delete (globalThis as { localStorage?: Storage }).localStorage;
});

const store = (records: unknown[]) => stored.set(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, JSON.stringify(records));

describe('export preset inventory reads', () => {
  it('round trips every retained size, inclusion, companion, authored matte and byte limit intact', () => {
    store([preset]);
    expect(readExportPresetInventory()).toEqual({
      kind: 'readable',
      entries: [{ preset: { ...preset, scope: 'document' }, witness: JSON.stringify(preset) }],
    });
  });

  it.each([
    ['non-array sizes', { sizes: null }],
    ['malformed size', { sizes: [{ scale: 1, suffix: 4 }, preset.sizes[1]] }],
    ['extra size key', { sizes: [{ ...preset.sizes[0], width: 32 }, preset.sizes[1]] }],
    ['normalized scale', { sizes: [{ scale: 99, suffix: '-1x' }, preset.sizes[1]] }],
    ['normalized suffix', { sizes: [{ scale: 1, suffix: ' -1x ' }, preset.sizes[1]] }],
    ['duplicate scale', { sizes: [preset.sizes[0], preset.sizes[0]] }],
    ['unknown record member', { unknown: true }],
    ['unknown delivery member', { delivery: { ...preset.delivery, unknown: true } }],
    ['future schema', { delivery: { ...preset.delivery, version: 2 } }],
    ['wrong inclusion length', { delivery: { ...preset.delivery, included: [true] } }],
    ['inclusion string', { delivery: { ...preset.delivery, included: [true, 'false'] } }],
    ['zero selected files', { delivery: { ...preset.delivery, included: [false, false] } }],
    ['repeated companion', { delivery: { ...preset.delivery, companions: ['png', 'png'] } }],
    ['primary companion', { delivery: { ...preset.delivery, companions: ['jpeg'] } }],
    ['unsupported companion', { delivery: { ...preset.delivery, companions: ['tiff'] } }],
    ['invalid maximum', { delivery: { ...preset.delivery, maxBytes: 1.5 } }],
    ['inconsistent matte', { background: 'black' }],
  ])('refuses %s rather than repairing a stored record', (_label, changes) => {
    store([{ ...preset, ...changes }]);
    expect(readExportPresetInventory()).toEqual({ kind: 'unreadable', reason: 'incomplete' });
  });

  it('lists the other presets when one record cannot be read, and every edit writes that record back', () => {
    const bad = '{"name":"Later","format":"jpeg","quality":1e999,"addedLater":true}';
    stored.set(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, `[${bad},${JSON.stringify(preset)}]`);
    const inventory = readExportPresetInventory();
    if (inventory.kind !== 'readable') throw new Error('expected a readable inventory');
    expect(inventory.entries.map((entry) => entry.preset.name)).toEqual(['Delivery']);
    expect(inventory.unreadable).toEqual([bad]);
    const added: ScopedExportPreset = { ...preset, name: 'Second', scope: 'document' };
    expect(editExportPresetInventory({ type: 'save', candidate: added }).kind).toBe('saved');
    expect(editExportPresetInventory({ type: 'delete', expected: inventory.entries[0]! }).kind).toBe('deleted');
    const raw = stored.get(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY)!;
    expect(raw).toContain(bad);
    expect(raw).not.toContain('Delivery');
    expect(editExportPresetInventory({ type: 'save', candidate: { ...added, name: 'later' } }).kind).toBe('blocked');
    expect(stored.get(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY)).toBe(raw);
  });

  it('offers neither of two records that share a name, nor one with a repeated member', () => {
    const repeated = JSON.stringify({ ...preset, name: 'Twice' }).replace('{', '{"name":"Hidden",');
    stored.set(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, `[${JSON.stringify(preset)},${JSON.stringify({ ...preset, name: 'delivery' })},${repeated},${JSON.stringify({ ...preset, name: 'Alone' })}]`);
    const inventory = readExportPresetInventory();
    expect(inventory.kind === 'readable' && inventory.entries.map((entry) => entry.preset.name)).toEqual(['Alone']);
    expect(inventory.kind === 'readable' && inventory.unreadable).toHaveLength(3);
  });

  it('keeps legacy records absent of delivery data until a deliberate write', () => {
    const { delivery: _delivery, ...legacy } = preset;
    store([legacy]);
    const inventory = readExportPresetInventory();
    if (inventory.kind !== 'readable') throw new Error('expected a readable inventory');
    const parsed = inventory.entries[0]!.preset;
    expect(Object.hasOwn(parsed, 'delivery')).toBe(false);
    expect(exportPresetDelivery(parsed)).toEqual({ version: 1, companions: [], included: [true, true], authoredBackground: 'white', maxBytes: null });
  });

  it('separates missing, malformed and unavailable storage', () => {
    expect(readExportPresetInventory()).toEqual({ kind: 'readable', entries: [] });
    stored.set(EXPORT_WORKSPACE_PRESETS_STORAGE_KEY, '{broken');
    expect(readExportPresetInventory()).toEqual({ kind: 'unreadable', reason: 'invalid' });
    delete (globalThis as { localStorage?: Storage }).localStorage;
    expect(readExportPresetInventory()).toEqual({ kind: 'unavailable' });
  });
});

describe('export preset inventory edits', () => {
  const scoped = (draft: Parameters<typeof createExportWorkspacePreset>[1], name = 'Proof'): ScopedExportPreset =>
    ({ ...createExportWorkspacePreset(name, draft)!, scope: 'document' });

  it.each([
    ['BMP', 'bmp', 'white'],
    ['PDF', 'pdf', 'transparent'],
  ] as const)('saves %s presets with the matte the format can carry', (_label, format, background) => {
    const candidate = scoped({ background: 'transparent', format, previewBackdrop: 'white', quality: 0.92, sizes: [{ scale: 1, suffix: '' }] });
    expect(candidate.background).toBe(background);
    expect(editExportPresetInventory({ type: 'save', candidate }).kind).toBe('saved');
    expect(readExportPresetInventory()).toEqual({ kind: 'readable', entries: [{ preset: candidate, witness: JSON.stringify(candidate) }] });
  });

  it('asks for review before replacing a name case-insensitively, then replaces only the witnessed record', () => {
    const draft: Parameters<typeof createExportWorkspacePreset>[1] = {
      background: 'white', format: 'png', previewBackdrop: 'white', quality: 0.5, sizes: [{ scale: 1, suffix: '' }],
    };
    const first = scoped(draft, 'social set');
    editExportPresetInventory({ type: 'save', candidate: first });
    const second = scoped({ ...draft, quality: 0.82 }, 'Social Set');
    const review = editExportPresetInventory({ type: 'save', candidate: second });
    expect(review.kind).toBe('review');
    const existing = review.kind === 'review' ? review.existing : null;
    expect(editExportPresetInventory({ type: 'save', candidate: second, expected: existing }).kind).toBe('saved');
    const inventory = readExportPresetInventory();
    expect(inventory.kind === 'readable' && inventory.entries.map((entry) => entry.preset)).toEqual([second]);
  });

  it('reports storage failures without changing the inventory', () => {
    failWrites = true;
    const candidate = scoped({ background: 'white', format: 'png', previewBackdrop: 'white', quality: 0.92, sizes: [{ scale: 1, suffix: '' }] });
    expect(editExportPresetInventory({ type: 'save', candidate }).kind).toBe('write-failed');
    expect(readExportPresetInventory()).toEqual({ kind: 'readable', entries: [] });
  });
});
