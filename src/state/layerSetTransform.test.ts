import { afterEach, expect, it, vi } from 'vitest';

import { rotationMap } from '@/lib/layer/layerSetTransform';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer } from '@/model/Layer';

import { registerPendingRasterCommit, useEditorStore, type LayerResourceBridge } from './editorStore';
import { commitLayerSetMap } from './layerSetTransform';

afterEach(() => { useEditorStore.setState({ resourceBridge: null }); });

/** `groups` masked groups inside one another around a single pixel layer. */
function open(side: number, groups: number) {
  const calls: string[] = [];
  const bridge = {
    copyMask: (id: string) => { calls.push('copy ' + id); }, bakeMaskPlacement: () => { calls.push('write'); return true; },
    replaceMask: vi.fn(), disposeBackup: vi.fn(), disposeLayer: vi.fn(),
  };
  useEditorStore.setState({ resourceBridge: bridge as unknown as LayerResourceBridge });
  const nest = Array.from({ length: groups }, (_, index) => ({
    ...createGroupLayer({ id: 'g' + index, name: 'g', width: side, height: side }), hasMask: true, parentId: index === 0 ? null : 'g' + (index - 1),
  }));
  const paint = { ...createRasterLayer({ id: 'paint', name: 'paint', width: 10, height: 10 }), parentId: 'g' + (groups - 1) };
  useEditorStore.getState().setDocument(createDocument({ id: 'd' + side, name: 'd', width: side, height: side, activeLayerId: 'g0', layers: [paint, ...nest] }));
  return calls;
}

it('refuses whole, and says so, when copies of the masks would not fit in memory', () => {
  const calls = open(6_000, 20);
  const before = useEditorStore.getState().document;
  expect(commitLayerSetMap('Free transform', rotationMap({ x: 5, y: 5 }, 1))).toBe(false);
  expect(calls).toEqual([]);
  expect(useEditorStore.getState().document).toBe(before);
  expect(useEditorStore.getState().history.undoStack).toHaveLength(0);
  expect(useEditorStore.getState().documentByteAdmissionWarning?.message).toBeTruthy();
});

it('lands a stroke still being written before it copies the mask that stroke painted', () => {
  const calls = open(20, 1);
  registerPendingRasterCommit(() => { calls.push('stroke'); });
  expect(commitLayerSetMap('Free transform', rotationMap({ x: 5, y: 5 }, 1))).toBe(true);
  expect(calls).toEqual(['stroke', 'copy g0', 'write']);
});

it('still turns a masked group in a large photo', () => {
  const calls = open(12_000, 1);
  expect(commitLayerSetMap('Free transform', rotationMap({ x: 5, y: 5 }, 1))).toBe(true);
  expect(calls).toEqual(['copy g0', 'write']);
});
