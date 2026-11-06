import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, copyFile, realpath, cp, mkdir, symlink, unlink, rmdir, lstat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { encode } from './code128.mjs';
import { parseCsv } from './csv.mjs';

const font = process.env.RETAIL_TEST_FONT;
const cli = path.resolve(import.meta.dirname, 'cli.mjs');
const invoke = (...args) => spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', timeout: 120000 });

test('Code 128 B known start, data, checksum and dimensions', () => {
  const result = encode('00123');
  assert.deepEqual(result.codes, [104,16,16,17,18,19,61,106]);
  assert.equal(result.modules, 90);
  assert.equal(result.widths.reduce((a,b)=>a+b,0), result.modules);
});

test('CSV bounds are systemic and long fields remain available for row holds', () => {
  assert.equal(parseCsv(Buffer.from(`id,sku,product,price\na,A,${'x'.repeat(257)},1`))[1][2].length,257);
  assert.throws(() => parseCsv(Buffer.alloc(1024 * 1024 + 1, 65)), /1 MiB/);
});

test('local preparation, holds, approval and preservation', { skip: !font, timeout: 240000 }, async () => {
  const base = await mkdtemp(path.join(await realpath(tmpdir()), 'retail-test-'));
  const csv = path.join(base,'input.csv'), selectedFont=path.join(base,'font.ttf');
  await copyFile(font, selectedFont);
  const rows = Array.from({length:60}, (_,i)=>`id${i},S${String(i).padStart(3,'0')},Café ${i},€08.90`);
  await writeFile(csv, `id,sku,product,price\n${rows.join('\n')}\n`);
  const prep=path.join(base,'prep');
  let result=invoke('prepare','--csv',csv,'--font',selectedFont,'--out',prep);
  assert.equal(result.status,0,result.stderr);
  const plan=JSON.parse(await readFile(path.join(prep,'plan.json')));
  const report=JSON.parse(await readFile(path.join(prep,'public/report.json')));
  assert.equal(report.admitted,60); assert.equal(report.pages,4);
  assert.equal(report.rows[59].page,4); assert.equal(report.rows[59].cell,15);
  const output=path.join(base,'delivery');
  result=invoke('run','--plan',path.join(prep,'plan.json'),'--approve',plan.approval,'--out',output);
  assert.equal(result.status,0,result.stderr);
  assert.deepEqual(await readFile(path.join(output,'tickets.pdf')),await readFile(path.join(prep,'public/tickets.pdf')));
  assert.equal(invoke('verify','--out',output,'--approve',plan.approval).status,0);
  const beforePdf = await readFile(path.join(output, 'tickets.pdf'));
  const alteredPrep = path.join(base, 'altered-prep');
  await cp(prep, alteredPrep, { recursive: true });
  await writeFile(path.join(alteredPrep, 'public', 'internal-notes.txt'), 'private content');
  for (const action of [
    ['review', '--plan', path.join(alteredPrep, 'plan.json')],
    ['run', '--plan', path.join(alteredPrep, 'plan.json'), '--approve', plan.approval, '--out', path.join(base, 'bad-delivery')],
  ]) {
    const denied = invoke(...action);
    assert.equal(denied.status, 1, denied.stderr);
    assert.doesNotMatch(denied.stderr, /private content|internal-notes/);
  }
  await unlink(path.join(alteredPrep, 'public', 'internal-notes.txt'));
  await copyFile(path.join(output, 'completed.json'), path.join(alteredPrep, 'public', 'completed.json'));
  assert.equal(invoke('review', '--plan', path.join(alteredPrep, 'plan.json')).status, 1);
  await unlink(path.join(alteredPrep, 'public', 'completed.json'));
  await unlink(path.join(alteredPrep, 'public', 'review.html'));
  assert.equal(invoke('review', '--plan', path.join(alteredPrep, 'plan.json')).status, 1);
  const altered = path.join(base, 'altered-delivery');
  await cp(output, altered, { recursive: true });
  const verifyAltered = () => invoke('verify', '--out', altered, '--approve', plan.approval);
  for (const [name, create] of [
    ['internal-notes.txt', p => writeFile(p, 'private content')],
    ['.hidden', p => writeFile(p, 'private content')],
    ['extra-dir', p => mkdir(p)],
    ['extra-link', p => symlink('/does/not/exist', p)],
  ]) {
    const extra = path.join(altered, name);
    await create(extra);
    const denied = verifyAltered();
    assert.equal(denied.status, 1, denied.stderr);
    assert.doesNotMatch(denied.stderr, /private content|internal-notes|extra-dir|extra-link/);
    if (name === 'extra-dir') await rmdir(extra);
    else await unlink(extra);
  }
  const expectedFile = path.join(altered, 'review.html');
  await unlink(expectedFile);
  for (const create of [p => symlink('/does/not/exist', p), p => mkdir(p)]) {
    await create(expectedFile);
    assert.equal(verifyAltered().status, 1);
    const stat = await lstat(expectedFile);
    if (stat.isDirectory()) await rmdir(expectedFile);
    else await unlink(expectedFile);
  }
  assert.equal(spawnSync('mkfifo', [expectedFile]).status, 0);
  assert.equal(verifyAltered().status, 1);
  await unlink(expectedFile);
  await copyFile(path.join(output, 'review.html'), expectedFile);
  const fifo = path.join(altered, 'extra-fifo');
  assert.equal(spawnSync('mkfifo', [fifo]).status, 0);
  assert.equal(verifyAltered().status, 1);
  await unlink(fifo);
  const hook = path.join(base, 'late-failure.cjs');
  await writeFile(hook, `const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const original = fs.promises.opendir;
let injected = false;
fs.promises.opendir = async function(dir, options) {
  if (!injected && dir === process.env.RETAIL_INJECT_DIR && fs.existsSync(dir + '/completed.json')) {
    injected = true;
    if (process.env.RETAIL_REPLACE_MARKER) {
      fs.unlinkSync(dir + '/completed.json');
      fs.writeFileSync(dir + '/completed.json', 'replacement');
    }
    fs.writeFileSync(dir + '/late-extra', 'keep');
  }
  return original.call(this, dir, options);
};
syncBuiltinESMExports();
`);
  const late = path.join(base, 'late-delivery');
  const lateResult = spawnSync(process.execPath, ['--require', hook, cli, 'run', '--plan', path.join(prep, 'plan.json'), '--approve', plan.approval, '--out', late], {
    encoding: 'utf8', timeout: 120000, env: { ...process.env, RETAIL_INJECT_DIR: late },
  });
  assert.equal(lateResult.status, 1, lateResult.stderr);
  assert.equal(await readFile(path.join(late, 'late-extra'), 'utf8'), 'keep');
  await assert.rejects(readFile(path.join(late, 'completed.json')), { code: 'ENOENT' });
  assert.deepEqual(await readFile(path.join(late, 'tickets.pdf')), beforePdf);
  const replaced = path.join(base, 'replaced-delivery');
  const replacedResult = spawnSync(process.execPath, ['--require', hook, cli, 'run', '--plan', path.join(prep, 'plan.json'), '--approve', plan.approval, '--out', replaced], {
    encoding: 'utf8', timeout: 120000, env: { ...process.env, RETAIL_INJECT_DIR: replaced, RETAIL_REPLACE_MARKER: '1' },
  });
  assert.equal(replacedResult.status, 1, replacedResult.stderr);
  assert.equal(await readFile(path.join(replaced, 'completed.json'), 'utf8'), 'replacement');
  const unlinkHook = path.join(base, 'unlink-failure.cjs');
  await writeFile(unlinkHook, `const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const original = fs.promises.unlink;
let failed = false;
fs.promises.unlink = async function(file) {
  if (!failed && file === process.env.RETAIL_INJECT_DIR + '/.completed.json.pending' && fs.existsSync(process.env.RETAIL_INJECT_DIR + '/completed.json')) {
    failed = true;
    throw Error('injected unlink failure');
  }
  return original.call(this, file);
};
syncBuiltinESMExports();
`);
  const unlinkFail = path.join(base, 'unlink-delivery');
  const unlinkResult = spawnSync(process.execPath, ['--require', unlinkHook, cli, 'run', '--plan', path.join(prep, 'plan.json'), '--approve', plan.approval, '--out', unlinkFail], {
    encoding: 'utf8', timeout: 120000, env: { ...process.env, RETAIL_INJECT_DIR: unlinkFail },
  });
  assert.equal(unlinkResult.status, 1, unlinkResult.stderr);
  await assert.rejects(readFile(path.join(unlinkFail, 'completed.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(unlinkFail, '.completed.json.pending')), { code: 'ENOENT' });
  const closeHook = path.join(base, 'close-failure.cjs');
  await writeFile(closeHook, `const fs = require('node:fs');
const { syncBuiltinESMExports } = require('node:module');
const original = fs.promises.open;
fs.promises.open = async function(file, ...args) {
  const handle = await original.call(this, file, ...args);
  if (file === process.env.RETAIL_INJECT_DIR + '/.completed.json.pending') {
    const close = handle.close.bind(handle);
    let failed = false;
    handle.close = async function() {
      if (!failed) { failed = true; throw Error('injected close failure'); }
      return close();
    };
  }
  return handle;
};
syncBuiltinESMExports();
`);
  const closeFail = path.join(base, 'close-delivery');
  const closeResult = spawnSync(process.execPath, ['--require', closeHook, cli, 'run', '--plan', path.join(prep, 'plan.json'), '--approve', plan.approval, '--out', closeFail], {
    encoding: 'utf8', timeout: 120000, env: { ...process.env, RETAIL_INJECT_DIR: closeFail },
  });
  assert.equal(closeResult.status, 1, closeResult.stderr);
  await assert.rejects(readFile(path.join(closeFail, 'completed.json')), { code: 'ENOENT' });
  await assert.rejects(readFile(path.join(closeFail, '.completed.json.pending')), { code: 'ENOENT' });
  assert.deepEqual(await readFile(path.join(closeFail, 'tickets.pdf')), beforePdf);
  await unlink(path.join(altered, 'completed.json'));
  assert.equal(verifyAltered().status, 1);
  await copyFile(path.join(output, 'completed.json'), path.join(altered, '.completed.json'));
  assert.equal(verifyAltered().status, 1);
  assert.equal(invoke('verify','--out',output,'--approve',plan.approval).status,0);
  assert.notEqual(invoke('verify','--out',output,'--approve','0'.repeat(64)).status,0);
  const before=await readFile(path.join(output,'tickets.pdf'));
  assert.notEqual(invoke('run','--plan',path.join(prep,'plan.json'),'--approve',plan.approval,'--out',output).status,0);
  assert.deepEqual(await readFile(path.join(output,'tickets.pdf')),before);
  await writeFile(csv, 'id,sku,product,price\nid0,S000,Changed,€08.90\n');
  assert.notEqual(invoke('run','--plan',path.join(prep,'plan.json'),'--approve',plan.approval,'--out',path.join(base,'stale')).status,0);
  await writeFile(path.join(output,'tickets.pdf'),Buffer.from('tampered'));
  assert.notEqual(invoke('verify','--out',output,'--approve',plan.approval).status,0);
  await writeFile(csv, 'id,sku,product,price\na,A,One,01.00\nb,A,Other,01.00\nc,B,Valid,$08.90\n');
  const strict=path.join(base,'strict');
  assert.notEqual(invoke('prepare','--csv',csv,'--font',selectedFont,'--out',strict).status,0);
  const strictReport=JSON.parse(await readFile(path.join(strict,'public/report.json')));
  assert.equal(strictReport.held,2); assert.equal(strictReport.admitted,1);
  const eligible=path.join(base,'eligible');
  result=invoke('prepare','--csv',csv,'--font',selectedFont,'--out',eligible,'--allow-held');
  assert.equal(result.status,0,result.stderr);
  assert.equal(JSON.parse(await readFile(path.join(eligible,'public/report.json'))).edition,'eligible-only');
  await writeFile(csv, `id,sku,product,price\na,A,${'x'.repeat(257)},1\nb,B,Valid,2\n`);
  const long=path.join(base,'long');
  result=invoke('prepare','--csv',csv,'--font',selectedFont,'--out',long,'--allow-held');
  assert.equal(result.status,0,result.stderr);
  const longReport=JSON.parse(await readFile(path.join(long,'public/report.json')));
  assert.equal(longReport.held,1); assert.match(longReport.rows[0].holds[0].reason,/256/);
  assert.match(await readFile(path.join(long,'public/review.html'),'utf8'), /All source rows/);
  await writeFile(csv,'id,sku,product,price\na,A,Incomplete\n');
  assert.notEqual(invoke('prepare','--csv',csv,'--font',selectedFont,'--out',path.join(base,'malformed'),'--allow-held').status,0);
});
