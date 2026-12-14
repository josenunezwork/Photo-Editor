import { beforeEach, describe, expect, it } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { historyIconForCommand } from '@/state/history';
import { isLayerCountHistoryLabel, layerCountHistoryLabel } from '@/state/layerStateHelpers';

beforeEach(() => {
  useEditorStore.setState({ resourceBridge: null });
  useEditorStore.getState().setDocument(null);
});

function load(layers: Layer[], selected: Layer[]): void {
  const active = selected.at(-1) ?? layers[0]!;
  useEditorStore.getState().setDocument(createDocument({ name: 'Labels', width: 8, height: 8, layers, activeLayerId: active.id }));
  useEditorStore.setState({ activeLayerId: active.id, selectedLayerIds: selected.map((layer) => layer.id) });
}

function rasters(count: number): Layer[] {
  return Array.from({ length: count }, (_, index) => createRasterLayer({ name: `Layer ${index + 1}`, width: 8, height: 8 }));
}

function newestCommand() {
  const command = useEditorStore.getState().history.undoStack.at(-1);
  expect(command).toBeDefined();
  return command!;
}

describe('layer count history labels', () => {
  it('names every duplicated root when three layers are selected', () => {
    const layers = rasters(3);
    load(layers, layers);
    useEditorStore.getState().duplicateActiveLayer();
    expect(useEditorStore.getState().document?.layers).toHaveLength(6);
    const command = newestCommand();
    expect(command.label).toBe('Duplicate 3 layers');
    expect(historyIconForCommand(command)).toBe('layer');
  });

  it('keeps the single-layer duplicate label', () => {
    const layers = rasters(3);
    load(layers, [layers[1]!]);
    useEditorStore.getState().duplicateActiveLayer();
    const command = newestCommand();
    expect(command.label).toBe('Duplicate layer');
    expect(historyIconForCommand(command)).toBe('layer');
  });

  it('names a two-layer delete', () => {
    const layers = rasters(3);
    load(layers, [layers[0]!, layers[2]!]);
    useEditorStore.getState().deleteActiveLayer();
    expect(useEditorStore.getState().document?.layers).toHaveLength(1);
    const command = newestCommand();
    expect(command.label).toBe('Delete 2 layers');
    expect(historyIconForCommand(command)).toBe('layer');
  });

  it('keeps the single label when the selection is ignored', () => {
    const layers = rasters(3);
    load(layers, layers);
    useEditorStore.getState().duplicateActiveLayer({}, false);
    expect(useEditorStore.getState().document?.layers).toHaveLength(4);
    expect(newestCommand().label).toBe('Duplicate layer');
  });

  it('counts roots, not the children of a duplicated group', () => {
    const group = createGroupLayer({ name: 'Group', width: 8, height: 8 });
    const first = createRasterLayer({ name: 'First', width: 8, height: 8, parentId: group.id });
    const second = createRasterLayer({ name: 'Second', width: 8, height: 8, parentId: group.id });
    load([group, first, second], [group]);
    useEditorStore.getState().duplicateActiveLayer();
    expect(useEditorStore.getState().document?.layers).toHaveLength(6);
    expect(newestCommand().label).toBe('Duplicate layer');
  });

  it('builds and recognises both forms only', () => {
    expect(layerCountHistoryLabel('Duplicate', 1)).toBe('Duplicate layer');
    expect(layerCountHistoryLabel('Duplicate', 0)).toBe('Duplicate layer');
    expect(layerCountHistoryLabel('Delete', 4)).toBe('Delete 4 layers');
    expect(isLayerCountHistoryLabel('Duplicate layer', 'Duplicate')).toBe(true);
    expect(isLayerCountHistoryLabel('Duplicate 3 layers', 'Duplicate')).toBe(true);
    expect(isLayerCountHistoryLabel('Delete 12 layers', 'Delete')).toBe(true);
    expect(isLayerCountHistoryLabel('Duplicate layer style', 'Duplicate')).toBe(false);
    expect(isLayerCountHistoryLabel('Delete layer mask', 'Delete')).toBe(false);
    expect(isLayerCountHistoryLabel('Delete 3 layers', 'Duplicate')).toBe(false);
    expect(isLayerCountHistoryLabel('Duplicate 1 layers', 'Duplicate')).toBe(false);
    expect(isLayerCountHistoryLabel('Duplicate 0 layers', 'Duplicate')).toBe(false);
    expect(isLayerCountHistoryLabel('Duplicate 03 layers', 'Duplicate')).toBe(false);
  });
});
