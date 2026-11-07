import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { localPath } from '../graphicsIntake/paths';
import { complete, tree, fence, fenceCompleted } from '../campaignEditions/core/io';
import { LIMIT, need, safe, digest, exactKeys, json, sha256, chosen, type Review, type Scope, type Decisions, type Decision } from './contract';
import { readFile, readJson, fresh, child, writeExclusive, inventory, assertJson, running } from './io';
import { fenceScope } from './source';
import { checkPrepared, preparedFence } from './prepare';
import { indexHtml, pageName, comparison } from './proof';
export function parseReview(raw: unknown): Review {
  exactKeys(raw, ['version', 'kind', 'prepared', 'scopePin', 'ids']);
  need(raw.version === 1 && raw.kind === 'web-delivery-review' && typeof raw.prepared === 'string'
    && Array.isArray(raw.ids) && raw.ids.length > 0 && raw.ids.length <= LIMIT.rows, 'invalid-review');
  digest(raw.scopePin); const ids = raw.ids.map(id => { safe(id); return id; });
  need(new Set(ids).size === ids.length, 'duplicate-review-id');
  return { version: 1, kind: 'web-delivery-review', prepared: localPath(raw.prepared), scopePin: raw.scopePin, ids };
}
export function itemFiles(scope: Scope, id: string): string[] {
  const result = scope.results.find(r => r.id === id)!;
  return [...new Set([...(result.width === null ? [] : ['source.png']), ...result.trials.map(t => t.file)])];
}
export async function checkReview(root: string, scopePin: string, reviewPin: string, completed = true, priorScope?: Scope) {
  digest(reviewPin); digest(scopePin); await running([root]); const before = await tree(root, LIMIT.private + 32 * LIMIT.json);
  const bytes = await readFile(join(root, 'review.json'), LIMIT.json);
  need(sha256(bytes) === reviewPin, 'review-pin-mismatch'); const review = parseReview(await readJson(join(root, 'review.json')));
  need(review.scopePin === scopePin && bytes.equals(Buffer.from(json(review))), 'review-scope-mismatch');
  const scope = priorScope ?? await checkPrepared(review.prepared, scopePin);
  need(review.ids.every(id => scope.manifest.rows.some(r => r.id === id)), 'review-unknown-id');
  const pages = ['review.json', 'index.html', ...(completed ? ['COMPLETE.json'] : [])];
  await inventory(join(root, 'items'), [], review.ids);
  for (const id of review.ids) {
    await running([root, review.prepared]); const row = scope.manifest.rows.find(r => r.id === id)!, result = scope.results.find(r => r.id === id)!;
    const files = itemFiles(scope, id); await inventory(join(root, 'items', id), files);
    for (const file of files) need((await readFile(join(root, 'items', id, file), LIMIT.image)).equals(await readFile(join(review.prepared, 'items', id, file), LIMIT.image)), 'review-image-mismatch');
    for (const trial of result.trials) {
      const name = pageName(row, trial); pages.push(name);
      need((await readFile(join(root, name), LIMIT.json)).toString() === comparison(row, result, trial), 'review-comparison-mismatch');
    }
  }
  await inventory(root, pages, ['items']);
  need((await readFile(join(root, 'index.html'), LIMIT.json)).toString() === indexHtml(scope, review, reviewPin), 'review-index-mismatch');
  if (completed) await assertJson(join(root, 'COMPLETE.json'), { version: 1, kind: 'web-delivery-review-complete', scopePin, reviewPin });
  const unchanged = async () => { await preparedFence(scope); await fenceScope(scope); await fence(root, before); await running([root]); };
  await unchanged(); return { review, scope, unchanged };
}
export async function reviewSubset(prepared: string, scopePin: string, ids: string[], out: string) {
  const review = parseReview({ version: 1, kind: 'web-delivery-review', prepared: localPath(prepared), scopePin, ids });
  const scope = await checkPrepared(review.prepared, scopePin); const preparedTree = await tree(review.prepared, LIMIT.private + 32 * LIMIT.json);
  need(review.ids.every(id => scope.manifest.rows.some(r => r.id === id)), 'review-unknown-id');
  const sources = [review.prepared, scope.manifestPath, ...scope.manifest.rows.map(r => r.path)];
  const root = await fresh(out, sources), items = await child(root, 'items'), bytes = json(review), reviewPin = sha256(bytes);
  await writeExclusive(root, 'review.json', bytes);
  for (const id of review.ids) {
    const folder = await child(items, id), row = scope.manifest.rows.find(r => r.id === id)!, result = scope.results.find(r => r.id === id)!;
    for (const file of itemFiles(scope, id)) await writeExclusive(folder, file, await readFile(join(review.prepared, 'items', id, file), LIMIT.image));
    for (const trial of result.trials) await writeExclusive(root, pageName(row, trial), comparison(row, result, trial));
  }
  await writeExclusive(root, 'index.html', indexHtml(scope, review, reviewPin));
  await checkReview(root.path, scopePin, reviewPin, false, scope); await fence(review.prepared, preparedTree);
  const before = await tree(root.path, LIMIT.private + 32 * LIMIT.json);
  await complete(root, { version: 1, kind: 'web-delivery-review-complete', scopePin, reviewPin }, async () => {
    await preparedFence(scope); await fenceScope(scope); await fence(review.prepared, preparedTree); await fenceCompleted(root.path, before); await running([root.path, review.prepared]);
  });
  return { scopePin, reviewPin, ids: review.ids, proof: pathToFileURL(join(root.path, 'index.html')).href };
}
export function parseDecisions(raw: unknown, review: Review, reviewPin: string, scope: Scope): Decisions {
  exactKeys(raw, ['version', 'kind', 'scopePin', 'reviewPin', 'examiner', 'acceptance', 'items']);
  need(raw.version === 1 && raw.kind === 'web-delivery-decisions' && raw.scopePin === review.scopePin && raw.reviewPin === reviewPin
    && typeof raw.examiner === 'string' && raw.examiner.trim().length > 0 && raw.examiner.length <= 160
    && (raw.acceptance === 'local-qa' || raw.acceptance === 'operator') && Array.isArray(raw.items)
    && raw.items.length === review.ids.length, 'decisions-scope-or-fields');
  const seen = new Set<string>();
  const items = raw.items.map((r): Decision => {
    exactKeys(r, ['id', 'candidateSha256', 'decision', 'fitted', 'native', 'rois', 'note']);
    safe(r.id); need(review.ids.includes(r.id) && !seen.has(r.id), 'decision-unknown-or-duplicate-id'); seen.add(r.id);
    const result = scope.results.find(x => x.id === r.id)!, selected = chosen(result);
    need(r.candidateSha256 === (selected?.sha256 ?? null), 'decision-candidate-mismatch');
    need(['accept', 'reject', 'hold'].includes(String(r.decision)) && ['fitted', 'native', 'rois'].every(k => typeof r[k] === 'boolean')
      && typeof r.note === 'string' && r.note.length <= 1000 && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/u.test(r.note), 'decision-invalid');
    if (r.decision === 'accept') need(selected && result.status === 'ready' && r.fitted && r.native && r.rois && r.note.trim(), 'acceptance-requires-selected-candidate-and-inspection');
    return { id: r.id, candidateSha256: r.candidateSha256 as string | null, decision: r.decision as Decision['decision'],
      fitted: r.fitted as boolean, native: r.native as boolean, rois: r.rois as boolean, note: r.note };
  });
  return { version: 1, kind: 'web-delivery-decisions', scopePin: review.scopePin, reviewPin, examiner: raw.examiner,
    acceptance: raw.acceptance, items: review.ids.map(id => items.find(i => i.id === id)!) };
}
