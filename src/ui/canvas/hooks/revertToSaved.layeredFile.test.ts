import { PNG } from 'pngjs';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import type { Compositor } from '@/engine/Compositor';
import { createGimpshopArchive } from '@/lib/project/gimpshop';
import { createDocument } from '@/model/Document';
import { createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createSavedSelection } from '@/model/SavedSelection';
import { createSelectionFromMask } from '@/model/Selection';
import { documentsSharePublishedLineage, useEditorStore } from '@/state/editorStore';

import { revertToSaved } from './revertToSaved';
import { pruneSavedRevertFiles, recordSavedRevertFile, REVERT_COPY } from './savedRevertSource';

/** The archive, its parser and every id remap are real; only the browser's PNG decoder and the GPU are stood in for. */
async function decode(blob: Blob) {
  const image = PNG.sync.read(Buffer.from(await blob.arrayBuffer()));
  return { width: image.width, height: image.height, data: new Uint8Array(image.data), close: () => {} };
}
vi.mock('@/lib/export/exportFormats', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/export/exportFormats')>(),
  decodeBlobToImageData: (blob: Blob) => decode(blob),
}));

const pixels = new Map<string, number[]>();
const masks = new Map<string, number[]>();
const compositor = {
  caps: { maxTextureSize: 4096 },
  resources: {
    createLayerSourceTexture: (layer: Layer) => { pixels.set(layer.id, []); },
    uploadMaskDataTopDown: (id: string, _w: number, _h: number, data: Float32Array) => { masks.set(id, [...data]); },
  },
  uploadImageToLayer: (id: string, source: { data: Uint8Array }) => { pixels.set(id, [...source.data]); },
  disposeLayerResource: (id: string) => { pixels.delete(id); masks.delete(id); },
  isContextLost: () => false,
  invalidate: () => {},
} as unknown as Compositor;
const store = () => useEditorStore.getState();

/** Everything on screen or in a save, by value: the model with its selection, stored selections, pixels and masks. */
const contents = () => JSON.stringify({
  document: store().document,
  selection: [...store().document!.selection?.data ?? []],
  stored: store().savedSelectionsForDocument(store().document!.id).map((entry) => [entry.name, [...entry.data]]),
  layers: store().document!.layers.map((layer) => [pixels.get(layer.id), masks.get(layer.id)]),
  selected: store().selectedLayerIds,
});

beforeEach(() => {
  vi.stubGlobal('createImageBitmap', decode);
  useEditorStore.setState({ hubOpen: false });
});
afterEach(() => {
  vi.unstubAllGlobals();
  pruneSavedRevertFiles(new Set());
  store().setDocument(null);
});

it('puts a layered .gimpshop back with its masks and selections, and Undo and Redo change places exactly', async () => {
  const group = createGroupLayer({ name: 'Group', width: 2, height: 1 });
  const base = createRasterLayer({ name: 'Base', width: 2, height: 1 });
  const top = { ...createRasterLayer({ name: 'Top', width: 2, height: 1 }), parentId: group.id, hasMask: true };
  const savedSelection = createSelectionFromMask(2, 1, new Float32Array([1, 0]));
  const opened = { ...createDocument({ name: 'Card', width: 2, height: 1, layers: [base, group, top], activeLayerId: top.id }), selection: savedSelection };
  const stored = createSavedSelection({ id: 'kept', name: 'Kept', selection: savedSelection })!;
  const bytes = (value: number) => ({ width: 2, height: 1, data: new Uint8Array([value, 0, 0, 255, 0, value, 0, 255]) });
  const archive = await createGimpshopArchive({
    document: opened, viewport: { zoom: 1, panX: 0, panY: 0 } as never, savedSelections: [stored],
    readLayerPixels: (layer) => bytes(layer.id === base.id ? 10 : 20),
    readMaskPixels: () => ({ width: 2, height: 1, data: new Uint8Array([255, 255, 255, 255, 0, 0, 0, 255]) }),
    encodePixels: async ({ width, height, data }) => {
      const png = new PNG({ width, height });
      png.data = Buffer.from(data);
      return new Uint8Array(PNG.sync.write(png));
    },
  });
  recordSavedRevertFile(opened.id, { kind: 'project', file: new File([new Uint8Array(archive)], 'card.gimpshop') });
  store().setDocument(opened, { dirty: false });
  pixels.set(base.id, [1]); pixels.set(top.id, [2]); masks.set(top.id, [0.5, 0.5]);
  store().setLayerName(base.id, 'Edited');
  useEditorStore.setState({ selectedLayerIds: [base.id, top.id] });
  const edited = contents();
  const { document, history } = store();

  const showToast = vi.fn();
  await revertToSaved({ compositorRef: { current: compositor }, showToast, editorReady: () => true, editIsActive: () => false,
    deferHeavyWork: async (_label, work) => { await work(); } });
  expect(showToast.mock.calls.map(([message]) => message)).toEqual([REVERT_COPY.done]);

  const reverted = store().document!;
  const [newBase, newGroup, newTop] = reverted.layers;
  expect(reverted.layers.map((layer) => layer.name)).toEqual(['Base', 'Group', 'Top']);
  expect(newTop!.parentId).toBe(newGroup!.id);
  expect(reverted.layers.some((layer) => document!.layers.some((old) => old.id === layer.id))).toBe(false);
  expect(pixels.get(newBase!.id)).toEqual([...bytes(10).data]);
  expect(pixels.get(newTop!.id)).toEqual([...bytes(20).data]);
  expect(masks.get(newTop!.id)).toEqual([1, 0]);
  expect([...reverted.selection!.data]).toEqual([1, 0]);
  expect(store().savedSelectionsForDocument(reverted.id).map((entry) => entry.name)).toEqual(['Kept']);
  expect(store().dirty).toBe(false);
  // Save Project still writes to the opened file: the reverted photo continues the same document.
  expect(documentsSharePublishedLineage(document!, reverted)).toBe(true);
  const saved = contents();

  // Picking another layer publishes a new document without a History step; Undo must still find its way.
  store().setActiveLayer(newBase!.id);
  store().undo();
  expect(contents()).toBe(edited);
  expect(store().document).toBe(document);
  expect(store().history.undoStack).toEqual(history.undoStack);
  store().undo();
  expect(store().document!.layers[0]!.name).toBe('Base');
  store().redo();
  store().redo();
  expect(contents()).toBe(saved);
  store().undo();
  expect(contents()).toBe(edited);
});
