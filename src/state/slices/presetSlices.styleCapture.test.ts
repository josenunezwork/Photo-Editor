// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LAYER_STYLE_PRESETS, loadCustomLayerStylePresets, type LayerStylePreset } from '@/engine/layerStylePresets';
import { captureLayerStylePreset, detachLayerStylePreset } from '@/lib/layer/layerStylePresetCapture';
import { captureTextStylePreset, detachTextStylePreset } from '@/lib/text/textStylePresetCapture';
import { loadCustomTextStylePresets, TEXT_STYLE_PRESETS, type TextStylePreset } from '@/lib/text/textStylePresets';
import { createTextContent, type LayerStyle } from '@/model/Layer';
import { createLayerStylePresetSlice, createOperationPresetSlice, createTextStylePresetSlice, type PresetSliceState, type StylePresetSaveResult } from './presetSlices';

type Preset = LayerStylePreset | TextStylePreset;
type Family = 'fx' | 'type';

function harness(family: Family) {
  let state: PresetSliceState = { document: null, customPresets: [], customLayerStylePresets: [], customTextStylePresets: [] };
  let notification: (() => void) | null = null;
  const ports = {
    get: () => state,
    set: (partial: Partial<PresetSliceState> | ((current: PresetSliceState) => Partial<PresetSliceState>)) => {
      state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) };
      notification?.();
    },
    createId: () => 'candidate',
    customPresetLabel: (label: string | undefined) => label ?? 'Captured',
  };
  const fx = createLayerStylePresetSlice({ ...ports, applyLayerStylePreset: () => {} });
  const type = createTextStylePresetSlice({ ...ports, applyTextStylePreset: () => {} });
  const candidate: Preset = family === 'fx'
    ? { id: 'candidate', label: 'Captured', styles: [{ type: 'stroke', enabled: false, params: { width: 4, placement: 'outside', color: '#aabbcc' } }] }
    : { id: 'candidate', label: 'Captured', patch: { ...TEXT_STYLE_PRESETS[0]!.patch, fontWeight: 650, fontStretch: 90 } };
  return {
    candidate,
    list: (): Preset[] => family === 'fx' ? state.customLayerStylePresets : state.customTextStylePresets,
    notify: (callback: () => void) => { notification = callback; },
    save: (preset: Preset): StylePresetSaveResult<Preset> => 'styles' in preset ? fx.saveLayerStylePreset(preset) : type.saveTextStylePreset(preset),
    delete: (id: string) => family === 'fx' ? fx.deleteCustomLayerStylePreset(id) : type.deleteCustomTextStylePreset(id),
    reload: (): Preset[] => family === 'fx' ? loadCustomLayerStylePresets() : loadCustomTextStylePresets(),
    builtin: family === 'fx' ? LAYER_STYLE_PRESETS[0]!.id : TEXT_STYLE_PRESETS[0]!.id,
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); localStorage.clear(); });

describe('detached family capture', () => {
  it('captures the whole ordered FX stack without retaining IDs or parameter objects', () => {
    const styles: LayerStyle[] = [
      { id: 'one', type: 'stroke', enabled: false, params: { width: 4, placement: 'outside' } },
      { id: 'two', type: 'drop-shadow', enabled: true, params: { distance: 12, opacity: 0.4 } },
    ];
    const capture = captureLayerStylePreset(styles)!;
    expect(capture).toEqual(styles.map(({ type, enabled, params }) => ({ type, enabled, params })));
    expect(capture[0]!.params).not.toBe(styles[0]!.params);
    styles[0]!.params.width = 9;
    expect(capture[0]!.params.width).toBe(4);
    const receipt = detachLayerStylePreset({ id: 'saved', label: 'Captured', styles: capture })!;
    receipt.styles[0]!.params.width = 2;
    expect(capture[0]!.params.width).toBe(4);
    expect(captureLayerStylePreset([{ ...styles[0]!, params: { width: Number.NaN } }])).toBeNull();
  });

  it('captures exactly ten Type fields and excludes content, position, and rich spans', () => {
    const text = { ...createTextContent(40, 30), content: 'Private text', x: 12, y: 18,
      fontFamily: 'Custom Font, serif', fontWeight: 635, fontStretch: 92, spans: [{ start: 0, end: 3, bold: true }] };
    const capture = captureTextStylePreset(text)!;
    expect(Object.keys(capture).sort()).toEqual(['align', 'bold', 'color', 'fontFamily', 'fontSize', 'fontStretch', 'fontWeight', 'italic', 'letterSpacing', 'lineHeight'].sort());
    expect(capture).toMatchObject({ fontFamily: text.fontFamily, fontWeight: 635, fontStretch: 92 });
    expect(capture).not.toHaveProperty('content');
    expect(capture).not.toHaveProperty('x');
    expect(capture).not.toHaveProperty('spans');
    const receipt = detachTextStylePreset({ id: 'saved', label: 'Captured', patch: capture })!;
    receipt.patch.fontSize = 80;
    expect(capture.fontSize).toBe(text.fontSize);
    expect(captureTextStylePreset({ ...text, fontSize: Number.NaN })).toBeNull();
  });
});

for (const family of ['fx', 'type'] as const) describe(`${family} native snapshot persistence`, () => {
  it('writes before publication and returns a detached receipt that reloads faithfully', () => {
    const editor = harness(family);
    editor.notify(() => { expect(editor.reload()).toEqual(editor.list()); });
    const result = editor.save(editor.candidate);
    expect(result.code).toBe('stored');
    expect(editor.list()).toEqual([editor.candidate]);
    expect(result.preset).not.toBe(editor.candidate);
    expect(result.preset).not.toBe(editor.list()[0]);
    if (result.preset && 'styles' in result.preset) result.preset.styles[0]!.params.width = 99;
    else if (result.preset && 'patch' in result.preset) result.preset.patch.fontSize = 99;
    expect(editor.reload()).toEqual(editor.list());
  });

  it('retains the list on a refused storage write and retries the same identity once', () => {
    const editor = harness(family);
    const current = editor.list();
    const write = vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    expect(editor.save(editor.candidate)).toMatchObject({ code: 'refused', reason: 'storage-write-failed' });
    expect(editor.list()).toBe(current);
    expect(editor.save(editor.candidate).code).toBe('stored');
    expect(editor.save(editor.candidate).code).toBe('stored');
    expect(editor.list()).toHaveLength(1);
    expect(write).toHaveBeenCalledTimes(3);
  });

  it('refuses unavailable storage, built-in identities, and changed identity content', () => {
    const editor = harness(family);
    vi.stubGlobal('localStorage', undefined);
    expect(editor.save(editor.candidate)).toMatchObject({ code: 'refused', reason: 'storage-unavailable' });
    vi.unstubAllGlobals();
    expect(editor.save({ ...editor.candidate, id: editor.builtin })).toMatchObject({ code: 'refused', reason: 'identity-conflict' });
    expect(editor.save(editor.candidate).code).toBe('stored');
    expect(editor.save({ ...editor.candidate, label: 'Changed' })).toMatchObject({ code: 'refused', reason: 'identity-conflict' });
    expect(editor.list()).toEqual([editor.candidate]);
  });

  it('confirms the exact attempted publication even when its subscriber throws', () => {
    const editor = harness(family);
    editor.notify(() => { throw new Error('subscriber'); });
    expect(editor.save(editor.candidate).code).toBe('stored');
    expect(editor.list()).toEqual([editor.candidate]);
  });

  it('refuses missing deletion and keeps a failed deletion available for an exact retry', () => {
    const editor = harness(family);
    expect(editor.delete('missing')).toEqual({ code: 'refused', reason: 'unavailable' });
    expect(editor.save(editor.candidate).code).toBe('stored');
    const current = editor.list();
    vi.spyOn(localStorage, 'setItem').mockImplementationOnce(() => { throw new Error('quota'); });
    expect(editor.delete(editor.candidate.id)).toEqual({ code: 'refused', reason: 'storage-write-failed' });
    expect(editor.list()).toBe(current);
    expect(editor.delete(editor.candidate.id)).toEqual({ code: 'deleted' });
    expect(editor.reload()).toEqual([]);
    expect(editor.delete(editor.candidate.id)).toEqual({ code: 'refused', reason: 'unavailable' });
  });
});

it('keeps the looks another window saved, renamed and deleted', () => {
  const openWindow = () => {
    let state: PresetSliceState = { document: null, customPresets: [], customLayerStylePresets: [], customTextStylePresets: [] };
    const slice = createOperationPresetSlice({
      get: () => state, createId: () => 'look', customPresetLabel: (label) => label ?? 'Look', applyPreset: () => {},
      set: (partial) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }; },
    });
    return { ...slice, labels: () => state.customPresets.map((preset) => preset.label) };
  };
  const look = (id: string) => ({ id, label: id, nodes: [{ type: 'vibrance' as const, params: { vibrance: 0.2 } }] });
  const [a, b] = [openWindow(), openWindow()];
  // No storage event until the last step: each change must hold before the window has heard of the other's.
  expect(a.saveLookPreset(look('Morning')).code).toBe('stored');
  expect(b.saveLookPreset(look('Evening')).code).toBe('stored');
  expect(b.labels()).toEqual(['Morning', 'Evening']);
  expect(a.renameCustomPreset('Morning', 'Dawn').code).toBe('renamed');
  expect(b.updateCustomPreset('Morning', [{ type: 'vibrance', params: { vibrance: 0.9 } }]).code).toBe('updated');
  expect(b.labels()).toEqual(['Dawn', 'Evening']);
  expect(a.deleteCustomPreset('Evening').code).toBe('deleted');
  expect(b.updateCustomPreset('Evening', look('Evening').nodes)).toEqual({ code: 'refused', reason: 'publication-changed' });
  expect(b.renameCustomPreset('Evening', 'Night')).toEqual({ code: 'refused', reason: 'publication-changed' });
  window.dispatchEvent(new StorageEvent('storage', { key: 'gimpshop:customPresets' }));
  expect(b.labels()).toEqual(['Dawn']);
});
