import { describe, expect, it } from 'vitest';

import { getLayerStylePreset } from '@/engine/layerStylePresets';
import { getPreset } from '@/engine/ops/presets';
import { getTextStylePreset } from '@/lib/text/textStylePresets';
import {
  layerStylePresetPaletteCommandMeta,
  lookPresetPaletteCommandMeta,
  textStylePresetPaletteCommandMeta,
} from './presetPaletteCommands';

describe('preset palette command metadata', () => {
  it('describes look presets with nested adjustment search terms', () => {
    const preset = getPreset('portra-soft');
    if (!preset) {
      throw new Error('Expected Portra Soft preset');
    }

    expect(lookPresetPaletteCommandMeta(preset, true)).toMatchObject({
      enabled: true,
      group: 'Look Presets',
      id: 'preset:look:portra-soft',
      title: 'Apply Portra Soft Look',
    });
    expect(lookPresetPaletteCommandMeta(preset, true).keywords).toContain('Film Grain');
    expect(lookPresetPaletteCommandMeta(preset, true).keywords).toContain('6 nodes');
  });

  it('explains unavailable look preset commands', () => {
    const preset = getPreset('vivid');
    if (!preset) {
      throw new Error('Expected Vivid preset');
    }

    expect(lookPresetPaletteCommandMeta(preset, false)).toMatchObject({
      disabledReason: 'Select a non-group layer first',
      enabled: false,
      title: 'Apply Vivid Look',
    });
  });

  it('describes layer effects presets with nested style search terms', () => {
    const preset = getLayerStylePreset('gold-foil');
    if (!preset) {
      throw new Error('Expected Gold Foil preset');
    }

    const meta = layerStylePresetPaletteCommandMeta(preset, true);

    expect(meta).toMatchObject({
      enabled: true,
      group: 'Layer Effects Presets',
      id: 'preset:fx:gold-foil',
      title: 'Apply Gold Foil FX',
    });
    expect(meta.keywords).toContain('Bevel & Emboss');
    expect(meta.keywords).toContain('4 layer effects');
  });

  it('describes Type Style presets with typography summary search terms', () => {
    const preset = getTextStylePreset('text-poster');
    if (!preset) {
      throw new Error('Expected Poster Type Style preset');
    }

    const meta = textStylePresetPaletteCommandMeta(preset, true);

    expect(meta).toMatchObject({
      enabled: true,
      group: 'Type Style Presets',
      id: 'preset:type:text-poster',
      title: 'Apply Poster Type Style',
    });
    expect(meta.keywords).toContain('Display');
    expect(meta.keywords).toContain('96 px Bold');
  });
});
