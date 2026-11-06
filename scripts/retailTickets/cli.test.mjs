import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, copyFile, realpath } from 'node:fs/promises';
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
