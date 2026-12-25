import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { createNewAdjustmentNode } from '@/engine/ops/registry';
import { createGimpshopArchive, documentWithProjectSelection, parseGimpshopProject } from '@/lib/project/gimpshop';
import { MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES, restoreStoredAdjustmentAreas, stampAdjustmentAreas } from '@/model/AdjustmentArea';
import { resolveAdjustmentArea } from '@/model/adjustmentAreaRecords';
import { createDocument, type Document } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import { useEditorStore } from './editorStore';

const SIDE = 6_000;
/** Soft and grainy, so it does not compress: one byte for each of 36 million pixels. */
let grain: Selection;
beforeAll(() => {
  const mask = new Float32Array(SIDE * SIDE);
  for (let index = 0; index < mask.length; index += 1) mask[index] = 0.1 + ((index * 7919) % 100) / 200;
  grain = createSelectionFromMask(SIDE, SIDE, mask, 0);
}, 180_000);
afterEach(() => useEditorStore.getState().setDocument(null));

/** A small layer on a large canvas, so only the area is large. */
const photo = (effects = [createNewAdjustmentNode('exposure')]): Document => createDocument({
  id: 'doc', name: 'Doc', width: SIDE, height: SIDE, layers: [{ ...createRasterLayer({ id: 'photo', name: 'Photo', width: 8, height: 8 }), effects }], activeLayerId: 'photo',
});
const areaOf = (document: Document) => resolveAdjustmentArea(document.layers[0]!.effects[0]!.area!);
const save = (document: Document) => createGimpshopArchive({
  document, viewport: { zoom: 1, panX: 0, panY: 0 }, readMaskPixels: () => null, encodePixels: async () => new Uint8Array(100),
  readLayerPixels: () => ({ width: 8, height: 8, data: new Uint8Array(256).fill(90) }),
});
const open = async (archive: Uint8Array) => parseGimpshopProject(new File([archive as Uint8Array<ArrayBuffer>], 'doc.gimpshop'));

describe('a detailed soft selection over a 36 megapixel picture', () => {
  it('is the area of an adjustment added inside it, through save and open', async () => {
    useEditorStore.getState().setDocument({ ...photo([]), selection: grain });
    useEditorStore.getState().addEffectToActiveLayer('exposure');
    const document = useEditorStore.getState().document!;
    expect(areaOf(document)!.data.byteLength).toBe(SIDE * SIDE);

    const project = await open(await save({ ...document, selection: null }));
    expect(project.document.layers[0]!.effects[0]).toMatchObject({ enabled: true });
    expect(Buffer.compare(areaOf(project.document)!.data, areaOf(document)!.data)).toBe(0);
  }, 180_000);

  it('becomes the area of the adjustments in an older file, project version or recovery copy', async () => {
    const older = await open(await save(photo()));
    const opened = documentWithProjectSelection(older.document, older.manifest, grain);
    const restored = restoreStoredAdjustmentAreas({ ...photo(), selection: grain });
    for (const document of [opened, restored]) {
      expect(document.layers[0]!.effects[0]).toMatchObject({ enabled: true });
      expect(areaOf(document)!.data.byteLength).toBe(SIDE * SIDE);
    }
  }, 180_000);

  it('takes a look Ask drafts inside it', () => {
    const document = { ...photo(), selection: grain };
    expect(stampAdjustmentAreas(document, document.layers[0]!, document.layers[0]!.effects)).toMatchObject({ ok: true });
  });
});

it('allows a document one area as large as a 16,384 pixel square', () => {
  expect(MAX_ADJUSTMENT_AREA_DOCUMENT_BYTES).toBeGreaterThanOrEqual(16_384 ** 2);
});
