import { describe, expect, it } from 'vitest';

import { extractColorProfileFromBytes } from './colorProfile';
import { extractImageDensityFromBytes } from './density';
import { probeImageDimensionsFast } from './fastHeaderProbe';
import { toBrowserDecodableImageFile } from './foreignImageFormat';
import { jpegFileWithXmpOrientation, jpegXmpOnlyOrientation, withXmpOrientationAsExif } from './jpegXmpOrientation';

const latin1 = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const utf8 = (text: string) => Array.from(new TextEncoder().encode(text));

function segment(marker: number, payload: readonly number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, length >> 8, length & 0xff, ...payload];
}

/** JFIF APP0 declaring 300 dpi. */
const JFIF = segment(0xe0, [...latin1('JFIF\0'), 1, 1, 1, 0x01, 0x2c, 0x01, 0x2c, 0, 0]);

function xmp(body: string): number[] {
  const packet = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
    + body + '</rdf:RDF></x:xmpmeta>';
  return segment(0xe1, [...latin1('http://ns.adobe.com/xap/1.0/\0'), ...utf8(packet)]);
}

const xmpAttr = (value: number) => xmp(`<rdf:Description rdf:about="" xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${value.toString()}"/>`);

/** Little-endian Exif with IFD0 holding `tag` = `value` (SHORT). */
function exif(tag: number, value: number): number[] {
  const tiff = [0x49, 0x49, 42, 0, 8, 0, 0, 0, 1, 0, tag & 0xff, tag >> 8, 3, 0, 1, 0, 0, 0, value, 0, 0, 0, 0, 0, 0, 0];
  return segment(0xe1, [...latin1('Exif\0\0'), ...tiff]);
}

/** Baseline SOF0 for a 240-wide, 160-high stored image, then SOS, a few entropy bytes and EOI. */
const FRAME = [
  ...segment(0xc0, [8, 0, 160, 0, 240, 1, 1, 0x11, 0]),
  ...segment(0xda, [1, 1, 0, 0, 63, 0]),
  0x12, 0x34, 0x56, 0xff, 0xd9,
];

const jpeg = (...segments: number[][]) => Uint8Array.from([0xff, 0xd8, ...segments.flat(), ...FRAME]);

describe('withXmpOrientationAsExif', () => {
  it('carries an XMP-only orientation as Exif after APP0, leaving every other byte in place', async () => {
    const original = jpeg(JFIF, xmpAttr(6));
    expect(jpegXmpOnlyOrientation(original)).toBe(6);
    const rewritten = withXmpOrientationAsExif(original);
    expect(rewritten).not.toBeNull();
    const at = 2 + JFIF.length;
    expect(Array.from(rewritten!.subarray(0, at))).toEqual(Array.from(original.subarray(0, at)));
    const inserted = rewritten!.length - original.length;
    expect(Array.from(rewritten!.subarray(at + inserted))).toEqual(Array.from(original.subarray(at)));
    expect(Array.from(rewritten!.subarray(at, at + 2))).toEqual([0xff, 0xe1]);
    // Once rewritten, the file is no longer XMP-only, and the header probe swaps the axes.
    expect(jpegXmpOnlyOrientation(rewritten!)).toBeNull();
    expect(await probeImageDimensionsFast(new Blob([original]))).toEqual({ width: 240, height: 160 });
    expect(await probeImageDimensionsFast(new Blob([rewritten! as Uint8Array<ArrayBuffer>]))).toEqual({ width: 160, height: 240 });
    // Density and colour profile read the same from both.
    expect(extractImageDensityFromBytes(rewritten!)).toBe(extractImageDensityFromBytes(original));
    expect(extractImageDensityFromBytes(rewritten!)).toBe(300);
    expect(extractColorProfileFromBytes(rewritten!).summary).toEqual(extractColorProfileFromBytes(original).summary);
  });

  it('inserts right after SOI when there is no APP0', () => {
    const rewritten = withXmpOrientationAsExif(jpeg(xmpAttr(8)))!;
    expect(Array.from(rewritten.subarray(0, 4))).toEqual([0xff, 0xd8, 0xff, 0xe1]);
  });

  it('lets Exif win when both declare an orientation', () => {
    expect(withXmpOrientationAsExif(jpeg(JFIF, exif(0x0112, 1), xmpAttr(6)))).toBeNull();
    expect(withXmpOrientationAsExif(jpeg(JFIF, xmpAttr(6), exif(0x0112, 3)))).toBeNull();
  });

  it('applies XMP when the Exif segment has no Orientation tag', () => {
    const rewritten = withXmpOrientationAsExif(jpeg(JFIF, exif(0x011a, 72), xmpAttr(5)));
    expect(rewritten).not.toBeNull();
    expect(jpegXmpOnlyOrientation(rewritten!)).toBeNull();
  });

  it('reads the element form and any prefix bound to the TIFF namespace', () => {
    expect(jpegXmpOnlyOrientation(jpeg(xmp('<rdf:Description xmlns:t="http://ns.adobe.com/tiff/1.0/"><t:Orientation>7</t:Orientation></rdf:Description>')))).toBe(7);
    expect(jpegXmpOnlyOrientation(jpeg(xmp('<rdf:Description xmlns:t="http://example.com/other/" t:Orientation="6"/>')))).toBeNull();
  });

  it('leaves files with no orientation to carry unchanged', () => {
    expect(withXmpOrientationAsExif(jpeg(JFIF))).toBeNull();
    expect(withXmpOrientationAsExif(jpeg(JFIF, xmpAttr(1)))).toBeNull();
    expect(withXmpOrientationAsExif(jpeg(JFIF, xmpAttr(9)))).toBeNull();
    expect(withXmpOrientationAsExif(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))).toBeNull();
    // A header cut off before SOS is left alone rather than guessed at.
    const cut = jpeg(JFIF, xmpAttr(6));
    expect(withXmpOrientationAsExif(cut.subarray(0, 2 + JFIF.length + 10))).toBeNull();
  });
});

describe('open path', () => {
  it('hands the decoders the oriented bytes under the same name, type and time', async () => {
    const file = new File([jpeg(JFIF, xmpAttr(6))], 'xmp.jpg', { type: 'image/jpeg', lastModified: 1234 });
    const decodable = await toBrowserDecodableImageFile(file);
    expect(decodable).not.toBe(file);
    expect([decodable.name, decodable.type, decodable.lastModified]).toEqual(['xmp.jpg', 'image/jpeg', 1234]);
    expect(await probeImageDimensionsFast(decodable)).toEqual({ width: 160, height: 240 });
  });

  it('returns an ordinary JPEG itself', async () => {
    const plain = new File([jpeg(JFIF, exif(0x0112, 6), xmpAttr(3))], 'plain.jpg', { type: 'image/jpeg' });
    expect(await jpegFileWithXmpOrientation(plain)).toBe(plain);
    expect(await toBrowserDecodableImageFile(plain)).toBe(plain);
  });
});
