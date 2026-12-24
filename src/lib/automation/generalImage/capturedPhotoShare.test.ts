import { describe, expect, it, vi } from 'vitest';
import { capturedPhotoShare, carryPhotoShare, cropPhotoShare, rememberPhotoShare } from './capturedPhotoShare';

/** A sample of a document whose photo covers `photo`; the rest is empty canvas. */
const sampleOf = (width: number, height: number, photo: (x: number, y: number) => boolean) => () => ({
  width, height, data: Uint8Array.from({ length: width * height * 4 }, (_, at) => photo(Math.floor(at / 4) % width, Math.floor(at / 4 / width)) ? 255 : 0),
});

describe('the share of the photo a crop shows', () => {
  it('is counted against the photo, not the canvas around it', () => {
    // A 400 x 300 photo on an 800 x 300 canvas, sampled at half size: a 380 x 300 crop shows 95% of the photo.
    expect(cropPhotoShare(sampleOf(400, 150, x => x < 200), { width: 800, height: 300 }, { x: 0, y: 0, width: 380, height: 300 })).toBeCloseTo(0.95, 5);
    expect(cropPhotoShare(sampleOf(400, 150, () => true), { width: 800, height: 300 }, { x: 0, y: 0, width: 380, height: 300 })).toBeCloseTo(0.475, 5);
    expect(cropPhotoShare(sampleOf(400, 150, x => x < 200), { width: 800, height: 300 }, { x: 0, y: 0, width: 600, height: 300 })).toBe(1);
  });
  it('counts a sampled pixel the crop only touches', () => {
    expect(cropPhotoShare(sampleOf(10, 1, () => true), { width: 100, height: 10 }, { x: 1, y: 0, width: 88, height: 10 })).toBeCloseTo(0.9, 5);
  });
  it('is the whole photo when it cannot be counted', () => {
    const crop = { x: 0, y: 0, width: 10, height: 10 }, document = { width: 100, height: 100 };
    expect(cropPhotoShare(() => { throw new Error('no sample'); }, document, crop)).toBe(1);
    expect(cropPhotoShare(sampleOf(10, 10, () => false), document, crop)).toBe(1);
  });
  it('is read from the picture itself; a picture with none on record is the whole photo', () => {
    const picture = () => ({ width: 1, height: 1, rgbaBase64: vi.fn() as never });
    const crop = rememberPhotoShare(picture(), 0.3);
    expect(capturedPhotoShare(crop)).toBe(0.3);
    expect(capturedPhotoShare(carryPhotoShare(crop, picture()))).toBe(0.3);
    expect(capturedPhotoShare({ ...crop })).toBe(1);
    expect(capturedPhotoShare(null)).toBe(1);
    expect(capturedPhotoShare(rememberPhotoShare(picture(), Number.NaN))).toBe(1);
  });
});
