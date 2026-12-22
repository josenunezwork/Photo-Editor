import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_DATA_DIMENSION,
  MAX_PROJECT_DIMENSION,
  canvasResizeSummary,
  checkedRgba8BufferByteLength,
  formatBytes,
  imageScaleSummary,
  validateImageDataDimensions,
  validateProjectDimension,
} from './dimensions';

describe('validateProjectDimension', () => {
  it('accepts positive integers within range', () => {
    expect(validateProjectDimension(1920, 'Width')).toBe(1920);
    expect(validateProjectDimension(MAX_PROJECT_DIMENSION, 'Width')).toBe(MAX_PROJECT_DIMENSION);
  });

  it('rejects non-positive, non-integer, and oversized values', () => {
    expect(() => validateProjectDimension(0, 'Width')).toThrow();
    expect(() => validateProjectDimension(-5, 'Width')).toThrow();
    expect(() => validateProjectDimension(10.5, 'Width')).toThrow();
    expect(() => validateProjectDimension(Number.NaN, 'Width')).toThrow();
    expect(() => validateProjectDimension(MAX_PROJECT_DIMENSION + 1, 'Width')).toThrow();
  });
});

describe('validateImageDataDimensions', () => {
  it('throws when a side exceeds the image-data limit', () => {
    expect(() => validateImageDataDimensions(MAX_IMAGE_DATA_DIMENSION + 1, 10)).toThrow();
    expect(() => validateImageDataDimensions(10, MAX_IMAGE_DATA_DIMENSION + 1)).toThrow();
  });
});

describe('checkedRgba8BufferByteLength', () => {
  it('returns width*height*4 for valid sizes', () => {
    expect(checkedRgba8BufferByteLength(100, 50)).toBe(100 * 50 * 4);
  });

  it('throws when the buffer would exceed the memory cap', () => {
    expect(() => checkedRgba8BufferByteLength(30000, 30000)).toThrow();
  });
});

describe('formatBytes', () => {
  it('formats MB and GB', () => {
    expect(formatBytes(512 * 1024 * 1024)).toBe('512 MB');
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.0 GB');
  });
});

describe('canvasResizeSummary', () => {
  it('summarizes canvas expansion with the selected anchor', () => {
    expect(canvasResizeSummary({
      anchor: 'center',
      height: 1080,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 1920,
    })).toBe('1600 × 1000 px → 1920 × 1080 px · +320 W, +80 H · Anchor Center');
  });

  it('summarizes mixed crop and expansion deltas', () => {
    expect(canvasResizeSummary({
      anchor: 'bottom-right',
      height: 1200,
      sourceHeight: 1600,
      sourceWidth: 1200,
      width: 800,
    })).toBe('1200 × 1600 px → 800 × 1200 px · -400 W, -400 H · Anchor Bottom right');
  });

  it('handles missing source dimensions without hiding the target size', () => {
    expect(canvasResizeSummary({
      anchor: 'top-left',
      height: 720,
      sourceHeight: null,
      sourceWidth: null,
      width: 1280,
    })).toBe('Unknown size → 1280 × 720 px · Delta unknown · Anchor Top left');
  });

  it('has no line for a resize that changes nothing', () => {
    // The Canvas Size dialog opens with the document's own size in the fields;
    // a line there only restated them ("1600 × 1000 px → 1600 × 1000 px · No
    // change"). Equality is on the rounded values the deltas use.
    expect(canvasResizeSummary({
      anchor: 'center',
      height: 1000,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 1600,
    })).toBeNull();
    expect(canvasResizeSummary({
      anchor: 'center',
      height: 1000.4,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 1601,
    })).toBe('1600 × 1000 px → 1601 × 1000 px · +1 W, 0 H · Anchor Center');
  });
});

describe('imageScaleSummary', () => {
  it('never reads 0% for a tiny non-zero target', () => {
    expect(imageScaleSummary({
      aspectLocked: true,
      height: 1,
      sourceHeight: 1000,
      sourceWidth: 1000,
      width: 1,
    })).toBe('1000 × 1000 px → 1 × 1 px · 0.1% × 0.1% · Locked ratio');
    expect(imageScaleSummary({
      aspectLocked: false,
      height: 800,
      sourceHeight: 1000,
      sourceWidth: 1000,
      width: 5,
    })).toBe('1000 × 1000 px → 5 × 800 px · 0.5% × 80% · Free ratio');
    expect(imageScaleSummary({
      aspectLocked: false,
      height: 1,
      sourceHeight: 3000,
      sourceWidth: 1000,
      width: 9,
    })).toBe('1000 × 3000 px → 9 × 1 px · 0.9% × 0.1% · Free ratio');
  });

  it('summarizes uniform downscaling with a locked aspect ratio', () => {
    expect(imageScaleSummary({
      aspectLocked: true,
      height: 500,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 800,
    })).toBe('1600 × 1000 px → 800 × 500 px · 50% × 50% · Locked ratio');
  });

  it('summarizes non-uniform scaling with a free aspect ratio', () => {
    expect(imageScaleSummary({
      aspectLocked: false,
      height: 300,
      sourceHeight: 1000,
      sourceWidth: 1000,
      width: 1500,
    })).toBe('1000 × 1000 px → 1500 × 300 px · 150% × 30% · Free ratio');
  });

  it('handles missing source dimensions without hiding the target size', () => {
    expect(imageScaleSummary({
      aspectLocked: true,
      height: 720,
      sourceHeight: null,
      sourceWidth: null,
      width: 1280,
    })).toBe('Unknown size → 1280 × 720 px · Scale unknown · Locked ratio');
  });

  it('has no line while the size is unchanged', () => {
    expect(imageScaleSummary({
      aspectLocked: true,
      height: 1000,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 1600,
    })).toBeNull();
  });
});
