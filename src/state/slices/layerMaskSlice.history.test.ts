import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { historyIconForCommand } from '@/state/history';

const bridge = {
  createLayer: vi.fn(),
  disposeLayer: vi.fn(),
  createMask: vi.fn(),
  uploadMask: vi.fn(),
  deleteMask: vi.fn(),
  copyMask: vi.fn(),
  restoreMask: vi.fn(),
  disposeBackup: vi.fn(),
  invalidateEffectCache: vi.fn(),
  invalidateEffectCaches: vi.fn(),
} satisfies Partial<LayerResourceBridge>;

const state = () => useEditorStore.getState();
const labels = () => state().history.undoStack.map((command) => command.label);
const icon = (label: string) => historyIconForCommand({ label, do: () => {}, undo: () => {} });

beforeEach(() => {
  vi.clearAllMocks();
  state().setDocument(createDocument({ name: 'Masks', width: 2, height: 1, activeLayerId: 'a',
    layers: [createRasterLayer({ id: 'a', name: 'a', width: 2, height: 1 })] }));
  state().setResourceBridge(bridge as unknown as LayerResourceBridge);
  state().addLayerMask('white');
});

describe('layer mask History labels', () => {
  it('names the state the mask eye moves to, both ways, with the mask icon', () => {
    state().toggleLayerMaskEnabled('a');
    state().toggleLayerMaskEnabled('a');

    expect(labels().slice(-2)).toEqual(['Disable layer mask', 'Enable layer mask']);
    expect(icon('Toggle layer mask')).toBe('mask');
    expect(labels().slice(-2).map(icon)).toEqual(['mask', 'mask']);
  });

  it('says Unlink when it unlinks and Link when it links', () => {
    expect(state().document!.layers[0]!.maskLinked).toBe(true);
    state().toggleLayerMaskLinked('a');
    state().toggleLayerMaskLinked('a');

    expect(labels().slice(-2)).toEqual(['Unlink layer mask', 'Link layer mask']);
    expect(labels().slice(-2).map(icon)).toEqual(['mask', 'mask']);
  });

  it('names the one property a feather or density edit changes', () => {
    state().setLayerMaskProperties('a', { feather: 4 });
    state().setLayerMaskProperties('a', { density: 0.5 });
    state().setLayerMaskProperties('a', { feather: 2, density: 0.25 });

    expect(labels().slice(-3)).toEqual(['Feather layer mask', 'Layer mask density', 'Change layer mask']);
    expect(icon('Change mask properties')).toBe('mask');
    expect(labels().slice(-3).map(icon)).toEqual(['mask', 'mask', 'mask']);
  });

  it('names a group expand or collapse, with the layer icon', () => {
    const group = createGroupLayer({ collapsed: false, id: 'group', name: 'Group', width: 2, height: 1 });
    const child = createRasterLayer({ id: 'child', name: 'Child', parentId: group.id, width: 2, height: 1 });
    state().setDocument(createDocument({ name: 'Groups', width: 2, height: 1, layers: [group, child] }));

    state().toggleGroupCollapsed('group');
    state().toggleGroupCollapsed('group');

    expect(labels()).toEqual(['Collapse group', 'Expand group']);
    expect(icon('Toggle group')).toBe('layer');
    expect(labels().map(icon)).toEqual(['layer', 'layer']);
  });
});
