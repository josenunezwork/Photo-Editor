import { describe, expect, it } from 'vitest';
import type { Raster, Rgb } from './layerProgramTypes';
import { measureProductReview, type ProductReviewRegion } from './productReviewMeasurements';
import { PRODUCT_REVIEW_COPY } from './productReviewCopy';
import { CALIBRATED_PRIMITIVE_CALIBRATION, reviewDraft, verdictToExternalOutcome, withProductReviewConcerns } from './reviewContract';

const width = 112, height = 96;
const paint: Rgb = [144, 102, 58];
const target: Rgb = [26, 60, 120];
const silver: Rgb = [174, 174, 174];

function fixture() {
  const product = new Uint8Array(width * height);
  const hardware = new Uint8Array(width * height);
  const floor = new Uint8Array(width * height);
  const peer = new Uint8Array(width * height);
  const before: Raster = { width, height, data: new Uint8Array(width * height * 4) };
  const clean = { ...before, data: before.data.slice() };
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x;
      const inProduct = x >= 15 && x < 55 && y >= 15 && y < 55;
      const inPeer = x >= 72 && x < 101 && y >= 15 && y < 55;
      const inHardware = inProduct && x >= 22 && x < 32 && y >= 34 && y < 44;
      const nearFloor = y >= 55 && y < 58 && (inProduct || inPeer || (x >= 15 && x < 55) || (x >= 72 && x < 101));
      product[i] = inProduct ? 255 : 0;
      hardware[i] = inHardware ? 255 : 0;
      floor[i] = y >= 55 ? 255 : 0;
      peer[i] = inPeer ? 255 : 0;
      const ground = nearFloor ? 145 : 180;
      const base = inHardware ? silver : inProduct ? paint : inPeer ? [64, 64, 64] : [ground, ground, ground];
      before.data.set([...base, 255], i * 4);
      clean.data.set([...(inProduct && !inHardware ? target : base), 255], i * 4);
    }
  }
  const region: ProductReviewRegion = {
    product, hardware, floor, groundedPeers: [peer], compareSilhouette: false, landmarks: [], target,
    paint: { alpha: product, band: new Uint8Array(product.length), roi: { x: 0, y: 0, width, height }, reliable: true },
  };
  return { before, clean, region };
}

describe('product review measurements', () => {
  it('reports paint and hardware concerns and retains edge and contact measurements without warnings', () => {
    const { before, clean, region } = fixture();
    expect(measureProductReview(before, clean, 'paint', region).filter(fact => fact.concern)).toEqual([]);

    const defect = { ...clean, data: clean.data.slice() };
    for (let y = 16; y < 55; y += 1) {
      defect.data.set([220, 145, 50], (y * width + 13) * 4);
    }
    for (let y = 25; y < 43; y += 1) {
      for (let x = 21; x < 44; x += 1) {
        const i = y * width + x;
        defect.data.set(region.hardware![i] ? target : paint, i * 4);
      }
    }
    for (let y = 55; y < 58; y += 1) {
      for (let x = 15; x < 55; x += 1) defect.data.set([180, 180, 180], (y * width + x) * 4);
    }
    const facts = measureProductReview(before, defect, 'paint', region);
    expect(facts.filter(fact => fact.concern).map(fact => fact.primitive))
      .toEqual(expect.arrayContaining(['edit-effect', 'protected-detail']));
    expect(facts.filter(fact => fact.primitive === 'seam' || fact.primitive === 'surface').every(fact => !fact.concern)).toBe(true);
    expect(facts.find(fact => fact.primitive === 'surface')?.note)
      .toBe(PRODUCT_REVIEW_COPY.contact(19, 0, 19, 1, 40));
  });

  it('measures a changed draft silhouette independently of the source mask', () => {
    const { before, region } = fixture();
    const cutout = (left: number, right: number): Raster => {
      const data = new Uint8Array(width * height * 4);
      for (let y = 15; y < 55; y += 1) {
        for (let x = left; x < right; x += 1) data.set([...paint, 255], (y * width + x) * 4);
      }
      return { width, height, data };
    };
    const outline = { ...region, compareSilhouette: true, paint: null, target: null, floor: null };
    expect(measureProductReview(before, cutout(15, 55), 'cutout', outline).find(fact => fact.primitive === 'composition'))
      .toMatchObject({ concern: false, note: PRODUCT_REVIEW_COPY.geometry(0, 0, 0, 0) });
    expect(measureProductReview(before, cutout(18, 74), 'cutout', outline).find(fact => fact.primitive === 'composition'))
      .toMatchObject({ concern: true, note: PRODUCT_REVIEW_COPY.geometry(40, 0, 11, 0) });
  });

  it('tracks a distinctive part that moves within an unchanged product outline', () => {
    const { before, region } = fixture();
    const x = 34, y = 20, edge = 12;
    const placed = (dx: number, dy: number) => {
      const image = { ...before, data: before.data.slice() };
      for (let row = 0; row < edge; row += 1) {
        for (let col = 0; col < edge; col += 1) {
          const value = ((row * 13 + col * 43 + col * row * 41) % 193) + 30;
          image.data.set([value, value, value], ((y + dy + row) * width + x + dx + col) * 4);
        }
      }
      return image;
    };
    const landmarkRegion = {
      ...region, target: null, paint: null, hardware: null, floor: null,
      landmarks: [{ x, y, width: edge, height: edge }],
    };
    const original = placed(0, 0);
    const fact = measureProductReview(original, placed(6, 4), 'product', landmarkRegion)
      .find(item => item.primitive === 'protected-detail');
    expect(fact).toMatchObject({ concern: false, note: PRODUCT_REVIEW_COPY.landmarks(1, 0, 1, 7, 0, 0) });
  });

  it.each([false, true])('leaves a clean critique and D3 outcome intact (binary fallback: %s)', async binaryFallback => {
    const { before, region } = fixture();
    const productFacts = measureProductReview(before, before, 'paint', region);
    const measured = productFacts.find(fact => fact.concern)!;
    const overview = { before, after: before, maxEdge: 112, productFacts };
    const review = await reviewDraft(
      overview, [],
      [{ layerId: 'paint', id: 'change', say: 'Recolour the body.' }],
      async payload => payload.instructions.includes(measured.note)
        ? { findings: [{
            layerId: 'paint', primitive: 'protected-detail', result: 'fail', about: 'what',
            box: null, preExisting: false, matchesControl: false, note: measured.note,
          }] }
        : { findings: [] },
      { binaryFallback, calibration: CALIBRATED_PRIMITIVE_CALIBRATION, layerKinds: { paint: 'patch-op' } },
    );
    const display = withProductReviewConcerns(review, productFacts);
    expect(verdictToExternalOutcome(display)).toEqual({ phase: 'ready', exitCode: 0 });
    expect(display.doubts).toEqual([]);
    expect(display.productConcerns).toContain(measured.note);
  });
});
