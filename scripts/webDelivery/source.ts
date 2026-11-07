import { dirname, join } from 'node:path';
import { createRequire } from 'node:module';
import { readFile as readInstalled } from 'node:fs/promises';
import { verifyAssets } from '../studioAssets/main';
import { sourceFence as studioSourceFence, type Plan } from '../studioAssets/plan';
import { tree, fence as treeFence } from '../campaignEditions/core/io';
import { inspectSource } from '../graphicsPack/decode';
import { localPath } from '../graphicsIntake/paths';
import { LIMIT, need, exactKeys, parseManifest, json, sha256, type Manifest, type Row, type Studio } from './contract';
import { readFile, fileIdentity, snapshot, unchanged, readJson, running } from './io';
const require = createRequire(import.meta.url);
const studioFences = new WeakMap<Studio, () => Promise<void>>();
async function retainedStudioFence(studio: Studio): Promise<void> {
  const check = studioFences.get(studio); need(check, 'missing-upstream-verification'); await check();
}
export async function fenceIntake(manifest: Manifest): Promise<void> {
  need(manifest.studio, 'studio-intake-required'); await retainedStudioFence(manifest.studio);
}
export async function runtime(): Promise<void> {
  need(process.versions.node.split('.')[0] === '24', 'node-24-required');
  const root = dirname(require.resolve('jpeg-js/package.json'));
  const expected = { 'index.js': '404574b5cede8905627bff9b05975c0472d50425feb6906b0a55335e6743c4b4', 'lib/encoder.js': '00bde8df2517eca556669ab6fc27b414e9ba3fc52a0a71e1e37ec7c5f19c3d34', 'lib/decoder.js': 'a3f175fd6f62d142aad94d3bd90f3a30be4e076baf9b6a6fa31c8e84d9d4aa9f' };
  for (const [file, hash] of Object.entries(expected)) need(sha256(await readInstalled(join(root, file))) === hash, 'installed-codec-pin-mismatch');
}
export async function studioInput(rootArg: string, maxBytes: number): Promise<Manifest> {
  const root = localPath(rootArg); await running([root]);
  const before = await tree(root, LIMIT.private), report = await verifyAssets(root), receipt = await readFile(join(root, 'receipt.json'), LIMIT.json);
  // verifyAssets reconstructs the canonical receipt, so upstream nesting need not enter our input grammar.
  const sealed: unknown = JSON.parse(receipt.toString('utf8'));
  exactKeys(sealed, ['schemaVersion', 'report', 'files']);
  need(json(sealed.report) === json(report) && Array.isArray(sealed.files), 'studio-verified-report-changed');
  const planBytes = await readFile(join(root, 'plan.json'), LIMIT.json);
  const planFile = sealed.files.find((f: unknown) => typeof f === 'object' && f !== null && 'file' in f && f.file === 'plan.json');
  exactKeys(planFile, ['file', 'bytes', 'sha256']);
  need(planFile.bytes === planBytes.length && planFile.sha256 === sha256(planBytes), 'studio-verified-plan-changed');
  const plan = await readJson(join(root, 'plan.json'));
  need(typeof plan === 'object' && plan !== null && 'options' in plan, 'studio-plan');
  const options = plan.options;
  need(typeof options === 'object' && options !== null && 'job' in options && typeof options.job === 'object'
    && options.job !== null && 'mode' in options.job && options.job.mode === 'mark', 'intake-requires-verified-mark-batch');
  const rows: Row[] = [];
  for (const row of report.rows) {
    if (row.status !== 'delivered') continue;
    need(row.output && /^deliverables\/[a-z0-9-]+\.png$/u.test(row.output), 'studio-output-path');
    const path = join(root, row.output), bytes = await readFile(path, LIMIT.image), id = row.output.slice(13, -4);
    const sealedFile = sealed.files.find((f: unknown) => typeof f === 'object' && f !== null && 'file' in f && f.file === row.output);
    exactKeys(sealedFile, ['file', 'bytes', 'sha256']);
    need(sealedFile.bytes === bytes.length && sealedFile.sha256 === sha256(bytes), 'studio-selected-output-changed');
    rows.push({ id, name: id, path, sha256: sha256(bytes), colorSpace: 'srgb', maxBytes, role: 'photo',
      rois: row.inspectionBox ? [{ name: 'Supplied studio mark', kind: 'photo', ...row.inspectionBox }] : [] });
  }
  const manifest = parseManifest({ version: 1, kind: 'web-delivery-input', rows,
    studio: { root, receiptSha256: sha256(receipt), reportSha256: sha256(json(report)) } });
  // verifyAssets reconstructs this hash-bound plan; retain its original-file checks through final sealing.
  const check = async () => {
    await running([root]); await studioSourceFence(plan as Plan); await treeFence(root, before);
  };
  studioFences.set(manifest.studio!, check); await check(); return manifest;
}
export async function inputs(pathArg: string, pin: string) {
  const path = localPath(pathArg), identity = await fileIdentity(path), bytes = await readFile(path, LIMIT.json, identity);
  need(sha256(bytes) === pin, 'input-pin-mismatch'); const manifest = parseManifest(await readJson(path));
  if (manifest.studio) {
    const bound = await studioInput(manifest.studio.root, 1);
    need(json(bound.studio) === json(manifest.studio), 'upstream-receipt-or-report-changed');
    for (const row of manifest.rows) need(bound.rows.some(r => r.path === row.path && r.sha256 === row.sha256), 'row-not-in-verified-studio-output');
    studioFences.set(manifest.studio, () => retainedStudioFence(bound.studio!));
  }
  const roots = [...new Set(manifest.rows.map(row => dirname(row.path)))];
  const sourceTrees = await Promise.all(roots.map(async root => ({ root, state: await snapshot(root) })));
  const identities = [{ path, identity }]; let sourceBytes = 0, pixels = 0;
  for (const row of manifest.rows) {
    await running(roots); const identity = await fileIdentity(row.path), bytes = await readFile(row.path, LIMIT.image, identity);
    need(sha256(bytes) === row.sha256, 'approved-source-sha256-changed'); sourceBytes += bytes.length;
    try { const info = inspectSource(bytes); pixels += info.width * info.height; } catch { /* Unsupported containers remain explicit row holds. */ }
    need(sourceBytes <= LIMIT.source && pixels <= LIMIT.totalPixels, 'aggregate-source-byte-or-pixel-ceiling');
    identities.push({ path: row.path, identity });
  }
  const fence = async () => {
    await running([dirname(path), ...roots, ...(manifest.studio ? [manifest.studio.root] : [])]);
    for (const item of identities) need(await fileIdentity(item.path) === item.identity, 'immutable-input-changed');
    for (const item of sourceTrees) await unchanged(item.root, item.state);
    if (manifest.studio) await retainedStudioFence(manifest.studio);
  };
  await fence(); return { path, manifest, identities, sourceTrees, sourceBytes, roots, fence };
}

export async function fenceScope(scope: import('./contract').Scope): Promise<void> {
  await running([dirname(scope.manifestPath), ...scope.sourceTrees.map(t => t.root)]);
  for (const i of scope.identities) need(await fileIdentity(i.path) === i.identity, 'immutable-input-changed');
  for (const t of scope.sourceTrees) await unchanged(t.root, t.state);
  if (scope.manifest.studio) {
    await retainedStudioFence(scope.manifest.studio);
  }
}
