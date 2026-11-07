import { dirname, join } from 'node:path';
import { localPath } from '../graphicsIntake/paths';
import { createZip, verifyZip } from '../campaignEditions/core/archive';
import { complete, tree, fence, fenceCompleted } from '../campaignEditions/core/io';
import type { ReleaseFile } from '../campaignEditions/types';
import { LIMIT, need, digest, exactKeys, json, sha256, chosen, type Scope, type Decisions } from './contract';
import { readFile, readJson, fresh, child, writeExclusive, inventory, assertJson, running, fileIdentity } from './io';
import { fenceScope } from './source';
import { checkReview, parseDecisions } from './review';
interface Delivery { version: 1; kind: 'web-delivery'; reviewRoot: string; scopePin: string; reviewPin: string; decisions: Decisions;
  files: ReleaseFile[]; clientApproved: false; sourceBytes: number; outputBytes: number; zip: { sha256: string; bytes: number } }
function filesFor(scope: Scope, decisions: Decisions): ReleaseFile[] {
  return decisions.items.filter(d => d.decision === 'accept').map(d => {
    const row = scope.manifest.rows.find(r => r.id === d.id)!, result = scope.results.find(r => r.id === d.id)!, trial = chosen(result)!;
    return { kind: 'channel' as const, rowId: row.id, path: row.name + (trial.quality === null ? '.png' : '.jpg'),
      bytes: trial.bytes, sha256: trial.sha256, width: result.width!, height: result.height! };
  });
}
async function checkDelivery(root: string, pin: string, completed = true, known?: Awaited<ReturnType<typeof checkReview>>) {
  digest(pin); await running([root]); const before = await tree(root, LIMIT.public * 2 + LIMIT.json * 4);
  const bytes = await readFile(join(root, 'receipt.json'), LIMIT.json); need(sha256(bytes) === pin, 'delivery-pin-mismatch');
  const raw = await readJson(join(root, 'receipt.json'));
  exactKeys(raw, ['version', 'kind', 'reviewRoot', 'scopePin', 'reviewPin', 'decisions', 'files', 'clientApproved', 'sourceBytes', 'outputBytes', 'zip']);
  need(typeof raw.reviewRoot === 'string', 'review-root'); digest(raw.scopePin); digest(raw.reviewPin);
  const reviewRoot = localPath(raw.reviewRoot), reviewTree = await tree(reviewRoot, LIMIT.private + 32 * LIMIT.json), checked = known ?? await checkReview(reviewRoot, raw.scopePin, raw.reviewPin);
  const decisions = parseDecisions(raw.decisions, checked.review, raw.reviewPin, checked.scope), files = filesFor(checked.scope, decisions);
  need(files.length > 0 && files.reduce((n, f) => n + f.bytes, 0) <= LIMIT.public, 'empty-or-large-client-set');
  await inventory(root, ['receipt.json', 'client.zip', ...(completed ? ['COMPLETE.json'] : [])], ['public']);
  await inventory(join(root, 'public'), files.map(f => f.path));
  for (const file of files) {
    await running([root, reviewRoot]); const trial = chosen(checked.scope.results.find(r => r.id === file.rowId)!)!;
    need((await readFile(join(root, 'public', file.path), LIMIT.image)).equals(await readFile(join(checked.review.prepared, 'items', file.rowId!, trial.file), LIMIT.image)), 'published-bytes-not-selected-candidate');
  }
  const zip = await verifyZip(root, files);
  const expected: Delivery = { version: 1, kind: 'web-delivery', reviewRoot, scopePin: raw.scopePin, reviewPin: raw.reviewPin, decisions, files,
    clientApproved: false, sourceBytes: files.reduce((n, f) => n + checked.scope.results.find(r => r.id === f.rowId)!.sourceBytes, 0),
    outputBytes: files.reduce((n, f) => n + f.bytes, 0), zip };
  need(bytes.equals(Buffer.from(json(expected))), 'delivery-receipt-mismatch');
  if (completed) await assertJson(join(root, 'COMPLETE.json'), { version: 1, kind: 'web-delivery-complete', deliveryPin: pin });
  await checked.unchanged(); await fenceScope(checked.scope); await fence(reviewRoot, reviewTree); await fence(root, before); await running([root]); return expected;
}
export async function publish(reviewRoot: string, scopePin: string, reviewPin: string, decisionsPath: string, out: string) {
  reviewRoot = localPath(reviewRoot); decisionsPath = localPath(decisionsPath);
  const identity = await fileIdentity(decisionsPath), raw = await readJson(decisionsPath);
  const checked = await checkReview(reviewRoot, scopePin, reviewPin), decisions = parseDecisions(raw, checked.review, reviewPin, checked.scope);
  const beforeReview = await tree(reviewRoot, LIMIT.private + 32 * LIMIT.json), beforePrepared = await tree(checked.review.prepared, LIMIT.private + 32 * LIMIT.json);
  const files = filesFor(checked.scope, decisions), outputBytes = files.reduce((n, f) => n + f.bytes, 0);
  need(files.length > 0 && outputBytes <= LIMIT.public, 'empty-or-large-client-set');
  const roots = [reviewRoot, checked.review.prepared, ...checked.scope.manifest.rows.map(r => dirname(r.path))];
  const sourceFence = async () => {
    await running([...roots, dirname(decisionsPath)]); await checked.unchanged(); await fenceScope(checked.scope); need(await fileIdentity(decisionsPath) === identity, 'decisions-changed');
    for (const i of checked.scope.identities) need(await fileIdentity(i.path) === i.identity, 'immutable-input-changed');
    await fence(reviewRoot, beforeReview); await fence(checked.review.prepared, beforePrepared);
  };
  await sourceFence(); const root = await fresh(out, [...roots, decisionsPath], outputBytes * 2 + LIMIT.json), pub = await child(root, 'public');
  for (const file of files) {
    await running([root.path, ...roots]); const trial = chosen(checked.scope.results.find(r => r.id === file.rowId)!)!;
    await writeExclusive(pub, file.path, await readFile(join(checked.review.prepared, 'items', file.rowId!, trial.file), LIMIT.image));
  }
  const zip = await createZip(root, files);
  const receipt: Delivery = { version: 1, kind: 'web-delivery', reviewRoot, scopePin, reviewPin, decisions, files, clientApproved: false,
    sourceBytes: files.reduce((n, f) => n + checked.scope.results.find(r => r.id === f.rowId)!.sourceBytes, 0), outputBytes, zip };
  const bytes = json(receipt), deliveryPin = sha256(bytes); await writeExclusive(root, 'receipt.json', bytes);
  await checkDelivery(root.path, deliveryPin, false, checked); await sourceFence(); const before = await tree(root.path, LIMIT.public * 2 + LIMIT.json * 4);
  await complete(root, { version: 1, kind: 'web-delivery-complete', deliveryPin }, async () => {
    await sourceFence(); await fenceCompleted(root.path, before); await running([root.path, ...roots]);
  });
  return { deliveryPin, accepted: files.length, sourceBytes: receipt.sourceBytes, outputBytes, zipBytes: zip.bytes,
    clientApproved: false, public: pub.path, zip: join(root.path, 'client.zip') };
}
export async function verify(root: string, pin: string) {
  const receipt = await checkDelivery(localPath(root), pin);
  return { verified: true, deliveryPin: pin, acceptedIds: receipt.files.map(f => f.rowId), sourceBytes: receipt.sourceBytes,
    outputBytes: receipt.outputBytes, zipBytes: receipt.zip.bytes, clientApproved: false,
    checks: ['retained-scope-pins', 'immutable-originals', 'native-pixels-and-quality', 'exact-selected-bytes', 'strict-file-and-zip-contents', 'tree-invariants'] };
}
