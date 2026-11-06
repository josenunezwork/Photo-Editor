/** Real producer qualification; all generated evidence and locally supplied fonts stay outside Git. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, writeFile, copyFile, rm, symlink } from 'node:fs/promises';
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
const pack = (input, out) => ['npm', 'run', 'graphics:pack', '--', '--manifest', input, '--out', join(root, out)];
const verifyPack = input => ['npm', 'run', 'graphics:pack', '--', '--verify', input];
const merge = (...args) => ['npm', 'run', '--silent', 'data:merge', '--', ...args];
const folder = join(root, 'Café 東京');
await mkdir(folder);
const pixels = new PNG({ width: 64, height: 48 });
for (let i = 0; i < pixels.data.length; i += 4) { pixels.data[i] = 40; pixels.data[i + 1] = 130; pixels.data[i + 2] = 80; pixels.data[i + 3] = 255; }
const original = PNG.sync.write(pixels, { colorType: 6 });
await writeFile(join(folder, 'approved.png'), original); await writeFile(join(folder, 'notes.txt'), 'Synthetic qualification input, not a private image.\n');
await command('folder-cli', intake('folder', folder, 'folder-intake'));
const manifest = join(root, 'folder-intake/manifest.json');
await command('raw-pack', pack(manifest, 'folder-pack'));
await command('raw-pack-verify', verifyPack(join(root, 'folder-pack')));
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

const mixed = join(root, 'mixed-originals'); await mkdir(mixed);
const mixedOriginals = new Map();
for (const size of [64, 300]) {
  const control = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    control.data[i] = Math.round(x / size * 200); control.data[i + 1] = Math.round(y / size * 200);
    control.data[i + 2] = 80; control.data[i + 3] = 255;
  }
  const bytes = PNG.sync.write(control, { colorType: 6 }), name = `control-${size}.png`;
  mixedOriginals.set(name, bytes); await writeFile(join(mixed, name), bytes);
}
const mixedIntake = out => ['npm', 'run', 'graphics:prepare', '--', 'folder', mixed,
  '--size', 'small=32x32', '--size', 'large=128x128', '--out', join(root, out), '--approved-srgb-white'];
await command('mixed-strict-refused', mixedIntake('mixed-strict'), 1, /upscale-required/);
await command('mixed-partial-prepared', [...mixedIntake('mixed-intake'), '--allow-held'], 2, /4 total; 3 eligible; 1 predicted withheld/);
const mixedManifestPath = join(root, 'mixed-intake/manifest.json');
const mixedManifest = JSON.parse(await readFile(mixedManifestPath, 'utf8'));
assert.equal(mixedManifest.assets.length, 2); assert.equal(mixedManifest.targets.length, 2);
const mixedReview = await readFile(join(root, 'mixed-intake/review.txt'), 'utf8');
assert.match(mixedReview, /4 total; 3 eligible; 1 predicted withheld/);
const heldOutput = /control-64\.png → large → (.+\.png): predicted withheld \(upscale-required\)/.exec(mixedReview)?.[1];
assert.ok(heldOutput);
await command('mixed-pack', pack(mixedManifestPath, 'mixed-pack'), 2);
await command('mixed-pack-verify', verifyPack(join(root, 'mixed-pack')), 2);
const mixedReport = JSON.parse(await readFile(join(root, 'mixed-pack/report.json'), 'utf8'));
assert.equal(mixedReport.rows.length, 4);
assert.equal(mixedReport.planned, 4); assert.equal(mixedReport.completed, 3); assert.equal(mixedReport.withheld, 1);
assert.equal(mixedReport.rows.filter(row => row.status === 'passed').length, 3);
const mixedHeld = mixedReport.rows.filter(row => row.status === 'withheld');
assert.equal(mixedHeld.length, 1); assert.equal(mixedHeld[0].reason, 'upscale-required');
assert.equal(mixedManifest.assets[mixedHeld[0].assetIndex].id, 'control-64.png');
assert.equal(mixedManifest.targets[mixedHeld[0].targetIndex].id, 'large');
assert.equal(mixedHeld[0].output, null);
await assert.rejects(readFile(join(root, 'mixed-pack', heldOutput)), { code: 'ENOENT' });
const mixedPngs = (await readdir(join(root, 'mixed-pack'))).filter(name => /^a\d+-.*\.png$/.test(name));
assert.equal(mixedPngs.length, 3);
const mixedVerification = JSON.parse(await readFile(join(root, 'mixed-pack/verification.json'), 'utf8'));
assert.equal(mixedVerification.checkedOutputs, 3);
for (const [name, bytes] of mixedOriginals) assert.equal(hash(await readFile(join(mixed, name))), hash(bytes));
for (const asset of mixedManifest.assets) assert.equal(asset.sha256, hash(mixedOriginals.get(asset.id)));
await symlink(join(mixed, 'control-64.png'), join(mixed, 'linked.png'));
await command('mixed-opt-in-symlink-refused', [...mixedIntake('mixed-link'), '--allow-held'], 1, /link-or-special/);
await rm(join(mixed, 'linked.png'));
await command('mixed-opt-in-output-collision-refused', [...mixedIntake('mixed-intake'), '--allow-held'], 1, /output-exists/);
await writeFile(join(mixed, 'control-64.png'), mixedOriginals.get('control-300.png'));
await command('mixed-replaced-source-withheld', pack(mixedManifestPath, 'mixed-replaced'), 2);
const replacedReport = JSON.parse(await readFile(join(root, 'mixed-replaced/report.json'), 'utf8'));
assert.equal(replacedReport.rows.filter(row => row.status === 'withheld').length, 2);
assert.ok(replacedReport.rows.filter(row => row.status === 'withheld').every(row => row.reason === 'source-sha256-mismatch'));
await writeFile(join(mixed, 'control-64.png'), mixedOriginals.get('control-64.png'));
for (const [name, bytes] of mixedOriginals) assert.equal(hash(await readFile(join(mixed, name))), hash(bytes));

const metadataFolder = join(root, 'metadata-originals'); await mkdir(metadataFolder);
const metadataPng = PNG.sync.read(mixedOriginals.get('control-64.png'));
metadataPng.gamma = 0.45455;
const metadataBytes = PNG.sync.write(metadataPng, { colorType: 6 });
await writeFile(join(metadataFolder, 'metadata.png'), metadataBytes);
await writeFile(join(metadataFolder, 'ready.png'), mixedOriginals.get('control-300.png'));
await command('metadata-strict-refused', intake('folder', metadataFolder, 'metadata-strict'), 1, /png-colour-orientation-animation-unsupported: gAMA/);
await command('metadata-partial-prepared', intake('folder', metadataFolder, 'metadata-intake', ['--allow-held']), 2, /4 total; 2 eligible; 2 predicted withheld/);
const metadataManifestPath = join(root, 'metadata-intake/manifest.json');
const metadataManifest = JSON.parse(await readFile(metadataManifestPath, 'utf8'));
assert.equal(metadataManifest.assets.find(asset => asset.id === 'metadata.png').sha256, hash(metadataBytes));
await command('metadata-pack', pack(metadataManifestPath, 'metadata-pack'), 2);
await command('metadata-pack-verify', verifyPack(join(root, 'metadata-pack')), 2);
const metadataReport = JSON.parse(await readFile(join(root, 'metadata-pack/report.json'), 'utf8'));
assert.equal(metadataReport.planned, 4); assert.equal(metadataReport.completed, 2); assert.equal(metadataReport.withheld, 2);
assert.ok(metadataReport.rows.filter(row => row.status === 'withheld').every(row => row.reason === 'png-colour-orientation-animation-unsupported: gAMA' && row.output === null));
assert.equal(hash(await readFile(join(metadataFolder, 'metadata.png'))), hash(metadataBytes));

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
const proofPath = join(root, 'campaign/proof.png'), savedProof = await readFile(proofPath);
const orphanPath = join(root, 'campaign/foreign-proof.png');
await assert.rejects(readFile(orphanPath), { code: 'ENOENT' });
await copyFile(join(root, 'campaign/background.png'), orphanPath);
try {
  await command('orphan-proof-refused', intake('batch', join(root, 'campaign'), 'orphan', ['--allow-held']), 1, /1 orphan files.*foreign-proof\.png/);
} finally { await rm(orphanPath); }
assert.deepEqual(await readFile(proofPath), savedProof);
await copyFile(join(root, 'campaign/background.png'), proofPath);
try {
  assert.notEqual(hash(await readFile(proofPath)), hash(savedProof));
  await command('tampered-frozen-proof-refused', intake('batch', join(root, 'campaign'), 'tamper-frozen-proof', ['--allow-held']), 1, /Frozen design or reviewed proof changed/);
} finally { await writeFile(proofPath, savedProof); }
assert.deepEqual(await readFile(proofPath), savedProof);
await command('restored-proof-upstream-audit', merge('audit', '--out', join(root, 'campaign')));
for (const [name, mutate, pattern] of [
  ['run.json', record => { record.sourceSha256 = '0'.repeat(64); }, /Stale or edited run proof/],
  ['receipt-0001.json', record => { record.filename = '../../outside.png'; }, /content binding changed/],
]) {
  const path = join(root, 'campaign', name), before = await readFile(path);
  const record = JSON.parse(before.toString()); mutate(record); await writeFile(path, JSON.stringify(record));
  await command('tamper-' + name, intake('batch', join(root, 'campaign'), 'tamper-' + name, ['--allow-held']), 1, pattern);
  await writeFile(path, before); assert.equal(hash(await readFile(path)), hash(before));
}
const lastReceipt = join(root, 'held-campaign/receipt-0002.json'), savedReceipt = await readFile(lastReceipt);
await rm(lastReceipt);
await command('unfinished-even-with-opt-in', intake('batch', join(root, 'held-campaign'), 'unfinished', ['--allow-held']), 1, /1 unfinished/);
await writeFile(lastReceipt, savedReceipt);
const assetPath = checkedManifest.assets[0].path, savedAsset = await readFile(assetPath);
await writeFile(assetPath, original);
await command('tampered-deliverable-refused', intake('batch', join(root, 'campaign'), 'tamper-pixels', ['--allow-held']), 1, /output or proof mismatch/);
await writeFile(assetPath, savedAsset); assert.equal(hash(await readFile(assetPath)), hash(savedAsset));
await command('restored-campaign-upstream-audit', merge('audit', '--out', join(root, 'campaign')));
await writeFile(join(root, 'RESULT.json'), JSON.stringify({ status: 'passed', finishedAt: new Date().toISOString(), commands: receipts.length,
  root, manifestSha256: hash(await readFile(manifest)), assertions: 'Synthetic inputs only. Operator assertion flag exercised; no human design approval is claimed.' }, null, 2) + '\n');
console.log('Evidence: ' + root);
