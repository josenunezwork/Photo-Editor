// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadLastExportPreset, loadQuickExportPresets, QUICK_EXPORT_PRESETS, quickExportScale, saveLastExportPreset, saveQuickExportPreset, type QuickExportPreset } from './quickPresets';

afterEach(() => { vi.unstubAllGlobals(); localStorage.clear(); vi.restoreAllMocks(); });
describe('quick export presets', () => {
  it('offers the five destinations and adapts sizes to the current photograph', () => {
    expect(loadQuickExportPresets()).toHaveLength(5);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[0]!, 6000, 4000)).toBe(2048 / 6000);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[1]!, 4000, 6000)).toBe(2000 / 6000);
    expect(quickExportScale(QUICK_EXPORT_PRESETS[2]!, 6000, 4000)).toBe(1);
  });
  it('keeps edits and last successful export separately in local storage', () => {
    const edited = { ...QUICK_EXPORT_PRESETS[0]!, quality: .73, size: { kind: 'long-edge', pixels: 1600 } as const };
    expect(saveQuickExportPreset(edited)).toBe(true);
    expect(loadQuickExportPresets()[0]).toEqual(edited);
    expect(loadLastExportPreset()).toBeNull();
    saveLastExportPreset(edited);
    expect(loadLastExportPreset()).toEqual(edited);
  });
  it('loads a legacy override without its authored metadata and uses the effective opaque matte', () => {
    const original = QUICK_EXPORT_PRESETS.find((preset) => preset.id === 'png')!;
    localStorage.setItem('gimpshop:export-quick-presets:v1', JSON.stringify([{
      ...original, format: 'jpeg', metadata: { author: 'Earlier photo author' },
    }]));

    const loaded = loadQuickExportPresets().find((preset) => preset.id === original.id);
    expect(loaded).toEqual({ ...original, format: 'jpeg', background: 'white' });
  });
  it('does not persist authored metadata in a named quick export preset', () => {
    const preset = QUICK_EXPORT_PRESETS[0]!;
    expect(saveQuickExportPreset({ ...preset, metadata: { author: 'Earlier photo author' } })).toBe(true);
    const stored = JSON.parse(localStorage.getItem('gimpshop:export-quick-presets:v1') ?? 'null');
    expect(stored.find((entry: QuickExportPreset) => entry.id === preset.id)).toEqual(preset);
  });
  it('ignores corrupt storage and refuses unbounded dimensions', () => {
    localStorage.setItem('gimpshop:export-quick-presets:v1', '{');
    expect(loadQuickExportPresets()).toEqual(QUICK_EXPORT_PRESETS);
    expect(saveQuickExportPreset({ ...QUICK_EXPORT_PRESETS[0]!, size: { kind: 'square', pixels: Infinity } })).toBe(false);
    localStorage.setItem('gimpshop:export-last-used:v1', JSON.stringify({ ...QUICK_EXPORT_PRESETS[0], quality: 9 }));
    expect(loadLastExportPreset()).toBeNull();
  });
  it('keeps exporting usable when local storage is blocked', () => {
    vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => { throw new Error('blocked'); } });
    expect(saveQuickExportPreset(QUICK_EXPORT_PRESETS[0]!)).toBe(false);
  });
});
