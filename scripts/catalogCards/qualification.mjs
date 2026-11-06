/** Real CLI qualification on locally generated cards and photos; evidence never enters Git. */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile, copyFile, readdir, rm, rename, symlink, link, open, cp } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';

const [parent, font] = process.argv.slice(2);
assert.ok(parent && font, 'Usage: node scripts/catalogCards/qualification.mjs EXISTING_EVIDENCE_DIRECTORY LOCAL_STATIC_TTF');
const root = await mkdtemp(join(resolve(parent), 'catalog-'));
console.log(root);
const commands = [], hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => JSON.stringify(value, null, 2) + '\n';
async function command(name, tool, args, status = 0, pattern) {
  const start = performance.now();
  const result = spawnSync('npm', ['run', '--silent', tool, '--', ...args], { encoding: 'utf8', timeout: 120_000, maxBuffer: 4 * 1024 ** 2 });
  commands.push({ name, tool, args, expected: status, status: result.status, seconds: (performance.now() - start) / 1000,
    stdout: result.stdout, stderr: result.stderr, error: result.error?.message });
  await writeFile(join(root, 'commands.json'), json(commands));
  assert.equal(result.status, status, `${name}: ${result.stdout}\n${result.stderr}`);
  if (pattern) assert.match(result.stdout + result.stderr, pattern, name);
  console.log(`${name}: ${status}`);
  return result.stdout;
}
const cli = (name, args, code = 0, pattern) => command(name, 'catalog:cards', args, code, pattern);
const image = (w, h, color) => {
  const png = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) png.data.set(color(x, y), (y * w + x) * 4);
  return png;
};
const png = value => PNG.sync.write(value, { colorType: 6, inputColorType: 6 });
const source = join(root, 'source'), photos = join(root, 'photos');
await mkdir(source); await mkdir(photos);
await copyFile(font, join(source, 'font.ttf'));
const background = image(240, 160, (x, y) => y >= 152 ? [24, 55, 70, 255] : [255, 255, 255, 255]);
await writeFile(join(source, 'background.png'), png(background));
const template = { version: 1, name: 'Local Catalog Fixture', width: 240, height: 160, background: 'background.png', font: 'font.ttf',
  slots: [{ field: 'sku', x: 8, y: 8, width: 100, height: 36, padding: 4, fontSize: 12, color: '#102030' },
    { field: 'price', x: 120, y: 8, width: 110, height: 36, padding: 4, fontSize: 14, color: '#102030' }],
  prohibited: [{ x: 0, y: 152, width: 240, height: 8 }] };
await writeFile(join(source, 'template.json'), json(template));
const cleanCsv = 'id,sku,price\nrowA,AAA,$2\nrowB,AAA,$3\nrowC,BBB,$4\n';
await writeFile(join(source, 'clean.csv'), cleanCsv);
const good = png(image(144, 120, (x, y) => [30 + x, 40 + y, 75, x < 8 ? 0 : 255]));
await writeFile(join(photos, 'AAA.png'), good);
await writeFile(join(photos, 'unrelated-notes.txt'), 'private sentinel');
await writeFile(join(photos, 'AAA.txt'), 'same stem sentinel');
await writeFile(join(photos, 'UNUSED.png'), good);
await writeFile(join(photos, 'BBB.jpg'), jpeg.encode(image(144, 120, (x, y) => [70, 80 + x, 20 + y, 255]), 95).data);
const design = join(root, 'design');
const prepared = JSON.parse(await command('merge-prepare', 'data:merge', ['prepare', '--template', join(source, 'template.json'), '--sample', join(source, 'clean.csv'), '--out', design]));
async function batch(name, csv, expected = 0) {
  const file = join(source, name + '.csv'); await writeFile(file, csv);
  const output = join(root, name);
  await command(name, 'data:merge', ['run', '--design', design, '--approve', prepared.approval, '--csv', file, '--out', output], expected);
  return output;
}
const clean = await batch('batch-clean', cleanCsv);
const prepare = (out, upstream = clean, extra = []) => ['prepare', '--batch', upstream, '--photos', photos,
  '--box', '16,64,96,80', '--out', join(root, out), '--approved-srgb-white', '--sku-field', 'sku', ...extra];
const cleanPlan = join(root, 'plan-clean');
const approval = JSON.parse(await cli('prepare-clean', prepare('plan-clean'))).approval;
const runArgs = (name, plan = cleanPlan, digest = approval) => ['run', '--plan', plan, '--approve', digest, '--out', join(root, name)];
const verifyArgs = name => ['verify', '--out', join(root, name)];
await cli('run-clean', runArgs('run-clean')); await cli('verify-clean', verifyArgs('run-clean'));
const plan = JSON.parse(await readFile(join(cleanPlan, 'plan.json'), 'utf8'));
assert.deepEqual((await readdir(join(cleanPlan, 'photos'))).sort(), ['AAA.png', 'BBB.jpg']);
assert.deepEqual((await readdir(join(root, 'run-clean/evidence/photos'))).sort(), ['AAA.png', 'BBB.jpg']);
assert.equal(plan.rows[0].photos[0].name, 'AAA.png'); assert.equal(plan.rows[1].photos[0].name, 'AAA.png');
assert.equal(plan.rows[2].photos[0].name, 'BBB.jpg');
assert.equal(plan.rows[0].fit.transform.scale, 2 / 3);
assert.deepEqual((await readdir(join(root, 'run-clean/deliverables'))).sort(), plan.rows.map(r => r.output).sort());
for (const row of plan.rows) {
  const masterBytes = await readFile(join(clean, row.master)), cardBytes = await readFile(join(root, 'run-clean/deliverables', row.output));
  assert.notEqual(hash(masterBytes), hash(cardBytes));
  const master = PNG.sync.read(masterBytes), card = PNG.sync.read(cardBytes);
  assert.equal(card.width, 240); assert.equal(card.height, 160);
  let changed = 0;
  for (let y = 0; y < card.height; y++) for (let x = 0; x < card.width; x++) {
    const i = (y * card.width + x) * 4;
    if (x < 16 || x >= 112 || y < 64 || y >= 144) assert.deepEqual(card.data.subarray(i, i + 4), master.data.subarray(i, i + 4));
    else if (!card.data.subarray(i, i + 4).equals(master.data.subarray(i, i + 4))) changed++;
  }
  assert.ok(changed > 1000);
}
const thumbPath = join(cleanPlan, 'previews', `thumb-${plan.rows[0].output}`);
const thumbBytes = await readFile(thumbPath);
await writeFile(thumbPath, Buffer.from('altered'));
await cli('thumbnail-tamper-refused', runArgs('thumbnail-tamper'), 1, /reconstructed-bytes/);
await writeFile(thumbPath, thumbBytes);
await rename(thumbPath, thumbPath + '.away');
await cli('missing-thumbnail-refused', runArgs('missing-thumbnail'), 1);
await rename(thumbPath + '.away', thumbPath);
await writeFile(join(cleanPlan, 'previews', 'orphan.png'), thumbBytes);
await cli('orphan-thumbnail-refused', runArgs('orphan-thumbnail'), 1, /unexpected-or-missing/);
await rm(join(cleanPlan, 'previews', 'orphan.png'));
await copyFile(join(photos, 'BBB.jpg'), join(photos, 'AAA.jpg'));
await cli('new-supported-conflict-refused', runArgs('new-conflict'), 1, /identity/);
await rm(join(photos, 'AAA.jpg'));
await cli('collision-preserves-run', runArgs('run-clean'), 1, /output-exists/);
await cli('verify-after-collision', verifyArgs('run-clean'));
await cli('approval-refused', runArgs('bad-approval', cleanPlan, '0'.repeat(64)), 1, /approval/);
await writeFile(join(photos, 'AAA.png'), png(image(144, 120, () => [30, 90, 180, 255])));
await cli('stale-original', runArgs('stale-original'), 1, /source-substitution/);
await writeFile(join(photos, 'AAA.png'), good);
await cli('restored-original-positive', runArgs('restored-original'));
await rename(join(photos, 'AAA.png'), join(root, 'AAA.original'));
await copyFile(join(root, 'AAA.original'), join(photos, 'AAA.png'));
await cli('identical-bytes-new-inode-refused', runArgs('new-inode'), 1, /filesystem-identity/);
await rm(join(photos, 'AAA.png')); await rename(join(root, 'AAA.original'), join(photos, 'AAA.png'));
await cli('restored-original-inode-positive', runArgs('restored-inode'));
await rename(photos, photos + '-original'); await cp(photos + '-original', photos, { recursive: true });
await cli('identical-bytes-new-root-refused', runArgs('new-root'), 1, /filesystem-identity/);
await rm(photos, { recursive: true }); await rename(photos + '-original', photos);
await cli('restored-original-root-positive', runArgs('restored-root'));

await rename(photos, photos + '-away'); await rename(clean, clean + '-away');
await cli('verify-without-originals', verifyArgs('run-clean'));
await rename(photos + '-away', photos); await rename(clean + '-away', clean);

const card0 = join(root, 'run-clean/deliverables', plan.rows[0].output), card1 = join(root, 'run-clean/deliverables', plan.rows[1].output);
const b0 = await readFile(card0), b1 = await readFile(card1);
await writeFile(card0, b1); await writeFile(card1, b0);
const reportPath = join(root, 'run-clean/report.json'), reportBytes = await readFile(reportPath);
const alteredReport = JSON.parse(reportBytes); alteredReport.rows[0].outputSha256 = hash(b1); alteredReport.rows[1].outputSha256 = hash(b0);
await writeFile(reportPath, json(alteredReport));
await cli('cross-row-swap-rehashed-report-refused', verifyArgs('run-clean'), 1, /reconstructed-bytes/);
await writeFile(card0, b0); await writeFile(card1, b1); await writeFile(reportPath, reportBytes);
await cli('restored-swap-positive', verifyArgs('run-clean'));
const wrongPixel = PNG.sync.read(b0); wrongPixel.data[0] ^= 1;
await writeFile(card0, png(wrongPixel));
await cli('outside-pixel-tamper', verifyArgs('run-clean'), 1, /reconstructed-bytes/);
await writeFile(card0, b0);
await writeFile(join(root, 'run-clean/deliverables/extra.png'), b0);
await cli('extra-deliverable', verifyArgs('run-clean'), 1, /output-files/); await rm(join(root, 'run-clean/deliverables/extra.png'));
const completePath = join(root, 'run-clean/COMPLETE.json'), complete = await readFile(completePath);
await rm(completePath); await cli('interrupted-run-refused', verifyArgs('run-clean'), 1, /output-files/); await writeFile(completePath, complete);
const proofPath = join(cleanPlan, 'proof.html'), proofBytes = await readFile(proofPath);
await writeFile(proofPath, '<p>forged</p>'); await cli('tampered-reviewed-proof', runArgs('tampered-proof'), 1, /reconstructed-bytes/); await writeFile(proofPath, proofBytes);
const planPath = join(cleanPlan, 'plan.json'), planBytes = await readFile(planPath);
const editedPlan = JSON.parse(planBytes); editedPlan.rows[0].sku = 'BBB';
await writeFile(planPath, json(editedPlan)); await cli('tampered-row-binding', runArgs('tampered-binding'), 1, /reconstructed-evidence/); await writeFile(planPath, planBytes);
await cli('restored-plan-positive', runArgs('restored-plan'));
const readyPath = join(cleanPlan, 'READY.json'), readyBytes = await readFile(readyPath);
await writeFile(proofPath, '<p>forged proof with recomputed hashes</p>');
const forgedBinding = { planSha256: hash(planBytes), proofSha256: hash(await readFile(proofPath)) };
const forgedDigest = hash(json(forgedBinding));
await writeFile(readyPath, json({ digest: forgedDigest, ...forgedBinding }));
await cli('rehashed-false-proof-refused', runArgs('rehashed-proof', cleanPlan, forgedDigest), 1, /reconstructed-bytes/);
await writeFile(proofPath, proofBytes); await writeFile(readyPath, readyBytes);
const malicious = JSON.parse(planBytes); malicious.rows[0].output = '../escape.png';
await writeFile(planPath, json(malicious));
await cli('serialized-output-path-ignored', runArgs('serialized-escape'), 1, /reconstructed-evidence/);
await assert.rejects(readFile(join(root, 'escape.png')));
await writeFile(planPath, planBytes);
await cli('restored-proof-positive', runArgs('restored-proof'));

await link(card0, join(root, 'hardlinked-card'));
await cli('hardlink-output-refused', verifyArgs('run-clean'), 1, /link-or-special/); await rm(join(root, 'hardlinked-card'));
await symlink(photos, join(root, 'photo-link'));
const linkArgs = prepare('symlink-refused'); linkArgs[linkArgs.indexOf('--photos') + 1] = join(root, 'photo-link');
await cli('symlink-source-refused', linkArgs, 1, /symlink/);
await link(join(photos, 'AAA.png'), join(photos, 'LINK.png'));
await cli('hardlink-source-refused', prepare('hardlink-refused'), 1, /link-or-special/); await rm(join(photos, 'LINK.png'));
await cli('traversal-refused', ['prepare', '--batch', clean + '/../batch-clean', '--photos', photos, '--box', '16,64,96,80', '--out', join(root, 'traversal'), '--approved-srgb-white'], 1, /unsafe-local-path/);
await cli('unknown-sku-field', prepare('unknown-field').map(v => v === 'sku' ? 'unknown' : v), 1, /visible-named-slot/);
await cli('box-text-overlap', prepare('text-overlap').map(v => v === '16,64,96,80' ? '16,16,96,80' : v), 1, /overlaps/);
await cli('box-protected-overlap', prepare('protected-overlap').map(v => v === '16,64,96,80' ? '16,80,96,80' : v), 1, /overlaps/);
await cli('box-outside-canvas', prepare('outside').map(v => v === '16,64,96,80' ? '200,64,96,80' : v), 1, /outside/);
const huge = await open(join(photos, 'huge.png'), 'wx'); await huge.truncate(32 * 1024 ** 2 + 1); await huge.close();
await cli('file-byte-cap', prepare('byte-cap'), 1, /byte-cap/); await rm(join(photos, 'huge.png'));
await cp(clean, join(root, 'too-many'), { recursive: true });
await writeFile(join(root, 'too-many/rows.csv'), 'id,sku,price\n' + Array.from({ length: 201 }, (_, i) => `i${i},AAA,$2`).join('\n'));
await cli('row-cap', prepare('row-cap', join(root, 'too-many')), 1, /row-cap/);
await cp(clean, join(root, 'unfinished-upstream'), { recursive: true }); await rm(join(root, 'unfinished-upstream/receipt-0003.json'));
await cli('unfinished-upstream', prepare('unfinished-plan', join(root, 'unfinished-upstream'), ['--allow-held']), 1, /unfinished-or-orphan/);
await cp(clean, join(root, 'tampered-upstream'), { recursive: true });
await writeFile(join(root, 'tampered-upstream', plan.rows[0].master), b0);
await cli('tampered-upstream', prepare('tampered-upstream-plan', join(root, 'tampered-upstream')), 1, /output or proof mismatch/);
const nonwhiteSource = join(root, 'nonwhite-source'); await cp(source, nonwhiteSource, { recursive: true });
const nonwhiteBackground = PNG.sync.read(await readFile(join(source, 'background.png')));
nonwhiteBackground.data[(143 * 240 + 111) * 4] = 254;
await writeFile(join(nonwhiteSource, 'background.png'), png(nonwhiteBackground));
const nonwhiteDesign = join(root, 'nonwhite-design');
const nonwhiteApproval = JSON.parse(await command('nonwhite-merge-prepare', 'data:merge', ['prepare', '--template', join(nonwhiteSource, 'template.json'), '--sample', join(source, 'clean.csv'), '--out', nonwhiteDesign])).approval;
const nonwhiteBatch = join(root, 'nonwhite-batch');
await command('nonwhite-merge-run', 'data:merge', ['run', '--design', nonwhiteDesign, '--approve', nonwhiteApproval, '--csv', join(source, 'clean.csv'), '--out', nonwhiteBatch]);
await cli('entire-original-well-refused', prepare('nonwhite-plan', nonwhiteBatch), 1, /entire-original-well/);
await copyFile(join(photos, 'AAA.png'), join(photos, 'rowA.png'));
await copyFile(join(photos, 'AAA.png'), join(photos, 'rowB.png'));
await copyFile(join(photos, 'BBB.jpg'), join(photos, 'rowC.jpg'));
const defaultArgs = prepare('default-id'); defaultArgs.splice(defaultArgs.indexOf('--sku-field'), 2);
await cli('default-exact-row-id', defaultArgs);
const defaultPlan = JSON.parse(await readFile(join(root, 'default-id/plan.json'), 'utf8'));
assert.deepEqual(defaultPlan.rows.map(r => r.sku), ['rowA', 'rowB', 'rowC']);
await rm(join(photos, 'rowA.png')); await rm(join(photos, 'rowB.png')); await rm(join(photos, 'rowC.jpg'));

await writeFile(join(photos, 'CCC.png'), good); await copyFile(join(photos, 'BBB.jpg'), join(photos, 'CCC.jpg'));
await writeFile(join(photos, 'DDD.png'), Buffer.from('corrupt'));
await writeFile(join(photos, 'EEE.png'), png(image(8, 8, () => [20, 30, 40, 255])));
await writeFile(join(photos, 'FFF.png'), png(image(144, 120, () => [255, 255, 255, 255])));
await writeFile(join(photos, 'GGG.png'), png(image(144, 120, () => [10, 20, 30, 0])));
await writeFile(join(photos, 'HHH.webp'), Buffer.from('unsupported'));
await writeFile(join(photos, 'ZZZ.png'), good);
const partialCsv = cleanCsv + 'missing,UNKNOWN,$5\nambiguous,CCC,$6\ncorrupt,DDD,$7\nsmall,EEE,$8\nwhite,FFF,$9\ntransparent,GGG,$10\nunsupported,HHH,$11\ninvalid,bad/name,$12\nblank,,$13\nheld,ZZZ,\ncase,aaa,$14\n';
const partial = await batch('batch-partial', partialCsv, 2);
await cli('partial-without-allowance', prepare('partial-refused', partial), 1, /allow-held/);
const partialPlan = join(root, 'partial-plan');
const partialDigest = JSON.parse(await cli('partial-with-allowance', prepare('partial-plan', partial, ['--allow-held']), 2)).approval;
await cli('partial-run', runArgs('partial-run', partialPlan, partialDigest), 2);
await cli('partial-verify', verifyArgs('partial-run'), 2);
const partialRecord = JSON.parse(await readFile(join(partialPlan, 'plan.json'), 'utf8'));
const planProof = await readFile(join(partialPlan, 'proof.html'), 'utf8');
assert.equal((planProof.match(/<img /g) || []).length, partialRecord.rows.filter(r => r.output).length);
assert.ok(planProof.includes('href="#exceptions"') && planProof.includes('href="#cards"'));
assert.ok(!/<details\s+open/u.test(planProof));
assert.equal(partialRecord.rows.length, 14); assert.equal(partialRecord.rows.filter(r => r.status === 'ready').length, 3);
assert.equal((await readdir(join(root, 'partial-run/deliverables'))).length, 3);
const holds = partialRecord.rows.filter(r => r.status === 'held');
assert.ok(holds.every(r => r.output === null && r.preview === null));
for (const code of ['ambiguous-photo-stem', 'missing-photo', 'invalid-photo:', 'upscale-required', 'no-discernible-content:', 'invalid-sku', 'missing-sku', 'upstream-held:']) assert.ok(holds.some(r => r.reasons.some(s => s.startsWith(code))), code);
const finalProof = await readFile(join(root, 'partial-run/proof.html'), 'utf8');
for (const row of partialRecord.rows.filter(r => r.output)) assert.ok(finalProof.includes(`href="deliverables/${row.output}"`));
for (const row of partialRecord.rows) assert.ok(finalProof.includes(`id="row-${row.row}"`));
const partialBytes = await readFile(join(partialPlan, 'plan.json'));
partialRecord.config.allowHeld = false; await writeFile(join(partialPlan, 'plan.json'), json(partialRecord));
await cli('partial-allowance-tamper', runArgs('partial-tamper', partialPlan, partialDigest), 1, /allow-held/);
await writeFile(join(partialPlan, 'plan.json'), partialBytes);
await cli('partial-restored-positive', verifyArgs('partial-run'), 2);

// Poll a real file condition in a child CLI; no production hook or mocked publisher is used.
async function publicationMutation(label, stage, mutate) {
  const out = join(root, label), args = runArgs(label, partialPlan, partialDigest);
  const started = performance.now();
  const child = spawn('npm', ['run', '--silent', 'catalog:cards', '--', ...args], { stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '', changed = false, polling = false, pollingError;
  child.stdout.on('data', data => { stdout += data; }); child.stderr.on('data', data => { stderr += data; });
  const timer = setInterval(async () => {
    if (polling || changed) return;
    polling = true;
    try {
      const second = await readFile(join(out, stage, plan.rows[1].output)).catch(() => null);
      if (second?.length) { await mutate(out); changed = true; }
    } catch (error) { pollingError = error; }
    finally { polling = false; }
  }, 1);
  const timeout = setTimeout(() => child.kill('SIGTERM'), 120_000);
  const status = await new Promise((done, reject) => { child.on('error', reject); child.on('close', done); });
  clearInterval(timer); clearTimeout(timeout);
  commands.push({ name: label, args, status, changed, stdout, stderr, seconds: (performance.now() - started) / 1000 });
  await writeFile(join(root, 'commands.json'), json(commands));
  assert.ifError(pollingError); assert.ok(changed, `${label}: mutation must execute`);
  assert.equal(status, 1, `${label}: ${stdout} ${stderr}`);
  await assert.rejects(readFile(join(out, 'COMPLETE.json')), { code: 'ENOENT' });
  await cli(label + '-verify-refused', verifyArgs(label), 1);
  console.log(label + ': mutation executed; refusal without completion');
}
await publicationMutation('staged-card-substitution', 'cards.pending', out => writeFile(join(out, 'cards.pending', plan.rows[0].output), b1));
await publicationMutation('delivered-card-substitution', 'deliverables', out => writeFile(join(out, 'deliverables', plan.rows[0].output), b1));
await publicationMutation('publication-collision', 'cards.pending', async out => {
  await mkdir(join(out, 'deliverables')); await writeFile(join(out, 'deliverables/sentinel.txt'), 'Keep this original.');
});
assert.equal(await readFile(join(root, 'publication-collision/deliverables/sentinel.txt'), 'utf8'), 'Keep this original.');
await cli('publication-restored-positive', runArgs('publication-restored', partialPlan, partialDigest), 2);
await cli('publication-restored-verify', verifyArgs('publication-restored'), 2);

await command('downstream-folder', 'graphics:prepare', ['folder', join(root, 'partial-run/deliverables'), '--size', 'small=120x80', '--out', join(root, 'pack-plan'), '--approved-srgb-white']);
await command('downstream-pack', 'graphics:pack', ['--manifest', join(root, 'pack-plan/manifest.json'), '--out', join(root, 'pack')]);
await command('downstream-verify', 'graphics:pack', ['--verify', join(root, 'pack')]);
await writeFile(join(root, 'RESULT.json'), json({ passed: commands.length, root, originalGoodPhotoSha256: hash(good), completed: 3, partialHeld: 11 }));
console.log(`PASS ${commands.length} real CLI checks; evidence ${root}`);
