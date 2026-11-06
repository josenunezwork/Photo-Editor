import test from 'node:test';
import assert from 'node:assert/strict';
import { scopeCopy, scopeReport } from './report.mjs';
const row = (id, sku, product = 'Item', price = '$01.00', holds = []) => ({ row: 1, fields: { id, sku, product, price }, holds });
const edition = rows => ({ approval: 'a'.repeat(64), report: { rows, admitted: rows.filter(r => !r.holds.length).length, held: rows.filter(r => r.holds.length).length, pages: 1 } });
const report = (previous, current) => scopeReport(edition(previous), edition(current), 'Literal shop');
const counts = r => [r.summary.printCopies, r.summary.removalCopies, r.summary.newManualReviewGroups];

test('simple reordering has the true no-change message', () => {
  const a = row('a', '001'), b = row('b', '002');
  const r = report([a, b], [b, a]);
  assert.deepEqual(counts(r), [0, 0, 0]);
  assert.equal(r.summary.message, scopeCopy.noChange);
});

test('reordered literal Unicode conflicts retain standing holds without new review work', () => {
  const holds = [{ field: 'sku', reason: 'conflicting-product-or-price' }];
  const a = row('a', 'S', 'Café', '€08,90', holds), b = row('b', 'S', 'Cafe\u0301', '€08,90', holds);
  const r = report([a, b], [b, a]);
  assert.deepEqual(counts(r), [0, 0, 0]);
  assert.equal(r.summary.message, scopeCopy.noChange);
  assert.deepEqual(r.reviews, [{ sku: 'S', reasons: ['previous-conflicting-product-or-price', 'current-conflicting-product-or-price', 'current-held'], newManualReview: false, previous: [a, b], current: [b, a] }]);
});

test('stable-ID SKU rename with ready or held records requires review of both literal groups', () => {
  for (const holds of [[], [{ field: 'price', reason: 'blank-required' }]]) {
    const a = row('rename', 'OLD', '=Café "Tea" <held>', '', holds), b = { ...a, fields: { ...a.fields, sku: 'NEW' } };
    const r = report([a], [b]);
    assert.deepEqual(counts(r), [0, 0, 2]);
    assert.equal(r.summary.message, scopeCopy.manualReview);
    assert.notEqual(r.summary.message, scopeCopy.noChange);
    assert.deepEqual(r.reviews, [
      { sku: 'OLD', reasons: ['stable-id-sku-change'], newManualReview: true, previous: [a], current: [] },
      { sku: 'NEW', reasons: ['stable-id-sku-change', ...(holds.length ? ['current-held'] : [])], newManualReview: true, previous: [], current: [b] },
    ]);
    assert.deepEqual(r.previous, [a]); assert.deepEqual(r.current, [b]);
  }
});

test('one newly held group also requires manual review without floor actions', () => {
  const a = row('a', 'A'), b = row('a', 'A', 'Item', '', [{ field: 'price', reason: 'blank-required' }]);
  const r = report([a], [b]);
  assert.deepEqual(counts(r), [0, 0, 1]);
  assert.equal(r.summary.message, scopeCopy.manualReview);
  assert.deepEqual(r.reviews[0].current, [b]);
});

test('mixed print and manual groups keep the existing floor-action message and literal values', () => {
  const a = row('rename', 'OLD'), b = row('rename', 'NEW'), added = row('new', '000123', '=1+2', '€08,90');
  const r = report([a], [b, added]);
  assert.deepEqual(counts(r), [1, 0, 2]);
  assert.equal(r.summary.message, scopeCopy.floorActions);
  assert.deepEqual(r.demanded, [added]);
  assert.deepEqual(r.reviews.map(g => g.sku), ['OLD', 'NEW']);
});

test('removal-only work keeps the existing floor-action message without a PDF', () => {
  const a = row('old', '000123', '=1+2', '€08,90');
  const r = report([a], []);
  assert.deepEqual(counts(r), [0, 1, 0]);
  assert.equal(r.summary.message, scopeCopy.floorActions);
  assert.equal(r.summary.updatePages, 0);
  assert.deepEqual(r.removals, [{ sku: '000123', product: '=1+2', price: '€08,90', copies: 1 }]);
});
