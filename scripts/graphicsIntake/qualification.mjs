/** Real producer qualification; all generated evidence and locally supplied fonts stay outside Git. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, copyFile, rm, symlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { PNG } from 'pngjs';

const [evidenceParent, font] = process.argv.slice(2);
assert.ok(evidenceParent && font, 'Usage: node scripts/graphicsIntake/qualification.mjs EXISTING_EVIDENCE_DIRECTORY LOCAL_STATIC_TTF');
const root = await mkdtemp(join(resolve(evidenceParent), 'flows-'));
const receipts = [];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
async function command(name, args, expected = 0, pattern) {
  const startedAt = new Date().toISOString(), started = performance.now();
  const result = spawnSync(args[0], args.slice(1), { cwd: process.cwd(), encoding: 'utf8', timeout: 120_000, maxBuffer: 2 * 1024 ** 2, shell: false });
  const receipt = { name, args, startedAt, seconds: (performance.now() - started) / 1000,
    status: result.status, stdout: result.stdout, stderr: result.stderr, error: result.error?.message };
  receipts.push(receipt); await writeFile(join(root, 'commands.json'), JSON.stringify(receipts, null, 2) + '\n');
  assert.equal(result.status, expected, `${name}: ${result.stdout}\n${result.stderr}`);
  if (pattern) assert.match(result.stdout + result.stderr, pattern);
  console.log(`${name}: exit ${result.status} (${receipt.seconds.toFixed(2)} s)`);
  return result;
}
const intake = (mode, input, out, extra = []) => ['npm', 'run', 'graphics:prepare', '--', mode, input,
  '--size', 'square=32x32', '--size', 'wide=48x24', '--out', join(root, out), '--approved-srgb-white', ...extra];
const pack = (input, out) => [process.execPath, 'node_modules/vite-node/vite-node.mjs', 'scripts/graphics-pack.ts', '--manifest', input, '--out', join(root, out)];
const merge = (...args) => [process.execPath, 'scripts/dataMerge/cli.mjs', ...args];
const folder = join(root, 'Café 東京');
await mkdir(folder);
const pixels = new PNG({ width: 64, height: 48 });
for (let i = 0; i < pixels.data.length; i += 4) { pixels.data[i] = 40; pixels.data[i + 1] = 130; pixels.data[i + 2] = 80; pixels.data[i + 3] = 255; }
const original = PNG.sync.write(pixels, { colorType: 6 });
await writeFile(join(folder, 'approved.png'), original); await writeFile(join(folder, 'notes.txt'), 'Synthetic qualification input, not a private image.\n');
await command('folder-cli', intake('folder', folder, 'folder-intake'));
const manifest = join(root, 'folder-intake/manifest.json');
await command('raw-pack', pack(manifest, 'folder-pack'));
await command('raw-pack-verify', [process.execPath, 'node_modules/vite-node/vite-node.mjs', 'scripts/graphics-pack.ts', '--verify', join(root, 'folder-pack')]);
assert.equal(hash(await readFile(join(folder, 'approved.png'))), hash(original));
await command('output-overwrite-refused', intake('folder', folder, 'folder-intake'), 1, /output-exists/);
await command('traversal-refused', intake('folder', folder + '/../Café 東京', 'traversal'), 1, /unsafe-local-path/);
await symlink(join(folder, 'approved.png'), join(folder, 'linked.png'));
await command('source-symlink-refused', intake('folder', folder, 'symlink'), 1, /link-or-special/);
await rm(join(folder, 'linked.png'));
pixels.data[0]++;
await writeFile(join(folder, 'approved.png'), PNG.sync.write(pixels, { colorType: 6 }));
await command('replaced-source-withheld', pack(manifest, 'replaced-pack'), 2, /"completed":0/);
await writeFile(join(folder, 'approved.png'), original);
assert.equal(hash(await readFile(join(folder, 'approved.png'))), hash(original));

await command('campaign-example', merge('example', '--font', resolve(font), '--out', join(root, 'example')));
const prep = await command('campaign-prepare', merge('prepare', '--template', join(root, 'example/template.json'), '--sample', join(root, 'example/rows.csv'), '--out', join(root, 'design')));
const approval = JSON.parse(prep.stdout).approval;
const run = (csv, out) => merge('run', '--design', join(root, 'design'), '--approve', approval, '--csv', csv, '--out', join(root, out));
await command('campaign-run', run(join(root, 'example/rows.csv'), 'campaign'));
await command('campaign-upstream-audit', merge('audit', '--out', join(root, 'campaign')));
await command('campaign-intake', intake('batch', join(root, 'campaign'), 'campaign-intake'));
const checkedManifest = JSON.parse(await readFile(join(root, 'campaign-intake/manifest.json'), 'utf8'));
assert.equal(checkedManifest.assets.length, 3);
assert.ok(checkedManifest.assets.every(a => /row-\d{4}-.+\.png$/.test(a.path)));
assert.match(await readFile(join(root, 'campaign-intake/review.txt'), 'utf8'), /background.png: not an audited deliverable/);
await command('campaign-raw-pack', pack(join(root, 'campaign-intake/manifest.json'), 'campaign-pack'));
const heldCsv = join(root, 'held.csv');
await writeFile(heldCsv, 'id,store,offer,price\n001,Cafe,Good,$2\n002,Cafe,Good,\n003,Cafe,Fresh,$3\n');
await command('held-campaign-run', run(heldCsv, 'held-campaign'), 2);
await command('held-default-refused', intake('batch', join(root, 'held-campaign'), 'held-default'), 1, /2 completed; 1 held; 0 unfinished/);
await command('held-checked-subset', intake('batch', join(root, 'held-campaign'), 'held-intake', ['--allow-held']), 2);
const heldReview = await readFile(join(root, 'held-intake/review.txt'), 'utf8');
assert.match(heldReview, /2 completed; 1 held; 0 unfinished/); assert.match(heldReview, /blank-required/);
const heldManifest = JSON.parse(await readFile(join(root, 'held-intake/manifest.json'), 'utf8'));
assert.equal(heldManifest.assets.length, 2);
await copyFile(join(root, 'campaign/background.png'), join(root, 'campaign/proof.png'));
await command('orphan-proof-refused', intake('batch', join(root, 'campaign'), 'orphan'), 1, /orphan files/);
await rm(join(root, 'campaign/proof.png'));
for (const [name, mutate, pattern] of [
  ['run.json', record => { record.sourceSha256 = '0'.repeat(64); }, /Stale or edited run proof/],
  ['receipt-0001.json', record => { record.filename = '../../outside.png'; }, /content binding changed/],
]) {
  const path = join(root, 'campaign', name), before = await readFile(path);
  const record = JSON.parse(before.toString()); mutate(record); await writeFile(path, JSON.stringify(record));
  await command('tamper-' + name, intake('batch', join(root, 'campaign'), 'tamper-' + name), 1, pattern);
  await writeFile(path, before); assert.equal(hash(await readFile(path)), hash(before));
}
const lastReceipt = join(root, 'held-campaign/receipt-0002.json'), savedReceipt = await readFile(lastReceipt);
await rm(lastReceipt);
await command('unfinished-even-with-opt-in', intake('batch', join(root, 'held-campaign'), 'unfinished', ['--allow-held']), 1, /1 unfinished/);
await writeFile(lastReceipt, savedReceipt);
const assetPath = checkedManifest.assets[0].path, savedAsset = await readFile(assetPath);
await writeFile(assetPath, original);
await command('tampered-deliverable-refused', intake('batch', join(root, 'campaign'), 'tamper-pixels'), 1, /output or proof mismatch/);
await writeFile(assetPath, savedAsset); assert.equal(hash(await readFile(assetPath)), hash(savedAsset));
await command('restored-campaign-upstream-audit', merge('audit', '--out', join(root, 'campaign')));
await writeFile(join(root, 'RESULT.json'), JSON.stringify({ status: 'passed', finishedAt: new Date().toISOString(), commands: receipts.length,
  root, manifestSha256: hash(await readFile(manifest)), assertions: 'Synthetic inputs only. Operator assertion flag exercised; no human design approval is claimed.' }, null, 2) + '\n');
console.log('Evidence: ' + root);
