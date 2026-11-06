import { describe, expect, it } from 'vitest';
import { paginate, SheetHold, snapshot, type SheetPromotion } from './contract';
const row = (i: number): SheetPromotion => ({ row: i + 1, id: `offer-${i}`, sku: 'same-sku', product: 'A product',
  price: '1,234.00', photoSha256: 'a'.repeat(64), cardSha256: 'b'.repeat(64) });
const context = { brand: { name: 'Brand', priceLabel: 'Price', accent: '#204050' }, font: Buffer.from('font') };

describe('buyer sheet input boundary', () => {
  it('preserves caller order and independent same-SKU offers across page boundaries', () => {
    const rows = Array.from({ length: 35 }, (_, i) => row(34 - i));
    const pages = paginate(snapshot(context, rows).rows);
    expect(pages.map(p => p.rowIds.length)).toEqual([6, 6, 6, 6, 6, 5]);
    expect(pages.flatMap(p => p.rowIds)).toEqual(rows.map(p => p.id));
    expect(pages.map(p => p.page)).toEqual([1, 2, 3, 4, 5, 6]);
  });
  it.each([1, 6, 7, 24])('paginates %i rows without filler offers', count => {
    const rows = Array.from({ length: count }, (_, i) => row(i));
    const pages = paginate(rows);
    expect(pages).toHaveLength(Math.ceil(count / 6));
    expect(pages.flatMap(p => p.rowIds)).toEqual(rows.map(p => p.id));
  });
  it('snapshots bytes and facts so callback mutations cannot change review content', () => {
    const rows = [row(0)], font = Buffer.from('font');
    const frozen = snapshot({ ...context, font }, rows);
    rows[0]!.price = '9.99'; font.fill(0);
    expect(frozen.rows[0]!.price).toBe('1,234.00'); expect(frozen.context.font.toString()).toBe('font');
  });
  it('requires unique promotion identity and verified hashes but permits duplicate SKU', () => {
    expect(() => snapshot(context, [row(0), row(0)])).toThrow('sheet-invalid-promotion-identity');
    expect(() => snapshot(context, [{ ...row(0), photoSha256: 'not-a-hash' }])).toThrow('sheet-invalid-source-digest');
    expect(() => snapshot(context, [row(0), row(1)])).not.toThrow();
  });
  it('returns all identifiable field holds and keeps their row set immutable', () => {
    try { snapshot(context, [{ ...row(0), product: '' }, { ...row(1), price: '1\n2' }]); }
    catch (error) {
      expect(error).toBeInstanceOf(SheetHold);
      expect((error as SheetHold).rowIds).toEqual(['offer-0', 'offer-1']);
      expect(Object.isFrozen((error as SheetHold).rowIds)).toBe(true); return;
    }
    throw new Error('Expected content hold');
  });
  it('bounds rows, fonts, labels and CSS values before invoking the browser', () => {
    expect(() => snapshot(context, [])).toThrow('sheet-row-count-cap');
    expect(() => snapshot(context, Array.from({ length: 201 }, (_, i) => row(i)))).toThrow('sheet-row-count-cap');
    expect(() => snapshot({ ...context, brand: { ...context.brand, accent: 'url(https://invalid)' } }, [row(0)])).toThrow('sheet-invalid-brand-input');
    expect(() => snapshot({ ...context, brand: { ...context.brand, name: 'A'.repeat(81) } }, [row(0)])).toThrow('sheet-invalid-brand-input');
  });
});
