import { describe, expect, it } from 'vitest';

import { imageImportIntent } from './imageImportIntent';

describe('image import intent', () => {
  it('opens from the Hub with or without a hidden document', () => {
    expect(imageImportIntent({ document: {}, hubOpen: true })).toBe('open');
    expect(imageImportIntent({ document: null, hubOpen: true })).toBe('open');
  });

  it('places only in a visible document', () => {
    expect(imageImportIntent({ document: {}, hubOpen: false })).toBe('place');
    expect(imageImportIntent({ document: null, hubOpen: false })).toBe('open');
  });
});
