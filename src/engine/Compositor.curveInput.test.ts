import { describe, expect, it, vi } from 'vitest';
import { createDocument } from '@/model/Document';
import { createAdjustmentLayer, createGroupLayer, createRasterLayer, type Layer } from '@/model/Layer';
import { createAdjustmentNode } from './ops/registry';
import { Compositor } from './Compositor';

function harness() {
  const sample = { width: 1, height: 1, data: new Uint8Array([20, 70, 140, 255]) };
  const raster = vi.fn(() => sample);
  const rasterAsync = vi.fn(async () => sample);
  const composite = vi.fn(() => sample);
  const fullComposite = vi.fn();
  const samplerSample = vi.fn(() => sample);
  const samplerSampleAsync = vi.fn(async () => sample);
  const samplerDispose = vi.fn();
  const createDraftThumbnailSampler = vi.fn(() => ({
    scale: 512 / 6000,
    width: 512,
    height: 341,
    sample: samplerSample,
    sampleAsync: samplerSampleAsync,
    setMask: vi.fn(),
    dispose: samplerDispose,
  }));
  const sentinelComposite = { texture: {} };
  const compositor = Object.assign(Object.create(Compositor.prototype) as object, {
    captureLayerEffectSample: raster,
    captureLayerEffectSampleAsync: rasterAsync,
    captureCompositeSample: composite,
    composite: fullComposite,
    createDraftThumbnailSampler,
    cachedComposite: sentinelComposite,
    cachedDocumentId: 'doc-cached',
    cachedRevision: 42,
  }) as unknown as Compositor;
  return {
    compositor,
    raster,
    rasterAsync,
    composite,
    fullComposite,
    createDraftThumbnailSampler,
    samplerSample,
    samplerSampleAsync,
    samplerDispose,
    sentinelComposite,
    sample,
  };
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
    expect(h.createDraftThumbnailSampler).not.toHaveBeenCalled();
    expect(layer.effects).toEqual([before, curve, after]);
  });
  it('samples the backdrop below an adjustment on a 512 px draft sampler without calling full-res composite or evicting cachedComposite', () => {
    const h = harness();
    const group = { ...createGroupLayer({ name: 'Below', width: 6000, height: 4000 }), collapsed: true };
    const photo = { ...createRasterLayer({ name: 'Photo', width: 6000, height: 4000 }), parentId: group.id };
    const curve = createAdjustmentNode('curves');
    const before = createAdjustmentNode('exposure');
    const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 6000, height: 4000, effects: [] }), effects: [before, curve] };
    const above = createRasterLayer({ name: 'Photo', width: 6000, height: 4000 });
    const document = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [group, photo, layer, above] });
    const expectedInput = { ...document, layers: [group, photo, { ...layer, effects: [before] }] };

    expect(h.compositor.captureCurveInput(document, layer.id, curve.id)).toBe(h.sample);
    expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
    expect(h.samplerSample).toHaveBeenCalledWith(expectedInput);
    expect(h.samplerDispose).toHaveBeenCalledTimes(1);
    expect(h.composite).not.toHaveBeenCalled();
    expect(h.fullComposite).not.toHaveBeenCalled();
    expect((h.compositor as unknown as { cachedComposite: unknown }).cachedComposite).toBe(h.sentinelComposite);
    expect((h.compositor as unknown as { cachedDocumentId: string }).cachedDocumentId).toBe('doc-cached');
    expect((h.compositor as unknown as { cachedRevision: number }).cachedRevision).toBe(42);
  });
  it('routes captureCurveInputAsync through isolated draft sampleAsync / raster async and disposes the sampler even on rejection', async () => {
    const h = harness();
    const photo = createRasterLayer({ name: 'Photo', width: 6000, height: 4000 });
    const curve = createAdjustmentNode('curves');
    const adj = { ...createAdjustmentLayer({ name: 'Curves', width: 6000, height: 4000, effects: [] }), effects: [curve] };
    const document = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [photo, adj] });
    const controller = new AbortController();

    expect(await h.compositor.captureCurveInputAsync(document, adj.id, curve.id, controller.signal)).toBe(h.sample);
    expect(h.samplerSampleAsync).toHaveBeenCalledWith(
      { ...document, layers: [photo, { ...adj, effects: [] }] },
      controller.signal,
    );
    expect(h.samplerDispose).toHaveBeenCalledTimes(1);
    expect(h.composite).not.toHaveBeenCalled();
    expect(h.fullComposite).not.toHaveBeenCalled();
    expect((h.compositor as unknown as { cachedComposite: unknown }).cachedComposite).toBe(h.sentinelComposite);

    h.samplerSampleAsync.mockRejectedValueOnce(new Error('readback failed'));
    await expect(h.compositor.captureCurveInputAsync(document, adj.id, curve.id, controller.signal)).rejects.toThrow('readback failed');
    expect(h.samplerDispose).toHaveBeenCalledTimes(2);

    const rasterCurve = createAdjustmentNode('curves');
    const rasterLayer = { ...photo, effects: [rasterCurve] };
    const rasterDoc = createDocument({ name: 'Sample', width: 6000, height: 4000, layers: [rasterLayer] });
    expect(await h.compositor.captureCurveInputAsync(rasterDoc, rasterLayer.id, rasterCurve.id, controller.signal)).toBe(h.sample);
    expect(h.rasterAsync).toHaveBeenCalledWith({ ...rasterLayer, effects: [] }, 512, controller.signal);

    controller.abort();
    expect(await h.compositor.captureCurveInputAsync(document, adj.id, curve.id, controller.signal)).toBeNull();
  });
  const isolatedBase = (base: Layer): Layer => ({
    ...base, parentId: null, clipToBelow: false, adjustmentScope: 'backdrop', blendMode: 'normal', opacity: 1, blendIf: undefined,
  });

  it('samples only the clipping base under a clipped Curves layer, not the backdrop below the base', () => {
    const h = harness();
    const backdrop = createRasterLayer({ name: 'Studio', width: 600, height: 400 });
    const subject = { ...createRasterLayer({ name: 'Subject', width: 600, height: 400 }), opacity: 0.6, blendMode: 'multiply' as const };
    const curve = createAdjustmentNode('curves');
    const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], clipToBelow: true }), effects: [curve] };
    const document = createDocument({ name: 'Sample', width: 600, height: 400, layers: [backdrop, subject, layer] });
    const snapshot = structuredClone(document);

    h.compositor.captureCurveInput(document, layer.id, curve.id);
    const expectedInput = { ...document, layers: [isolatedBase(subject), { ...layer, effects: [], parentId: null }] };
    expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
    expect(document).toEqual(snapshot);
  });

  it('keeps earlier clipped siblings and a group base with its nested children, and nothing above', () => {
    const h = harness();
    const backdrop = createRasterLayer({ name: 'Studio', width: 600, height: 400 });
    const base = createGroupLayer({ name: 'Subject group', width: 600, height: 400 });
    const child = { ...createRasterLayer({ name: 'Subject', width: 600, height: 400 }), parentId: base.id };
    const nested = { ...createGroupLayer({ name: 'Nested', width: 600, height: 400 }), parentId: base.id };
    const nestedChild = { ...createRasterLayer({ name: 'Hair', width: 600, height: 400 }), parentId: nested.id };
    const levels = createAdjustmentLayer({ name: 'Levels', width: 600, height: 400, effects: [createAdjustmentNode('levels')], clipToBelow: true });
    const curve = createAdjustmentNode('curves');
    const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], clipToBelow: true }), effects: [curve] };
    const above = createRasterLayer({ name: 'Above', width: 600, height: 400 });
    const document = createDocument({ name: 'Sample', width: 600, height: 400, layers: [backdrop, base, child, nested, nestedChild, levels, layer, above] });

    void h.compositor.captureCurveInputAsync(document, layer.id, curve.id);
    const expectedInput = {
      ...document,
      layers: [isolatedBase(base), child, nested, nestedChild, { ...levels, parentId: null }, { ...layer, effects: [], parentId: null }],
    };
    expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
  });

  it('samples only the layers below a group-scoped Curves layer inside its group', () => {
    const h = harness();
    const backdrop = createRasterLayer({ name: 'Studio', width: 600, height: 400 });
    const outer = createGroupLayer({ name: 'Outer', width: 600, height: 400 });
    const group = { ...createGroupLayer({ name: 'Product', width: 600, height: 400 }), parentId: outer.id, blendMode: 'pass-through' as const, opacity: 0.5 };
    const photo = { ...createRasterLayer({ name: 'Photo', width: 600, height: 400 }), parentId: group.id };
    const nested = { ...createGroupLayer({ name: 'Nested', width: 600, height: 400 }), parentId: group.id };
    const nestedChild = { ...createRasterLayer({ name: 'Label', width: 600, height: 400 }), parentId: nested.id };
    const curve = createAdjustmentNode('curves');
    const layer = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], parentId: group.id, adjustmentScope: 'group' }), effects: [curve] };
    const aboveInGroup = { ...createRasterLayer({ name: 'Above', width: 600, height: 400 }), parentId: group.id };
    const document = createDocument({ name: 'Sample', width: 600, height: 400, layers: [backdrop, outer, group, photo, nested, nestedChild, layer, aboveInGroup] });

    h.compositor.captureCurveInput(document, layer.id, curve.id);
    const isolatedGroup = { ...group, parentId: null, clipToBelow: false, blendMode: 'normal', opacity: 1, blendIf: undefined, hasMask: false, effects: [], styles: [] };
    const expectedInput = { ...document, layers: [isolatedGroup, photo, nested, nestedChild, { ...layer, effects: [] }] };
    expect(h.createDraftThumbnailSampler).toHaveBeenCalledWith(expectedInput, 512);
  });

  it('keeps a clear clipping base or group clear, as the composite skips it', () => {
    const h = harness();
    const subject = { ...createRasterLayer({ name: 'Subject', width: 600, height: 400 }), opacity: 0 };
    const curve = createAdjustmentNode('curves');
    const clipped = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], clipToBelow: true }), effects: [curve] };
    h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 600, height: 400, layers: [subject, clipped] }), clipped.id, curve.id);
    const group = { ...createGroupLayer({ name: 'Product', width: 600, height: 400 }), opacity: 0 };
    const photo = { ...createRasterLayer({ name: 'Photo', width: 600, height: 400 }), parentId: group.id };
    const scoped = { ...createAdjustmentLayer({ name: 'Curves', width: 600, height: 400, effects: [], parentId: group.id, adjustmentScope: 'group' }), effects: [curve] };
    h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 600, height: 400, layers: [group, photo, scoped] }), scoped.id, curve.id);
    const inputs = h.createDraftThumbnailSampler.mock.calls.map(call => (call as unknown as [{ layers: Layer[] }])[0].layers[0]!.opacity);
    expect(inputs).toEqual([0, 0]);
  });

  it('refuses a missing target without a composite readback', () => {
    const h = harness();
    h.compositor.captureCurveInput(createDocument({ name: 'Sample', width: 40, height: 30 }), 'missing', 'missing');
    expect(h.raster).not.toHaveBeenCalled();
    expect(h.composite).not.toHaveBeenCalled();
    expect(h.createDraftThumbnailSampler).not.toHaveBeenCalled();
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
