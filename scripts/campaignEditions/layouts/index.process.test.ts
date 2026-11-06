import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PNG } from 'pngjs';
import type { ChannelId, Promotion } from '../types';
import { sha256 } from '../../graphicsPack/contract';
import { decodeSource } from '../../graphicsPack/decode';
import { render as fitPixels } from '../../graphicsPack/render';
import { openLayouts, LayoutHold } from './index';
import { designFor } from './design';
import { encode, planPhoto } from './photo';
import { openText } from './text';

const catalogRoot = process.env.CAMPAIGN_LAYOUT_CATALOG;
const fontPath = process.env.CAMPAIGN_LAYOUT_FONT;
const channels: ChannelId[] = ['square', 'story', 'banner'];
const brand = { name: 'Harbor & Field', accent: '#54766A', priceLabel: 'Price' };
interface CatalogRow { row: number; id: string; sku: string; fields: { product: string; price: string };
  status: string; photos: { name: string; sha256: string }[]; outputSha256: string }

describe.skipIf(!catalogRoot || !fontPath)('campaign layouts with local Chromium and actual verified catalog bytes', () => {
  let engine: Awaited<ReturnType<typeof openLayouts>>, font: Buffer, photo: Buffer, promotion: Promotion, rows: CatalogRow[];
  beforeAll(async () => {
    rows = (JSON.parse(await readFile(join(catalogRoot!, 'report.json'), 'utf8')) as { rows: CatalogRow[] }).rows;
    const row = rows.find(r => r.id === 'sku-001')!;
    expect(row.status).toBe('ready');
    font = await readFile(fontPath!); photo = await readFile(join(catalogRoot!, 'evidence/photos', row.photos[0]!.name));
    promotion = { row: row.row, id: row.id, sku: row.sku, product: row.fields.product, price: row.fields.price,
      photoSha256: row.photos[0]!.sha256, cardSha256: row.outputSha256 };
    engine = await openLayouts({ brand, font });
  }, 30_000);
  afterAll(async () => { await engine?.close(); });

  it('renders all channels with exact approved fit pixels and bounded truthful ink boxes', async () => {
    const source = await decodeSource(photo);
    for (const channel of channels) {
      const rendered = await engine.render(channel, promotion, photo), design = designFor(channel, brand.accent);
      const png = PNG.sync.read(rendered.bytes), fit = planPhoto(photo, promotion.photoSha256, design.photo);
      const expected = fitPixels(source, fit), well = design.photo;
      for (let y = 0; y < well.height; y++) {
        const offset = ((well.y + y) * png.width + well.x) * 4;
        expect(png.data.subarray(offset, offset + well.width * 4).equals(Buffer.from(expected.subarray(y * well.width * 4, (y + 1) * well.width * 4)))).toBe(true);
      }
      expect(rendered.photoBox.width / source.width).toBeCloseTo(fit.transform.scale);
      expect(rendered.photoBox.height / source.height).toBeCloseTo(fit.transform.scale);
      for (const name of ['brand', 'product', 'price', 'sku', 'priceLabel']) {
        const box = rendered.textBoxes[name]!;
        expect(box.width).toBeGreaterThan(0); expect(box.height).toBeGreaterThan(0);
        expect(box.x).toBeGreaterThan(0); expect(box.y).toBeGreaterThan(0);
        expect(box.x + box.width).toBeLessThan(rendered.width); expect(box.y + box.height).toBeLessThan(rendered.height);
      }
    }
  }, 30_000);

  it('confines photo differences to the photo well including alpha composition', async () => {
    const size = 1200, a = Buffer.alloc(size * size * 4, 255), b = Buffer.from(a);
    for (let i = 0; i < a.length; i += 4) { a[i] = 30; a[i + 3] = 128; b[i + 1] = 70; b[i + 3] = 64; }
    const first = encode(size, size, a), second = encode(size, size, b);
    const one = PNG.sync.read((await engine.render('banner', { ...promotion, photoSha256: sha256(first) }, first)).bytes);
    const two = PNG.sync.read((await engine.render('banner', { ...promotion, photoSha256: sha256(second) }, second)).bytes);
    const box = designFor('banner', brand.accent).photo; let changed = 0;
    for (let y = 0; y < one.height; y++) for (let x = 0; x < one.width; x++) {
      const at = (y * one.width + x) * 4, different = !one.data.subarray(at, at + 4).equals(two.data.subarray(at, at + 4));
      if (x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height) { if (different) changed++; }
      else if (different) throw new Error(`Photo escaped its well at ${x},${y}`);
    }
    expect(changed).toBeGreaterThan(100_000);
    expect(one.data[(40 * one.width + 40) * 4]).toBeGreaterThan(180);
  });

  it('keeps repeated SKU offers distinct, with deterministic PNG bytes and exact unchanged photo', async () => {
    const original = await engine.render('square', promotion, photo);
    const repeated = await engine.render('square', { ...promotion, id: 'offer-001', price: '$31.00' }, photo);
    const again = await engine.render('square', promotion, photo);
    expect(again.bytes.equals(original.bytes)).toBe(true); expect(repeated.bytes.equals(original.bytes)).toBe(false);
    const a = PNG.sync.read(original.bytes), b = PNG.sync.read(repeated.bytes);
    const well = designFor('square', brand.accent).photo;
    for (let y = well.y; y < well.y + well.height; y++) {
      const at = (y * a.width + well.x) * 4;
      expect(a.data.subarray(at, at + well.width * 4).equals(b.data.subarray(at, at + well.width * 4))).toBe(true);
    }
    expect(original.textBoxes.sku).toEqual(repeated.textBoxes.sku);
  });

  it('retains real near-white photographed detail', async () => {
    const row = rows.find(r => r.id === 'sku-022')!;
    const bytes = await readFile(join(catalogRoot!, 'evidence/photos', row.photos[0]!.name));
    for (const channel of channels) await expect(engine.render(channel, { ...promotion, photoSha256: row.photos[0]!.sha256 }, bytes)).resolves.toHaveProperty('bytes');
  });

  it('fits realistic long text while holding unfit maximum literals and unsupported glyphs', async () => {
    const long = 'Porcelain dining bowls with matching plates and polished stainless steel cutlery, set of twelve';
    for (const channel of channels) await expect(engine.render(channel, { ...promotion, product: long }, photo)).resolves.toHaveProperty('bytes');
    await expect(engine.render('square', { ...promotion, product: 'W'.repeat(256) }, photo)).rejects.toBeInstanceOf(LayoutHold);
    await expect(engine.render('banner', { ...promotion, product: 'Shoes \u{1f600}' }, photo)).rejects.toBeInstanceOf(LayoutHold);
    await expect(engine.render('square', { ...promotion, price: '1'.repeat(64) }, photo)).rejects.toBeInstanceOf(LayoutHold);
    await expect(engine.render('story', { ...promotion, sku: 'W'.repeat(48) }, photo)).rejects.toBeInstanceOf(LayoutHold);
  });

  it('preserves whole rendered strings and currency, and explicitly holds overfull maximum product text', async () => {
    const text = await openText(font);
    try {
      for (const literal of ['Polished  stainless steel  serving bowl with matching lid', 'i '.repeat(110)]) {
        text.begin();
        const layers = await text.fit(literal, designFor('story', brand.accent).fields.find(f => f.field === 'product')!);
        expect(layers.map(l => l.result.proof.text).join('')).toBe(literal);
      }
      text.begin();
      await expect(text.fit('i '.repeat(128), designFor('story', brand.accent).fields.find(f => f.field === 'product')!)).rejects.toBeInstanceOf(LayoutHold);
      text.begin();
      const price = '001,230.00';
      const layers = await text.fit(price, designFor('story', brand.accent).fields.find(f => f.field === 'price')!);
      expect(layers.map(l => l.result.proof.text).join('')).toBe(price);
    } finally { await text.close(); }
  });

  it('keeps integrity and lifecycle errors systemic, and snapshots caller data before awaiting', async () => {
    await expect(engine.render('square', { ...promotion, photoSha256: '0'.repeat(64) }, photo)).rejects.not.toBeInstanceOf(LayoutHold);
    const copy = Buffer.from(photo), row = { ...promotion };
    const render = engine.render('banner', row, copy); copy.fill(0); row.price = 'wrong';
    await expect(engine.render('square', promotion, photo)).rejects.not.toBeInstanceOf(LayoutHold);
    await expect(engine.close()).rejects.not.toBeInstanceOf(LayoutHold);
    const completed = await render;
    expect(completed.bytes.equals((await engine.render('banner', promotion, photo)).bytes)).toBe(true);
    await expect(openLayouts({ brand, font: Buffer.from('invalid font') })).rejects.not.toBeInstanceOf(LayoutHold);
  });
});
