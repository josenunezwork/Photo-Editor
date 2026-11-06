import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { readFile, writeFile, mkdtemp, cp, access } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { createRenderer } from './render.mjs';
import { captureTemplate, renderRow, loadDesign } from './producer.mjs';
import { inspectFont } from './font.mjs';
import { decodePng, encodePng } from './files.mjs';
import { sha, planRows } from './core.mjs';

const base = process.env.DATA_MERGE_TEST_ROOT, fontFile = process.env.DATA_MERGE_TEST_FONT;
assert.ok(base && fontFile, 'Set DATA_MERGE_TEST_ROOT and DATA_MERGE_TEST_FONT');
const root = await mkdtemp(path.join(base, 'renderer-')), cli = fileURLToPath(new URL('cli.mjs',import.meta.url));
const fontBytes = await readFile(fontFile);
const command = async (name,args,expected = 0) => {
  const r = spawnSync(process.execPath,[cli,...args],{encoding:'utf8',maxBuffer:4 * 1024 * 1024});
  await writeFile(path.join(root,`${name}.log`),JSON.stringify({args,status:r.status,stdout:r.stdout,stderr:r.stderr},null,2));
  assert.equal(r.status,expected,`${name}: ${r.stderr}`); return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const template = {version:1,name:'Native comparison',width:700,height:220,background:'background.png',font:fontFile,slots:[{field:'price',x:20,y:20,width:650,height:160,padding:8,fontSize:72,color:'#000000'}],prohibited:[]};
await writeFile(path.join(root,'background.png'),encodePng(700,220,Buffer.alloc(700 * 220 * 4,255)));
await writeFile(path.join(root,'template.json'),JSON.stringify(template)); await writeFile(path.join(root,'rows.csv'),'id,price\n1,AVATAR\n2,€19.99\n3,$001.00\n\n');
let prepared;
test('native whole string comparator proves kerning, alpha geometry and actual custom face', async () => {
  const renderer = await createRenderer(fontBytes), browser = await chromium.launch();
  try {
    const context = await browser.newContext({offline:true}); const page = await context.newPage();
    const result = await renderer.field('AVATAR',template.slots[0]);
    const oracle = await page.evaluate(async ({base64,size}) => {
      document.documentElement.lang = 'en';
      const face = new FontFace('Oracle',Uint8Array.from(atob(base64),c => c.charCodeAt(0))); await face.load(); document.fonts.add(face); await document.fonts.ready;
      const canvas = document.createElement('canvas'); canvas.width = 700; canvas.height = 220; canvas.lang = 'en';
      const c = canvas.getContext('2d'); c.font = `${size}px Oracle`; c.fontKerning = 'normal'; c.textBaseline = 'alphabetic';
      const m = c.measureText('AVATAR');
      const origin = {x:28 - Math.floor(Math.min(0,-m.actualBoundingBoxLeft)) + 2,y:28 + Math.ceil(Math.max(m.fontBoundingBoxAscent,m.actualBoundingBoxAscent)) + 2};
      c.fillText('AVATAR',origin.x,origin.y);
      c.fontKerning = 'none'; const unkerned = c.measureText('AVATAR').width;
      return {advance:m.width,unkerned,origin,png:canvas.toDataURL().split(',')[1]};
    },{base64:fontBytes.toString('base64'),size:72});
    assert.ok(oracle.unkerned - oracle.advance > 1,'Use a font with demonstrable AV kerning');
    assert.equal(result.proof.advance,oracle.advance); assert.deepEqual(result.proof.origin,oracle.origin);
    const expected = PNG.sync.read(Buffer.from(oracle.png,'base64')), actual = Buffer.alloc(700 * 220);
    for (let y = 0; y < result.mask.height; y++) for (let x = 0; x < result.mask.width; x++) { const a = result.mask.data[(y * result.mask.width + x) * 4 + 3]; if (a) actual[(y + result.proof.y) * 700 + x + result.proof.x] = a; }
    for (let i = 0; i < actual.length; i++) assert.equal(actual[i],expected.data[i * 4 + 3]);
    assert.ok(result.proof.fonts.every(f => f.isCustomFont)); assert.ok(result.proof.characters.every(c => c.fonts.length === 1 && c.fonts[0].isCustomFont));
    await writeFile(path.join(root,'native-comparator.json'),JSON.stringify({identity:renderer.identity,advance:oracle.advance,unkerned:oracle.unkerned,exactAlpha:true,proof:result.proof},null,2));
    for (const text of ['東京','العربية','Cafe\u0301','line\nbreak']) await assert.rejects(renderer.field(text,template.slots[0]),/unsupported-character/);
  } finally { await renderer.close(); await browser.close(); }
});
test('normal CLI binds proof bytes, sample and environment and refuses valid replacement PNG', async () => {
  prepared = await command('prepare',['prepare','--template',path.join(root,'template.json'),'--sample',path.join(root,'rows.csv'),'--out',path.join(root,'design')]);
  const summary = await command('run',['run','--design',prepared.design,'--approve',prepared.approval,'--csv',path.join(root,'rows.csv'),'--out',path.join(root,'run')]);
  assert.equal(summary.completed,3); assert.equal(summary.held,0);
  await cp(prepared.design,path.join(root,'swapped'),{recursive:true});
  await writeFile(path.join(root,'swapped/proof.png'),await readFile(path.join(root,'background.png')));
  await assert.rejects(loadDesign(path.join(root,'swapped')),/proof changed/);
  await command('proof-swap',['run','--design',path.join(root,'swapped'),'--approve',prepared.approval,'--csv',path.join(root,'rows.csv'),'--out',path.join(root,'forbidden')],1);
  await assert.rejects(access(path.join(root,'forbidden')));
  await cp(prepared.design,path.join(root,'sample-swap'),{recursive:true});
  const sample = JSON.parse(await readFile(path.join(root,'sample-swap/proof.json'),'utf8')); sample.row.fields.price = '$999';
  await writeFile(path.join(root,'sample-swap/proof.json'),JSON.stringify(sample)); await assert.rejects(loadDesign(path.join(root,'sample-swap')),/proof changed/);
  await cp(prepared.design,path.join(root,'environment'),{recursive:true});
  const record = JSON.parse(await readFile(path.join(root,'environment/design.json'),'utf8')); record.renderer.browser = 'different';
  await writeFile(path.join(root,'environment/design.json'),JSON.stringify(record));
  await command('environment',['run','--design',path.join(root,'environment'),'--approve',sha(Buffer.from(JSON.stringify(record))),'--csv',path.join(root,'rows.csv'),'--out',path.join(root,'bad-environment')],1);
  await cp(prepared.design,path.join(root,'source-stale'),{recursive:true});
  const stale = JSON.parse(await readFile(path.join(root,'source-stale/design.json'),'utf8')); stale.sourceSha256 = '0'.repeat(64);
  await writeFile(path.join(root,'source-stale/design.json'),JSON.stringify(stale)); await assert.rejects(loadDesign(path.join(root,'source-stale')),/source changed/);
  record.version = 1; await writeFile(path.join(root,'environment/design.json'),JSON.stringify(record)); await assert.rejects(loadDesign(path.join(root,'environment')),/re-prepare/);
});
test('browser process death is failure with unfinished rows, healthy audit still verifies deliveries', async () => {
  await writeFile(path.join(root,'many.csv'),'id,price\n' + Array.from({length:100},(_,i) => `${i + 1},€19.99`).join('\n'));
  const dir = path.join(root,'crashed');
  const child = spawn(process.execPath,[cli,'run','--design',prepared.design,'--approve',prepared.approval,'--csv',path.join(root,'many.csv'),'--out',dir]);
  let stderr = '', stdout = '', killed = false;
  child.stdout.on('data',b => { stdout += b; }); child.stderr.on('data',b => {
    stderr += b;
    if (!killed && stderr.includes('completed')) {
      const listing = spawnSync('ps',['-axo','pid=,ppid=,comm='],{encoding:'utf8'}).stdout;
      const browser = listing.split('\n').map(line => line.trim().match(/^(\d+)\s+(\d+)\s+(.*)$/)).find(m => m && Number(m[2]) === child.pid && /chrome|chromium/i.test(m[3]));
      assert.ok(browser,'Find only this CLI browser child'); killed = true; process.kill(Number(browser[1]),'SIGKILL');
    }
  });
  const code = await new Promise((resolve,reject) => {child.on('error',reject);child.on('exit',resolve);});
  await writeFile(path.join(root,'browser-death.log'),JSON.stringify({code,killed,stdout,stderr},null,2));
  assert.equal(code,3); const result = JSON.parse(stdout); assert.ok(killed && result.completed >= 1 && result.unfinished > 0); assert.equal(result.held,0); assert.match(result.failure,/closed|Target|crash|disconnected/i);
  const audit = await command('crash-audit',['audit','--out',dir],3); assert.equal(audit.completed,result.completed); assert.equal(audit.unfinished,result.unfinished); assert.deepEqual(audit.orphans,[]);
});
test('infrastructure exceptions are never converted to content holds', async () => {
  const design = await captureTemplate(path.join(root,'template.json')); design.font = inspectFont(design.fontBytes);
  const row = planRows(Buffer.from('id,price\n1,$2'),design.template)[0];
  await assert.rejects(renderRow(design,{field:async () => {throw new Error('renderer transport died');}},row),/transport died/);
});
test('normal CLI refuses hidden digit, invisible field and low contrast but accepts unrelated art', async () => {
  const clean = await readFile(path.join(root,'background.png'));
  for (const name of ['hidden-digit','invisible','muted','outside-art']) {
    const pixels = decodePng(clean).data, t = structuredClone(template);
    if (name === 'hidden-digit') {
      // A black patch covers the first price digit after the currency symbol, not the whole field.
      for (let y = 35; y < 125; y++) for (let x = 70; x < 110; x++) pixels.fill(0,(y * 700 + x) * 4,(y * 700 + x) * 4 + 3);
    } else if (name === 'invisible') { for (let p = 0; p < pixels.length; p += 4) pixels.fill(0,p,p + 3); }
    else if (name === 'muted') t.slots[0].color = '#aaaaaa';
    else { for (let y = 185; y < 220; y++) for (let x = 0; x < 700; x++) pixels.fill(x % 256,(y * 700 + x) * 4,(y * 700 + x) * 4 + 3); }
    t.background = `${name}.png`; await writeFile(path.join(root,t.background),encodePng(700,220,pixels)); await writeFile(path.join(root,`${name}.json`),JSON.stringify(t));
    await writeFile(path.join(root,'price.csv'),'id,price\n1,€19.99');
    await command(name,['prepare','--template',path.join(root,`${name}.json`),'--sample',path.join(root,'price.csv'),'--out',path.join(root,`${name}-design`)],name === 'outside-art' ? 0 : 1);
  }
});
console.log(`Renderer evidence: ${root}`);
if (process.env.DATA_MERGE_FONT_CASES) {
  const cases = JSON.parse(await readFile(process.env.DATA_MERGE_FONT_CASES,'utf8'));
  for (const entry of cases) test(`independent font counterexample through CLI: ${entry.name}`, async () => {
    const t = { ...template,font:entry.font };
    await writeFile(path.join(root,`${entry.name}.json`),JSON.stringify(t));
    await writeFile(path.join(root,`${entry.name}-safe.csv`),'id,price\n1,19.99');
    const args = ['prepare','--template',path.join(root,`${entry.name}.json`),'--sample',path.join(root,`${entry.name}-safe.csv`),'--out',path.join(root,`${entry.name}-design`)];
    if (entry.kind === 'cmap') { await command(entry.name,args,1); return; }
    const d = await command(`${entry.name}-prepare`,args);
    await writeFile(path.join(root,`${entry.name}-attack.csv`),'id,price\n1,€19.99');
    const r = await command(entry.name,['run','--design',d.design,'--approve',d.approval,'--csv',path.join(root,`${entry.name}-attack.csv`),'--out',path.join(root,`${entry.name}-run`)],2);
    assert.equal(r.held,1); assert.equal(r.completed,0); assert.equal(r.failure,null);
    const receipt = JSON.parse(await readFile(path.join(r.output,'receipt-0001.json'),'utf8'));
    assert.match(receipt.reasons[0].code,entry.kind === 'invisible' ? /no visible ink/ : /unsupported-font-shaping/);
  });
}
