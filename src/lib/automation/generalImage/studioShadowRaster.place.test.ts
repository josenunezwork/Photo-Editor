import { describe, expect, it } from 'vitest';
import { srgbLuma709 } from '@/lib/marketplace/color';
import { compositeDetailTransferPatch } from './detailTransfer';
import type { PartAtlas, PixelRect, Raster, Rgb, Source } from './layerProgramTypes';
import { renderStudioShadowPatch } from './studioShadowRaster';

/**
 * Where the studio shadow sits. A photographed contact shadow is darkest on the contact line and falls off with
 * distance from it: on the bank's three photographed sweeps with a measurable shadow the mean luma drop at 2 px
 * below the base is 37 to 53 levels and halves within 3.5 to 13 px. The render must keep that placement: the drop
 * peaks on the first floor row under the base, never deeper below it, falls off monotonically down every column
 * under the product, is centred on the product for frontal light and leans away from a side light. The same holds
 * on a clipped-white sweep, where strength is unchanged.
 */
const WIDTH = 240;
const HEIGHT = 200;
const LEFT = 70;
const RIGHT = 170;
const TOP = 40;
/** First floor row under the product: the contact line. */
const CONTACT = 130;

function scene(sweep: Rgb) {
  const product = new Uint8Array(WIDTH * HEIGHT);
  const raster: Raster = { width: WIDTH, height: HEIGHT, data: new Uint8Array(WIDTH * HEIGHT * 4) };
  for (let y = 0; y < HEIGHT; y++) {
    for (let x = 0; x < WIDTH; x++) {
      const i = y * WIDTH + x;
      const inside = x >= LEFT && x < RIGHT && y >= TOP && y < CONTACT;
      product[i] = inside ? 255 : 0;
      raster.data.set(inside ? [52, 60, 84, 255] : [...sweep, 255], i * 4);
    }
  }
  return { raster, product };
}

function crop(mask: Uint8Array, roi: PixelRect) {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) out.set(mask.subarray((roi.y + y) * WIDTH + roi.x, (roi.y + y) * WIDTH + roi.x + roi.width), y * roi.width);
  return out;
}

function atlasFor(product: Uint8Array): PartAtlas {
  const size = { width: WIDTH, height: HEIGHT };
  return {
    workingSize: size, nativeSize: size,
    isReliable: ref => 'part' in ref && ref.part === 'product',
    listParts: () => ['product'], listPicks: () => [],
    getMask: (ref, _grid, roi) => !('part' in ref) || ref.part !== 'product' ? null : roi ? crop(product, roi) : product,
  };
}

let renders = 0;
/** Luma drop map (input minus composited render, clamped at 0) over the floor, as the bank's shape score defines it. */
function dropMap(sweep: Rgb, light: string) {
  const { raster, product } = scene(sweep);
  const roi = { x: 0, y: 0, width: WIDTH, height: HEIGHT };
  const allowed = product.map(a => 255 - a);
  const source = { op: 'studio-shadow', params: { light, strength: 0.5 } } as Extract<Source, { op: string }>;
  const { patch, alpha } = renderStudioShadowPatch(source, { ...raster, roi, data: raster.data.slice() }, allowed, raster,
    atlasFor(product), 'working');
  renders++;
  const out = compositeDetailTransferPatch({ destination: raster, roi, alpha, patch, detail: 'none' }).raster;
  const luma = (d: Uint8Array, i: number) => srgbLuma709(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);
  const drop = new Float64Array(WIDTH * HEIGHT);
  for (let i = 0; i < drop.length; i++) if (!product[i]) drop[i] = Math.max(0, luma(raster.data, i) - luma(out.data, i));
  return drop;
}

const at = (drop: Float64Array, x: number, y: number) => drop[y * WIDTH + x]!;
function argmax(values: Float64Array) {
  let best = 0;
  for (let k = 1; k < values.length; k++) if (values[k]! > values[best]!) best = k;
  return best;
}
function rowSums(drop: Float64Array) {
  const rows = new Float64Array(HEIGHT);
  for (let i = 0; i < drop.length; i++) rows[Math.floor(i / WIDTH)]! += drop[i]!;
  return rows;
}
/** Drop-weighted mean column of the floor below the contact line. */
function centroidX(drop: Float64Array) {
  let sum = 0, weighted = 0;
  for (let y = CONTACT; y < HEIGHT; y++) for (let x = 0; x < WIDTH; x++) { sum += at(drop, x, y); weighted += x * at(drop, x, y); }
  return weighted / sum;
}

const SWEEPS: [string, Rgb][] = [['light grey sweep', [232, 232, 232]], ['clipped-white sweep', [255, 255, 255]]];

describe('studio shadow placement', () => {
  for (const [name, sweep] of SWEEPS) {
    it(`peaks on the contact line and falls off below it on a ${name}`, () => {
      const drop = dropMap(sweep, 'top-front');
      // Row of the largest per-row drop sum, the bank's contact-offset row: on the contact line, at most 2 px below.
      const peakRow = argmax(rowSums(drop));
      expect(peakRow).toBeGreaterThanOrEqual(CONTACT);
      expect(peakRow).toBeLessThanOrEqual(CONTACT + 2);
      // Under every product column the drop is deepest within 2 px of the base and never rises again below it.
      let columns = 0;
      for (let x = LEFT + 6; x < RIGHT - 6; x++) {
        let deepest = CONTACT;
        for (let y = CONTACT; y < HEIGHT; y++) if (at(drop, x, y) > at(drop, x, deepest)) deepest = y;
        expect(deepest - CONTACT).toBeLessThanOrEqual(2);
        for (let y = deepest + 1; y < HEIGHT; y++) expect(at(drop, x, y)).toBeLessThanOrEqual(at(drop, x, y - 1) + 0.75);
        columns++;
      }
      expect(columns).toBe(RIGHT - LEFT - 12);
      // A visible contact shadow that halves within the photographed range of distances.
      const middle = (LEFT + RIGHT) >> 1;
      const contactDrop = at(drop, middle, CONTACT + 2);
      expect(contactDrop).toBeGreaterThan(10);
      let half = CONTACT + 2;
      while (half < HEIGHT && at(drop, middle, half) > contactDrop / 2) half++;
      expect(half - CONTACT).toBeGreaterThanOrEqual(3);
      expect(half - CONTACT).toBeLessThanOrEqual(13);
      // Nothing is drawn above the floor beside the product further than its penumbra.
      for (let y = 0; y < CONTACT - 12; y++) for (let x = 0; x < WIDTH; x++) expect(at(drop, x, y)).toBe(0);
    });
  }

  it('centres the shadow on the product for frontal light and leans it away from a side light', () => {
    const middle = (LEFT + RIGHT - 1) / 2;
    const [, sweep] = SWEEPS[0]!;
    const front = centroidX(dropMap(sweep, 'top-front'));
    expect(Math.abs(front - middle)).toBeLessThanOrEqual(1);
    expect(centroidX(dropMap(sweep, 'front-left'))).toBeGreaterThan(front + 2);
    expect(centroidX(dropMap(sweep, 'front-right'))).toBeLessThan(front - 2);
    // Every case above reached renderStudioShadowPatch.
    expect(renders).toBeGreaterThanOrEqual(5);
  });
});
