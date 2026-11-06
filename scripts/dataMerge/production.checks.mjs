import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdtemp, readFile, writeFile, cp, symlink, readdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { example } from './example.mjs';
import { prepare, loadDesign, run, audit, renderRow } from './producer.mjs';
import { planRows, sha } from './core.mjs';
import { createRenderer } from './render.mjs';
import { publish, safeDirectory } from './files.mjs';

const base = process.env.DATA_MERGE_TEST_ROOT, font = process.env.DATA_MERGE_TEST_FONT;
assert.ok(base && font, 'Set DATA_MERGE_TEST_ROOT (existing evidence directory) and DATA_MERGE_TEST_FONT (licensed local static TTF)');
const root = await mkdtemp(path.join(base, 'focused-'));
let design, approval, csv;
test('normal example and prepare commands freeze exact local inputs', async () => {
  await example(font,path.join(root,'example'));
  const result = await prepare(path.join(root,'example/template.json'),path.join(root,'example/rows.csv'),path.join(root,'design'));
  approval = result.approval; design = await loadDesign(path.join(root,'design')); csv = path.join(root,'example/rows.csv');
  assert.equal(design.digest, approval);
  assert.equal(sha(await readFile(path.join(root,'example/font.ttf'))),sha(design.fontBytes));
});
test('full ink, missing glyph, unsupported script and overflow are held', async () => {
  const renderer = await createRenderer(design.fontBytes);
  try {
    const rows = planRows(Buffer.from('id,store,offer,price\n1,École,Fresh,$01.00\n2,Café,Good,$99999999999999999999\n3,東京,Good,$2\n4,Café,Good,\n5,Café,Good,$2'), design.template);
    const results = []; for (const row of rows) results.push(await renderRow(design,renderer,row));
    assert.ok(results[0].png); assert.match(results[1].reasons[0].code, /overflow|limit/); assert.match(results[2].reasons[0].code,/unsupported-character/); assert.equal(results[3].reasons[0].code,'blank-required'); assert.match(results[4].reasons[0].code,/unsupported-character/);
    const altered = structuredClone(design.template.slots[2]); altered.height = 25; await assert.rejects(renderer.field('$2',altered), /overflow/);
    await assert.rejects(example(path.join(root, 'missing-font.ttf'), path.join(root, 'no-font')), /ENOENT/);
  } finally { await renderer.close(); }
});
test('production snapshot repeatability and independently audited decoded outputs', async () => {
  const before = sha(await readFile(csv));
  const a = await run({ designDir:path.join(root,'design'),approval,csvFile:csv,out:path.join(root,'run-a') });
  const b = await run({ designDir:path.join(root,'design'),approval,csvFile:csv,out:path.join(root,'run-b') });
  assert.equal(a.completed,3); assert.equal(b.completed,3); assert.equal(sha(await readFile(csv)),before);
  const check = await audit(path.join(root,'run-a')); assert.equal(check.completed,3); assert.deepEqual(check.orphans,[]);
  for (const file of check.verifiedFiles) assert.deepEqual(await readFile(path.join(root,'run-a',file)),await readFile(path.join(root,'run-b',file)));
  await assert.rejects(run({designDir:path.join(root,'design'),approval,csvFile:csv,out:path.join(root,'run-a')}),/EEXIST/);
  await assert.rejects(run({designDir:path.join(root,'design'),approval:'wrong',csvFile:csv,out:path.join(root,'bad-approval')}), /Approval/);
});
test('cancel keeps receipt-backed files and marks every unfinished row', async () => {
  const controller = new AbortController();
  const result = await run({ designDir:path.join(root,'design'),approval,csvFile:csv,out:path.join(root,'cancelled'),signal:controller.signal,onRow:() => controller.abort() });
  assert.equal(result.completed,1); assert.equal(result.unfinished,2);
  const check = await audit(path.join(root,'cancelled')); assert.equal(check.completed,1); assert.equal(check.unfinished,2);
});
test('failed publication retains completed rows and counts remainder unfinished', async () => {
  const dir = path.join(root,'failure');
  const result = await run({ designDir:path.join(root,'design'),approval,csvFile:csv,out:dir,onRow:async row => { if (row.row === 1) await writeFile(path.join(dir,'row-0002-002.png'),'sentinel'); } });
  assert.equal(result.completed,1); assert.equal(result.unfinished,2); assert.match(result.failure,/EEXIST/);
  assert.equal(await readFile(path.join(dir,'row-0002-002.png'),'utf8'),'sentinel');
  const check = await audit(dir); assert.deepEqual(check.orphans,['row-0002-002.png']);
});
test('frozen input and receipt tampering cannot reuse stale proof', async () => {
  await cp(path.join(root,'design'),path.join(root,'tampered'),{recursive:true});
  const changed = JSON.parse(await readFile(path.join(root,'tampered/template.json'),'utf8')); changed.slots[0].color = '#ff0000';
  await writeFile(path.join(root,'tampered/template.json'),JSON.stringify(changed)); await assert.rejects(loadDesign(path.join(root,'tampered')),/changed/);
  const file = path.join(root,'run-b/receipt-0001.json'), r = JSON.parse(await readFile(file,'utf8')); r.fields.price = '$999'; await writeFile(file,JSON.stringify(r));
  await assert.rejects(audit(path.join(root,'run-b')),/binding/);
});
test('atomic exclusive publishing refuses overwrite and symlinked directories', async () => {
  await assert.rejects(safeDirectory(path.parse(path.resolve(root)).root,true),/filesystem root/);
  const dir = await safeDirectory(path.join(root,'exclusive'),true); await publish(dir,'file.png',Buffer.from('original'));
  await assert.rejects(publish(dir,'file.png',Buffer.from('replacement')),/EEXIST/); assert.equal(await readFile(path.join(dir,'file.png'),'utf8'),'original');
  await symlink(dir,path.join(root,'sym')); await assert.rejects(safeDirectory(path.join(root,'sym')),/symlink/);
  assert.deepEqual(await readdir(dir),['file.png']);
});

test('real CLI SIGTERM preserves deliveries and escapes terminal controls', async () => {
  const controlledCsv = path.join(root,'signal.csv');
  await writeFile(controlledCsv,'id,store,offer,price\n"\u001b[2Jspoof",Café,Fresh,$2\n' + Array.from({length:30},(_,i) => `${i + 1},Café,Fresh,$2`).join('\n'));
  const dir = path.join(root,'signal-run');
  const child = spawn(process.execPath,[fileURLToPath(new URL('cli.mjs',import.meta.url)),'run','--design',path.join(root,'design'),'--approve',approval,'--csv',controlledCsv,'--out',dir]);
  let stderr = '', stdout = '', sent = false;
  child.stdout.on('data',chunk => { stdout += chunk; });
  child.stderr.on('data',chunk => { stderr += chunk; if (!sent && stderr.includes('completed')) { sent = true; child.kill('SIGTERM'); } });
  const code = await new Promise((resolve,reject) => { child.on('error',reject); child.on('exit',resolve); });
  assert.equal(code,3); assert.ok(sent); assert.ok(!stderr.includes('\u001b')); assert.ok(stderr.includes('\\u001b'));
  const result = JSON.parse(stdout); assert.ok(result.completed >= 1 && result.unfinished > 0); assert.equal(result.completed + result.held + result.unfinished,31);
  const checked = await audit(dir); assert.equal(checked.completed,result.completed); assert.equal(checked.held,1); assert.deepEqual(checked.orphans,[]);
});
