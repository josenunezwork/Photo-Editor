import { describe, expect, it } from 'vitest';
import { parseCsv } from './csv';
import { location, promotion, LIMITS, routes, zipSize } from './contract';
import type { EditionRelease } from '../campaignEditions/types';
import { main } from './main';

const edition = { rows: [{ id: 'ID' }, { id: 'id-2' }] } as EditionRelease;
describe('closed literal routing input', () => {
  it('accepts exact UTF-8 CSV with LF/CRLF and quoted literal values', () => {
    expect(parseCsv(Buffer.from('location,promotion_id\r\n"north-1","ID"\r\nsouth,id-2'))).toEqual([{ location: 'north-1', promotionId: 'ID' }, { location: 'south', promotionId: 'id-2' }]);
  });
  it.each(['Location,promotion_id\na,ID', 'location, promotion_id\na,ID', '"location",promotion_id\na,ID', '\uFEFFlocation,promotion_id\na,ID',
    'location,promotion_id\n', 'location,promotion_id\na,ID\n\n', 'location,promotion_id\na,ID,extra', 'location,promotion_id\na,"ID',
    'location,promotion_id\na,"ID"x', 'location,promotion_id\na,"I\nD"', 'location,promotion_id\ra,ID', 'location,promotion_id\na,I\0D'])('refuses malformed CSV %j', value => expect(() => parseCsv(Buffer.from(value))).toThrow());
  it('bounds bytes, fields, rows and invalid UTF-8 before routing', () => {
    for (const bytes of [Buffer.alloc(LIMITS.csv + 1), Buffer.from([0xff]), Buffer.from('location,promotion_id\na,' + 'a'.repeat(65)),
      Buffer.from('location,promotion_id\n' + 'a,ID\n'.repeat(LIMITS.assignments + 1))]) expect(() => parseCsv(bytes)).toThrow();
  });
  it.each(['', '.', '..', '-a', 'a-', 'a--b', 'NORTH', 'north ', 'north.', 'con', 'nul', 'com1', 'lpt9', 'clock', 'a/b', 'a\\b', 'é', 'a'.repeat(49)])('rejects ambiguous/path-like location %j', value => expect(() => location(value)).toThrow());
  it.each(['../ID', 'ID.png', ' ID', 'ID ', 'con', 'a/b', 'Ａ', 'a'.repeat(49)])('rejects path-like promotion %j', value => expect(() => promotion(value)).toThrow());
  it('routes only by exact ID, rejects duplicates/unknowns and bounds fanout/ZIP count', () => {
    expect(routes([{ location: 'a', promotionId: 'ID' }, { location: 'b', promotionId: 'ID' }], edition)).toHaveLength(2);
    for (const values of [[{ location: 'a', promotionId: 'id' }], [{ location: 'a', promotionId: 'SKU' }],
      [{ location: 'a', promotionId: 'ID' }, { location: 'a', promotionId: 'ID' }],
      Array.from({ length: LIMITS.fanout + 1 }, (_, i) => ({ location: `a-${i}`, promotionId: 'ID' }))]) expect(() => routes(values, edition)).toThrow();
    const many = { rows: Array.from({ length: 33 }, (_, i) => ({ id: `id-${i}` })) } as EditionRelease;
    expect(() => routes(many.rows.map((row, i) => ({ location: `a-${i}`, promotionId: row.id })), many)).toThrow('location-or-fanout-cap');
  });
  it('reserves exact portable ZIP framing overhead', () => {
    expect(zipSize([{ path: 'proofs/index.html', bytes: 5, sha256: 'a'.repeat(64) }])).toBe(22 + 76 + 2 * 17 + 5);
  });
  it.each([[], ['verify', '--out', 'x'], ['review', '--plan', 'a', '--plan', 'b'], ['prepare', '--out', ''], ['open', '--launch', '--launch'], ['publish', '--verifier', 'evil']].map(args => [args]))('has closed CLI grammar %j', async args => { await expect(main(args)).rejects.toThrow(); });
});
