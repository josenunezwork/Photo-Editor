import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizeRectangle, type RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { lendSeenPixels, lendSeenPixelsAsync } from './seenPixels';
import { prepareSelectionFill, prepareSelectionFillAsync, stageSelectionFillBackup } from './selectionFillWorkerFactory';

vi.mock('./selectionFill.worker?worker', () => ({ default: class {} }));

const W = 200, H = 100, initial = useEditorStore.getState();
afterEach(() => { useEditorStore.setState(initial); });

it('fills no pixels that the mask of a cut-out hides, and uses async composite reads in prepareSelectionFillAsync', async () => {
  const blank = createBlankDocument(W, H), document: Document = { ...blank, layers: blank.layers.map((layer) => ({ ...layer, name: 'Vase', hasMask: true, maskEnabled: true })) };
  useEditorStore.setState({ document });
  // The mask shows the left half; the layer itself holds the whole photo.
  const makeMaskHalf = ({ h, w, x }: RectShape) => ({ width: w, height: h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => (x + ((i >> 2) % w) < W / 2 ? 255 : 0)) });
  const syncSeen = vi.fn((_document: Document, rect: RectShape) => makeMaskHalf(rect));
  const asyncSeen = vi.fn(async (_document: Document, rect: RectShape) => makeMaskHalf(rect));
  const giveBack = lendSeenPixels(syncSeen);
  const giveBackAsync = lendSeenPixelsAsync(asyncSeen);
  const photo = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) };
  const fillAt = (x: number) => prepareSelectionFill(activeLayerOf(document)!, photo, rasterizeRectangle({ x, y: 40, w: 20, h: 20 }, { width: W, height: H }), 'texture');

  expect(fillAt(150)).toMatchObject({ skip: { message: expect.stringContaining('“Vase”') } });
  expect(fillAt(90)).not.toHaveProperty('skip');
  const syncCallsBeforeAsync = syncSeen.mock.calls.length;

  const asyncReader = vi.fn(async () => photo);
  const asyncHidden = await prepareSelectionFillAsync(activeLayerOf(document)!, asyncReader, rasterizeRectangle({ x: 150, y: 40, w: 20, h: 20 }, { width: W, height: H }), 'texture');
  const asyncShown = await prepareSelectionFillAsync(activeLayerOf(document)!, asyncReader, rasterizeRectangle({ x: 90, y: 40, w: 20, h: 20 }, { width: W, height: H }), 'texture');
  expect(asyncReader).toHaveBeenCalledTimes(2);
  expect(asyncHidden).toMatchObject({ skip: { message: expect.stringContaining('“Vase”') } });
  expect(asyncShown).not.toHaveProperty('skip');
  // Async path must use the async composite reader for both clear-layer seen reads and mask checks, never sync.
  expect(asyncSeen).toHaveBeenCalledTimes(2);
  expect(syncSeen).toHaveBeenCalledTimes(syncCallsBeforeAsync);

  // Clear layer above the photo also reads the composite asynchronously.
  const clear = { width: W, height: H, data: new Uint8Array(W * H * 4) };
  const clearAsync = await prepareSelectionFillAsync(activeLayerOf(document)!, async () => clear, rasterizeRectangle({ x: 10, y: 40, w: 20, h: 20 }, { width: W, height: H }), 'texture');
  expect(clearAsync).not.toHaveProperty('skip');
  expect(asyncSeen).toHaveBeenCalledTimes(3);
  expect(syncSeen).toHaveBeenCalledTimes(syncCallsBeforeAsync);

  const beginLazyLayerBackup = vi.fn(() => true);
  const stageLayerBackup = vi.fn(() => true);
  const copyLayer = vi.fn();
  stageSelectionFillBackup({ beginLazyLayerBackup, stageLayerBackup, copyLayer }, 'layer-1');
  expect(beginLazyLayerBackup).toHaveBeenCalledOnce();
  expect(stageLayerBackup).not.toHaveBeenCalled();
  expect(copyLayer).not.toHaveBeenCalled();

  // Falls through when a fast backup path returns false so Undo never loses its backup texture.
  stageSelectionFillBackup({ beginLazyLayerBackup: () => false, stageLayerBackup, copyLayer }, 'layer-1');
  expect(stageLayerBackup).toHaveBeenCalledOnce();
  expect(copyLayer).not.toHaveBeenCalled();

  stageSelectionFillBackup({ beginLazyLayerBackup: () => false, stageLayerBackup: () => false, copyLayer }, 'layer-1');
  expect(copyLayer).toHaveBeenCalledOnce();

  giveBackAsync();
  giveBack();
});
