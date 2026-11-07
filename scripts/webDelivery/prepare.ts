import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lstat } from 'node:fs/promises';
import { outputIdentity } from '../graphicsPack/files';
import { tree, fence, fenceCompleted, complete } from '../campaignEditions/core/io';
import { LIMIT, policyFor, parsePolicy, need, exactKeys, digest, text, json, sha256, type ProfileMode, type Scope, type Result } from './contract';
import { readFile, readJson, fresh, child, writeExclusive, inventory, assertJson, running } from './io';
import { inputs, studioInput, fenceScope, fenceIntake } from './source';
import { executeRow } from './workerClient';
import { inputProof, indexHtml, pageName, comparison } from './proof';
const verifiedFences = new WeakMap<Scope, () => Promise<void>>();
export async function preparedFence(scope: Scope): Promise<void> {
  const check = verifiedFences.get(scope); need(check, 'missing-prepared-verification'); await check();
}
const RUNNING = { version: 1, kind: 'web-delivery-incomplete-unless-sealed', resume: false };
const marker = (scopePin: string) => ({ version: 1, kind: 'web-delivery-prepared-complete', scopePin });
export async function intake(studio: string, maxBytes: number, out: string) {
  const manifest = await studioInput(studio, maxBytes), bytes = json(manifest), inputPin = sha256(bytes);
  const root = await fresh(out, [manifest.studio!.root]);
  await writeExclusive(root, 'input.json', bytes); await writeExclusive(root, 'index.html', inputProof(manifest, inputPin));
  await inventory(root.path, ['input.json', 'index.html']);
  await fenceIntake(manifest); const before = await tree(root.path, LIMIT.json * 2);
  await complete(root, { version: 1, kind: 'non-authoritative-web-input', inputPin }, async () => {
    await fenceIntake(manifest); await fenceCompleted(root.path, before); await running([root.path]);
  });
  return { inputPin, rows: manifest.rows.length, manifest: join(root.path, 'input.json'), proof: pathToFileURL(join(root.path, 'index.html')).href, consent: 'none' };
}
export async function checkPrepared(rootPath: string, scopePin: string): Promise<Scope> {
  return checkPreparedContents(rootPath, scopePin);
}
// Only prepare can supply its live admission; public checking always admits inputs and replays quality.
async function checkPreparedContents(rootPath: string, scopePin: string,
  admission?: Readonly<{ source: Awaited<ReturnType<typeof inputs>>; inputPin: string }>): Promise<Scope> {
  const completed = !admission;
  await running([rootPath]); digest(scopePin); const before = await tree(rootPath, LIMIT.private + 32 * LIMIT.json);
  const bytes = await readFile(join(rootPath, 'scope.json'), LIMIT.json); need(sha256(bytes) === scopePin, 'scope-pin-mismatch');
  const raw = await readJson(join(rootPath, 'scope.json'));
  exactKeys(raw, ['version', 'kind', 'manifestPath', 'inputPin', 'manifest', 'identities', 'sourceTrees', 'policy', 'results']);
  text(raw.manifestPath, 4096); digest(raw.inputPin);
  const policy = parsePolicy(raw.policy);
  const source = admission?.source ?? await inputs(raw.manifestPath, raw.inputPin), results: Result[] = [];
  if (admission) {
    need(raw.manifestPath === source.path && raw.inputPin === admission.inputPin, 'prepared-input-context-mismatch');
    await source.fence();
    const manifestIdentity = source.identities.find(item => item.path === source.path);
    need(manifestIdentity, 'missing-admitted-manifest-identity');
    const manifestBytes = await readFile(source.path, LIMIT.json, manifestIdentity.identity);
    need(sha256(manifestBytes) === admission.inputPin, 'input-pin-mismatch');
    for (const row of source.manifest.rows) {
      await running([rootPath, ...source.roots, dirname(source.path)]);
      const identity = source.identities.find(item => item.path === row.path);
      need(identity, 'missing-admitted-source-identity');
      need(sha256(await readFile(row.path, LIMIT.image, identity.identity)) === row.sha256, 'approved-source-sha256-changed');
    }
  }
  await inventory(join(rootPath, 'items'), [], source.manifest.rows.map(r => r.id));
  let generated = 0;
  for (const row of source.manifest.rows) {
    await running([rootPath, ...source.roots, dirname(source.path)]);
    if (!admission) results.push(await executeRow(row, join(rootPath, 'items', row.id), 'verify', [rootPath, ...source.roots, dirname(source.path)], policy));
    else {
      need(Array.isArray(raw.results), 'invalid-results');
      const result = raw.results.find(r => typeof r === 'object' && r !== null && 'id' in r && r.id === row.id);
      need(result, 'missing-result'); const r = result as Result; results.push(r);
      const expected = [...new Set([...(r.width === null ? [] : ['source.png']), ...r.trials.map(t => t.file)])];
      await inventory(join(rootPath, 'items', row.id), expected);
      for (const file of expected) {
        const content = await readFile(join(rootPath, 'items', row.id, file), LIMIT.image);
        const trial = r.trials.find(t => t.file === file);
        need(sha256(content) === (file === 'source.png' ? row.sha256 : trial?.sha256)
          && content.length === (file === 'source.png' ? r.sourceBytes : trial?.bytes), 'prepared-image-changed-before-seal');
      }
    }
    const rowFiles = (await lstat(join(rootPath, 'items', row.id))).isDirectory(); need(rowFiles, 'item-not-directory');
    const result = results.at(-1)!;
    generated += (result.width === null ? 0 : result.sourceBytes) + result.trials.filter(t => t.file !== 'source.png').reduce((n, t) => n + t.bytes, 0);
    need(generated <= LIMIT.private, 'private-image-byte-ceiling');
  }
  const scope: Scope = { version: 1, kind: 'web-delivery-prepared', manifestPath: source.path, inputPin: raw.inputPin,
    manifest: source.manifest, identities: source.identities, sourceTrees: source.sourceTrees, policy, results };
  need(bytes.equals(Buffer.from(json(scope))), 'prepared-scope-or-source-changed');
  const pages = ['RUNNING.json', 'scope.json', 'index.html', ...(completed ? ['COMPLETE.json'] : [])];
  for (const row of source.manifest.rows) for (const trial of results.find(r => r.id === row.id)!.trials) {
    const name = pageName(row, trial); pages.push(name);
    need((await readFile(join(rootPath, name), LIMIT.json)).toString() === comparison(row, results.find(r => r.id === row.id)!, trial), 'comparison-proof-mismatch');
  }
  await inventory(rootPath, pages, ['items']);
  await assertJson(join(rootPath, 'RUNNING.json'), RUNNING);
  need((await readFile(join(rootPath, 'index.html'), LIMIT.json)).toString() === indexHtml(scope), 'private-index-mismatch');
  if (completed) await assertJson(join(rootPath, 'COMPLETE.json'), marker(scopePin));
  verifiedFences.set(scope, async () => { await fenceScope(scope); await fence(rootPath, before); await running([rootPath]); });
  await source.fence(); await preparedFence(scope); return scope;
}
export async function prepare(manifestPath: string, inputPin: string, out: string, profiles: ProfileMode = 'first-passing') {
  const policy = policyFor(profiles);
  const source = await inputs(manifestPath, inputPin);
  const admission = Object.freeze({ source, inputPin });
  const root = await fresh(out, [source.path, ...source.roots], Math.min(LIMIT.private, source.sourceBytes * 5));
  const items = await child(root, 'items'); await writeExclusive(root, 'RUNNING.json', json(RUNNING));
  const results: Result[] = []; let generated = 0;
  for (const row of source.manifest.rows) {
    await running([root.path, ...source.roots, dirname(source.path)]); const item = await child(items, row.id);
    const result = await executeRow(row, item.path, 'prepare', [root.path, ...source.roots, dirname(source.path)], policy); results.push(result);
    generated += (result.width === null ? 0 : result.sourceBytes) + result.trials.filter(t => t.file !== 'source.png').reduce((n, t) => n + t.bytes, 0);
    need(generated <= LIMIT.private, 'private-image-byte-ceiling');
  }
  const scope: Scope = { version: 1, kind: 'web-delivery-prepared', manifestPath: source.path, inputPin,
    manifest: source.manifest, identities: source.identities, sourceTrees: source.sourceTrees, policy, results };
  const bytes = json(scope), scopePin = sha256(bytes); need(Buffer.byteLength(bytes) <= LIMIT.json, 'scope-json-cap');
  await writeExclusive(root, 'scope.json', bytes); await writeExclusive(root, 'index.html', indexHtml(scope));
  for (const row of source.manifest.rows) for (const trial of results.find(r => r.id === row.id)!.trials) {
    await writeExclusive(root, pageName(row, trial), comparison(row, results.find(r => r.id === row.id)!, trial));
  }
  // Preparation already decodes every trial; the completion pass checks sealed content without adding encode/decode trials.
  await checkPreparedContents(root.path, scopePin, admission); await source.fence(); const before = await tree(root.path, LIMIT.private + 32 * LIMIT.json);
  await complete(root, marker(scopePin), async () => { await source.fence(); await fenceCompleted(root.path, before); await running([root.path]); });
  return { scopePin, profiles, jpegEncodes: results.reduce((n, r) => n + r.trials.filter(t => t.quality !== null).length, 0),
    notAttempted: results.reduce((n, r) => n + (r.notAttempted?.length ?? 0), 0),
    ready: results.filter(r => r.status === 'ready').length, held: results.filter(r => r.status === 'held').length,
    sourceBytes: source.sourceBytes, selectedBytes: results.reduce((n, r) => n + (r.trials.find(t => t.file === r.selected)?.bytes ?? 0), 0),
    proof: pathToFileURL(join(root.path, 'index.html')).href, results: results.map(({ id, status, reason, selected }) => ({ id, status, reason, selected })) };
}
export { outputIdentity };
