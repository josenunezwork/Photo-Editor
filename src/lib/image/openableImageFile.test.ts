import { describe, expect, it } from 'vitest';

import { isSupportedImageFile } from './imageFileSupport';
import {
  isBatchCliImageFileName, isRasterImageFileName, isTiffSignature, RASTER_IMAGE_EXTENSIONS,
} from './openableImageFile';

describe('shared single-image predicate', () => {
  it.each([
    'a.png', 'a.jpg', 'a.jpeg', 'a.jpe', 'a.webp', 'a.gif', 'a.bmp', 'a.avif', 'a.tif', 'a.tiff',
    'A.PNG', 'photo.JPG', 'scan.TIF', 'scan.Tiff', 'odd.JPE', 'x.y.AVIF',
  ])('admits %s', (name) => {
    expect(isRasterImageFileName(name)).toBe(true);
  });

  it.each([
    'a.heic', 'a.heif', 'a.psd', 'a.psb', 'a.ora', 'a.gimpshop', 'a.gimpshoproj', 'a.svg', 'a.txt', 'png', 'a.png.zip', 'tif', '',
  ])('refuses %s (layered and project formats keep their own routing)', (name) => {
    expect(isRasterImageFileName(name)).toBe(false);
  });

  it('names TIFF by signature', () => {
    expect(isTiffSignature(new Uint8Array([0x49, 0x49, 0x2a, 0x00]))).toBe(true);
    expect(isTiffSignature(new Uint8Array([0x4d, 0x4d, 0x00, 0x2a]))).toBe(true);
    expect(isTiffSignature(new Uint8Array([0x49, 0x49, 0x2b, 0x00]))).toBe(false);
    expect(isTiffSignature(new Uint8Array([0x49, 0x49]))).toBe(false);
  });

  it('the batch CLI admits the subset its decoder reads', () => {
    expect(['a.png', 'a.JPG', 'a.jpeg', 'a.jpe', 'a.webp'].every(isBatchCliImageFileName)).toBe(true);
    expect(['a.tif', 'a.gif', 'a.bmp', 'a.avif', 'a.heic', 'a.psd'].some(isBatchCliImageFileName)).toBe(false);
  });

  it('lists each extension once, lower case, with a dot', () => {
    expect(new Set(RASTER_IMAGE_EXTENSIONS).size).toBe(RASTER_IMAGE_EXTENSIONS.length);
    expect(RASTER_IMAGE_EXTENSIONS.every((extension) => /^\.[a-z]+$/.test(extension))).toBe(true);
  });
});

describe('open-path admission', () => {
  const file = (name: string, type = '') => new File([], name, { type });

  it.each([
    ['logo.svg', 'image/svg+xml'],
    ['edit.xcf', 'image/x-xcf'],
    ['edit.xcf', ''],
    ['scan.jp2', 'image/jp2'],
    ['art.pnm', 'image/x-portable-anymap'],
    ['', 'image/x-unknown'],
    ['shot.cr2', 'image/x-canon-cr2'],
    ['shot.raf', 'image/x-fuji-raf'],
  ])('refuses %s (%s): a type the decoders cannot read is unsupported, never "damaged"', (name, type) => {
    expect(isSupportedImageFile(file(name, type))).toBe(false);
  });

  it.each([
    ['a.png', 'image/png'], ['a.jpg', 'image/jpeg'], ['a.webp', 'image/webp'], ['a.gif', 'image/gif'],
    ['a.bmp', 'image/bmp'], ['a.avif', 'image/avif'], ['a.tif', 'image/tiff'], ['a.heic', 'image/heic'],
    ['pasted', 'image/png'], ['image', 'image/jpeg'], ['fav.ico', 'image/x-icon'], ['a.apng', 'image/apng'],
    ['shot.dng', 'image/x-adobe-dng'], ['shot.nef', 'image/x-nikon-nef'], ['shot.ARW', ''], ['a.heic', ''], ['A.TIFF', ''],
  ])('admits %s (%s)', (name, type) => {
    expect(isSupportedImageFile(file(name, type))).toBe(true);
  });
});
