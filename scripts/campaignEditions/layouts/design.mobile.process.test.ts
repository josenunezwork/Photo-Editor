import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import type { ChannelId } from '../types';
import { sha256 } from '../../graphicsPack/contract';
import { designFor } from './design';
import { openLayouts, LayoutHold } from './index';
import { encode } from './photo';
import { overlaps, union, type Box } from './policy';
import { openText } from './text';

const channels: ChannelId[] = ['square', 'story', 'banner'];
const fontPath = process.env.CAMPAIGN_LAYOUT_FONT;
// Concrete old-fit controls bind to the verified catalog TTF, not a substituted system face.
const fontSha256 = 'd72db21f9242aedd6b917d8549ad5921766b24d5f8d0becfda2ff4c620b3c2e0';
const legacy: Record<ChannelId, Record<'sku' | 'priceLabel', { value: string; box: Box; sizes: number[] }>> = {
  square: {
    sku: { value: 'SKU-gjpqy-0123456789-0123456789-0123456789', box: { x: 56, y: 968, width: 636, height: 56 }, sizes: [28, 24] },
    priceLabel: { value: 'Promotional Sale Price', box: { x: 740, y: 784, width: 284, height: 76 }, sizes: [26, 24] },
  },
  story: {
    sku: { value: 'WAREHOUSE-WINDOW-WHITE-WOOD-MEDIUM-WWWW012345', box: { x: 80, y: 1772, width: 920, height: 64 }, sizes: [32, 28] },
    priceLabel: { value: 'WORLDWIDE WHOLESALE MAXIMUM WINDOW MEMBER PRICE', box: { x: 80, y: 1544, width: 920, height: 64 }, sizes: [32, 28] },
  },
  banner: {
    sku: { value: 'SKU-gjpqy-0123456789-0123456789-012345', box: { x: 644, y: 550, width: 516, height: 48 }, sizes: [24, 22] },
    priceLabel: { value: 'PROMOTIONAL WINDOW MEMBERSHIP PRICE', box: { x: 644, y: 372, width: 516, height: 48 }, sizes: [26, 22] },
  },
};

describe('campaign typography at one-third delivery size', () => {
  it('prefers 12 px for normal small-screen identifiers and labels, with legacy sizes only at the tail', () => {
    const photos = [
      { x: 64, y: 168, width: 952, height: 560 },
      { x: 88, y: 560, width: 904, height: 866 },
      { x: 32, y: 32, width: 552, height: 564 },
    ];
    for (const [i, channel] of channels.entries()) {
      const design = designFor(channel, '#28544C');
      expect(design.photo).toEqual(photos[i]);
      for (const field of design.fields.filter(f => f.field === 'sku' || f.field === 'priceLabel')) {
        expect(field.sizes.slice(0, 3)).toEqual([36, 32, 30]);
        const original = legacy[channel][field.field as 'sku' | 'priceLabel'];
        expect(field.sizes.slice(3)).toEqual(original.sizes.filter(size => size < 30));
        expect(Math.min(...field.sizes)).toBe(Math.min(...original.sizes));
        expect(field.width).toBe(original.box.width);
        // The fitter budgets both line metrics and padding before it can try a size.
        expect(field.height).toBeGreaterThanOrEqual(Math.ceil(field.sizes[0]! * 1.3) + 16);
      }
      if (channel === 'story') expect(design.fields.every(f => f.y >= 100 && f.y + f.height <= 1836)).toBe(true);
    }
  });

  it.skipIf(!fontPath)('actually fits short SKUs at 12 px while retaining descenders and representative longer literals', async () => {
    const text = await openText(await readFile(fontPath!));
    try {
      for (const channel of channels) {
        const design = designFor(channel, '#28544C');
        for (const sample of [
          { field: 'sku', value: 'sku-001', minimum: 12 },
          { field: 'sku', value: 'sku-gjpqy-012', minimum: 12 },
          { field: 'sku', value: 'SKU-gjpqy-0123456789', minimum: 10 },
          { field: 'priceLabel', value: 'Price', minimum: 12 },
          { field: 'priceLabel', value: 'Sale Price', minimum: 10 },
          { field: 'price', value: '$1,299.00', minimum: 12 },
          { field: 'product', value: 'Porcelain dining bowls with matching plates and polished stainless steel cutlery, set of twelve', minimum: 0 },
        ] as const) {
          const region = design.fields.find(f => f.field === sample.field)!;
          text.begin();
          const layers = await text.fit(sample.value, region);
          expect(layers.map(layer => layer.result.proof.text).join('')).toBe(sample.value);
          for (const layer of layers) {
            expect(layer.slot.fontSize / 3).toBeGreaterThanOrEqual(sample.minimum);
            const ink = layer.result.proof.ink;
            expect(ink.x).toBeGreaterThanOrEqual(region.x);
            expect(ink.y).toBeGreaterThanOrEqual(region.y);
            expect(ink.x + ink.width).toBeLessThanOrEqual(region.x + region.width);
            expect(ink.y + ink.height).toBeLessThanOrEqual(region.y + region.height);
          }
        }
      }
    } finally { await text.close(); }
  }, 30_000);

  it.skipIf(!fontPath)('preserves old-fit long literals through the actual renderer; legacy fallback is below the normal 12 px small-screen target', async () => {
    const font = await readFile(fontPath!);
    expect(sha256(font)).toBe(fontSha256);
    const text = await openText(font);
    const photo = encode(1200, 1200, new Uint8Array(1200 * 1200 * 4).fill(160));
    const promotion = { row: 1, id: 'fallback-control', sku: '', product: 'Dining bowls', price: '$1,299.00',
      photoSha256: sha256(photo), cardSha256: '0'.repeat(64) };
    try {
      for (const channel of channels) {
        const design = designFor(channel, '#28544C'), controls = legacy[channel];
        const expectedBoxes: Record<string, Box> = {};
        for (const field of ['sku', 'priceLabel'] as const) {
          const control = controls[field], region = design.fields.find(f => f.field === field)!;
          text.begin();
          const oldFit = await text.fit(control.value, { ...region, ...control.box, sizes: control.sizes });
          expect(oldFit.map(layer => layer.result.proof.text).join('')).toBe(control.value);
          text.begin();
          await expect(text.fit(control.value, { ...region, sizes: [36, 32, 30] })).rejects.toBeInstanceOf(LayoutHold);
          if (channel === 'banner' && field === 'priceLabel') {
            // The full literal needs the original width even at the original 22 px floor.
            text.begin();
            await expect(text.fit(control.value, { ...region, width: region.width - 1 })).rejects.toBeInstanceOf(LayoutHold);
          }
          text.begin();
          const fitted = await text.fit(control.value, region);
          expect(fitted.map(layer => layer.result.proof.text).join('')).toBe(control.value);
          expect(fitted.map(layer => layer.slot.fontSize)).toEqual(oldFit.map(layer => layer.slot.fontSize));
          for (const layer of fitted) {
            expect(layer.slot.fontSize).toBeGreaterThanOrEqual(Math.min(...control.sizes));
            expect(layer.slot.fontSize).toBeLessThan(30);
            const ink = layer.result.proof.ink;
            expect(ink.x).toBeGreaterThanOrEqual(region.x + 8);
            expect(ink.y).toBeGreaterThanOrEqual(region.y + 8);
            expect(ink.x + ink.width).toBeLessThanOrEqual(region.x + region.width - 8);
            expect(ink.y + ink.height).toBeLessThanOrEqual(region.y + region.height - 8);
          }
          expectedBoxes[field] = union(fitted.map(layer => layer.result.proof.ink));
        }
        const engine = await openLayouts({ font, brand: { name: 'Harbor & Field', accent: '#28544C', priceLabel: controls.priceLabel.value } });
        try {
          const row = { ...promotion, sku: controls.sku.value };
          const rendered = await engine.render(channel, row, photo), repeated = await engine.render(channel, row, photo);
          expect(repeated.bytes.equals(rendered.bytes)).toBe(true);
          expect(repeated.textBoxes).toEqual(rendered.textBoxes);
          expect(rendered.textBoxes).toMatchObject(expectedBoxes);
          const boxes = [rendered.photoBox, ...Object.values(rendered.textBoxes)];
          for (const [i, box] of boxes.entries()) expect(boxes.slice(i + 1).some(other => overlaps(box, other))).toBe(false);
          const png = PNG.sync.read(rendered.bytes);
          for (const field of ['sku', 'priceLabel'] as const) {
            const region = design.fields.find(f => f.field === field)!, ink: Box[] = [];
            const at = (region.y * png.width + region.x) * 4, background = png.data.subarray(at, at + 4);
            for (let y = region.y; y < region.y + region.height; y++) for (let x = region.x; x < region.x + region.width; x++) {
              const p = (y * png.width + x) * 4;
              if (!png.data.subarray(p, p + 4).equals(background)) ink.push({ x, y, width: 1, height: 1 });
            }
            expect(union(ink)).toEqual(rendered.textBoxes[field]);
          }
        } finally { await engine.close(); }
      }
    } finally { await text.close(); }
  }, 30_000);
});
