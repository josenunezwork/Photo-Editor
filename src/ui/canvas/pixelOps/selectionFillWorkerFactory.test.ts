import { afterEach, expect, it, vi } from 'vitest';

import { createBlankDocument, type Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { rasterizeRectangle, type RectShape } from '@/model/Selection';
import { useEditorStore } from '@/state/editorStore';

import { lendSeenPixels } from './seenPixels';
import { prepareSelectionFill } from './selectionFillWorkerFactory';

vi.mock('./selectionFill.worker?worker', () => ({ default: class {} }));

const W = 200, H = 100, initial = useEditorStore.getState();
afterEach(() => { useEditorStore.setState(initial); });

it('fills no pixels that the mask of a cut-out hides, and does fill where some of them show', () => {
  const blank = createBlankDocument(W, H), document: Document = { ...blank, layers: blank.layers.map((layer) => ({ ...layer, name: 'Vase', hasMask: true, maskEnabled: true })) };
  useEditorStore.setState({ document });
  // The mask shows the left half; the layer itself holds the whole photo.
  const giveBack = lendSeenPixels((_document, { h, w, x }: RectShape) => ({ width: w, height: h, data: Uint8Array.from({ length: w * h * 4 }, (_, i) => (x + ((i >> 2) % w) < W / 2 ? 255 : 0)) }));
  const photo = { width: W, height: H, data: new Uint8Array(W * H * 4).fill(255) };
  const fillAt = (x: number) => prepareSelectionFill(activeLayerOf(document)!, photo, rasterizeRectangle({ x, y: 40, w: 20, h: 20 }, { width: W, height: H }), 'texture');

  expect(fillAt(150)).toMatchObject({ skip: { message: expect.stringContaining('“Vase”') } });
  expect(fillAt(90)).not.toHaveProperty('skip');
  giveBack();
});
