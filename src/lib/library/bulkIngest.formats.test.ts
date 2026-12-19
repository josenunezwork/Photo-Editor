import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import { decodeTiff } from '@/lib/image/tiffDecoder';
import { isIngestableFileName, localProjectFilePreview, readLinkedLayeredFileComposite } from './bulkIngest';

// The compatibility corpus is procedural (scripts/bench/compat/makeCorpus.ts), not photo data.
const tiffBytes = new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/compat/tiff-rgb8-lzw.tif')));

describe('project import admits the shared single-image list', () => {
  it.each(['a.jpe', 'a.gif', 'a.bmp', 'a.avif', 'a.tif', 'a.TIF', 'a.tiff', 'a.JPE', 'a.heic', 'a.HEIC', 'a.heif', 'a.HEIF'])('admits %s', (name) => {
    expect(isIngestableFileName(name)).toBe(true);
  });

  it.each(['a.png', 'a.JPG', 'a.jpeg', 'a.webp', 'a.psd', 'a.psb', 'a.ora', 'a.gimpshop'])('still admits %s', (name) => {
    expect(isIngestableFileName(name)).toBe(true);
  });

  it.each(['a.gimpshoproj', 'a.txt', 'a.svg'])('refuses %s', (name) => {
    expect(isIngestableFileName(name)).toBe(false);
  });
});

const heicBytes = new Uint8Array(readFileSync(join(import.meta.dirname, '../../../tests/fixtures/formats/heic.heic')));

function ftypBox(major: string, compatible: string[]): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(16 + compatible.length * 4);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, bytes.length, false);
  bytes.set([...'ftyp'].map((ch) => ch.charCodeAt(0)), 4);
  bytes.set([...major].map((ch) => ch.charCodeAt(0)), 8);
  compatible.forEach((brand, index) => {
    bytes.set([...brand].map((ch) => ch.charCodeAt(0)), 16 + index * 4);
  });
  return bytes;
}

describe('a linked HEIC is decoded by the editor', () => {
  it('readLinkedLayeredFileComposite answers a HEIC with its full-size pixels', async () => {
    const pixels = await readLinkedLayeredFileComposite(new File([heicBytes], 'IMG_0001.HEIC'));
    expect(pixels).toMatchObject({ width: 64, height: 48 });
    expect(pixels?.data.length).toBe(64 * 48 * 4);
  });

  it('decodes HEIC bytes even when the filename has a .jpg extension', async () => {
    const pixels = await readLinkedLayeredFileComposite(new File([heicBytes], 'IMG_0001.jpg'));
    expect(pixels).toMatchObject({ width: 64, height: 48 });
    expect(pixels?.data.length).toBe(64 * 48 * 4);
  });

  it('leaves mif1+avif files on the browser AVIF path instead of sending them to libheif', async () => {
    const mif1Avif = ftypBox('mif1', ['mif1', 'avif', 'miaf']);
    expect(await readLinkedLayeredFileComposite(new File([mif1Avif], 'photo.avif'))).toBeUndefined();
    expect(await readLinkedLayeredFileComposite(new File([mif1Avif], 'mislabelled.heic'))).toBeUndefined();
  });

  it('grid previews show a HEIC as the PNG the editor decodes, not the raw file', async () => {
    const preview = await localProjectFilePreview(new File([heicBytes], 'IMG_0001.heic'));
    expect(preview?.type).toBe('image/png');
  });

  it('a HEIC-named file without HEIC bytes is left to the browser path, which reports it', async () => {
    expect(await readLinkedLayeredFileComposite(new File([new Uint8Array(16)], 'a.heic'))).toBeUndefined();
  });
});

describe('a linked TIFF is decoded by the editor', () => {
  it('readLinkedLayeredFileComposite answers a TIFF with its full-size pixels (export and previews)', async () => {
    const pixels = await readLinkedLayeredFileComposite(new File([tiffBytes], 'scan.TIF', { type: 'image/tiff' }));
    const expected = decodeTiff(tiffBytes);
    expect(pixels).toEqual({ width: expected.width, height: expected.height, data: expected.data });
  });

  it('other single images stay with the browser decoder', async () => {
    expect(await readLinkedLayeredFileComposite(new File([new Uint8Array(16)], 'a.gif', { type: 'image/gif' }))).toBeUndefined();
    expect(await readLinkedLayeredFileComposite(new File([new Uint8Array(16)], 'a.jpg', { type: 'image/jpeg' }))).toBeUndefined();
  });

  it('a TIFF-named file without TIFF bytes is left to the browser path, which reports it', async () => {
    expect(await readLinkedLayeredFileComposite(new File([new Uint8Array(16)], 'a.tif'))).toBeUndefined();
  });

  it('grid previews show a browser-decodable image as itself', async () => {
    const gif = new File([new Uint8Array(16)], 'a.gif', { type: 'image/gif' });
    expect(await localProjectFilePreview(gif)).toBe(gif);
    expect(await localProjectFilePreview(new File([new Uint8Array(16)], 'a.txt'))).toBeNull();
  });
});
