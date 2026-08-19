import { describe, expect, it } from 'vitest';

import {
  createRasterLayer,
  createSmartObjectContent,
  isSmartObjectLayer,
  normalizeSmartObject,
} from './Layer';

describe('createSmartObjectContent', () => {
  it('keeps a trimmed name', () => {
    expect(createSmartObjectContent('  hero.png  ')).toEqual({ version: 1, name: 'hero.png' });
  });

  it('falls back rather than carrying an empty name', () => {
    // The name is shown in the refusal message, so a blank one would produce `"" is a Smart Object`.
    expect(createSmartObjectContent('   ').name).toBe('Smart Object');
  });

  it('bounds a hostile name', () => {
    expect(createSmartObjectContent('x'.repeat(500)).name).toHaveLength(120);
  });
});

describe('normalizeSmartObject', () => {
  it('accepts a well-formed marker', () => {
    expect(normalizeSmartObject({ version: 1, name: 'hero.png' })).toEqual({ version: 1, name: 'hero.png' });
  });

  it('drops anything malformed rather than repairing it', () => {
    // Dropping the marker only loses the guard; the pixels still render identically, which is why
    // this field needs no project-version bump.
    expect(normalizeSmartObject(undefined)).toBeUndefined();
    expect(normalizeSmartObject(null)).toBeUndefined();
    expect(normalizeSmartObject('yes')).toBeUndefined();
    expect(normalizeSmartObject({})).toBeUndefined();
    expect(normalizeSmartObject({ version: 2, name: 'hero.png' })).toBeUndefined();
    expect(normalizeSmartObject({ version: 1 })).toBeUndefined();
    expect(normalizeSmartObject({ version: 1, name: 42 })).toBeUndefined();
  });
});

describe('isSmartObjectLayer', () => {
  const raster = createRasterLayer({ name: 'Art', width: 4, height: 4 });

  it('is false for an ordinary raster layer', () => {
    expect(isSmartObjectLayer(raster)).toBe(false);
    expect(raster).not.toHaveProperty('smartObject');
  });

  it('is true once the marker is present', () => {
    expect(isSmartObjectLayer({ ...raster, smartObject: createSmartObjectContent('hero.png') })).toBe(true);
  });

  it('is false for null and for a non-raster layer carrying the field', () => {
    expect(isSmartObjectLayer(null)).toBe(false);
    expect(isSmartObjectLayer({ smartObject: createSmartObjectContent('x'), type: 'group' })).toBe(false);
  });
});
