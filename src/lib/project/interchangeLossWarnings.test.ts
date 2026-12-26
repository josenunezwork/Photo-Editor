import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createLayerStyle, createRasterLayer } from '@/model/Layer';
import { createSelectionFromMask } from '@/model/Selection';
import { createSavedSelection } from '@/model/SavedSelection';
import { shapePathFromRect, createVectorFill, createVectorStroke } from '@/model/VectorContent';
import { newPhotoFrameShapeId } from '@/lib/layer/photoFrame';
import { createDocumentColorSettings } from '@/lib/image/documentColorSettings';
import {
  layerStyleOrderDiffersFromPsd,
  openRasterDocumentLossWarnings,
  photoshopDocumentLossWarnings,
  photoshopLayerExtraLossWarnings,
  svgDocumentLossWarnings,
} from './interchangeLossWarnings';
import { tiffExportLossNotes } from './tiffExportLoss';

function plainDoc() {
  const bg = createRasterLayer({ id: 'bg', name: 'Background', width: 16, height: 16 });
  return createDocument({ id: 'd1', name: 'Plain', width: 16, height: 16, layers: [bg], activeLayerId: bg.id });
}

describe('interchange and TIFF pre-save loss warnings', () => {
  it('reports nothing for a plain single-layer 8-bit sRGB document', () => {
    const doc = plainDoc();
    expect(photoshopDocumentLossWarnings(doc, [])).toEqual([]);
    expect(photoshopLayerExtraLossWarnings(doc.layers[0]!)).toEqual([]);
    expect(openRasterDocumentLossWarnings(doc, [])).toEqual([]);
    expect(svgDocumentLossWarnings(doc, [], undefined)).toEqual([]);
    expect(tiffExportLossNotes(doc, [], 8)).toEqual([]);
  });

  it('reports saved selections, 16-bit depth, ICC profile, guides, photo frames, and style order only when present', () => {
    const base = plainDoc();
    const frame = {
      ...createRasterLayer({ id: 'frame', name: 'Frame', width: 16, height: 16, hasMask: true, maskLinked: false }),
      styles: [createLayerStyle('stroke'), createLayerStyle('color-overlay')],
      vector: {
        shapes: [{
          id: newPhotoFrameShapeId(),
          path: shapePathFromRect('rect', { x: 0, y: 0, w: 16, h: 16 }),
          fill: createVectorFill(),
          stroke: createVectorStroke(),
        }],
      },
    };
    const doc = {
      ...createDocument({
        ...base,
        bitDepth: 16,
        colorSettings: createDocumentColorSettings({
          byteLength: 128, colorSpace: 'RGB', fingerprint: null, name: 'Display P3', pcs: 'XYZ', source: 'embedded', version: '2.1',
        }),
        embeddedColorProfile: new Uint8Array(128),
        guides: [{ id: 'g1', orientation: 'vertical', position: 8 }],
        layers: [base.layers[0]!, frame],
      }),
      selection: createSelectionFromMask(16, 16, new Float32Array(256).fill(1), 0),
    };
    const saved = createSavedSelection({ id: 's1', name: 'Cutout', selection: doc.selection! })!;

    expect(layerStyleOrderDiffersFromPsd(frame)).toBe(true);
    expect(photoshopDocumentLossWarnings(doc, [saved]).map((w) => w.code)).toEqual([
      'saved-selections-not-exported',
      'bit-depth-reduced',
    ]);
    expect(photoshopLayerExtraLossWarnings(frame).map((w) => w.code)).toEqual([
      'mask-unlink-not-exported',
      'photo-frame-rasterized',
      'layer-style-order-changed',
    ]);
    expect(openRasterDocumentLossWarnings(doc, [saved]).map((w) => w.code)).toEqual([
      'saved-selections-not-exported',
      'bit-depth-reduced',
      'icc-profile-not-exported',
    ]);
    expect(svgDocumentLossWarnings(doc, [saved], undefined).map((w) => w.code)).toEqual([
      'guides-not-exported',
      'selection-not-exported',
      'saved-selections-not-exported',
      'bit-depth-reduced',
      'icc-profile-not-exported',
      'photo-frame-rasterized',
    ]);
    const tiff8 = tiffExportLossNotes(doc, [saved], 8);
    expect(tiff8.some((line) => line.includes('16-bit color is reduced'))).toBe(true);
    expect(tiff8.some((line) => line.includes('Display P3'))).toBe(true);
    expect(tiff8.some((line) => line.includes('saved selection'))).toBe(true);
    expect(tiff8.some((line) => line.includes('Photo frames'))).toBe(true);
    const tiff16 = tiffExportLossNotes(doc, [saved], 16);
    expect(tiff16.some((line) => line.includes('16-bit color is reduced'))).toBe(false);

    // Respects unavailable / hidden 16-bit toggle and export scopes (selection / active-layer).
    const tiffUnavailable = tiffExportLossNotes(doc, [saved], 8, { canChoose16Bit: false });
    expect(tiffUnavailable).toContain('16-bit color is reduced to 8 bits per channel.');
    expect(tiffUnavailable.some((line) => line.includes('Choose 16-bit'))).toBe(false);
    const tiffMoreOptions = tiffExportLossNotes(doc, [saved], 8, { canChoose16Bit: false, openMoreOptionsFor16Bit: true });
    expect(tiffMoreOptions).toContain('16-bit color is reduced to 8 bits per channel. Open More options to export 16-bit.');

    const tiffSelection = tiffExportLossNotes(doc, [saved], 16, { exportScope: 'selection' });
    expect(tiffSelection.some((line) => line.includes('active selection'))).toBe(false);

    const tiffPlainActiveLayer = tiffExportLossNotes(doc, [saved], 16, { exportScope: 'active-layer', activeLayerId: 'bg' });
    expect(tiffPlainActiveLayer).toEqual(['Color profile (Display P3) is converted to sRGB.']);
  });
});
