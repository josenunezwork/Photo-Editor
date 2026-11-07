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

describe('optional source-bound layout drafts', () => {
  function layoutDraft() {
    const d = finished(), r = d.rows[0]!;
    const bounds = { left: 0, top: 1200, right: item.width, bottom: item.height };
    r.heroFrame = { sourceSha256: item.sourceSha256, bounds, numbers: api.boundsNumbers(bounds), confirmation: null };
    r.heroKeepClear = { sourceSha256: item.sourceSha256, nextId: 3, regions: [1, 2].map(n => ({ id: `area-${n}`, bounds, numbers: api.boundsNumbers(bounds) })), confirmation: null };
    r.layoutSelection = 'area-2'; r.confirmation = null; d.attestation = null; d.finished = false;
    return d;
  }
  function approve(d: Draft) {
    const r = d.rows[0]!;
    r.heroFrame!.confirmation = api.scope(context, r, 'frame'); r.heroKeepClear!.confirmation = api.scope(context, r, 'protection');
    r.confirmation = api.product(context, r); d.attestation = api.author(context, d); d.finished = true;
    return d;
  }
  it('preserves absence and accepts producer-shaped layout without feature size or disjointness limits', () => {
    expect(api.sameBounds({ left: 1, top: 2, right: 3, bottom: 4 }, { bottom: 4, right: 3, top: 2, left: 1 })).toBe(true);
    expect(api.layoutFields(finished().rows[0]!)).toEqual({});
    const d = approve(layoutDraft()), r = api.parse(d, context, true).rows[0]!;
    const row = { id: r.id, photo: item.photo, sha256: r.sourceSha256, title: r.title, approved: true,
      features: r.features.map(f => ({ label: f.label, verified: true, anchor: f.anchor, region: f.region })), ...api.layoutFields(r) };
    expect(parseRow(row, item.width, item.height).heroKeepClear!.regions).toHaveLength(2);
    const small = layoutDraft(); small.rows[0]!.heroKeepClear!.regions[0]!.bounds = { left: 1, top: 1200, right: 2, bottom: 1201 };
    small.rows[0]!.heroKeepClear!.regions[0]!.numbers = api.boundsNumbers(small.rows[0]!.heroKeepClear!.regions[0]!.bounds);
    expect(() => api.parse(approve(small), context, true)).not.toThrow();
  });
  it('saves genuine incomplete scope, selection and invalid plain pending strings verbatim', () => {
    const d = layoutDraft(), r = d.rows[0]!; r.heroKeepClear!.regions[1]!.bounds = null;
    r.heroKeepClear!.regions[1]!.numbers = { left: '1e3', top: 'oops', right: '.', bottom: ' - ' };
    r.features[0].confirmation = null; r.features[0].numbers.x = 'not a number'; r.heroFrame!.numbers.top = '1,200';
    expect(api.parse(parseJson(JSON.stringify(d)), context)).toEqual(d);
    expect(() => api.parse(d, context, true)).toThrow();
    r.heroKeepClear!.regions = []; delete r.layoutSelection;
    expect(api.parse(d, context)).toEqual(d); expect(() => api.readyScope(r, item, 'protection')).toThrow();
  });
  const cases: [string, (d: Draft) => void][] = [
    ['frame approval absent', d => { d.rows[0]!.heroFrame!.confirmation = null; }],
    ['guard approval absent', d => { d.rows[0]!.heroKeepClear!.confirmation = null; }],
    ['stale frame hash', d => { d.rows[0]!.heroFrame!.sourceSha256 = 'e'.repeat(64); }],
    ['stale guard hash', d => { d.rows[0]!.heroKeepClear!.sourceSha256 = 'e'.repeat(64); }],
    ['frame excludes evidence edge', d => { d.rows[0]!.heroFrame!.bounds.top = 1326; }],
    ['frame excludes protection', d => { d.rows[0]!.heroKeepClear!.regions[0]!.bounds!.top = 1199; }],
    ['changed full list', d => { d.rows[0]!.heroKeepClear!.regions.pop(); }],
    ['changed one protection edge', d => { d.rows[0]!.heroKeepClear!.regions[0]!.bounds!.left++; }],
    ['empty complete guard', d => { d.rows[0]!.heroKeepClear!.regions = []; }],
    ['duplicate id', d => { d.rows[0]!.heroKeepClear!.regions[1]!.id = 'area-1'; }],
    ['unsafe id', d => { d.rows[0]!.heroKeepClear!.regions[0]!.id = '../x'; }],
    ['null guard', d => { Object.assign(d.rows[0]!, { heroKeepClear: null }); }],
    ['unknown frame authority', d => { Object.assign(d.rows[0]!.heroFrame!, { approved: true }); }],
    ['unknown guard authority', d => { Object.assign(d.rows[0]!.heroKeepClear!, { approved: true }); }],
    ['bad selection', d => { d.rows[0]!.layoutSelection = 'unknown'; }],
    ['oversized pending', d => { d.rows[0]!.heroFrame!.numbers.top = 'x'.repeat(65); }],
    ['fractional guard', d => { d.rows[0]!.heroKeepClear!.regions[0]!.bounds!.top = 1200.1; }],
    ['empty guard rectangle', d => { d.rows[0]!.heroKeepClear!.regions[0]!.bounds!.right = 0; }],
    ['too many guards', d => { const g = d.rows[0]!.heroKeepClear!; g.regions = Array.from({ length: 9 }, (_, i) => ({ ...g.regions[0]!, id: `area-${i + 1}` })); g.nextId = 10; }],
  ];
  for (const [name, edit] of cases) it(`refuses ${name}`, () => { const d = approve(layoutDraft()); edit(d); expect(() => api.parse(d, context, true)).toThrow(); });
});
