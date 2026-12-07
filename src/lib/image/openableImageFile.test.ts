import { describe, expect, it } from 'vitest';

import {
  isBatchCliImageFileName, isRasterImageFileName, isTiffFileName, isTiffSignature, RASTER_IMAGE_EXTENSIONS,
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

  it('names TIFF by extension and by signature', () => {
    expect(isTiffFileName('x.TIFF')).toBe(true);
    expect(isTiffFileName('x.jpg')).toBe(false);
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
