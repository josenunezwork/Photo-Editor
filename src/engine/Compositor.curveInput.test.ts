import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer } from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';
import { Compositor } from './Compositor';

function harness() {
  const sample = { width: 1, height: 1, data: new Uint8Array([20, 70, 140, 255]) };
  const raster = vi.fn(() => sample);
  const composite = vi.fn(() => sample);
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    captureLayerEffectSample: raster, captureCompositeSample: composite,
  }) as unknown as Compositor;
  return { compositor, raster, composite, sample };
}

describe('Curves input source', () => {
  it('samples a raster before the selected curve, keeping preceding effects only', () => {
    const h = harness();
    const before = createAdjustmentNode('exposure');
    const curve = createAdjustmentNode('curves');
    const after = createAdjustmentNode('levels');
    const layer = { ...createRasterLayer({ name: 'Photo', width: 6000, height: 4000 }), effects: [before, curve, after] };
    const document = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [layer] });
    expect(h.compositor.captureCurveInput(document, layer.id, curve.id)).toBe(h.sample);
    expect(h.raster).toHaveBeenCalledWith({ ...layer, effects: [before] }, 512);
    expect(h.composite).not.toHaveBeenCalled();
    expect(layer.effects).toEqual([before, curve, after]);
  });
  it('samples the backdrop below an adjustment, including collapsed groups and preceding nodes', () => {
    const h = harness();
    const group = { ...createGroupLayer({ name: 'Below', width: 40, height: 30 }), collapsed: true };
    const photo = { ...createRasterLayer({ name: 'Photo', width: 40, height: 30 }), parentId: group.id };
    const curve = createAdjustmentNode('curves');
    const before = createAdjustmentNode('exposure');
    const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 40, height: 30, effects: [] }), effects: [before, curve] };
    const above = createRasterLayer({ name: 'Photo', width: 40, height: 30 });
    const document = createDocument({ name: 'Sample', width: 40, height: 30, layers: [group, photo, layer, above] });
    h.compositor.captureCurveInput(document, layer.id, curve.id);
    expect(h.composite).toHaveBeenCalledWith({ ...document, layers: [group, photo, { ...layer, effects: [before] }] }, 512);
  });
  it('refuses a missing target without a composite readback', () => {
    const h = harness();
    h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 40, height: 30 }), 'missing', 'missing');
    expect(h.raster).not.toHaveBeenCalled(); expect(h.composite).not.toHaveBeenCalled();
  });
});

describe('Compositor.captureMatchingDraftPreviewSample', () => {
  it('reuses an uncropped warm draft preview only when the source document matches and covers maxEdge', () => {
    const draftPixels = { width: 256, height: 170, data: new Uint8Array(256 * 170 * 4) };
    const childCapture = vi.fn(() => draftPixels);
    const doc = createDocument({ name: 'Photo', width: 6000, height: 4000 });
    const draftDoc = createDocument({ name: 'Draft', width: 900, height: 600 });
    const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
      askDraftSourceDocument: doc,
      askDraftDocument: draftDoc,
      askDraftRenderer: { captureCompositeSample: childCapture },
      askDraftWindow: { cropped: false, x: 0, y: 0, width: 900, height: 600 },
    }) as unknown as Compositor;

    expect(compositor.captureMatchingDraftPreviewSample(doc, 256)).toBe(draftPixels);
    expect(childCapture).toHaveBeenCalledWith(draftDoc, 256);

    // Different document object or cropped window returns null so callers fall back cleanly.
    expect(compositor.captureMatchingDraftPreviewSample({ ...doc }, 256)).toBeNull();
    expect(compositor.captureMatchingDraftPreviewSample(doc, 1200)).toBeNull();
    (compositor as unknown as { askDraftWindow: { cropped: boolean } }).askDraftWindow = { cropped: true };
    expect(compositor.captureMatchingDraftPreviewSample(doc, 256)).toBeNull();
  });
});
