import { describe, expect, it } from 'vitest';
import type { Layer, LayerIntent, PartAtlas, PartAtlasPartMeta, Raster, ResolvedMatte } from './layerProgramTypes';
import { resolveProductReviewRegion } from './productReviewRegion';
import { measureProductReview } from './productReviewMeasurements';

const width = 200, height = 200;
const mask = new Uint8Array(width * height).fill(255);
const image: Raster = { width, height, data: new Uint8Array(width * height * 4) };
const matte: ResolvedMatte = { roi: { x: 0, y: 0, width, height }, alpha: mask, band: mask, reliable: true };
const meta = (id: string, kind: string): PartAtlasPartMeta => ({
  id, kind, label: id, box: { left: 1000, top: 1000, right: 2000, bottom: 2000 },
  coverage: 0.1, dominantRgb: [180, 180, 180], reliable: true,
});
const parts = [meta('product', 'product'), meta('handle', 'hardware'), meta('backdrop', 'backdrop'), meta('floor', 'floor')];
const atlas: PartAtlas = {
  workingSize: { width, height }, nativeSize: { width, height },
  getMask: () => mask, isReliable: () => true, listPicks: () => [], listParts: () => parts.map(part => part.id),
  getPartMeta: ref => parts.find(part => 'part' in ref && part.id === ref.part) ?? null,
  listPartMeta: () => parts,
};
const layer = (source: Extract<Layer, { kind: 'patch' }>['source'], where = 'product'): Layer => ({
  id: 'edit', kind: 'patch', where: { part: where }, source, detail: 'none',
});
const intents = (...lines: string[]): LayerIntent[] => lines.map((say, index) => ({ id: String(index), layerId: 'edit', say }));

describe('product review request context', () => {
  it('does not preserve geometry when another requested clause changes the framing', () => {
    const result = resolveProductReviewRegion(layer({ generative: { prompt: 'resize', refs: [] } }), atlas, image, matte,
      intents('Scale the product to 75% and crop tighter.', 'Preserve all lettering and hardware.'));
    expect(result?.compareSilhouette ?? false).toBe(false);
    const withGoal = resolveProductReviewRegion(layer({ generative: { prompt: 'edit', refs: [] } }), atlas, image, matte,
      intents('Preserve all lettering and hardware.'), 'Crop tighter and make the product smaller.');
    expect(withGoal?.compareSilhouette ?? false).toBe(false);
  });

  it('does not treat targeted hardware or explicitly unprotected hardware as a protected detail', () => {
    for (const [where, protectHardware] of [['handle', true], ['product', false]] as const) {
      const result = resolveProductReviewRegion(layer({ op: 'recolor-surface', params: { targetRgb: [26, 60, 160], protectHardware } }, where), atlas, image, matte, []);
      expect(result?.hardware).toBeNull();
      expect(result?.landmarks).toEqual([]);
    }
  });

  it('does not compare silhouette or edge texture against a replaced background', () => {
    const result = resolveProductReviewRegion(layer({ fill: [32, 38, 46] }, 'backdrop'), atlas, image, matte, []);
    expect(result?.compareSilhouette ?? false).toBe(false);
    expect(result?.compareEdges ?? false).toBe(false);
  });

  it.each(['backdrop', 'whole-photo'])('abstains on silhouette when a generative edit replaces the backdrop (%s)', where => {
    const product = new Uint8Array(mask.length);
    const before = { ...image, data: image.data.slice() };
    const after = { ...image, data: image.data.slice() };
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = y * width + x;
        const body = x >= 40 && x < 160 && y >= 40 && y < 160;
        const handle = x >= 90 && x < 113 && y >= 85 && y < 110;
        const productColor = handle ? [182, 182, 182] : [36, 42, 50];
        product[index] = body ? 255 : 0;
        before.data.set([...(body ? productColor : [248, 248, 248]), 255], index * 4);
        after.data.set([...productColor, 255], index * 4);
      }
    }
    const photoAtlas = { ...atlas, getMask: () => product };
    const region = resolveProductReviewRegion(
      layer({ generative: { prompt: 'Replace the backdrop', refs: [] } }, where), photoAtlas, before, matte,
      intents('Preserve the product.'), 'Change the backdrop to dark gray.',
    );
    const facts = region ? measureProductReview(before, after, 'edit', region) : [];
    expect(facts.filter(fact => fact.measurement === 'geometry')).toEqual([]);
  });

  it('does not infer edge or contact defects from requested shadow removal', () => {
    const removal = resolveProductReviewRegion(layer({ op: 'remove-mark', params: {} }), atlas, image, matte, intents('Remove the floor shadow.'));
    expect(removal?.compareEdges ?? false).toBe(false);
    const composite = resolveProductReviewRegion(layer({ op: 'ground-composite', params: { contact: 0 } }), atlas, image, matte, intents('Place the object without adding a floor shadow.'));
    expect(composite?.floor).toBeNull();
  });
});
