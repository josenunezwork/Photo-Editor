import test from 'node:test';
import assert from 'node:assert/strict';
import { physicalDelta } from './delta.mjs';
const row = (id, sku, product = 'Item', price = '$01.00', holds = []) => ({ fields: { id, sku, product, price }, holds });
test('duplicates use first current occurrence and ignore ID churn and order', () => {
  const old = [row('a', '01'), row('b', '01')];
  const current = [row('c', '01'), row('b', '01'), row('a', '01')];
  const d = physicalDelta(old, current);
  assert.deepEqual(d.demanded.map(r => r.fields.id), ['c']);
  assert.equal(d.counts.addCopies, 1);
  assert.equal(physicalDelta(old, [row('z', '01'), row('y', '01')]).demanded.length, 0);
});
test('replacement, withdrawal and literal formula fields remain exact', () => {
  const d = physicalDelta([row('a', '001', '=X', '€08,90'), row('b', 'B')], [row('a', '001', '=X', '$1,299.00')]);
  assert.deepEqual(d.counts, { addCopies: 0, replaceCopies: 1, withdrawCopies: 1, removalCopies: 2, ambiguousGroups: 0, newManualReviewGroups: 0 });
  assert.deepEqual(d.removals[0], { sku: '001', product: '=X', price: '€08,90', copies: 1 });
});
test('rename suppresses both complete groups', () => {
  const d = physicalDelta([row('a', 'A'), row('b', 'A')], [row('a', 'B'), row('c', 'B')]);
  assert.equal(d.demanded.length + d.removals.length, 0); assert.equal(d.counts.ambiguousGroups, 2);
});
test('past and present conflicts and current holds suppress actions', () => {
  const held = [{ field: 'product', reason: 'overflow' }];
  for (const [old, now] of [
    [[row('a', 'A'), row('b', 'A', 'Other')], [row('a', 'A')]],
    [[row('a', 'A')], [row('a', 'A'), row('b', 'A', 'Other')]],
    [[row('a', 'A')], [row('a', 'A', 'Item', '$01.00', held)]],
  ]) { const d = physicalDelta(old, now); assert.equal(d.demanded.length + d.removals.length, 0); assert.ok(d.reviews.length); }
  const repaired = physicalDelta([row('a', 'A', 'old', '$1', held)], [row('a', 'A', 'new', '$1')]);
  assert.equal(repaired.counts.addCopies, 1); assert.equal(repaired.counts.removalCopies, 0);
  const unchanged = physicalDelta([row('a', 'A', 'Item', '$1', held)], [row('a', 'A', 'Item', '$1', held)]);
  assert.equal(unchanged.counts.newManualReviewGroups, 0);
});
test('duplicate withdrawal aggregates counts without choosing physical IDs', () => {
  const d = physicalDelta([row('a', 'S'), row('b', 'S'), row('c', 'S')], [row('c', 'S')]);
  assert.deepEqual(d.removals, [{ sku: 'S', product: 'Item', price: '$01.00', copies: 2 }]);
  assert.equal(d.counts.withdrawCopies, 2);
});
test('unchanged held conflict stays visible without new review work after reordering', () => {
  const h = [{ field: 'sku', reason: 'conflicting-product-or-price' }];
  const a = row('a', 'S', 'Item', '$1', h), b = row('b', 'S', 'Other', '$2', h);
  const d = physicalDelta([a, b], [b, a]);
  assert.equal(d.counts.newManualReviewGroups, 0);
  assert.equal(d.counts.removalCopies, 0);
  assert.equal(d.demanded.length, 0);
  assert.equal(d.reviews.length, 1);
});
test('identical previously held copies are not issued cards and a repair adds each demanded copy', () => {
  const held = [{ field: 'id', reason: 'unsafe-id' }];
  const old = [row('bad.1', 'A', 'Item', '$1', held), row('bad.2', 'A', 'Item', '$1', held)];
  const d = physicalDelta(old, [row('fixed1', 'A', 'Item', '$1'), row('fixed2', 'A', 'Item', '$1')]);
  assert.equal(d.counts.addCopies, 2); assert.equal(d.counts.removalCopies, 0);
});
test('literal Unicode variants in unchanged conflicts do not turn reordering into new review work', () => {
  const held = [{ field: 'sku', reason: 'conflicting-product-or-price' }];
  const a = row('a', 'S', '\u00e9', '$1', held), b = row('b', 'S', 'e\u0301', '$1', held);
  const d = physicalDelta([a, b], [b, a]);
  assert.equal(d.counts.newManualReviewGroups, 0); assert.equal(d.demanded.length + d.removals.length, 0);
});
