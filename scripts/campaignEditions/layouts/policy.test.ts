import { describe, expect, it } from 'vitest';
import { designFor } from './design';
import { CAPS, LayoutHold, literal, overlaps } from './policy';
import { encode, planPhoto } from './photo';
import { sha256 } from '../../graphicsPack/contract';

describe('campaign layout admission', () => {
  it('uses independently located frames and text at exact delivery sizes', () => {
    const designs = ['square', 'story', 'banner'].map(channel => designFor(channel as 'square' | 'story' | 'banner', '#FFFFFF'));
    expect(designs.map(d => [d.width, d.height])).toEqual([[1080, 1080], [1080, 1920], [1200, 628]]);
    expect(new Set(designs.map(d => JSON.stringify(d.photo))).size).toBe(3);
    for (const design of designs) for (const field of design.fields) expect(overlaps(field, design.photo)).toBe(false);
    expect(designs[1]!.fields.every(f => f.y >= 100 && f.y + f.height <= 1836)).toBe(true);
  });
  it('bounds complete literals without normalization or locale conversion', () => {
    for (const field of ['brand', 'product', 'price', 'priceLabel', 'sku'] as const) {
      expect(() => literal('i'.repeat(CAPS.textLength[field]), field)).not.toThrow();
      expect(() => literal('i'.repeat(CAPS.textLength[field] + 1), field)).toThrow(LayoutHold);
    }
    expect(() => literal('001,230.00', 'price')).not.toThrow();
    expect(() => literal('SKU-0001', 'sku')).not.toThrow();
    for (const value of ['', '  ', 'A\nB', '\u0000']) expect(() => literal(value, 'product')).toThrow(LayoutHold);
  });
  it('treats source substitution as an integrity error, not a row hold', () => {
    const bytes = encode(2, 2, Buffer.alloc(16, 255));
    try { planPhoto(bytes, '0'.repeat(64), { x: 0, y: 0, width: 2, height: 2 }); throw Error('expected rejection'); }
    catch (error) { expect(error).toBeInstanceOf(Error); expect(error).not.toBeInstanceOf(LayoutHold); expect(String(error)).toContain('SHA-256'); }
  });
  it('holds native sources independently where a channel requires upscale', () => {
    const bytes = encode(600, 600, Buffer.alloc(600 * 600 * 4, 240));
    const sha = sha256(bytes);
    expect(planPhoto(bytes, sha, designFor('banner', '#123456').photo).transform.scale).toBeLessThan(1);
    expect(() => planPhoto(bytes, sha, designFor('story', '#123456').photo)).toThrow(LayoutHold);
    expect(() => planPhoto(Buffer.from('not a raster'), sha256('not a raster'), designFor('square', '#123456').photo)).toThrow(LayoutHold);
  });
});
