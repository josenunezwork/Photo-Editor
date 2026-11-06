import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import type { ChannelId } from '../types';
import { designFor } from './design';
import { openText } from './text';

const channels: ChannelId[] = ['square', 'story', 'banner'];
const fontPath = process.env.CAMPAIGN_LAYOUT_FONT;

describe('campaign typography at one-third delivery size', () => {
  it('reserves a full 12 px line for short identifiers and labels with a 10 px fitting floor', () => {
    const photos = [
      { x: 64, y: 168, width: 952, height: 560 },
      { x: 88, y: 560, width: 904, height: 866 },
      { x: 32, y: 32, width: 552, height: 564 },
    ];
    for (const [i, channel] of channels.entries()) {
      const design = designFor(channel, '#28544C');
      expect(design.photo).toEqual(photos[i]);
      for (const field of design.fields.filter(f => f.field === 'sku' || f.field === 'priceLabel')) {
        expect(field.sizes[0]! / 3).toBeGreaterThanOrEqual(12);
        expect(Math.min(...field.sizes) / 3).toBeGreaterThanOrEqual(10);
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
});
