/** Compare approved source rows as physical ticket multisets. */
const tuple = r => JSON.stringify([r.fields.sku, r.fields.product, r.fields.price]);
const signature = rows => JSON.stringify(rows.map(r => JSON.stringify([r.fields.sku, r.fields.product, r.fields.price, r.holds.map(h => JSON.stringify([h.field, h.reason])).sort()])).sort());
const conflict = rows => new Set(rows.map(r => JSON.stringify([r.fields.product, r.fields.price]))).size > 1;
const ready = r => r.holds.length === 0;

export function physicalDelta(previous, current) {
  const groups = new Map();
  const add = (row, edition) => {
    const sku = row.fields.sku;
    if (!groups.has(sku)) groups.set(sku, { previous: [], current: [] });
    groups.get(sku)[edition].push(row);
  };
  previous.forEach(r => add(r, 'previous'));
  current.forEach(r => add(r, 'current'));
  const oldIds = new Map(previous.map(r => [r.fields.id, r.fields.sku]));
  const renamed = new Set();
  for (const row of current) {
    const oldSku = oldIds.get(row.fields.id);
    if (oldSku !== undefined && oldSku !== row.fields.sku) { renamed.add(oldSku); renamed.add(row.fields.sku); }
  }
  const demanded = [], removals = [], reviews = [], counts = { addCopies: 0, replaceCopies: 0, withdrawCopies: 0, removalCopies: 0, ambiguousGroups: 0, newManualReviewGroups: 0 };
  const need = new Map();
  for (const [sku, group] of groups) {
    const oldConflict = conflict(group.previous), newConflict = conflict(group.current);
    const currentHeld = group.current.some(r => !ready(r));
    const blocked = renamed.has(sku) || oldConflict || newConflict || currentHeld;
    if (blocked) {
      const reasons = [];
      if (renamed.has(sku)) reasons.push('stable-id-sku-change');
      if (oldConflict) reasons.push('previous-conflicting-product-or-price');
      if (newConflict) reasons.push('current-conflicting-product-or-price');
      if (currentHeld) reasons.push('current-held');
      const wasBlocked = oldConflict || group.previous.some(r => !ready(r));
      const isNew = renamed.has(sku) || !wasBlocked || signature(group.previous) !== signature(group.current);
      if (oldConflict || newConflict || renamed.has(sku)) counts.ambiguousGroups++;
      if (isNew) counts.newManualReviewGroups++;
      reviews.push({ sku, reasons, newManualReview: isNew, ...group });
      continue;
    }
    const oldReady = group.previous.filter(ready), newReady = group.current.filter(ready);
    const oldCounts = new Map(), newCounts = new Map();
    for (const row of oldReady) oldCounts.set(tuple(row), (oldCounts.get(tuple(row)) || 0) + 1);
    for (const row of newReady) newCounts.set(tuple(row), (newCounts.get(tuple(row)) || 0) + 1);
    const oldExcess = [], newExcess = [];
    for (const [key, count] of oldCounts) { const n = count - (newCounts.get(key) || 0); if (n > 0) oldExcess.push({ key, count: n, row: oldReady.find(r => tuple(r) === key) }); }
    for (const [key, count] of newCounts) { const n = count - (oldCounts.get(key) || 0); if (n > 0) newExcess.push({ key, count: n }); }
    const oldTotal = oldExcess.reduce((n, x) => n + x.count, 0), newTotal = newExcess.reduce((n, x) => n + x.count, 0);
    const replace = Math.min(oldTotal, newTotal);
    counts.replaceCopies += replace; counts.addCopies += newTotal - replace; counts.withdrawCopies += oldTotal - replace; counts.removalCopies += oldTotal;
    for (const x of oldExcess) removals.push({ sku, product: x.row.fields.product, price: x.row.fields.price, copies: x.count });
    for (const x of newExcess) need.set(x.key, x.count);
    if (group.previous.some(r => !ready(r))) reviews.push({ sku, reasons: ['previous-held'], newManualReview: false, ...group });
  }
  for (const row of current) {
    const key = tuple(row), n = need.get(key) || 0;
    if (n > 0 && ready(row)) { demanded.push(row); need.set(key, n - 1); }
  }
  return { counts, demanded, removals, reviews };
}
