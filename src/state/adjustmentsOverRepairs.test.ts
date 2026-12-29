import { beforeEach, describe, expect, it } from 'vitest';

import { getPreset } from '@/engine/ops/presets';
import { lookSeenOn } from '@/lib/effect/lookOnLayer';
import { putLookOn } from '@/lib/effect/putLookOn';
import { REPAIR_LAYER_NAMES } from '@/lib/layer/repairLayerNames';
import { replaceLayers } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';

import { useEditorStore } from './editorStore';

const store = () => useEditorStore.getState();
const size = { width: 64, height: 64 };
const names = () => store().document!.layers.map(({ name }) => name);

/** A photo as Restore Old Photo leaves it: the repairs in a group above it, and the photo current. */
function openRestored(...above: ReturnType<typeof createRasterLayer>[]) {
  store().newDocument(64, 64, 'white');
  const { document } = store(), photo = document!.layers[0]!, group = createGroupLayer({ name: 'Restore Old Photo', ...size });
  const inside = [createRasterLayer({ name: REPAIR_LAYER_NAMES.dust, ...size, parentId: group.id }), createRasterLayer({ name: REPAIR_LAYER_NAMES.lines, ...size, parentId: group.id }), createAdjustmentLayer({ name: 'Yellowing', ...size, effects: [], parentId: group.id })];
  const restored = replaceLayers(document!, [photo, group, ...inside, ...above], photo.id);
  useEditorStore.setState({ document: restored, activeLayerId: photo.id, selectedLayerIds: [photo.id] });
  return { photo, group, restored };
}

describe('an adjustment on a photo with repairs over it', () => {
  beforeEach(() => { useEditorStore.setState({ resourceBridge: null }); });

  it('goes above the repairs, so that no mended mark shows again, and one Undo takes it back', () => {
    const { photo, group, restored } = openRestored();
    store().addEffectToActiveLayer('exposure');
    const after = store().document!, over = after.layers.find(({ id }) => id === after.activeLayerId)!;
    expect(after.layers.indexOf(over)).toBe(after.layers.findIndex(({ name }) => name === REPAIR_LAYER_NAMES.lines) + 1);
    expect(over).toMatchObject({ type: 'adjustment', parentId: group.id });
    expect(over.effects.map(({ type }) => type)).toEqual(['exposure']);
    expect(after.layers.find(({ id }) => id === photo.id)!.effects).toEqual([]);
    expect(after.revision).toBe(restored.revision + 1);
    expect(store().selectedLayerIds).toEqual([over.id]);
    store().addEffectToActiveLayer('curves');
    expect(store().document!.layers).toHaveLength(after.layers.length);
    store().undo();
    store().undo();
    expect(store().document!.layers).toEqual(restored.layers);
    expect(store().selectedLayerIds).toEqual([photo.id]);
  });

  it('puts a look over the repairs, finds it there again, and changes it for the next look', () => {
    const { photo, group } = openRestored();
    for (const id of ['vintage', 'sepia']) {
      expect(putLookOn(getPreset(id)!)).toBe('');
      const after = store().document!;
      expect(names()).toEqual([photo.name, 'Restore Old Photo', REPAIR_LAYER_NAMES.dust, REPAIR_LAYER_NAMES.lines, 'Yellowing', getPreset(id)!.label]);
      expect(after.layers.at(-1)!.parentId).toBe(group.id);
      expect(after.activeLayerId).toBe(photo.id);
      expect(lookSeenOn(after, photo.id)?.preset.id).toBe(id);
    }
    expect(putLookOn(null, 1, 'Take off')).toBe('');
    expect(names()).toHaveLength(5);
  });

  it('goes above a filled place that lies over the group, also as an adjustment layer', () => {
    openRestored(createRasterLayer({ name: REPAIR_LAYER_NAMES.removal, ...size }));
    store().addAdjustmentLayer('exposure');
    expect(names().slice(-2)).toEqual([REPAIR_LAYER_NAMES.removal, 'Exposure']);
  });

  it('stays on the photo where another picture lies between it and the repairs', () => {
    const { photo } = openRestored();
    const { document } = store(), layers = [...document!.layers];
    layers.splice(1, 0, createRasterLayer({ name: 'Second photo', ...size }));
    useEditorStore.setState({ document: replaceLayers(document!, layers, photo.id) });
    store().addEffectToActiveLayer('exposure');
    expect(store().document!.layers.find(({ id }) => id === photo.id)!.effects).toHaveLength(1);
  });

  it.each(['under the photo', 'laid round the product'])('leaves a white background %s white', (where) => {
    const { photo, restored } = openRestored();
    const fill = { id: 'fill', type: 'color-fill' as const, enabled: true, params: { color: '#ffffff', opacity: 1 } };
    const removal = createRasterLayer({ name: REPAIR_LAYER_NAMES.removal, ...size });
    const layers = where === 'under the photo'
      ? [createRasterLayer({ name: 'White Background', ...size }), photo, removal]
      : [photo, createAdjustmentLayer({ name: photo.name, ...size, effects: [fill] }), removal];
    const open = () => useEditorStore.setState({ document: replaceLayers(restored, layers, photo.id), activeLayerId: photo.id, selectedLayerIds: [photo.id] });
    const onPhoto = () => store().document!.layers.find(({ id }) => id === photo.id)!.effects.map(({ type }) => type);
    open();
    store().addEffectToActiveLayer('exposure');
    expect(names()).toEqual(layers.map(({ name }) => name));
    expect(onPhoto()).toEqual(['exposure']);
    open();
    expect(putLookOn(getPreset('sepia')!)).toBe('');
    expect(lookSeenOn(store().document!, photo.id)?.preset.id).toBe('sepia');
    expect(names().at(-1)).toBe(REPAIR_LAYER_NAMES.removal);
  });

  it('is seen while the group of the repairs is hidden', () => {
    const { photo, group, restored } = openRestored();
    useEditorStore.setState({ document: replaceLayers(restored, restored.layers.map((layer) => layer === group ? { ...layer, visible: false } : layer), photo.id) });
    store().addEffectToActiveLayer('exposure');
    expect(store().document!.layers.find(({ id }) => id === photo.id)!.effects).toHaveLength(1);
  });
});
