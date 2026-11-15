import { describe, expect, it } from 'vitest';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';
import { ASK_STARTER_THUMBNAIL_CSS_PX, askDraftPreviewScale, askStarterThumbnailScale, scaleAskDraftDocument } from './askDraftPreview';

describe('Ask preview graph', () => {
  it('uses physical display resolution and grows with zoom without exceeding the device', () => {
    const doc = { width: 6000, height: 4000 };
    const canvas = { width: 1200, height: 800, dpr: 2 };
    expect(askDraftPreviewScale(doc, { zoom: 0.2, panX: 0, panY: 0 }, canvas, 16384)).toBe(0.4);
    expect(askDraftPreviewScale(doc, { zoom: 1, panX: 0, panY: 0 }, canvas, 4096)).toBe(4096 / 6000);
  });

  it('scales pixel-space values and geometry while retaining normalized values and the original graph', () => {
    const layer = createRasterLayer({ name: 'photo', width: 6000, height: 4000, offset: { x: 40, y: 80 } });
    layer.effects = [
      { ...createAdjustmentNode('gaussian-blur'), params: { stdDevX: 40, stdDevY: 20 } },
      { ...createAdjustmentNode('vignette'), params: { feather: 0.5, midpoint: 0.6 } },
    ];
    const document = createDocument({ name: 'photo', width: 6000, height: 4000, layers: [layer] });
    const preview = scaleAskDraftDocument(document, 0.25);
    expect(preview.width).toBe(1500);
    expect(preview.layers[0]?.offset).toEqual({ x: 10, y: 20 });
    expect(preview.layers[0]?.effects[0]?.params).toEqual({ stdDevX: 10, stdDevY: 5 });
    expect(preview.layers[0]?.effects[1]?.params).toEqual({ feather: 0.5, midpoint: 0.6 });
    expect(document.layers[0]?.effects[0]?.params.stdDevX).toBe(40);
  });

  it('retains selected-area coverage in the scaled graph without modifying the selection', () => {
    const document = createDocument({ name: 'selection', width: 4, height: 4 });
    document.selection = { id: 'selection', width: 4, height: 4,
      data: new Float32Array([0, 0, 1, 1, 0, 0, 1, 1, 1, 1, 0, 0, 1, 1, 0, 0]),
      bounds: { x: 0, y: 0, w: 4, h: 4 }, feather: 2 };
    const preview = scaleAskDraftDocument(document, 0.5);
    expect([...preview.selection!.data]).toEqual([0, 1, 1, 0]);
    expect(preview.selection!.feather).toBe(1);
    expect(document.selection.data).toHaveLength(16);
  });

  it('caps starter thumbnail scale at the requested device long edge without upscaling small photos', () => {
    expect(ASK_STARTER_THUMBNAIL_CSS_PX).toBe(160);
    expect(askStarterThumbnailScale({ width: 4000, height: 3000 }, 320, 16384)).toBeCloseTo(320 / 4000, 8);
    expect(askStarterThumbnailScale({ width: 120, height: 90 }, 320, 16384)).toBe(1);
    expect(askStarterThumbnailScale({ width: 8000, height: 6000 }, 2048, 1024)).toBeCloseTo(1024 / 8000, 8);
  });
});
