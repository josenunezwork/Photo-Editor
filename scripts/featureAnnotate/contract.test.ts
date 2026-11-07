import { describe, expect, it } from 'vitest';
import { literal, parseRow } from '../productFeatures/contract';
import { parseJson } from '../studioProof/contract';
import { contract, type Context, type Draft, type Item } from './contract';
const api = contract(literal);
const item: Item = { id: 'C01', photo: 'shoe.jpg', title: 'Shoe', labels: ['Round eyelets', 'Heel panel'], sourceSha256: 'a'.repeat(64), sourceBytes: 100,
  width: 1969, height: 2560, format: 'jpeg', previewSha256: 'b'.repeat(64), previewBytes: 100, side: 960,
  placement: { scale: 3 / 8, translateX: 110, translateY: 0, left: 110, top: 0, right: 110 + 1969 * 3 / 8, bottom: 960 } };
const context: Context = { edition: 'c'.repeat(64), manifestDigest: 'd'.repeat(64), designer: 'QA author', license: 'Supplied', items: [item] };
function finished(): Draft {
  const d = api.initial(context), r = d.rows[0]!;
  r.features[0].region = { left: 960, top: 1325, right: 1120, bottom: 1475 }; r.features[0].anchor = { x: 1036, y: 1400 };
  r.features[1].region = { left: 1510, top: 1455, right: 1720, bottom: 1655 }; r.features[1].anchor = { x: 1610, y: 1530 };
  for (const f of r.features) { f.numbers = api.numbers(f); f.confirmation = api.fact(context, r, f); }
  r.confirmation = api.product(context, r); d.attestation = api.author(context, d); d.finished = true;
  return d;
}
describe('incomplete and finished authoring contract', () => {
  it('round trips partial marks and pending text with no implied confirmations', () => {
    const d = api.initial(context), f = d.rows[0]!.features[0]; f.region = { left: 960, top: 1325, right: 1120, bottom: 1475 };
    f.numbers = api.numbers(f); f.numbers.x = '-'; d.rows[0]!.title = 'Unfinished ';
    expect(api.parse(parseJson(JSON.stringify(d)), context)).toEqual(d);
    expect(() => api.parse(d, context, true)).toThrow();
  });
  it('hands complete canonical native geometry to the unchanged consumer', () => {
    const d = api.parse(finished(), context, true), r = d.rows[0]!;
    expect(parseRow({ id: r.id, photo: item.photo, sha256: r.sourceSha256, title: r.title, approved: true,
      features: r.features.map(f => ({ label: f.label, verified: true, region: f.region, anchor: f.anchor })) }, item.width, item.height).id).toBe('C01');
  });
  const cases: [string, (d: Draft) => void][] = [
    ['stale edition', d => { d.edition = '0'.repeat(64); }],
    ['source substitution', d => { d.rows[0]!.sourceSha256 = '0'.repeat(64); }],
    ['preview substitution', d => { d.rows[0]!.previewSha256 = '0'.repeat(64); }],
    ['unknown fields', d => { Object.assign(d, { approval: true }); }],
    ['missing anchor', d => { d.rows[0]!.features[0].anchor = null; }],
    ['forged true', d => { Object.assign(d.rows[0]!.features[0], { confirmation: true }); }],
    ['changed title', d => { d.rows[0]!.title = 'Changed'; }],
    ['changed label', d => { d.rows[0]!.features[0].label = 'Changed'; }],
    ['changed geometry', d => { d.rows[0]!.features[0].region!.left++; }],
    ['pending correction', d => { d.rows[0]!.features[0].numbers.x = '12'; }],
    ['outside box', d => { d.rows[0]!.features[0].region!.left = -1; }],
    ['exclusive anchor edge', d => { d.rows[0]!.features[0].anchor!.x = 1120; }],
    ['small box', d => { d.rows[0]!.features[0].region!.right = 980; }],
    ['broad box', d => { d.rows[0]!.features[0].region = { left: 0, top: 0, right: 1969, bottom: 2560 }; }],
    ['overlap', d => { d.rows[0]!.features[1] = structuredClone(d.rows[0]!.features[0]); }],
    ['infinite', d => { d.rows[0]!.features[0].anchor!.x = Infinity; }],
    ['markup', d => { d.rows[0]!.title = '<script>x</script>'; }],
    ['bidi', d => { d.rows[0]!.title = 'Shoe\u202e'; }],
    ['missing row', d => { d.rows.pop(); }],
    ['duplicate row', d => { d.rows.push(structuredClone(d.rows[0]!)); }],
    ['partial as finished', d => { d.attestation = null; }],
    ['invented attestation', d => { d.attestation = 'approved'; }],
  ];
  for (const [name, mutate] of cases) it(`refuses ${name}`, () => { const d = finished(); mutate(d); expect(() => api.parse(d, context, true)).toThrow(); });
  it('refuses duplicate decoded JSON keys and non-JSON numbers', () => {
    expect(() => parseJson('{"a":1,"\\u0061":2}')).toThrow('duplicate');
    for (const v of ['NaN', 'Infinity']) expect(() => parseJson('{"a":' + v + '}')).toThrow();
  });
  it('applies consumer literal-claim refusal without rewriting', () => {
    for (const label of ['Genuine leather', 'Certified gold', 'Premium material']) expect(() => api.text(label, 48, true)).toThrow();
  });
});
describe('independent rational native-coordinate expectations', () => {
  it('maps non-round portrait source without DPR and rejects padding', () => {
    expect(api.point(item, 470, 496.875)).toEqual({ x: 960, y: 1325 });
    expect(api.point(item, 530, 553.125)).toEqual({ x: 1120, y: 1475 });
    expect(api.point(item, 109.99, 500)).toBeNull(); expect(api.point(item, 848.375, 500)).toBeNull();
    expect(api.point(item, 470, 960)).toBeNull();
    expect(api.point(item, 960, 1000, true)).toEqual({ x: 1969, y: 2560 });
  });
  it('rounds the rational CSS mapping before converting to floating-point display coordinates', () => {
    const m = { a: .5, b: 0, c: 0, d: .5, e: 100, f: 200 };
    const a = api.fromClient(item, 335, 448.4375, m)!;
    const b = api.fromClient(item, 365, 476.5625, m)!;
    expect(api.box(a, b)).toEqual({ left: 960, top: 1325, right: 1120, bottom: 1475 });
    expect(api.fromClient(item, 524.1875, 450, m)).toBeNull();
    expect(api.fromClient(item, NaN, 0, m)).toBeNull();
    expect(api.fromClient(item, 0, 0, { ...m, a: 0, d: 0 })).toBeNull();
  });
  it('preserves the observed exact edge that an inverse DOMMatrix moved one ulp outward', () => {
    const m = { a: 1.04375, b: 0, c: 0, d: 1.04375, e: 25, f: 155.5 };
    expect(api.box(api.fromClient(item, 515.5625, 674.11328125, m)!, api.fromClient(item, 578.1875, 732.82421875, m)!))
      .toEqual({ left: 960, top: 1325, right: 1120, bottom: 1475 });
  });
  it('outward-rounds a reversed drag and leaves anchor flooring to pixel-point conversion', () => {
    expect(api.box({ x: 1120.1, y: 1475.2 }, { x: 960.9, y: 1325.8 })).toEqual({ left: 960, top: 1325, right: 1121, bottom: 1476 });
  });
});
