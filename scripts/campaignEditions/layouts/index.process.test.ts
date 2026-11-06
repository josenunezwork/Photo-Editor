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
import { CAPS } from './policy';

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

  it('matches cold native PNG bytes for adjacent and reordered repeated offers in every channel, including alpha', async () => {
    const cold = await openLayouts({ brand, font }, { photoCache: { entries: 0 } });
    const warm = await openLayouts({ brand, font });
    const alphaPixels = Buffer.alloc(1200 * 900 * 4, 255);
    for (let i = 0; i < alphaPixels.length; i += 4) {
      alphaPixels[i] = 35; alphaPixels[i + 1] = 110; alphaPixels[i + 3] = (i / 4) % 256;
    }
    const alpha = encode(1200, 900, alphaPixels);
    try {
      const sequence = [
        { bytes: photo, price: '$12.30', sku: 'sku-001', product: promotion.product },
        { bytes: photo, price: '$99.00', sku: 'offer-002', product: 'Second promotion' },
        { bytes: alpha, price: '001,230.00', sku: 'alpha-gyp', product: 'Translucent product' },
        { bytes: photo, price: '$12.30', sku: 'sku-001', product: promotion.product },
        { bytes: alpha, price: '$19.00', sku: 'alpha-gyp', product: 'Translucent product' },
      ];
      for (const [i, item] of sequence.entries()) for (const channel of [...channels].reverse()) {
        const row = { ...promotion, id: `repeat-${i}`, price: item.price, sku: item.sku,
          product: item.product, photoSha256: sha256(item.bytes) };
        const cached = await warm.render(channel, row, item.bytes), expected = await cold.render(channel, row, item.bytes);
        expect(cached.bytes.equals(expected.bytes)).toBe(true);
        expect(cached.photoBox).toEqual(expected.photoBox); expect(cached.textBoxes).toEqual(expected.textBoxes);
        cached.bytes.fill(0); cached.photoBox.x = 12345;
      }
      expect(warm.photoCacheStats()).toMatchObject({ hits: 9, misses: 6, entries: 6 });
      expect(cold.photoCacheStats()).toMatchObject({ hits: 0, misses: 15, entries: 0 });
      const poisoned = Buffer.from(photo); poisoned[100] ^= 1;
      await expect(warm.render('square', promotion, poisoned)).rejects.toThrow('SHA-256 mismatch');
      await expect(warm.render('square', { ...promotion, product: 'W'.repeat(256) }, photo)).rejects.toBeInstanceOf(LayoutHold);
    } finally { await warm.close(); await cold.close(); }
    expect(warm.photoCacheStats()).toMatchObject({ entries: 0, bytes: 0 });
    const reopened = await openLayouts({ brand, font });
    try { await reopened.render('banner', promotion, photo); expect(reopened.photoCacheStats().hits).toBe(0); }
    finally { await reopened.close(); }
  }, 60_000);

  it('charges attempt, logical photo work and returned byte limits on cache hits', async () => {
    const caps = CAPS as { attempts: number; work: number; outputBytes: number };
    const original = { attempts: caps.attempts, work: caps.work, outputBytes: caps.outputBytes };
    const plan = planPhoto(photo, promotion.photoSha256, designFor('banner', brand.accent).photo);
    for (const cap of ['attempts', 'work', 'outputBytes'] as const) {
      const bounded = await openLayouts({ brand, font });
      try {
        const result = await bounded.render('banner', promotion, photo);
        caps[cap] = cap === 'attempts' ? 2 : cap === 'work' ? plan.work * 2 : result.bytes.length * 2;
        await bounded.render('banner', promotion, photo);
        expect(bounded.photoCacheStats().hits).toBe(1);
        await expect(bounded.render('banner', promotion, photo)).rejects.not.toBeInstanceOf(LayoutHold);
      } finally { Object.assign(caps, original); await bounded.close(); }
    }
  }, 30_000);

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
