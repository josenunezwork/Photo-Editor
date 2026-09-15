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
    expect(formatBytes(512 * 1024 * 1024)).toBe('512MB');
    expect(formatBytes(2 * 1024 * 1024 * 1024)).toBe('2.0GB');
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
    })).toBe('1600 x 1000 px -> 1920 x 1080 px · +320 W, +80 H · Anchor Center');
  });

  it('summarizes mixed crop and expansion deltas', () => {
    expect(canvasResizeSummary({
      anchor: 'bottom-right',
      height: 1200,
      sourceHeight: 1600,
      sourceWidth: 1200,
      width: 800,
    })).toBe('1200 x 1600 px -> 800 x 1200 px · -400 W, -400 H · Anchor Bottom right');
  });

  it('handles missing source dimensions without hiding the target size', () => {
    expect(canvasResizeSummary({
      anchor: 'top-left',
      height: 720,
      sourceHeight: null,
      sourceWidth: null,
      width: 1280,
    })).toBe('Unknown size -> 1280 x 720 px · Delta unknown · Anchor Top left');
  });

  it('states a resize that changes nothing instead of measuring it', () => {
    // The Canvas Size dialog opens on this summary with the document's own size
    // in the fields, so the first thing it said was "0 W, 0 H" — a delta of zero
    // written as a measurement.
    expect(canvasResizeSummary({
      anchor: 'center',
      height: 1000,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 1600,
    })).toBe('1600 x 1000 px -> 1600 x 1000 px · No change · Anchor Center');
  });
});

describe('imageScaleSummary', () => {
  it('summarizes uniform downscaling with a locked aspect ratio', () => {
    expect(imageScaleSummary({
      aspectLocked: true,
      height: 500,
      sourceHeight: 1000,
      sourceWidth: 1600,
      width: 800,
    })).toBe('1600 x 1000 px -> 800 x 500 px · 50% x 50% · Locked ratio');
  });

  it('summarizes non-uniform scaling with a free aspect ratio', () => {
    expect(imageScaleSummary({
      aspectLocked: false,
      height: 300,
      sourceHeight: 1000,
      sourceWidth: 1000,
      width: 1500,
    })).toBe('1000 x 1000 px -> 1500 x 300 px · 150% x 30% · Free ratio');
  });

  it('handles missing source dimensions without hiding the target size', () => {
    expect(imageScaleSummary({
      aspectLocked: true,
      height: 720,
      sourceHeight: null,
      sourceWidth: null,
      width: 1280,
    })).toBe('Unknown size -> 1280 x 720 px · Scale unknown · Locked ratio');
  });
});
