import { describe, expect, it } from 'vitest';
import { parseExportDeliveryPreset } from './exportDeliveryPreset';
import { createExportWorkspacePreset, type ExportWorkspacePreset } from './exportSizePresets';

const preset: ExportWorkspacePreset = {
  name: 'Delivery', format: 'jpeg', background: 'white', previewBackdrop: 'transparent', quality: 0.82,
  sizes: [{ scale: 1, suffix: '-1x' }, { scale: 2, suffix: '-2x' }],
  delivery: { version: 1, companions: ['png', 'webp'], included: [true, false], authoredBackground: 'transparent', maxBytes: 1000 },
};

describe('complete export delivery presets', () => {
  it('keeps every retained size, inclusion, companion, authored matte and byte limit intact', () => {
    expect(createExportWorkspacePreset(preset.name, preset)).toEqual(preset);
    const parsed = parseExportDeliveryPreset(preset.delivery, preset.format, preset.sizes.length)!;
    expect(parsed).toEqual(preset.delivery);
    expect(parsed.included).not.toBe(preset.delivery!.included);
    expect(parsed.companions).not.toBe(preset.delivery!.companions);
  });

  it('refuses nine selected files and preserves valid eight-file subset admission', () => {
    const delivery = { ...preset.delivery!, included: [true, true, true] };
    expect(parseExportDeliveryPreset(delivery, 'jpeg', 3)).toBeNull();
    expect(parseExportDeliveryPreset({ ...delivery, companions: ['png'], included: [true, true, true, true] }, 'jpeg', 4))
      .toEqual({ version: 1, authoredBackground: 'transparent', maxBytes: 1000, companions: ['png'], included: [true, true, true, true] });
  });
});
