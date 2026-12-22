import { describe, expect, it } from 'vitest';
import { sha256 } from '../../graphicsPack/contract';
import { encode, openPhotos, planPhoto } from './photo';
import { CAPS, LayoutHold, type Box, literal, overlaps } from './policy';
import { designFor } from './design';

const well = { x: 4, y: 3, width: 16, height: 20 };
function fixture(tone = 40): Buffer {
  const pixels = Buffer.alloc(32 * 24 * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = tone; pixels[i + 1] = (i / 4) % 256; pixels[i + 2] = 170;
    pixels[i + 3] = (i / 4) % 256;
  }
  return encode(32, 24, pixels);
}
async function paint(session: ReturnType<typeof openPhotos>, bytes: Buffer, box: Box = well) {
  const output = Buffer.alloc(32 * 32 * 4, 255);
  const photoBox = await session.prepare(bytes, sha256(bytes), box).paint(output, 32);
  return { output, photoBox };
}

describe('private verified photo well cache', () => {
  it('reuses exact alpha-on-white pixels, while outputs, positions, plans and snapshots stay independent', async () => {
    const warm = openPhotos(), cold = openPhotos({ entries: 0 }), bytes = fixture();
    const original = await paint(warm, bytes);
    const expected = Buffer.from(original.output);
    original.output.fill(0); original.photoBox.x = 999;
    const stats = warm.stats(); stats.bytes = 999; stats.hits = 999;
    expect(await paint(warm, bytes)).toEqual(await paint(cold, bytes));
    expect((await paint(warm, bytes)).output.equals(expected)).toBe(true);
    const moved = { ...well, x: 9, y: 7 }, reshaped = { ...well, width: 20, height: 16 };
    expect(await paint(warm, bytes, moved)).toEqual(await paint(cold, bytes, moved));
    expect(await paint(warm, bytes, reshaped)).toEqual(await paint(cold, bytes, reshaped));
    const mutable = fixture(90), box = { ...well };
    const pending = warm.prepare(mutable, sha256(mutable), box);
    const snapshot = Buffer.from(mutable); mutable.fill(0); box.x = 1000;
    const output = Buffer.alloc(32 * 32 * 4, 255);
    expect(await pending.paint(output, 32)).toEqual((await paint(cold, snapshot)).photoBox);
    expect(output.equals((await paint(cold, snapshot)).output)).toBe(true);
    expect(warm.stats()).toMatchObject({ hits: 2, misses: 4, entries: 4 });
    await expect(pending.paint(output, 32)).rejects.toThrow('already painted');
    warm.close(); cold.close();
    expect(warm.stats()).toMatchObject({ bytes: 0, entries: 0 });
    expect(() => warm.prepare(bytes, sha256(bytes), well)).toThrow('closed');
  });

  it('rechecks actual SHA, admission and fit on warm hits, and never admits held photo wells', async () => {
    const cache = openPhotos(), bytes = fixture(), digest = sha256(bytes);
    await paint(cache, bytes);
    const poisoned = Buffer.from(bytes); poisoned[poisoned.length - 1] ^= 1;
    expect(() => cache.prepare(poisoned, digest, well)).toThrow('SHA-256 mismatch');
    expect(() => cache.prepare(poisoned, sha256(poisoned), well)).toThrow(LayoutHold);
    expect(() => cache.prepare(bytes, digest, { ...well, width: 100, height: 100 })).toThrow(LayoutHold);
    expect(() => cache.prepare(Buffer.alloc(CAPS.photoBytes + 1), digest, well)).toThrow('photo byte cap');
    const blank = encode(32, 24, Buffer.alloc(32 * 24 * 4, 255));
    for (let i = 0; i < 2; i++) await expect(paint(cache, blank)).rejects.toThrow(LayoutHold);
    expect(cache.stats()).toMatchObject({ hits: 0, entries: 1 });
    expect(await paint(cache, bytes)).toEqual(await paint(openPhotos({ bytes: 0 }), bytes));
    cache.close();
  });

  it('keeps retained bytes outside caller-accessible Node Buffer pool backing', async () => {
    const cache = openPhotos(), source = fixture(), bytes = Buffer.allocUnsafeSlow(source.length);
    source.copy(bytes);
    const first = await paint(cache, bytes), crop = Buffer.alloc(well.width * well.height * 4);
    for (let y = 0; y < well.height; y++) {
      const at = ((well.y + y) * 32 + well.x) * 4;
      first.output.copy(crop, y * well.width * 4, at, at + well.width * 4);
    }
    const png = encode(well.width, well.height, crop), needle = Buffer.allocUnsafeSlow(png.length);
    png.copy(needle);
    const callerBacking = Buffer.from(Buffer.allocUnsafe(1).buffer);
    for (let start = 0; ;) {
      const at = callerBacking.indexOf(needle, start);
      if (at < 0) break;
      callerBacking[at + needle.length - 5] ^= 1; start = at + needle.length;
    }
    expect(await paint(cache, bytes)).toEqual(first);
    expect(cache.stats().hits).toBe(1); cache.close();
  });

  it('evicts the least recently used entry and falls back without relaxing byte or entry caps', async () => {
    const a = fixture(30), b = fixture(70), c = fixture(90), cache = openPhotos({ entries: 2 });
    const first = await paint(cache, a);
    const entryBytes = cache.stats().bytes;
    await paint(cache, b); await paint(cache, a); await paint(cache, c);
    expect(cache.stats()).toMatchObject({ hits: 1, misses: 3, entries: 2, evictions: 1, peakEntries: 2 });
    await paint(cache, b);
    expect(cache.stats()).toMatchObject({ misses: 4, evictions: 2 });
    expect((await paint(cache, a)).output.equals(first.output)).toBe(true);
    const tight = openPhotos({ bytes: entryBytes - 1 });
    for (let i = 0; i < 2; i++) expect(await paint(tight, a)).toEqual(first);
    expect(tight.stats()).toMatchObject({ entries: 0, bytes: 0, peakBytes: 0, bypasses: 2 });
    const byteBound = openPhotos({ bytes: entryBytes * 2 });
    for (const bytes of [a, b, c, a, b, c]) {
      await paint(byteBound, bytes);
      expect(byteBound.stats().bytes).toBeLessThanOrEqual(entryBytes * 2);
    }
    expect(byteBound.stats().evictions).toBeGreaterThan(0);
    for (const session of [cache, tight, byteBound]) { session.close(); expect(session.stats().bytes).toBe(0); }
    for (const limits of [{ entries: -1 }, { entries: 0.5 }, { entries: CAPS.photoCacheEntries + 1 },
      { bytes: NaN }, { bytes: CAPS.photoCacheBytes + 1 }]) expect(() => openPhotos(limits)).toThrow('cache limits');
  });
});

describe('policy', () => {
  describe('campaign layout admission', () => {
    it('uses independently located frames and text at exact delivery sizes', () => {
      const designs = ['square', 'story', 'banner'].map(channel => designFor(channel as 'square' | 'story' | 'banner', '#FFFFFF'));
      expect(designs.map(d => [d.width, d.height])).toEqual([[1080, 1080], [1080, 1920], [1200, 628]]);
      expect(new Set(designs.map(d => JSON.stringify(d.photo))).size).toBe(3);
      for (const design of designs) for (const field of design.fields) expect(overlaps(field, design.photo)).toBe(false);
      expect(designs[1]!.fields.every(f => f.y >= 100 && f.y + f.height <= 1836)).toBe(true);
    });
    it('bounds complete literals without normalization or locale conversion', () => {
      for (const field of ['brand', 'product', 'price', 'priceLabel', 'sku'] as const) {
        expect(() => literal('i'.repeat(CAPS.textLength[field]), field)).not.toThrow();
        expect(() => literal('i'.repeat(CAPS.textLength[field] + 1), field)).toThrow(LayoutHold);
      }
      expect(() => literal('001,230.00', 'price')).not.toThrow();
      expect(() => literal('SKU-0001', 'sku')).not.toThrow();
      for (const value of ['', '  ', 'A\nB', '\u0000']) expect(() => literal(value, 'product')).toThrow(LayoutHold);
    });
    it('treats source substitution as an integrity error, not a row hold', () => {
      const bytes = encode(2, 2, Buffer.alloc(16, 255));
      try { planPhoto(bytes, '0'.repeat(64), { x: 0, y: 0, width: 2, height: 2 }); throw Error('expected rejection'); }
      catch (error) { expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(LayoutHold); expect(String(error)).toContain('SHA-256'); }
    });
    it('holds native sources independently where a channel requires upscale', () => {
      const bytes = encode(600, 600, Buffer.alloc(600 * 600 * 4, 240));
      const sha = sha256(bytes);
      expect(planPhoto(bytes, sha, designFor('banner', '#123456').photo).transform.scale).toBeLessThan(1);
      expect(() => planPhoto(bytes, sha, designFor('story', '#123456').photo)).toThrow(LayoutHold);
      expect(() => planPhoto(Buffer.from('not a raster'), sha256('not a raster'), designFor('square', '#123456').photo)).toThrow(LayoutHold);
    });
  });
});
