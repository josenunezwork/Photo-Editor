import { describe, expect, it } from 'vitest';
import {
  MAX_IMAGE_DATA_DIMENSION,
  MAX_PROJECT_DIMENSION,
  checkedRgba8BufferByteLength,
  formatBytes,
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

