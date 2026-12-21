import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { historyIconForCommand } from '@/state/history';
import { layerMaskCreateOptions, layerMaskEditLockedReason } from '@/lib/layer/layerMaskActions';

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

describe('layer mask commands on a locked layer', () => {
  const lockedMaskDocument = (lockGroup: boolean) => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 1, locked: lockGroup });
    const masked = { ...createRasterLayer({ id: 'masked', name: 'Masked', parentId: 'group', width: 2, height: 1, locked: !lockGroup }),
      hasMask: true, maskEnabled: true, maskLinked: true };
    const bare = createRasterLayer({ id: 'bare', name: 'Bare', parentId: 'group', width: 2, height: 1, locked: !lockGroup });
    return createDocument({ name: 'Locked', width: 2, height: 1, activeLayerId: 'bare', layers: [group, masked, bare] });
  };

  it.each([false, true])('refuses every mask edit and pushes no History (locked group: %s)', (lockGroup) => {
    state().setDocument(lockedMaskDocument(lockGroup));
    vi.clearAllMocks();
    const before = state().document;
    const undoDepth = state().history.undoStack.length;

    state().addLayerMask('white');
    state().deleteLayerMask('masked');
    state().toggleLayerMaskEnabled('masked');
    state().setLayerMaskProperties('masked', { inverted: true, feather: 3, density: 0.5 });
    state().toggleLayerMaskLinked('masked');
    expect(state().beginMaskPropertiesDraft('masked')).toEqual({ status: 'refused' });

    expect(state().document).toBe(before);
    expect(state().history.undoStack.length).toBe(undoDepth);
    expect(bridge.createMask).not.toHaveBeenCalled();
    expect(bridge.deleteMask).not.toHaveBeenCalled();
    expect(bridge.copyMask).not.toHaveBeenCalled();
  });

  it('refuses to paste or copy a mask onto a layer inside a locked group', () => {
    const group = createGroupLayer({ id: 'group', name: 'Group', width: 2, height: 1, locked: true });
    const child = createRasterLayer({ id: 'child', name: 'Child', parentId: 'group', width: 2, height: 1 });
    const source = { ...createRasterLayer({ id: 'src', name: 'Source', width: 2, height: 1 }), hasMask: true, maskEnabled: true, maskLinked: true };
    state().setDocument(createDocument({ name: 'Paste', width: 2, height: 1, activeLayerId: 'src', layers: [group, child, source] }));
    const readMaskPixels = vi.fn(() => ({ width: 2, height: 1, data: new Uint8Array([255, 0, 0, 255, 255, 0, 0, 255]) }));
    state().setResourceBridge({ ...bridge, readMaskPixels, uploadMaskTopDown: vi.fn() } as unknown as LayerResourceBridge);
    state().copyLayerMaskToClipboard('src');
    expect(state().maskClipboard).not.toBeNull();
    vi.clearAllMocks();
    const before = state().document;
    const undoDepth = state().history.undoStack.length;

    state().pasteLayerMask('child');
    state().copyLayerMask('src', 'child');

    expect(state().document).toBe(before);
    expect(state().history.undoStack.length).toBe(undoDepth);
    expect(bridge.createMask).not.toHaveBeenCalled();
  });

  it('greys out the add-mask choices with the plain locked reason', () => {
    const document = lockedMaskDocument(false);
    const bare = document.layers.find((layer) => layer.id === 'bare')!;
    expect(layerMaskCreateOptions(bare, true, document).map((option) => option.disabledReason)).toEqual(Array(4).fill('Unlock the layer first'));
    const inGroup = lockedMaskDocument(true);
    const child = inGroup.layers.find((layer) => layer.id === 'bare')!;
    expect(layerMaskCreateOptions(child, true, inGroup).map((option) => option.disabledReason)).toEqual(Array(4).fill('Unlock the group first'));
    expect(layerMaskEditLockedReason(inGroup, child)).toBe('Unlock the group first');
    expect(layerMaskEditLockedReason(inGroup, inGroup.layers[0]!)).toBe('Unlock the layer first');
  });
});
