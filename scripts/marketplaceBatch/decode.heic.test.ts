/**
 * HEIC/HEIF in the batch decoder: the container sniff, the header size read for the folder canvas, and the
 * route through the editor's own `decodeHeic`. The decoder is stood in for the routing cases; one case decodes a
 * tiny synthetic flat-colour HEIC (made with heif-enc from a generated 64x48 PNG) through the real libheif.
 */
import { createRequire } from 'node:module';
import { describe, expect, it, vi } from 'vitest';
import { iccProfileForNclx } from '@/lib/image/nclxColorProfile';

const stand = vi.hoisted(() => ({ real: true, calls: 0, next: null as null | (() => Promise<unknown>) }));
vi.mock('@/lib/image/foreignImageDecode', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/image/foreignImageDecode')>();
  return { ...actual, decodeHeic: async (bytes: Uint8Array) => {
    stand.calls += 1;
    return stand.real || !stand.next ? actual.decodeHeic(bytes) : stand.next();
  } };
});

const { decodeSourceSrgb, heicHeaderSize, sniffHeic } = await import('./decode');
const { ForeignImageDecodeError } = await import('@/lib/image/foreignImageDecode');

/** 64x48 flat (200, 60, 40), HEVC quality 90. Synthetic: no photo content. */
const FLAT_HEIC = Buffer.from('AAAAHGZ0eXBoZWljAAAAAG1pZjFoZWljbWlhZgAAAX1tZXRhAAAAAAAAACFoZGxyAAAAAAAAAABwaWN0AAAAAAAAAAAAAAAAAAAAAA5waXRtAAAAAAABAAAAImlsb2MAAAAAREAAAQABAAAAAAGhAAEAAAAAAAAAHgAAACNpaW5mAAAAAAABAAAAFWluZmUCAAAAAAEAAGh2YzEAAAAA/WlwcnAAAADdaXBjbwAAAHZodmNDAQNwAAAAAAAAAAAAHvAA/P34+AAADwNgAAEAGEABDAH//wNwAAADAJAAAAMAAAMAHroCQGEAAQAqQgEBA3AAAAMAkAAAAwAAAwAeoCCBBZbq5Ka5uAhoMCAAAAMAIAAAAwAhYgABAAZEAcFzwIkAAAATY29scm5jbHgAAQANAAaAAAAAFGlzcGUAAAAAAAAAQAAAAEAAAAAoY2xhcAAAAEAAAAABAAAAMAAAAAEAAAAAAAAAAv////AAAAACAAAAEHBpeGkAAAAAAwgICAAAABhpcG1hAAAAAAAAAAEAAQWBAgMFhAAAACZtZGF0AAAAGigBrwY4iS58L+5cf//+XT/Zf0Z5MzUwnOM/', 'base64');

const box = (type: string, body: Uint8Array) => {
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set([...type].map(c => c.charCodeAt(0)), 4);
  out.set(body, 8);
  return out;
};
const ascii = (text: string) => new Uint8Array([...text].map(c => c.charCodeAt(0)));
const ispe = (width: number, height: number) => {
  const body = new Uint8Array(12);
  new DataView(body.buffer).setUint32(4, width);
  new DataView(body.buffer).setUint32(8, height);
  return box('ispe', body);
};
/** An ftyp box with the given brands, then the given boxes (enough header for the sniff and the size read). */
const heif = (brands: readonly string[], ...rest: Uint8Array[]) => {
  const ftyp = box('ftyp', ascii(brands[0]! + '\0\0\0\0' + brands.slice(1).join('')));
  return new Uint8Array(Buffer.concat([ftyp, ...rest]));
};
const pixels = (width: number, height: number, rgba: readonly number[]) => {
  const data = new Uint8Array(width * height * 4);
  for (let p = 0; p < data.length; p += 4) data.set(rgba, p);
  return data;
};
const hasLibheif = (() => { try { createRequire(import.meta.url).resolve('libheif-js/package.json'); return true; } catch { return false; } })();

describe('batch decoder HEIC', () => {
  it('sniffs HEIC by its ftyp brands and leaves AVIF, JPEG and PNG alone', () => {
    expect(sniffHeic(heif(['heic', 'mif1', 'heic']))).toBe(true);
    expect(sniffHeic(heif(['mif1', 'mif1', 'heix']))).toBe(true);
    expect(sniffHeic(FLAT_HEIC)).toBe(true);
    expect(sniffHeic(heif(['avif', 'mif1', 'miaf']))).toBe(false);
    expect(sniffHeic(heif(['mif1', 'avif', 'mif1']))).toBe(false);
    expect(sniffHeic(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBe(false);
    expect(sniffHeic(new Uint8Array(8))).toBe(false);
  });

  it('reads the header size from the largest ispe property, so thumbnails and tiles do not win', () => {
    expect(heicHeaderSize(heif(['heic', 'mif1'], box('meta', new Uint8Array(Buffer.concat([ispe(320, 240), ispe(4032, 3024), ispe(512, 512)])))))).toEqual({ width: 4032, height: 3024 });
    // The coded size: HEVC pads 48 rows to one 64 px block and the file crops it back (clean aperture) on decode.
    expect(heicHeaderSize(FLAT_HEIC)).toEqual({ width: 64, height: 64 });
    expect(heicHeaderSize(heif(['heic', 'mif1']))).toBeNull();
    expect(heicHeaderSize(heif(['avif', 'mif1'], ispe(10, 10)))).toBeNull();
  });

  it.skipIf(!hasLibheif)('decodes a real HEIC through the editor decoder: upright, sRGB, opaque', async () => {
    stand.real = true;
    const result = await decodeSourceSrgb(new Uint8Array(FLAT_HEIC));
    if (!result.ok) throw new Error(result.reason);
    expect(result.source).toMatchObject({ format: 'heic', width: 64, height: 48, orientation: 1, alphaInput: false });
    const [r, g, b] = result.source.rgba;
    expect([Math.abs(r! - 200), Math.abs(g! - 60), Math.abs(b! - 40)].every(d => d <= 3)).toBe(true);
  });

  it('takes decoded pixels as sRGB when there is no profile and marks a real alpha channel', async () => {
    stand.real = false; stand.calls = 0;
    stand.next = async () => ({ width: 2, height: 2, data: pixels(2, 2, [10, 20, 30, 255]), iccProfile: null });
    const opaque = await decodeSourceSrgb(heif(['heic', 'mif1'], ispe(2, 2)));
    expect(opaque).toEqual({ ok: true, source: { format: 'heic', width: 2, height: 2, rgba: pixels(2, 2, [10, 20, 30, 255]), orientation: 1, alphaInput: false } });
    stand.next = async () => ({ width: 2, height: 2, data: pixels(2, 2, [10, 20, 30, 128]), iccProfile: null });
    expect(await decodeSourceSrgb(heif(['heic', 'mif1'], ispe(2, 2)))).toMatchObject({ ok: true, source: { alphaInput: true } });
    expect(stand.calls).toBe(2);
  });

  it('converts a Display P3 profile to sRGB through the tagged-PNG route and keeps the HEIC format', async () => {
    stand.real = false;
    const p3 = iccProfileForNclx({ colorPrimaries: 12, transferCharacteristics: 13 });
    expect(p3).not.toBeNull();
    stand.next = async () => ({ width: 2, height: 2, data: pixels(2, 2, [0, 200, 0, 255]), iccProfile: p3 });
    const result = await decodeSourceSrgb(heif(['heic', 'mif1'], ispe(2, 2)));
    if (!result.ok) throw new Error(result.reason);
    expect(result.source).toMatchObject({ format: 'heic', width: 2, height: 2, orientation: 1, alphaInput: false });
    expect(result.source.colorProfile).toBeTruthy();
    // P3 green lies outside sRGB: the converted red channel is pushed to 0 and green rises.
    expect(result.source.rgba[0]).toBe(0);
    expect(result.source.rgba[1]).toBeGreaterThan(200);
  });

  it('names a damaged file, a missing decoder package and an oversized header plainly', async () => {
    stand.real = false; stand.calls = 0;
    stand.next = async () => { throw new ForeignImageDecodeError('This HEIC image could not be decoded.'); };
    expect(await decodeSourceSrgb(heif(['heic', 'mif1'], ispe(2, 2)))).toEqual({ ok: false, reason: 'decode-failed: This HEIC image could not be decoded.' });
    stand.next = async () => { throw new Error("Cannot find package 'libheif-js'"); };
    expect(await decodeSourceSrgb(heif(['heic', 'mif1'], ispe(2, 2)))).toEqual({ ok: false, reason: expect.stringMatching(/^heic-decoder-unavailable: .*npm install/u) as unknown as string });
    expect(stand.calls).toBe(2);
    expect(await decodeSourceSrgb(heif(['heic', 'mif1'], ispe(9000, 9000)))).toEqual({ ok: false, reason: 'too-large' });
    expect(stand.calls).toBe(2);
  });
});
