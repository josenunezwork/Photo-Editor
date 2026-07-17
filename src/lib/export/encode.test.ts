import { describe, expect, it } from 'vitest';

import { exportExtension, exportMimeType } from './encode';

describe('exportMimeType', () => {
  it('maps each export format to its canvas MIME type', () => {
    expect(exportMimeType('png')).toBe('image/png');
    expect(exportMimeType('jpeg')).toBe('image/jpeg');
    expect(exportMimeType('webp')).toBe('image/webp');
    expect(exportMimeType('avif')).toBe('image/avif');
  });
});

describe('exportExtension', () => {
  it('uses the short jpg extension for JPEG and the format name otherwise', () => {
    expect(exportExtension('png')).toBe('png');
    expect(exportExtension('jpeg')).toBe('jpg');
    expect(exportExtension('webp')).toBe('webp');
    expect(exportExtension('avif')).toBe('avif');
  });
});
