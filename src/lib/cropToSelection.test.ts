import { describe, expect, it } from 'vitest';

import { createDocument, setDocumentSelection } from '@/model/Document';
import { createAdjustmentLayer, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';

import { cropToSelectionSummary } from './cropToSelection';

describe('cropToSelectionSummary', () => {
  it('returns null without an active selection bounds', () => {
    const doc = createDocument({ name: 'Test', width: 4, height: 3 });
    const empty = setDocumentSelection(doc, createSelectionFromMask(4, 3, new Float32Array(12)));

    expect(cropToSelectionSummary(null)).toBeNull();
    expect(cropToSelectionSummary(doc)).toBeNull();
    expect(cropToSelectionSummary(empty)).toBeNull();
  });

  it('describes the resulting size, origin, raster layer count, and masks', () => {
    const base = createRasterLayer({ id: 'base', name: 'Base', width: 6, height: 5, hasMask: true });
    const paint = createRasterLayer({ id: 'paint', name: 'Paint', width: 6, height: 5 });
    const grade = createAdjustmentLayer({
      id: 'grade',
      name: 'Grade',
      width: 6,
      height: 5,
      effects: [{ id: 'effect-1', type: 'levels', params: {}, enabled: true }],
    });
    const selection = createSelectionFromMask(
      6,
      5,
      new Float32Array([
        0, 0, 0, 0, 0, 0,
        0, 0, 1, 1, 1, 0,
        0, 0, 1, 1, 1, 0,
        0, 0, 0, 0, 0, 0,
        0, 0, 0, 0, 0, 0,
      ]),
    );
    const doc = setDocumentSelection(
      createDocument({ name: 'Test', width: 6, height: 5, layers: [base, paint, grade] }),
      selection,
    );

    expect(cropToSelectionSummary(doc)).toEqual({
      body: 'Crop the document from 6 × 5 px to the active selection at x 2, y 1 (3 × 2 px)? This crops 2 raster layers and 1 raster mask, resets layer offsets to the new canvas origin, and clears the active selection. This can be undone from History.',
      confirmLabel: 'Crop to Selection',
      cropHeight: 2,
      cropWidth: 3,
      maskCount: 1,
      originalHeight: 5,
      originalWidth: 6,
      rasterLayerCount: 2,
      selectionBounds: { x: 2, y: 1, w: 3, h: 2 },
      title: 'Crop to Selection',
    });
  });

  it('clamps selection bounds to the document before reporting the crop', () => {
    const layer = createRasterLayer({ id: 'base', name: 'Base', width: 10, height: 8 });
    const doc = {
      ...createDocument({ name: 'Test', width: 10, height: 8, layers: [layer] }),
      selection: {
        id: 'selection-1',
        width: 10,
        height: 8,
        data: new Float32Array(80),
        bounds: { x: -3, y: 2, w: 20, h: 3 },
        feather: 0,
      },
    };

    expect(cropToSelectionSummary(doc)?.selectionBounds).toEqual({ x: 0, y: 2, w: 10, h: 3 });
    expect(cropToSelectionSummary(doc)?.body).toBe(
      'Crop the document from 10 × 8 px to the active selection at x 0, y 2 (10 × 3 px)? This crops 1 raster layer, resets layer offsets to the new canvas origin, and clears the active selection. This can be undone from History.',
    );
  });
});
