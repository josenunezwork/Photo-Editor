import { describe, expect, it } from 'vitest';
import { exportPresetDelivery, parseExportDeliveryPreset } from './exportDeliveryPreset';
import { createExportWorkspacePreset, parseExportWorkspacePresets, type ExportWorkspacePreset } from './workspace';

const preset: ExportWorkspacePreset = {
  name: 'Delivery', format: 'jpeg', background: 'white', previewBackdrop: 'transparent', quality: 0.82,
  sizes: [{ scale: 1, suffix: '-1x' }, { scale: 2, suffix: '-2x' }],
  delivery: { version: 1, companions: ['png', 'webp'], included: [true, false], authoredBackground: 'transparent', maxBytes: 1000 },
};

describe('complete export delivery presets', () => {
  it('round trips every retained size, inclusion, companion, authored matte and byte limit intact', () => {
    expect(parseExportWorkspacePresets(JSON.stringify([preset]))).toEqual([preset]);
    expect(createExportWorkspacePreset(preset.name, preset)).toEqual(preset);
    const parsed = parseExportDeliveryPreset(preset.delivery, preset.format, preset.sizes.length)!;
    expect(parsed).toEqual(preset.delivery);
    expect(parsed.included).not.toBe(preset.delivery!.included);
    expect(parsed.companions).not.toBe(preset.delivery!.companions);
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
  ])('refuses %s rather than repairing an extended delivery record', (_label, changes) => {
    expect(parseExportWorkspacePresets(JSON.stringify([{ ...preset, ...changes }]))).toEqual([]);
  });

  it('refuses nine selected files and preserves valid eight-file subset admission', () => {
    const delivery = { ...preset.delivery!, included: [true, true, true] };
    expect(parseExportDeliveryPreset(delivery, 'jpeg', 3)).toBeNull();
    expect(parseExportDeliveryPreset({ ...delivery, companions: ['png'], included: [true, true, true, true] }, 'jpeg', 4))
      .toEqual({ version: 1, authoredBackground: 'transparent', maxBytes: 1000, companions: ['png'], included: [true, true, true, true] });
  });

  it('keeps legacy records absent of delivery data until a deliberate write', () => {
    const { delivery: _delivery, ...legacy } = preset;
    const parsed = parseExportWorkspacePresets(JSON.stringify([legacy]))[0]!;
    expect(parsed).toEqual(legacy);
    expect(Object.hasOwn(parsed, 'delivery')).toBe(false);
    expect(exportPresetDelivery(parsed)).toEqual({ version: 1, companions: [], included: [true, true], authoredBackground: 'white', maxBytes: null });
  });
});
