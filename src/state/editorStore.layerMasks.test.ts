import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type SelectionCombineMode } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from './editorStore';
import { updateMovedLayerOffsets } from '@/ui/canvas/hooks/gestureGeometry';

const masks = new Map<string, Float32Array>();
const backups = new Map<string, Float32Array>();
const pixels = new Map<string, number[]>();
const pixelBackups = new Map<string, number[]>();
const bridge = {
  createMask: vi.fn((layer, fill) => masks.set(layer.id, new Float32Array(2).fill(fill))),
  uploadMask: vi.fn((id, _w, _h, data) => masks.set(id, data.slice())),
  deleteMask: vi.fn(id => masks.delete(id)),
  copyMask: vi.fn((id, backup) => backups.set(backup, masks.get(id)!.slice())),
  restoreMask: vi.fn((backup, id) => masks.set(id, backups.get(backup)!.slice())),
  copyLayer: vi.fn((id, backup) => pixelBackups.set(backup, [...pixels.get(id)!])),
  restoreLayer: vi.fn((backup, id) => pixels.set(id, [...pixelBackups.get(backup)!])),
  applyMask: vi.fn(id => { pixels.set(id, pixels.get(id)!.map((alpha, i) => alpha * masks.get(id)![i]!)); masks.delete(id); }),
  readMaskPixels: vi.fn(layer => { const mask = masks.get(layer.id); return mask ? { width: 2, height: 1,
    data: Uint8Array.from(Array.from(mask).flatMap(v => [v * 255, v * 255, v * 255, 255])) } : null; }),
  disposeBackup: vi.fn(),
  invalidateEffectCache: vi.fn(),
  invalidateEffectCaches: vi.fn(),
} satisfies Partial<LayerResourceBridge>;
const state = () => useEditorStore.getState();
const layer = (id = 'a') => state().document!.layers.find(layer => layer.id === id)!;

beforeEach(() => {
  vi.clearAllMocks(); masks.clear(); backups.clear(); pixels.clear(); pixelBackups.clear();
  state().setDocument(createDocument({ name: 'Masks', width: 2, height: 1, activeLayerId: 'a',
    layers: ['a', 'b'].map(id => createRasterLayer({ id, name: id, width: 2, height: 1 })) }));
  state().setResourceBridge(bridge as unknown as LayerResourceBridge);
  pixels.set('a', [0.8, 0.4]);
});

describe('layer mask history', () => {
  it.each(['white', 'black', 'selection', 'selection-inverted'] as const)('creates %s with one command and exact Undo/Redo', fill => {
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0.25])));
    const before = state().document;
    const count = state().history.undoStack.length;
    state().addLayerMask(fill);
    expect(state().history.undoStack).toHaveLength(count + 1);
    expect(masks.get('a')).toEqual(new Float32Array(fill === 'white' ? [1, 1] : fill === 'black' ? [0, 0] : fill === 'selection' ? [1, 0.25] : [0, 0.75]));
    const created = masks.get('a')!.slice();
    expect(state().activeEditTarget).toEqual({ kind: 'mask', layerId: 'a' });
    state().undo(); expect(state().document).toBe(before); expect(masks.has('a')).toBe(false);
    state().redo(); expect(masks.get('a')).toEqual(created);
  });

  it('refuses selection-mask publication when no selection exists or allocation fails', () => {
    const before = state().document;
    state().addLayerMask('selection-inverted');
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
    bridge.createMask.mockImplementationOnce(() => { throw new Error('allocation failed'); });
    expect(() => state().addLayerMask('white')).toThrow('allocation failed');
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(0);
  });

  it.each([{ inverted: true }, { feather: 12 }, { density: 0.35 }])('retains raw mask bytes and undoes live property %j', properties => {
    state().addLayerMask('white'); const before = state().document; const raw = masks.get('a')!.slice();
    state().setLayerMaskProperties('a', properties);
    expect(layer().maskProperties).toMatchObject(properties);
    expect(state().history.undoStack).toHaveLength(2); expect(masks.get('a')).toEqual(raw);
    state().undo(); expect(state().document).toBe(before); expect(masks.get('a')).toEqual(raw);
    state().redo(); expect(layer().maskProperties).toMatchObject(properties);
  });

  it('disables and deletes masks with exact Undo', () => {
    state().addLayerMask('black'); const before = state().document; const raw = masks.get('a')!.slice();
    state().toggleLayerMaskEnabled('a'); expect(layer().maskEnabled).toBe(false);
    state().undo(); expect(state().document).toBe(before);
    state().deleteLayerMask('a'); expect(layer().hasMask).toBe(false); expect(masks.has('a')).toBe(false);
    state().undo(); expect(state().document).toBe(before); expect(masks.get('a')).toEqual(raw);
    expect(state().activeEditTarget).toEqual({ kind: 'mask', layerId: 'a' });
  });

  it('restores both the native pixels and original mask after Apply and replays exactly', () => {
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0.25])));
    state().addLayerMask('selection'); const before = state().document;
    state().applyLayerMask('a'); expect(pixels.get('a')).toEqual([0.8, 0.1]); expect(layer().hasMask).toBe(false);
    state().undo(); expect(state().document).toBe(before); expect(pixels.get('a')).toEqual([0.8, 0.4]); expect(masks.get('a')).toEqual(new Float32Array([1, 0.25]));
    state().redo(); expect(pixels.get('a')).toEqual([0.8, 0.1]);
  });

  it.each(['replace', 'add', 'subtract', 'intersect'] satisfies SelectionCombineMode[])('combines a mask selection with %s and exact Undo', mode => {
    state().addLayerMask('white'); masks.set('a', new Float32Array([1, 0]));
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([0, 1])));
    const before = state().document; const count = state().history.undoStack.length;
    expect(state().selectFromActiveLayerMask(mode)).toBe('applied');
    const values = mode === 'replace' ? [1, 0] : mode === 'add' ? [1, 1] : mode === 'subtract' ? [0, 1] : [0, 0];
    expect(state().document?.selection?.data ?? new Float32Array(2)).toEqual(new Float32Array(values));
    expect(state().history.undoStack).toHaveLength(count + 1);
    state().undo(); expect(state().document).toBe(before);
  });

  it('copies and replaces masks on another layer in one entry, undoing exact resources and properties', () => {
    state().addLayerMask('white'); state().setLayerMaskProperties('a', { inverted: true, density: 0.7 });
    const before = state().document; const count = state().history.undoStack.length;
    state().copyLayerMask('a', 'b'); expect(masks.get('b')).toEqual(new Float32Array([1, 1]));
    expect(layer('b').maskProperties).toMatchObject({ inverted: true, density: 0.7 });
    expect(state().history.undoStack).toHaveLength(count + 1);
    state().undo(); expect(state().document).toBe(before); expect(masks.has('b')).toBe(false);
    state().redo(); masks.set('b', new Float32Array([0, 0]));
    const prior = state().document; state().copyLayerMask('a', 'b');
    state().undo(); expect(state().document).toBe(prior); expect(masks.get('b')).toEqual(new Float32Array([0, 0]));
  });

  it('unlinks mask and pixel movement independently, preserving each gesture in one command', () => {
    state().addLayerMask('white'); const linked = state().document;
    state().toggleLayerMaskLinked('a'); expect(layer().maskLinked).toBe(false);
    state().undo(); expect(state().document).toBe(linked); state().redo();
    for (const maskTarget of [undefined, 'a']) {
      const before = state().document!; const count = state().history.undoStack.length;
      const after = updateMovedLayerOffsets(before, { a: { x: 0, y: 0 } }, 3, 2, maskTarget);
      state().commitDocumentChange('Move', before, after);
      expect(layer().offset).toEqual(maskTarget ? { x: 0, y: 0 } : { x: 3, y: 2 });
      expect(layer().maskProperties?.offset).toEqual(maskTarget ? { x: 3, y: 2 } : { x: -3, y: -2 });
      expect(state().history.undoStack).toHaveLength(count + 1);
      state().undo(); expect(state().document).toBe(before);
    }
  });
});
