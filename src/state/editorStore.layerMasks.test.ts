import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createAdjustmentNode } from '@/engine/ops/registry';
import { isTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type SelectionCombineMode } from '@/model/Selection';
import { registerPendingRasterCommit, useEditorStore, type LayerResourceBridge } from './editorStore';
import { updateMovedLayerOffsets } from '@/ui/canvas/hooks/gestureGeometry';

const masks = new Map<string, Float32Array>();
const backups = new Map<string, Float32Array>();
const pixels = new Map<string, number[]>();
const pixelBackups = new Map<string, number[]>();
const bridge = {
  createLayer: vi.fn<LayerResourceBridge['createLayer']>(),
  disposeLayer: vi.fn<LayerResourceBridge['disposeLayer']>(),
  createMask: vi.fn<LayerResourceBridge['createMask']>((layer, fill) => masks.set(layer.id, new Float32Array(2).fill(fill))),
  uploadMask: vi.fn<LayerResourceBridge['uploadMask']>((id, _w, _h, data) => masks.set(id, data.slice())),
  deleteMask: vi.fn<LayerResourceBridge['deleteMask']>(id => masks.delete(id)),
  copyMask: vi.fn<LayerResourceBridge['copyMask']>((id, backup) => backups.set(backup, masks.get(id)!.slice())),
  restoreMask: vi.fn<LayerResourceBridge['restoreMask']>((backup, id) => masks.set(id, backups.get(backup)!.slice())),
  copyLayer: vi.fn<LayerResourceBridge['copyLayer']>((id, backup) => pixelBackups.set(backup, [...pixels.get(id)!])),
  restoreLayer: vi.fn<LayerResourceBridge['restoreLayer']>((backup, id) => pixels.set(id, [...pixelBackups.get(backup)!])),
  applyMask: vi.fn<LayerResourceBridge['applyMask']>(id => { pixels.set(id, pixels.get(id)!.map((alpha, i) => alpha * masks.get(id)![i]!)); masks.delete(id); }),
  readMaskPixels: vi.fn<NonNullable<LayerResourceBridge['readMaskPixels']>>(layer => { const mask = masks.get(layer.id); return mask ? { width: 2, height: 1,
    data: Uint8Array.from(Array.from(mask).flatMap(v => [v * 255, v * 255, v * 255, 255])) } : null; }),
  disposeBackup: vi.fn(),
  invalidateEffectCache: vi.fn(),
  invalidateEffectCaches: vi.fn(),
} satisfies Partial<LayerResourceBridge>;
const state = () => useEditorStore.getState();
const layer = (id = 'a') => state().document!.layers.find(layer => layer.id === id)!;

function deferredReadback() {
  type Pixels = { width: number; height: number; data: Uint8Array };
  let resolve!: (pixels: Pixels) => void;
  const promise = new Promise<Pixels>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  state().maskClipboard = null;
  vi.clearAllMocks(); masks.clear(); backups.clear(); pixels.clear(); pixelBackups.clear();
  state().setDocument(createDocument({ name: 'Masks', width: 2, height: 1, activeLayerId: 'a',
    layers: ['a', 'b'].map(id => createRasterLayer({ id, name: id, width: 2, height: 1 })) }));
  state().setResourceBridge(bridge as unknown as LayerResourceBridge);
  pixels.set('a', [0.8, 0.4]);
});

describe('layer mask history', () => {
  it('waits for effective mask readback before publishing one undoable selection', async () => {
    state().addLayerMask('white');
    state().setLayerMaskProperties('a', { inverted: true });
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0])));
    const before = state().document;
    const history = state().history;
    const readback = deferredReadback();
    const readEffectiveMaskPixelsAsync = vi.fn(() => readback.promise);
    state().setResourceBridge({ ...state().resourceBridge!, readEffectiveMaskPixelsAsync });

    const operation = state().selectFromActiveLayerMask();

    expect(readEffectiveMaskPixelsAsync).toHaveBeenCalledTimes(1);
    expect(bridge.readMaskPixels).not.toHaveBeenCalled();
    expect(state().document).toBe(before);
    expect(state().history).toBe(history);

    readback.resolve({ width: 2, height: 1, data: Uint8Array.of(0, 0, 0, 255, 128, 128, 128, 255) });
    expect(await operation).toBe('applied');
    expect(state().document?.selection?.data).toEqual(Float32Array.of(0, 128 / 255));
    expect(state().history.undoStack).toHaveLength(history.undoStack.length + 1);
    state().undo();
    expect(state().document).toBe(before);
  });

  it('discards a pending result when the canvas bridge is replaced and reattached', async () => {
    state().addLayerMask('white');
    const readback = deferredReadback();
    const readEffectiveMaskPixelsAsync = vi.fn<NonNullable<LayerResourceBridge['readEffectiveMaskPixelsAsync']>>(() => readback.promise);
    const sourceBridge = { ...state().resourceBridge!, readEffectiveMaskPixelsAsync };
    state().setResourceBridge(sourceBridge);
    const before = state().document;
    const history = state().history;

    const pending = state().selectFromActiveLayerMask();
    state().setResourceBridge(null);
    state().setResourceBridge(sourceBridge);
    readback.resolve({ width: 2, height: 1, data: Uint8Array.of(255, 255, 255, 255, 0, 0, 0, 255) });

    expect(readEffectiveMaskPixelsAsync.mock.calls[0]?.[1].aborted).toBe(true);
    expect(await pending).toBe('superseded');
    expect(state().document).toBe(before);
    expect(state().history).toBe(history);
  });

  it('lets a later Deselect supersede conversion even before a selection exists', async () => {
    state().addLayerMask('white');
    const readback = deferredReadback();
    state().setResourceBridge({ ...state().resourceBridge!, readEffectiveMaskPixelsAsync: () => readback.promise });
    const before = state().document;
    const history = state().history;

    const pending = state().selectFromActiveLayerMask();
    state().selectNone();
    readback.resolve({ width: 2, height: 1, data: Uint8Array.of(255, 255, 255, 255, 0, 0, 0, 255) });

    expect(await pending).toBe('superseded');
    expect(state().document).toBe(before);
    expect(state().history).toBe(history);
  });

  it('does not publish when the caller closes its review during readback', async () => {
    state().addLayerMask('white');
    const readback = deferredReadback();
    const caller = new AbortController();
    state().setResourceBridge({ ...state().resourceBridge!, readEffectiveMaskPixelsAsync: () => readback.promise });
    const before = state().document;
    const history = state().history;

    const pending = state().selectFromActiveLayerMask(undefined, caller.signal);
    caller.abort();
    readback.resolve({ width: 2, height: 1, data: Uint8Array.of(255, 255, 255, 255, 0, 0, 0, 255) });

    expect(await pending).toBe('superseded');
    expect(state().document).toBe(before);
    expect(state().history).toBe(history);
  });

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

  it('moves the paint target to a newly active layer and restores the mask target on Undo', () => {
    state().addLayerMask('white');
    state().addLayer({ name: 'Destination' });
    const destination = state().document!.activeLayerId;
    expect(state().activeEditTarget).toEqual({ kind: 'layer', layerId: destination });
    state().undo();
    expect(state().activeEditTarget).toEqual({ kind: 'mask', layerId: 'a' });
  });

  it('uses canonical top-down uploads when the live bridge provides them', () => {
    const uploadMaskTopDown = vi.fn<LayerResourceBridge['uploadMask']>();
    state().setResourceBridge({ ...bridge, uploadMaskTopDown } as unknown as LayerResourceBridge);
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0])));
    state().addLayerMask('selection-inverted');
    expect(uploadMaskTopDown).toHaveBeenCalledExactlyOnceWith('a', 2, 1, new Float32Array([0, 1]));
    expect(bridge.uploadMask).not.toHaveBeenCalled();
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

  it('keeps Delete Undo unpublished while the native resource host is unavailable', () => {
    state().addLayerMask('white'); state().deleteLayerMask('a');
    const before = state().document; const count = state().history.undoStack.length;
    state().setResourceBridge(null);
    expect(() => state().undo()).toThrow('The canvas backing store is unavailable for mask history.');
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(count);
    state().setResourceBridge(bridge as unknown as LayerResourceBridge); state().undo();
    expect(layer().hasMask).toBe(true); expect(masks.get('a')).toEqual(new Float32Array([1, 1]));
  });

  it('restores both the native pixels and original mask after Apply and replays exactly', () => {
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([1, 0.25])));
    state().addLayerMask('selection'); const before = state().document;
    const count = state().history.undoStack.length;
    state().applyLayerMask('a'); expect(pixels.get('a')).toEqual([0.8, 0.1]); expect(layer().hasMask).toBe(false);
    expect(state().history.undoStack).toHaveLength(count + 1);
    expect(bridge.applyMask).toHaveBeenCalledExactlyOnceWith('a');
    state().undo(); expect(state().document).toBe(before); expect(pixels.get('a')).toEqual([0.8, 0.4]); expect(masks.get('a')).toEqual(new Float32Array([1, 0.25]));
    state().redo(); expect(pixels.get('a')).toEqual([0.8, 0.1]);
  });

  it('blocks direct Apply on a locked raster before touching pixels, mask resources, or History', () => {
    state().setSelectionDirect(createSelectionFromMask(2, 1, Float32Array.of(1, 0.25)));
    state().addLayerMask('selection');
    state().setLayerLocked('a', true);
    state().setActiveLayer('b');
    const before = state();

    state().applyLayerMask('a');

    expect(bridge.applyMask).not.toHaveBeenCalled();
    expect(bridge.copyLayer).not.toHaveBeenCalled();
    expect(bridge.copyMask).not.toHaveBeenCalled();
    expect(pixels.get('a')).toEqual([0.8, 0.4]);
    expect(masks.get('a')).toEqual(Float32Array.of(1, 0.25));
    expect(state().document).toBe(before.document);
    expect(state().history).toBe(before.history);
  });

  it('checks the current lock again after settling a pending stroke', () => {
    state().addLayerMask('black');
    const flush = vi.fn(() => state().setLayerLocked('a', true));
    const unregister = registerPendingRasterCommit(flush);
    try {
      state().applyLayerMask('a');
    } finally {
      unregister();
    }

    expect(flush).toHaveBeenCalledTimes(1);
    expect(bridge.applyMask).not.toHaveBeenCalled();
    expect(layer()).toMatchObject({ locked: true, hasMask: true });
    expect(state().history.undoStack.map(command => command.label)).toEqual(['Add black mask', 'Lock layer']);
  });

  it.each(['replace', 'add', 'subtract', 'intersect'] satisfies SelectionCombineMode[])('combines a mask selection with %s and exact Undo', async mode => {
    state().addLayerMask('white'); masks.set('a', new Float32Array([1, 0]));
    state().setSelectionDirect(createSelectionFromMask(2, 1, new Float32Array([0, 1])));
    const before = state().document; const count = state().history.undoStack.length;
    expect(await state().selectFromActiveLayerMask(mode)).toBe('applied');
    const values = mode === 'replace' ? [1, 0] : mode === 'add' ? [1, 1] : mode === 'subtract' ? [0, 1] : [0, 0];
    expect(state().document?.selection?.data ?? new Float32Array(2)).toEqual(new Float32Array(values));
    expect(state().history.undoStack).toHaveLength(count + 1);
    state().undo(); expect(state().document).toBe(before);
  });

  it('loads a specified inactive layer mask without changing activeLayerId', async () => {
    state().addLayerMask('white'); masks.set('a', new Float32Array([1, 0]));
    state().setActiveLayer('b'); state().addLayerMask('white'); masks.set('b', new Float32Array([0, 1]));
    state().setActiveLayer('a');
    expect(state().activeLayerId).toBe('a');
    const count = state().history.undoStack.length;

    expect(await state().selectFromActiveLayerMask('replace', undefined, 'b')).toBe('applied');
    expect(state().history.undoStack.length).toBe(count + 1);
    expect(state().activeLayerId).toBe('a');
    expect(state().document?.activeLayerId).toBe('a');
    expect(state().document?.selection?.data).toEqual(new Float32Array([0, 1]));

    expect(await state().selectFromActiveLayerMask('add', undefined, 'a')).toBe('applied');
    expect(state().document?.selection?.data).toEqual(new Float32Array([1, 1]));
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

  it('refuses a failed mask copy without publishing a document and restores replaced coverage', () => {
    state().addLayerMask('white');
    state().setActiveLayer('b'); state().addLayerMask('black');
    const before = state().document; const count = state().history.undoStack.length;
    bridge.uploadMask.mockImplementationOnce(() => { throw new Error('upload failed'); });
    expect(() => state().copyLayerMask('a', 'b')).toThrow('upload failed');
    expect(state().document).toBe(before); expect(state().history.undoStack).toHaveLength(count);
    expect(masks.get('b')).toEqual(new Float32Array([0, 0]));
  });

  it('copies a snapshot without History, then pastes with one exact Undo/Redo after the source changes', () => {
    state().addLayerMask('white'); masks.set('a', new Float32Array([0.2, 0.8]));
    state().setLayerMaskProperties('a', { inverted: true, feather: 8, density: 0.4 });
    const copied = state().document; const count = state().history.undoStack.length;
    state().copyLayerMaskToClipboard('a');
    expect(state().document).toBe(copied); expect(state().history.undoStack).toHaveLength(count);
    masks.set('a', new Float32Array([0, 0])); state().setLayerMaskProperties('a', { density: 1 });
    state().setActiveLayer('b'); const before = state().document; const entries = state().history.undoStack.length;
    state().pasteLayerMask('b');
    expect(masks.get('b')).toEqual(new Float32Array([0.2, 0.8]));
    expect(layer('b').maskProperties).toMatchObject({ inverted: true, feather: 8, density: 0.4 });
    expect(state().history.undoStack).toHaveLength(entries + 1);
    state().undo(); expect(state().document).toBe(before); expect(masks.has('b')).toBe(false);
    state().redo(); expect(masks.get('b')).toEqual(new Float32Array([0.2, 0.8]));
  });

  it('refuses Paste without coverage or onto a locked layer before publishing resources or History', () => {
    const original = state().document; state().pasteLayerMask('b'); expect(state().document).toBe(original);
    state().addLayerMask('white'); state().copyLayerMaskToClipboard('a');
    state().setDocument({ ...state().document!, layers: state().document!.layers.map(layer => layer.id === 'b' ? { ...layer, locked: true } : layer) });
    const before = state().document; const count = state().history.undoStack.length;
    state().pasteLayerMask('b'); expect(state().document).toBe(before); expect(masks.has('b')).toBe(false);
    expect(state().history.undoStack).toHaveLength(count);
  });

  it('pastes over a disabled mask and restores its exact bytes, properties and enabled state', () => {
    state().addLayerMask('white'); state().copyLayerMaskToClipboard('a');
    state().setActiveLayer('b'); state().addLayerMask('black'); state().setLayerMaskProperties('b', { feather: 3, density: 0.8 });
    state().toggleLayerMaskEnabled('b'); const before = state().document;
    state().pasteLayerMask('b'); expect(layer('b').maskEnabled).toBe(true); expect(layer('b').maskProperties).toBeUndefined();
    state().undo(); expect(state().document).toBe(before); expect(masks.get('b')).toEqual(new Float32Array([0, 0]));
  });

  it('leaves an unlinked mask in place during numeric and alignment moves, with exact Undo', () => {
    state().addLayerMask('white'); state().toggleLayerMaskLinked('a');
    const before = state().document;
    state().setLayerOffset('a', { x: 5, y: 3 });
    expect(layer().offset).toEqual({ x: 5, y: 3 });
    expect(layer().maskProperties?.offset).toEqual({ x: -5, y: -3 });
    state().undo(); expect(state().document).toBe(before);
    state().setLayerOffset('a', { x: 5, y: 3 }); state().centerLayer('a');
    expect(layer().offset).toEqual({ x: 0, y: 0 });
    expect(layer().maskProperties?.offset).toEqual({ x: 0, y: 0 });
    state().undo(); expect(layer().maskProperties?.offset).toEqual({ x: -5, y: -3 });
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

  describe('same-pose exact mask copy and paste', () => {
    function createSizedMaskBridge(store: Map<string, { width: number; height: number; data: Float32Array }>) {
      return {
        ...bridge,
        createMask: vi.fn<LayerResourceBridge['createMask']>((target, fill) => {
          const w = target.sourceSize?.w ?? target.size.w;
          const h = target.sourceSize?.h ?? target.size.h;
          store.set(target.id, { width: w, height: h, data: new Float32Array(w * h).fill(fill) });
        }),
        uploadMaskTopDown: vi.fn<NonNullable<LayerResourceBridge['uploadMaskTopDown']>>((id, width, height, data) => {
          store.set(id, { width, height, data: data.slice() });
        }),
        deleteMask: vi.fn<LayerResourceBridge['deleteMask']>((id) => { store.delete(id); }),
        readMaskPixels: vi.fn<NonNullable<LayerResourceBridge['readMaskPixels']>>((target) => {
          const mask = store.get(target.id);
          if (!mask) return null;
          const data = new Uint8Array(mask.width * mask.height * 4);
          for (let i = 0; i < mask.data.length; i += 1) {
            const byte = Math.round(mask.data[i]! * 255);
            data[i * 4] = byte;
            data[i * 4 + 1] = byte;
            data[i * 4 + 2] = byte;
            data[i * 4 + 3] = 255;
          }
          return { width: mask.width, height: mask.height, data };
        }),
      } as unknown as LayerResourceBridge;
    }

    it('preserves off-canvas mask texels byte-exact when source and target share pose', () => {
      const sizedMasks = new Map<string, { width: number; height: number; data: Float32Array }>();
      const sizedBridge = createSizedMaskBridge(sizedMasks);
      const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 4, offset: { x: -2, y: -2 } });
      const b = createRasterLayer({ id: 'b', name: 'B', width: 4, height: 4, offset: { x: -2, y: -2 } });
      state().setDocument(createDocument({ name: 'OffCanvas', width: 2, height: 2, activeLayerId: 'a', layers: [a, b] }));
      state().setResourceBridge(sizedBridge);

      const expected = Float32Array.from({ length: 16 }, (_, i) => ((i * 17) % 256) / 255);
      state().addLayerMask('white');
      sizedMasks.set('a', { width: 4, height: 4, data: expected.slice() });

      const before = state().document;
      state().copyLayerMask('a', 'b');
      expect(sizedMasks.get('b')?.data).toEqual(expected);
      state().undo();
      expect(state().document).toBe(before);
      expect(sizedMasks.has('b')).toBe(false);
      state().redo();
      expect(sizedMasks.get('b')?.data).toEqual(expected);

      // Clipboard copy + paste onto another same-pose layer is also byte-exact even after source changes.
      state().copyLayerMaskToClipboard('a');
      sizedMasks.set('a', { width: 4, height: 4, data: new Float32Array(16) });
      sizedMasks.delete('b');
      state().setDocument(createDocument({ name: 'CrossDoc', width: 2, height: 2, activeLayerId: 'b', layers: [b] }));
      state().pasteLayerMask('b');
      expect(sizedMasks.get('b')?.data).toEqual(expected);
    });

    it('avoids double resampling for rotated, scaled, and perspective-quad layers with matching pose', () => {
      const sizedMasks = new Map<string, { width: number; height: number; data: Float32Array }>();
      const sizedBridge = createSizedMaskBridge(sizedMasks);
      const quad = {
        corners: [
          { x: -1, y: 0.5 },
          { x: 5.5, y: -0.5 },
          { x: 6, y: 4.5 },
          { x: 0, y: 5 },
        ] as const,
      };
      const rotA = { ...createRasterLayer({ id: 'ra', name: 'RA', width: 4, height: 4, offset: { x: 1, y: -1 } }), size: { w: 6, h: 5 }, rotation: 0.45 };
      const rotB = { ...createRasterLayer({ id: 'rb', name: 'RB', width: 4, height: 4, offset: { x: 1, y: -1 } }), size: { w: 6, h: 5 }, rotation: 0.45 };
      const quadA = { ...createRasterLayer({ id: 'qa', name: 'QA', width: 4, height: 4 }), quad };
      const quadB = {
        ...createRasterLayer({ id: 'qb', name: 'QB', width: 4, height: 4 }),
        quad: {
          corners: [
            { ...quad.corners[0] },
            { ...quad.corners[1] },
            { ...quad.corners[2] },
            { ...quad.corners[3] },
          ] as const,
        },
      };
      state().setDocument(createDocument({ name: 'Transformed', width: 4, height: 4, activeLayerId: 'ra', layers: [rotA, rotB, quadA, quadB] }));
      state().setResourceBridge(sizedBridge);

      const checker = Float32Array.from({ length: 16 }, (_, i) => ((Math.floor(i / 4) + (i % 4)) % 2 === 0 ? 1 : 51 / 255));
      state().addLayerMask('white');
      sizedMasks.set('ra', { width: 4, height: 4, data: checker.slice() });
      state().copyLayerMask('ra', 'rb');
      expect(sizedMasks.get('rb')?.data).toEqual(checker);

      state().setActiveLayer('qa');
      state().addLayerMask('white');
      sizedMasks.set('qa', { width: 4, height: 4, data: checker.slice() });
      state().copyLayerMask('qa', 'qb');
      expect(sizedMasks.get('qb')?.data).toEqual(checker);
    });

    it('falls back to document-space projection when pose or mask offset differs, and matches when effective pose matches', () => {
      const sizedMasks = new Map<string, { width: number; height: number; data: Float32Array }>();
      const sizedBridge = createSizedMaskBridge(sizedMasks);
      const a = createRasterLayer({ id: 'a', name: 'A', width: 4, height: 1, offset: { x: 0, y: 0 } });
      const b = createRasterLayer({ id: 'b', name: 'B', width: 4, height: 1, offset: { x: 0, y: 0 } });
      const c = createRasterLayer({ id: 'c', name: 'C', width: 4, height: 1, offset: { x: 2, y: 0 } });
      state().setDocument(createDocument({ name: 'MovedMask', width: 4, height: 1, activeLayerId: 'a', layers: [a, b, c] }));
      state().setResourceBridge(sizedBridge);

      state().addLayerMask('white');
      const sourceBytes = new Float32Array([1, 51 / 255, 102 / 255, 204 / 255]);
      sizedMasks.set('a', { width: 4, height: 1, data: sourceBytes.slice() });
      // Shift source mask right by 2 px: mask texels 0,1 sit at doc x=2,3; texels 2,3 hang off-canvas at x=4,5.
      state().setDocument({
        ...state().document!,
        layers: state().document!.layers.map(l => (l.id === 'a' ? { ...l, maskProperties: { offset: { x: 2, y: 0 } } } : l)),
      });

      // Layer b is at offset (0,0) != effective mask offset (2,0): must project in document space.
      state().copyLayerMask('a', 'b');
      expect(sizedMasks.get('b')?.data).toEqual(new Float32Array([0, 0, 1, 51 / 255]));

      // Layer c is at offset (2,0) == effective mask offset (2,0): must copy raw bytes including off-canvas texels 2,3.
      state().copyLayerMask('a', 'c');
      expect(sizedMasks.get('c')?.data).toEqual(sourceBytes);

      // Legacy clipboard entries without raw still paste via document selection.
      state().pasteLayerMask('b', {
        selection: createSelectionFromMask(4, 1, new Float32Array([0, 1, 0, 0])),
        properties: undefined,
        enabled: true,
      });
      expect(sizedMasks.get('b')?.data).toEqual(new Float32Array([0, 1, 0, 0]));
    });
  });
});

describe('mask properties live draft', () => {
  it('previews feather and density live with transient revisions and commits one History entry', () => {
    state().addLayerMask('white');
    const before = state().document!;
    const count = state().history.undoStack.length;
    const begun = state().beginMaskPropertiesDraft('a');
    expect(begun.status).toBe('started');
    if (begun.status !== 'started') return;

    expect(state().previewMaskPropertiesDraft(begun.token, { feather: 14 })).toEqual({ status: 'previewed' });
    expect(layer().maskProperties?.feather).toBe(14);
    expect(isTransientRenderRevision(state().document!.revision)).toBe(true);
    expect(state().history.undoStack).toHaveLength(count);

    expect(state().previewMaskPropertiesDraft(begun.token, { feather: 22 })).toEqual({ status: 'previewed' });
    expect(layer().maskProperties?.feather).toBe(22);
    expect(state().history.undoStack).toHaveLength(count);

    expect(state().commitMaskPropertiesDraft(begun.token)).toEqual({ status: 'committed', undoReady: true });
    expect(layer().maskProperties?.feather).toBe(22);
    expect(state().document!.revision).toBe(before.revision + 1);
    expect(state().history.undoStack).toHaveLength(count + 1);
    expect(state().history.undoStack.at(-1)?.label).toBe('Feather layer mask');

    state().undo();
    expect(state().document).toBe(before);
    state().redo();
    expect(layer().maskProperties?.feather).toBe(22);
  });

  it('restores exact preimage with zero History on cancel or unchanged commit', () => {
    state().addLayerMask('white');
    const before = state().document!;
    const count = state().history.undoStack.length;

    const first = state().beginMaskPropertiesDraft('a');
    if (first.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(first.token, { density: 0.4 });
    expect(layer().maskProperties?.density).toBeCloseTo(0.4);
    expect(state().cancelMaskPropertiesDraft(first.token)).toEqual({ status: 'cancelled' });
    expect(state().document).toBe(before);
    expect(state().history.undoStack).toHaveLength(count);

    const second = state().beginMaskPropertiesDraft('a');
    if (second.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(second.token, { density: 0.5 });
    state().previewMaskPropertiesDraft(second.token, { density: 1 });
    expect(state().commitMaskPropertiesDraft(second.token)).toEqual({ status: 'unchanged', undoReady: true });
    expect(state().document).toBe(before);
    expect(state().history.undoStack).toHaveLength(count);
  });

  it('guards concurrent opacity/effect drafts and settles cleanly on Undo and Redo', () => {
    state().addLayerMask('white');
    const node = createAdjustmentNode('brightness-contrast');
    state().setDocument({
      ...state().document!,
      layers: state().document!.layers.map(l => (l.id === 'a' ? { ...l, effects: [node] } : l)),
    });
    const before = state().document!;

    const maskBegun = state().beginMaskPropertiesDraft('a');
    if (maskBegun.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(maskBegun.token, { feather: 9 });

    expect(state().beginLayerOpacityChange('a')).toEqual({ status: 'refused' });
    expect(state().beginEffectParamChange('a', node.id, 'param')).toEqual({ status: 'refused' });
    expect(state().beginMaskPropertiesDraft('a')).toEqual({ status: 'refused' });

    // Undo settles the live draft and undoes only that draft, preserving earlier History.
    state().undo();
    expect(state().document).toBe(before);
    expect(state().history.redoStack).toHaveLength(1);
    state().redo();
    expect(layer().maskProperties?.feather).toBe(9);

    // While an opacity or effect draft is active, starting a mask draft is refused.
    const opacityBegun = state().beginLayerOpacityChange('a');
    if (opacityBegun.status !== 'started') throw new Error('expected opacity started');
    expect(state().beginMaskPropertiesDraft('a')).toEqual({ status: 'refused' });
    state().cancelLayerOpacityChange(opacityBegun.token);

    const effectBegun = state().beginEffectParamChange('a', node.id, 'param');
    if (effectBegun.status !== 'started') throw new Error('expected effect started');
    expect(state().beginMaskPropertiesDraft('a')).toEqual({ status: 'refused' });
    state().cancelEffectParamChange(effectBegun.token);
  });

  it('retires transient preview before intervening commands, layer switches, tab transitions, or isolation', () => {
    state().addLayerMask('white');
    const before = state().document!;

    // 1. Intervening command (setLayerName) rolls back transient preview first so nothing leaks.
    const d1 = state().beginMaskPropertiesDraft('a');
    if (d1.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(d1.token, { feather: 30 });
    state().setLayerName('a', 'Renamed');
    expect(layer().name).toBe('Renamed');
    expect(layer().maskProperties?.feather ?? 0).toBe(0);
    expect(isTransientRenderRevision(state().document!.revision)).toBe(false);
    expect(state().commitMaskPropertiesDraft(d1.token)).toEqual({ status: 'conflict' });
    state().undo();
    expect(state().document).toBe(before);

    // 2. Layer switch rolls back transient preview before changing active layer.
    const d2 = state().beginMaskPropertiesDraft('a');
    if (d2.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(d2.token, { density: 0.3 });
    state().setActiveLayer('b');
    expect(state().activeLayerId).toBe('b');
    expect(layer('a').maskProperties?.density ?? 1).toBe(1);
    expect(isTransientRenderRevision(state().document!.revision)).toBe(false);
    expect(state().cancelMaskPropertiesDraft(d2.token)).toEqual({ status: 'conflict' });

    // 3. Tab transition / session capture and isolation roll back transient preview first.
    state().setActiveLayer('a');
    const d3 = state().beginMaskPropertiesDraft('a');
    if (d3.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(d3.token, { feather: 18 });
    const session = state().captureDocumentSession();
    expect(session.document!.layers[0]!.maskProperties?.feather ?? 0).toBe(0);
    expect(isTransientRenderRevision(session.document!.revision)).toBe(false);
    expect(state().commitMaskPropertiesDraft(d3.token)).toEqual({ status: 'conflict' });

    const d4 = state().beginMaskPropertiesDraft('a');
    if (d4.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(d4.token, { feather: 24 });
    const isoToken = state().acquireDocumentIsolation(state().document!.id);
    expect(layer().maskProperties?.feather ?? 0).toBe(0);
    expect(isTransientRenderRevision(state().document!.revision)).toBe(false);
    state().releaseDocumentIsolation(isoToken, () => true);
    expect(state().commitMaskPropertiesDraft(d4.token)).toEqual({ status: 'conflict' });

    // 4. Raw external document substitution retires the draft as conflicted without clobbering it.
    const d5 = state().beginMaskPropertiesDraft('a');
    if (d5.status !== 'started') throw new Error('expected started');
    state().previewMaskPropertiesDraft(d5.token, { feather: 11 });
    const foreign = { ...state().document!, name: 'Foreign replacement', revision: 99 };
    useEditorStore.setState({ document: foreign });
    expect(state().commitMaskPropertiesDraft(d5.token)).toEqual({ status: 'conflict' });
    expect(state().cancelMaskPropertiesDraft(d5.token)).toEqual({ status: 'conflict' });
    expect(state().document).toBe(foreign);
  });
});
