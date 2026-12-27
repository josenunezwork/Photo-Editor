import { describe, expect, it } from 'vitest';
import { createRasterLayer, createTextContent } from '@/model/Layer';
import { askEditorCommands } from './askEditorCommands';
import type { PaletteCommand } from './commandPaletteCore';
import { readLayerCommandId, type LayerPage } from './layerNames';

const command = (id: string, title: string, group = 'Layer'): PaletteCommand => ({ id, title, group, enabled: true, run: () => undefined });
const commands = [command('editor.layer.delete-layer', 'Delete Layer'), command('editor.layer.align-layer-left', 'Align Layer Left'),
  command('editor.layer.toggle-layer-lock', 'Lock Layer'), command('editor.edit.move-a-thing', 'Move a Thing', 'Edit')];
const layer = (id: string, name: string, size: number, more = {}) => ({ ...createRasterLayer({ id, name, width: size, height: size }), ...more });
const page: LayerPage = { width: 1000, height: 1000, activeLayerId: 'photo', layers: [
  layer('photo', 'lamp.jpg', 1000), layer('words', 'Text', 1000, { text: { ...createTextContent(1000, 1000), content: 'Summer Sale' } }),
  layer('low', 'Badge', 100), layer('high', 'Badge', 100), layer('held', 'Logo', 100, { locked: true })] };
const offers = (words: string) => askEditorCommands(commands, words, true, page).map(({ id, enabled }) => ({ ...readLayerCommandId(id), enabled }));

describe('a layer called by its name', () => {
  it('deletes the layer that was named, not the active one', () => {
    expect(offers('delete the headline')).toEqual([{ commandId: 'editor.layer.delete-layer', layerId: 'words', enabled: true }]);
  });
  it('offers both layers of one name, the upper one first', () => {
    expect(offers('delete the badge').map(({ layerId }) => layerId)).toEqual(['high', 'low']);
  });
  it('does not move a locked layer, and offers to unlock it', () => {
    expect(offers('move the logo to the left')).toEqual([{ commandId: 'editor.layer.align-layer-left', layerId: 'held', enabled: false },
      { commandId: 'editor.layer.toggle-layer-lock', layerId: 'held', enabled: true }]);
  });
  it('leaves a thing in the photo to Move a Thing, also when the file is called after it', () => {
    for (const words of ['move the lamp to the left', 'move the cup to the left']) expect(offers(words)).toEqual([{ commandId: 'editor.edit.move-a-thing', layerId: null, enabled: true }]);
  });
});
