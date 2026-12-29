import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';

import { extractColorProfileFromBytes } from './colorProfile';
import { decodeForeignImageForOpen, decodeForeignImageToPngFile, decodeHeic, ForeignImageDecodeError } from './foreignImageDecode';
import { hasForeignImageExtension, sniffForeignImageFormat, toBrowserDecodableImageFile } from './foreignImageFormat';
import { isSupportedImageFile } from './imageFileSupport';
import { readBoxHeader } from './isobmffColorProfile';
import { isTiffSignature } from './openableImageFile';
import { canDecodePngWithoutColorConversion } from './pngDecoder';
import { declaresNoColorTransform } from './srgbSource';
import { decodeTiff } from './tiffDecoder';

/** Mean RGB error at the four quadrant centres of the 64×48 corpus pattern (scripts/formats/pattern.ts). */
function patternError(width: number, _height: number, data: Uint8Array): number {
  const points = [[16, 12, [220, 40, 40]], [48, 12, [40, 180, 60]], [16, 36, [40, 70, 220]], [48, 36, [240, 220, 60]]] as const;
  let total = 0;
  for (const [x, y, rgb] of points) for (let c = 0; c < 3; c += 1) total += Math.abs(data[(y * width + x) * 4 + c]! - rgb[c]);
  return total / 12;
}

const fixture = (name: string) => new Uint8Array(readFileSync(resolve(import.meta.dirname, '../../../tests/fixtures/formats', name)));

describe('foreign image formats', () => {
  it('sniffs HEIC, leaves TIFF to the on-demand TIFF decoder and AVIF, PNG and JPEG to the browser', () => {
    expect(sniffForeignImageFormat(fixture('heic.heic'))).toBe('heic');
    expect(sniffForeignImageFormat(fixture('tiff-lzw.tif'))).toBeNull();
    expect(isTiffSignature(fixture('tiff-lzw.tif'))).toBe(true);
    expect(sniffForeignImageFormat(fixture('avif.avif'))).toBeNull();
    expect(sniffForeignImageFormat(fixture('png-8bit.png'))).toBeNull();
    expect(sniffForeignImageFormat(fixture('jpeg-srgb.jpg'))).toBeNull();
  });

  it('leaves an AVIF whose major brand is the generic mif1 to the browser, and still routes a mif1 HEIC', async () => {
    const ftyp = (major: string, compatible: string[]) => {
      const text = `ftyp${major}\0\0\0\0${compatible.join('')}`;
      return Uint8Array.from([0, 0, 0, text.length + 4, ...Array.from(text, character => character.charCodeAt(0))]);
    };
    const avif = ftyp('mif1', ['mif1', 'avif', 'miaf']);
    expect(sniffForeignImageFormat(avif)).toBeNull();
    expect(sniffForeignImageFormat(ftyp('msf1', ['msf1', 'avis']))).toBeNull();
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'heic']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'avif', 'heic']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', []))).toBe('heic');
    // The compatible brands sit past byte 16, so the open path has to read that far.
    const file = new File([avif, new Uint8Array(64)], 'photo.avif', { type: 'image/avif' });
    await expect(toBrowserDecodableImageFile(file)).resolves.toBe(file);
  });

  it('admits the new extensions on the open path even without a MIME type', () => {
    for (const name of ['IMG_0001.HEIC', 'DSC0001.HIF', 'scan.tif', 'scan.TIFF', 'x.heif', 'x.avif', 'x.gif', 'x.bmp']) {
      expect(isSupportedImageFile(new File([], name))).toBe(true);
    }
    expect(isSupportedImageFile(new File([], 'notes.txt'))).toBe(false);
    expect(hasForeignImageExtension('scan.tif')).toBe(false);
  });

  it('decodes the HEIC pattern upright with the right pixels', async () => {
    const image = await decodeHeic(fixture('heic.heic'));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(patternError(image.width, image.height, image.data)).toBeLessThan(14);
  });

  it.each(['tiff-rgb.tif', 'tiff-lzw.tif', 'tiff-cmyk.tif'])('the TIFF decoder opens the corpus file %s', (name) => {
    const image = decodeTiff(fixture(name));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(patternError(image.width, image.height, image.data)).toBeLessThan(name.includes('cmyk') ? 40 : 2);
  });
});

/** An ISO-BMFF `ftyp` box: major brand, minor version, then the compatible brands. */
function ftyp(major: string, compatible: readonly string[]): Uint8Array {
  const text = `ftyp${major}\0\0\0\0${compatible.join('')}`;
  const box = new Uint8Array(4 + text.length + 8);
  new DataView(box.buffer).setUint32(0, 4 + text.length);
  for (let index = 0; index < text.length; index += 1) box[4 + index] = text.charCodeAt(index);
  return box;
}

describe('HEIC routing by brand', () => {
  it('routes by the compatible brands when the major brand is a generic HEIF one', () => {
    // AVIF written with a generic major brand is the browser's to decode, not libheif's.
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'avif', 'miaf']))).toBeNull();
    expect(sniffForeignImageFormat(ftyp('msf1', ['msf1', 'avis']))).toBeNull();
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'heic']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', ['avif', 'heix']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'miaf']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('hevm', ['msf1']))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('avif', ['mif1', 'heic']))).toBeNull();
  });

  it('still decides from a 16-byte head, and ignores brands past the end of the box', () => {
    expect(sniffForeignImageFormat(ftyp('mif1', ['mif1', 'avif']).subarray(0, 16))).toBe('heic');
    expect(sniffForeignImageFormat(ftyp('heic', []).subarray(0, 12))).toBe('heic');
    const box = ftyp('mif1', ['mif1']);
    const withNextBox = new Uint8Array(box.length + 8);
    withNextBox.set(box);
    withNextBox.set([0x61, 0x76, 0x69, 0x66], box.length + 4); // "avif" inside the following box
    expect(sniffForeignImageFormat(withNextBox)).toBe('heic');
  });

  it('leaves an AVIF with a generic major brand to the browser on the open path', async () => {
    const file = new File([ftyp('mif1', ['mif1', 'avif', 'miaf']) as Uint8Array<ArrayBuffer>], 'photo.avif');
    expect(await toBrowserDecodableImageFile(file)).toBe(file);
  });
});

/** The corpus HEIC with its `nclx` colour box (colour primaries, transfer characteristics) rewritten in place. */
function heicWithNclx(colorPrimaries: number, transferCharacteristics: number): Uint8Array {
  const bytes = fixture('heic.heic');
  const at = bytes.findIndex((_, index) => String.fromCharCode(...bytes.subarray(index, index + 8)) === 'colrnclx');
  expect(at).toBeGreaterThan(0);
  new DataView(bytes.buffer).setUint16(at + 8, colorPrimaries, false);
  new DataView(bytes.buffer).setUint16(at + 10, transferCharacteristics, false);
  return bytes;
}

/** An `XYZType` tag of an ICC profile, as numbers. */
function profileXyz(profile: Uint8Array, signature: string): number[] {
  const view = new DataView(profile.buffer, profile.byteOffset, profile.byteLength);
  for (let index = 0; index < view.getUint32(128, false); index += 1) {
    const entry = 132 + index * 12;
    if (String.fromCharCode(...profile.subarray(entry, entry + 4)) !== signature) continue;
    const offset = view.getUint32(entry + 4, false);
    return [0, 1, 2].map(each => view.getInt32(offset + 8 + each * 4, false) / 65_536);
  }
  throw new Error(`no ${signature} tag`);
}

describe('HEIC colour described by an nclx box only', () => {
  it('reads Display P3 nclx as the Display P3 profile, matching the primaries of a real one', async () => {
    const image = await decodeHeic(heicWithNclx(12, 13));
    expect(image.iccProfile).not.toBeNull();
    const real = (await decodeHeic(fixture('heic-display-p3.heic'))).iccProfile!;
    for (const tag of ['rXYZ', 'gXYZ', 'bXYZ', 'wtpt']) {
      const made = profileXyz(image.iccProfile!, tag);
      profileXyz(real, tag).forEach((value, index) => { expect(made[index]).toBeCloseTo(value, 2); });
    }
    const png = new Uint8Array(await (await decodeForeignImageToPngFile(new File([heicWithNclx(12, 13) as Uint8Array<ArrayBuffer>], 'p3.heic'), 'heic')).arrayBuffer());
    expect(extractColorProfileFromBytes(png).summary).toMatchObject({ name: 'Display P3', source: 'embedded', colorSpace: 'RGB' });
  });

  it('reads BT.2020 SDR nclx as a BT.2020 profile', async () => {
    const image = await decodeHeic(heicWithNclx(9, 1));
    expect(profileXyz(image.iccProfile!, 'gXYZ')[1]).toBeCloseTo(0.6780, 2);
    const png = new Uint8Array(await (await decodeForeignImageToPngFile(new File([heicWithNclx(9, 1) as Uint8Array<ArrayBuffer>], 'wide.heic'), 'heic')).arrayBuffer());
    expect(extractColorProfileFromBytes(png).summary.name).toBe('BT.2020 (BT.709 curve)');
  });

  it('leaves sRGB, unspecified and HDR nclx exactly as before: no profile, same pixels', async () => {
    const before = await decodeHeic(fixture('heic.heic'));
    for (const [primaries, transfer] of [[2, 2], [1, 13], [1, 1], [9, 16], [9, 18], [12, 16]] as const) {
      const image = await decodeHeic(heicWithNclx(primaries, transfer));
      expect(image.iccProfile).toBeNull();
      expect(image.data).toEqual(before.data);
    }
  });

  it('does not change the pixels it hands on when it adds the profile', async () => {
    expect((await decodeHeic(heicWithNclx(12, 13))).data).toEqual((await decodeHeic(fixture('heic.heic'))).data);
  });
});

describe('HEIC colour for callers outside the open path', () => {
  it('converts a profiled HEIC in place via icc_transform.wasm without encoding a stand-in PNG', async () => {
    const { loadColourWasm } = await import('@/../scripts/marketplaceBatch/colourWasm');
    const { COLOUR_WASM_SHA256 } = await import('@/../scripts/marketplaceBatch/decode');
    const { decodeForeignImageToSrgbPixels } = await import('./foreignImageDecode');
    const { iccTransformWasmCalls, setIccTransformWasmSourceForTests } = await import('./iccTransformWasm');
    const refWasm = loadColourWasm(COLOUR_WASM_SHA256)!;
    setIccTransformWasmSourceForTests(null);

    const createImageBitmapSpy = vi.fn();
    vi.stubGlobal('document', {});
    vi.stubGlobal('createImageBitmap', createImageBitmapSpy);
    try {
      for (const bytes of [fixture('heic-display-p3.heic'), heicWithNclx(12, 13)]) {
        const raw = await decodeHeic(bytes);
        const expected = new Uint8Array(raw.data);
        expect(refWasm.transformRgba8(raw.iccProfile!, expected)).toBe(true);
        const callsBefore = iccTransformWasmCalls();
        const pixels = await decodeForeignImageToSrgbPixels(new File([bytes as Uint8Array<ArrayBuffer>], 'a.heic'));
        expect(iccTransformWasmCalls()).toBe(callsBefore + 1);
        expect(pixels.data).toEqual(expected);
        expect(pixels.data).not.toEqual(raw.data);
      }
      expect(createImageBitmapSpy).not.toHaveBeenCalled();

      // No profile: nothing to convert, so neither WASM ICC nor the browser is asked.
      const callsBeforePlain = iccTransformWasmCalls();
      const plain = await decodeForeignImageToSrgbPixels(new File([fixture('heic.heic') as Uint8Array<ArrayBuffer>], 'a.heic'));
      expect(plain.data).toEqual((await decodeHeic(fixture('heic.heic'))).data);
      expect(iccTransformWasmCalls()).toBe(callsBeforePlain);
      expect(createImageBitmapSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('falls back to the tagged PNG and browser decode when icc_transform.wasm is unavailable', async () => {
    const { setIccTransformWasmSourceForTests } = await import('./iccTransformWasm');
    setIccTransformWasmSourceForTests(async () => { throw new Error('offline'); });
    const seen: Uint8Array[] = [];
    const converted = { width: 64, height: 48, data: new Uint8Array(64 * 48 * 4).fill(7) };
    vi.stubGlobal('document', {});
    vi.stubGlobal('createImageBitmap', async (source: Blob, options: ImageBitmapOptions) => {
      expect(options).toMatchObject({ colorSpaceConversion: 'default', premultiplyAlpha: 'none' });
      seen.push(new Uint8Array(await source.arrayBuffer()));
      return { close: () => undefined };
    });
    const readSrgbSpy = vi.fn(() => converted);
    const readRawSpy = vi.fn();
    vi.doMock('./readSrgbExportBitmapPixels', () => ({ readSrgbExportBitmapPixels: readSrgbSpy }));
    vi.doMock('@/engine/readExportBitmapPixels', () => ({ readExportBitmapPixels: readRawSpy }));
    try {
      const { decodeForeignImageToSrgbPixels } = await import('./foreignImageDecode');
      for (const bytes of [fixture('heic-display-p3.heic'), heicWithNclx(12, 13)]) {
        expect(await decodeForeignImageToSrgbPixels(new File([bytes as Uint8Array<ArrayBuffer>], 'a.heic'))).toBe(converted);
      }
      expect(readSrgbSpy).toHaveBeenCalledTimes(2);
      expect(readRawSpy).not.toHaveBeenCalled();
      expect(seen.map(png => extractColorProfileFromBytes(png).summary.name)).toEqual(['Display P3', 'Display P3']);
    } finally {
      setIccTransformWasmSourceForTests(null);
      vi.doUnmock('./readSrgbExportBitmapPixels');
      vi.doUnmock('@/engine/readExportBitmapPixels');
      vi.unstubAllGlobals();
    }
  });

  it('still returns the decoded pixels when neither WASM ICC nor the browser can convert', async () => {
    const { setIccTransformWasmSourceForTests } = await import('./iccTransformWasm');
    setIccTransformWasmSourceForTests(async () => { throw new Error('offline'); });
    try {
      const { decodeForeignImageToSrgbPixels } = await import('./foreignImageDecode');
      const pixels = await decodeForeignImageToSrgbPixels(new File([fixture('heic-display-p3.heic') as Uint8Array<ArrayBuffer>], 'a.heic'));
      expect(pixels.data).toEqual((await decodeHeic(fixture('heic-display-p3.heic'))).data);
    } finally {
      setIccTransformWasmSourceForTests(null);
    }
  });
});

describe('HEIC colour profile', () => {
  it('names the real profile in the document colour summary', async () => {
    expect(extractColorProfileFromBytes(await pngOf('heic-display-p3.heic')).summary.name).toBe('Display P3');
  });

  it('returns the embedded Display P3 profile with the pixels', async () => {
    const image = await decodeHeic(fixture('heic-display-p3.heic'));
    expect([image.width, image.height]).toEqual([64, 48]);
    expect(image.iccProfile?.byteLength).toBeGreaterThan(128);
    expect(extractColorProfileFromBytes(await pngOf('heic-display-p3.heic')).data).toEqual(image.iccProfile);
    expect((await decodeHeic(fixture('heic.heic'))).iccProfile).toBeNull();
  });

  it('carries the profile into the PNG so the open path converts it, and leaves an untagged HEIC untagged', async () => {
    const tagged = await pngOf('heic-display-p3.heic');
    // Both predicates must say "colour-managed": otherwise P3 values would be shown as sRGB.
    expect(declaresNoColorTransform(tagged)).toBe(false);
    expect(canDecodePngWithoutColorConversion(tagged)).toBe(false);
    const plain = await pngOf('heic.heic');
    expect(declaresNoColorTransform(plain)).toBe(true);
    expect(extractColorProfileFromBytes(plain).data).toBeNull();
  });
});

async function pngOf(name: string): Promise<Uint8Array> {
  const file = await decodeForeignImageToPngFile(new File([fixture(name) as Uint8Array<ArrayBuffer>], name), 'heic');
  expect(file.type).toBe('image/png');
  return new Uint8Array(await file.arrayBuffer());
}

/** Wraps a 4-byte box type and payload into an ISO-BMFF box. */
function isoBox(type: string, ...parts: readonly Uint8Array[]): Uint8Array {
  const payload = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(8 + payload);
  new DataView(out.buffer).setUint32(0, out.byteLength, false);
  for (let i = 0; i < 4; i += 1) out[4 + i] = type.charCodeAt(i);
  let at = 8;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
}

/** Builds a valid 2×1 tiled (`grid`, 128×48) HEIC from the single-tile 64×48 corpus HEIC, with a thumbnail as the last item. */
function buildTiledHeic(single: Uint8Array): { bytes: Uint8Array; mdatOffset: number; tileLength: number } {
  const view = new DataView(single.buffer, single.byteOffset, single.byteLength);
  let hvcc: Uint8Array | null = null;
  let mdatData: Uint8Array | null = null;
  for (let offset = 0; offset + 8 <= single.byteLength;) {
    const box = readBoxHeader(single, view, offset, single.byteLength);
    if (!box) break;
    if (box.type === 'mdat') mdatData = single.subarray(box.contentStart, box.end);
    if (box.type === 'meta') {
      for (let m = box.contentStart + 4; m + 8 <= box.end;) {
        const sub = readBoxHeader(single, view, m, box.end);
        if (!sub) break;
        if (sub.type === 'iprp') {
          for (let p = sub.contentStart; p + 8 <= sub.end;) {
            const pbox = readBoxHeader(single, view, p, sub.end);
            if (!pbox) break;
            if (pbox.type === 'ipco') {
              for (let c = pbox.contentStart; c + 8 <= pbox.end;) {
                const prop = readBoxHeader(single, view, c, pbox.end);
                if (!prop) break;
                if (prop.type === 'hvcC') hvcc = single.subarray(c, prop.end);
                c = prop.end;
              }
            }
            p = pbox.end;
          }
        }
        m = sub.end;
      }
    }
    offset = box.end;
  }
  if (!hvcc || !mdatData) throw new Error('Could not extract hvcC and mdat from heic.heic');

  const ascii = (text: string) => Uint8Array.from(text, ch => ch.charCodeAt(0));
  const u16 = (v: number) => Uint8Array.of((v >>> 8) & 0xff, v & 0xff);
  const u32 = (v: number) => Uint8Array.of((v >>> 24) & 0xff, (v >>> 16) & 0xff, (v >>> 8) & 0xff, v & 0xff);
  const full = (version: number, flags = 0) => Uint8Array.of(version, (flags >>> 16) & 0xff, (flags >>> 8) & 0xff, flags & 0xff);
  const ispe = (w: number, h: number) => isoBox('ispe', full(0), u32(w), u32(h));
  const infe = (id: number, type: string) => isoBox('infe', full(2), u16(id), u16(0), ascii(type), Uint8Array.of(0));

  const ftypBox = isoBox('ftyp', ascii('heic'), u32(0), ascii('mif1'), ascii('heic'));
  const hdlr = isoBox('hdlr', full(0), u32(0), ascii('pict'), new Uint8Array(12), Uint8Array.of(0));
  const pitm = isoBox('pitm', full(0), u16(1));
  const iinf = isoBox('iinf', full(0), u16(4), infe(1, 'grid'), infe(2, 'hvc1'), infe(3, 'hvc1'), infe(4, 'hvc1'));
  const iref = isoBox('iref', full(0), isoBox('dimg', u16(1), u16(2), u16(2), u16(3)), isoBox('thmb', u16(4), u16(1), u16(1)));
  const ipco = isoBox('ipco', ispe(128, 48), ispe(64, 48), hvcc);
  // item 1 (grid) -> prop 1 (ispe 128x48); the others -> prop 2 (ispe 64x48) + prop 3 (hvcC, essential)
  const ipma = isoBox('ipma', full(0), u32(4),
    u16(1), Uint8Array.of(1, 1),
    ...[2, 3, 4].flatMap(id => [u16(id), Uint8Array.of(2, 2, 0x80 | 3)]));
  const iprp = isoBox('iprp', ipco, ipma);
  // ImageGrid: version=0, flags=0 (16-bit dims), rows-1=0, cols-1=1, width=128, height=48
  const idat = isoBox('idat', Uint8Array.of(0, 0, 0, 1, 0, 128, 0, 48));
  const makeIloc = (tile1Offset: number, tile2Offset: number) => isoBox('iloc',
    full(1), Uint8Array.of(0x44, 0x00), u16(4),
    // item 1: construction_method=1 (idat), data_ref=0, extent_count=1, offset=0, length=8
    u16(1), u16(1), u16(0), u16(1), u32(0), u32(8),
    // item 2: tile 1 in mdat
    u16(2), u16(0), u16(0), u16(1), u32(tile1Offset), u32(mdatData.byteLength),
    // item 3: tile 2 in mdat
    u16(3), u16(0), u16(0), u16(1), u32(tile2Offset), u32(mdatData.byteLength),
    // item 4: the thumbnail, after both tiles
    u16(4), u16(0), u16(0), u16(1), u32(tile2Offset + mdatData.byteLength), u32(mdatData.byteLength),
  );
  const metaSize = isoBox('meta', full(0), hdlr, pitm, iinf, iref, iprp, idat, makeIloc(0, 0)).byteLength;
  const mdatOffset = ftypBox.byteLength + metaSize;
  const tile1Offset = mdatOffset + 8;
  const tile2Offset = tile1Offset + mdatData.byteLength;
  const meta = isoBox('meta', full(0), hdlr, pitm, iinf, iref, iprp, idat, makeIloc(tile1Offset, tile2Offset));
  const mdat = isoBox('mdat', mdatData, mdatData, mdatData);
  const out = new Uint8Array(ftypBox.byteLength + meta.byteLength + mdat.byteLength);
  out.set(ftypBox, 0);
  out.set(meta, ftypBox.byteLength);
  out.set(mdat, mdatOffset);
  return { bytes: out, mdatOffset, tileLength: mdatData.byteLength };
}

describe('truncated HEIC refusal', () => {
  it('refuses a tiled HEIC cut in half, while opening it whole and with 999 trailing bytes', async () => {
    const { bytes: whole, mdatOffset } = buildTiledHeic(fixture('heic.heic'));
    const decoded = await decodeHeic(whole);
    expect([decoded.width, decoded.height]).toEqual([128, 48]);

    // Trailing bytes after the final box must still open.
    const withTail = new Uint8Array(whole.byteLength + 999);
    withTail.set(whole);
    withTail.fill(0xab, whole.byteLength);
    const decodedWithTail = await decodeHeic(withTail);
    expect([decodedWithTail.width, decodedWithTail.height]).toEqual([128, 48]);

    // Cut in half (inside the second tile in mdat): caught by box length check.
    const half = whole.slice(0, mdatOffset + Math.floor((whole.byteLength - mdatOffset) / 2));
    await expect(decodeHeic(half)).rejects.toBeInstanceOf(ForeignImageDecodeError);

    // Same cut when mdat declares size 0 (to EOF): the places of the tiles still tell.
    const halfZeroMdat = half.slice();
    new DataView(halfZeroMdat.buffer).setUint32(mdatOffset, 0, false);
    await expect(decodeHeic(halfZeroMdat)).rejects.toBeInstanceOf(ForeignImageDecodeError);

    // On Safari's native path, the box-length check runs ahead of createImageBitmap.
    const createImageBitmapSpy = vi.fn();
    vi.stubGlobal('createImageBitmap', createImageBitmapSpy);
    vi.stubGlobal('OffscreenCanvas', class {});
    try {
      const halfFile = new File([half as Uint8Array<ArrayBuffer>], 'half.heic', { type: 'image/heic' });
      await expect(decodeForeignImageForOpen({ foreign: 'surface', file: halfFile })).rejects.toBeInstanceOf(ForeignImageDecodeError);
      expect(createImageBitmapSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('opens a photo whose picture is whole when something behind it is cut off', async () => {
    const { bytes: whole, mdatOffset, tileLength } = buildTiledHeic(fixture('heic.heic'));
    const { data } = await decodeHeic(whole);
    const pictureEnd = mdatOffset + 8 + 2 * tileLength;
    expect((await decodeHeic(whole.slice(0, pictureEnd + 5))).data).toEqual(data); // inside the thumbnail
    const cutBox = isoBox('free', new Uint8Array(40)).slice(0, 20);
    expect((await decodeHeic(Uint8Array.from([...whole, ...cutBox]))).data).toEqual(data);
    await expect(decodeHeic(whole.slice(0, pictureEnd - 1))).rejects.toBeInstanceOf(ForeignImageDecodeError);
  });

  it('opens a good photo although the decoder warns about its color description', async () => {
    const bytes = fixture('heic.heic').slice();
    const matrix = Buffer.from(bytes).indexOf('colrnclx') + 13;
    expect(bytes[matrix]).toBe(6);
    bytes[matrix] = 9; // The `colr` box now differs from what the video data says of itself.
    expect((await decodeHeic(bytes)).width).toBe(64);
  });

  it('refuses a photo of full length with a tile the decoder cannot read', async () => {
    const { bytes, mdatOffset, tileLength } = buildTiledHeic(fixture('heic.heic'));
    bytes.fill(0xff, mdatOffset + 8 + tileLength + 6, mdatOffset + 8 + 2 * tileLength);
    await expect(decodeHeic(bytes)).rejects.toBeInstanceOf(ForeignImageDecodeError);
  });
});
