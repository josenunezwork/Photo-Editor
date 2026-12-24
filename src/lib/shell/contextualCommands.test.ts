import { describe, expect, it } from 'vitest';

import type { PaletteCommand } from '@/lib/command/commandPaletteCore';

import { MAX_CONTEXTUAL_COMMANDS, resolveContextualCommands, type ContextualEditorContext } from './contextualCommands';

const PHOTO: ContextualEditorContext = {
  activeLayerLocked: false,
  activeLayerType: 'raster',
  dirty: true,
  hasDocument: true,
  hasSelection: false,
  isFreshBlankCanvas: false,
};

const IDS = [
  'editor.edit.content-aware-fill', 'editor.layer.add-mask-from-selection', 'editor.select.feather',
  'editor.image.crop-to-selection', 'editor.select.invert', 'editor.select.none',
  'editor.image.auto-contrast', 'editor.image.auto-color', 'editor.image.auto-white-balance', 'preset:look:vivid',
  'editor.window.focus-properties-panel', 'editor.layer.center-layer-in-canvas', 'editor.layer.vector-path-to-selection',
  'editor.layer.rasterize-vector-layer', 'editor.layer.duplicate-layer', 'editor.file.save-project', 'editor.file.export-as',
];

function offered(change: Partial<ContextualEditorContext>, ids: readonly string[] = IDS): string[] {
  const commands = ids.map((id): PaletteCommand => ({ enabled: true, group: '', id, run: () => undefined, title: id }));
  return resolveContextualCommands({ ...PHOTO, ...change }, commands).map((suggestion) => suggestion.command.id);
}

describe('resolveContextualCommands', () => {
  it('seats fill, mask and feather for a selection and keeps the other selection steps behind them', () => {
    expect(offered({ hasSelection: true })).toEqual(IDS.slice(0, 6));
  });

  it('never offers a selection step that would refuse or do nothing', () => {
    expect(offered({ activeLayerType: 'vector', hasSelection: true })).not.toContain('editor.edit.content-aware-fill');
    expect(offered({ hasSelection: true, selectionCoversCanvas: true })).toEqual([
      'editor.layer.add-mask-from-selection', 'editor.select.feather', 'editor.select.none',
    ]);
  });

  it('offers a shape its own steps and no photo correction, whatever was run last', () => {
    for (const newestChangeLabel of [null, 'Auto Contrast', 'Apply Vivid']) {
      const ids = offered({ activeLayerType: 'vector', newestChangeLabel });
      expect(ids.slice(0, MAX_CONTEXTUAL_COMMANDS)).toEqual([
        'editor.window.focus-properties-panel', 'editor.layer.center-layer-in-canvas', 'editor.layer.vector-path-to-selection',
      ]);
      expect(ids.filter((id) => id.startsWith('editor.image.auto-') || id.startsWith('preset:'))).toEqual([]);
    }
  });

  it('fills an empty seat from the general steps, and lists none of them past the seats', () => {
    expect(offered({ activeLayerType: 'vector', dirty: false }, ['editor.layer.duplicate-layer', 'editor.file.export-as']))
      .toEqual(['editor.layer.duplicate-layer', 'editor.file.export-as']);
    expect(offered({ activeLayerType: 'vector', dirty: false })).not.toContain('editor.file.export-as');
  });
});
