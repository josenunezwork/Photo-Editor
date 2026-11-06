import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { describe, expect, it, vi } from 'vitest';
import { chromium } from 'playwright';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { encode } from '../../catalogCards/compose';
import { sha256 } from '../../graphicsPack/contract';
import { crc32 } from '../../graphicsPack/decode';
import { buildLineSheet, SheetHold } from './index';
import type { SheetPromotion } from './contract';

const fontPath = process.env.CAMPAIGN_SHEET_FONT;
const brand = { name: 'Studio & Co', accent: '#28544c', priceLabel: 'Offer Price' };
function image(width = 800, height = 400, alpha = 255): Buffer {
  const pixels = Buffer.alloc(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = 34; pixels[i + 1] = 98; pixels[i + 2] = 128; pixels[i + 3] = alpha;
  }
  return encode(width, height, pixels);
}
function offer(id: number, photo: Buffer): SheetPromotion {
  return { row: id, id: `P${id}`, sku: 'REPEAT', product: 'Literal <product> & name',
    price: 'USD 1,234,567.89', photoSha256: sha256(photo), cardSha256: 'a'.repeat(64) };
}

describe.skipIf(!fontPath)('real local Chromium buyer PDF', () => {
  const context = async () => ({ brand, font: await readFile(fontPath!) });
  it('renders duplicate SKU promotions, 7-row pagination, JPEG and alpha photos at native quality', async () => {
    const photo = image(800, 400, 128), jpg = Buffer.from(jpeg.encode(PNG.sync.read(image()), 85).data);
    const rows = Array.from({ length: 7 }, (_, i) => offer(i + 1, i === 1 ? jpg : photo));
    const requested: string[] = [];
    const result = await buildLineSheet(await context(), rows, async p => { requested.push(p.id); return p.row === 2 ? jpg : photo; });
    expect(result.pages).toEqual([{ page: 1, rowIds: ['P1', 'P2', 'P3', 'P4', 'P5', 'P6'] }, { page: 2, rowIds: ['P7'] }]);
    expect(requested).toEqual(rows.map(p => p.id));
    expect(result.bytes.subarray(0, 5).toString()).toBe('%PDF-');
    expect(result.bytes.toString('latin1')).toMatch(/\/Count 2\b/u);
    expect(result.bytes.toString('latin1')).not.toMatch(/\/Author|\/EmbeddedFiles|\/JavaScript|\/URI/u);
  }, 120_000);
  it('identifies unreadable rows and permits an explicit eligible-row rerun', async () => {
    const photo = image(), good = offer(1, photo), bad = { ...offer(2, photo), product: 'W'.repeat(200) };
    await expect(buildLineSheet(await context(), [good, bad], async () => photo)).rejects.toMatchObject({ name: 'SheetHold', rowIds: ['P2'] });
    const result = await buildLineSheet(await context(), [good], async () => photo);
    expect(result.pages).toEqual([{ page: 1, rowIds: ['P1'] }]);
  }, 120_000);
  it('holds low-resolution and invisible images without returning a partial PDF', async () => {
    const tiny = image(20, 20), invisible = image(800, 400, 0);
    await expect(buildLineSheet(await context(), [offer(1, tiny), offer(2, invisible)], async p => p.row === 1 ? tiny : invisible))
      .rejects.toMatchObject({ name: 'SheetHold', rowIds: ['P1', 'P2'] });
  }, 120_000);
  it('holds a valid PNG container whose decoded scanline filter is invalid', async () => {
    const source = image(), raw = Buffer.alloc(400 * (800 * 4 + 1)); raw[0] = 5;
    const data = deflateSync(raw), chunk = Buffer.alloc(data.length + 12);
    chunk.writeUInt32BE(data.length, 0); chunk.write('IDAT', 4); data.copy(chunk, 8);
    chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
    const photo = Buffer.concat([source.subarray(0, 33), chunk, source.subarray(-12)]);
    await expect(buildLineSheet(await context(), [offer(1, photo)], async () => photo))
      .rejects.toMatchObject({ name: 'SheetHold', message: 'sheet-photo-decode-invalid', rowIds: ['P1'] });
  }, 120_000);
  it('rejects unsupported glyphs without falling back to a system font', async () => {
    const photo = image();
    await expect(buildLineSheet(await context(), [{ ...offer(1, photo), product: 'Product 東京' }], async () => photo))
      .rejects.toMatchObject({ name: 'SheetHold', rowIds: ['P1'] });
  }, 120_000);
  it('rejects a real PDF transport failure without returning bytes or a content hold', async () => {
    const failure = new Error('fixture PDF transport failed'), launch = chromium.launch.bind(chromium);
    vi.spyOn(chromium, 'launch').mockImplementation(async options => {
      const browser = await launch(options), newContext = browser.newContext.bind(browser);
      vi.spyOn(browser, 'newContext').mockImplementation(async options => {
        const session = await newContext(options), newPage = session.newPage.bind(session);
        vi.spyOn(session, 'newPage').mockImplementation(async () => {
          const page = await newPage(); vi.spyOn(page, 'pdf').mockRejectedValue(failure); return page;
        });
        return session;
      });
      return browser;
    });
    try {
      const photo = image();
      await expect(buildLineSheet(await context(), [offer(1, photo)], async () => photo)).rejects.toBe(failure);
    } finally { vi.restoreAllMocks(); }
  }, 120_000);
  it('keeps source callback failures and digest failures systemic', async () => {
    const photo = image(), row = offer(1, photo), sourceError = new Error('fixture transport failed');
    await expect(buildLineSheet(await context(), [row], async () => { throw sourceError; })).rejects.toBe(sourceError);
    await expect(buildLineSheet(await context(), [row], async () => Buffer.from('wrong bytes'))).rejects.toThrow('sheet-photo-digest-mismatch');
    await expect(buildLineSheet(await context(), [row], async () => { throw new SheetHold('wrong-owner-hold', ['P1']); }))
      .rejects.toMatchObject({ name: 'Error', message: 'sheet-photo-source-failed' });
  }, 120_000);
});
