/** Focused 100-row production qualification. All generated artifacts stay in the supplied root. */
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { mkdtemp, readFile, writeFile, readdir } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';

const base = process.env.DATA_MERGE_TEST_ROOT, font = process.env.DATA_MERGE_TEST_FONT;
assert.ok(base && font, 'Set DATA_MERGE_TEST_ROOT and DATA_MERGE_TEST_FONT');
const root = await mkdtemp(path.join(base, 'qualification-'));
const cli = fileURLToPath(new URL('cli.mjs', import.meta.url));
const hash = b => createHash('sha256').update(b).digest('hex');
const command = async (name, args, expected = 0) => {
  const r = spawnSync(process.execPath,[cli,...args],{ encoding:'utf8',maxBuffer:4 * 1024 * 1024 });
  await writeFile(path.join(root,`${name}.log`),JSON.stringify({ command:[process.execPath,cli,...args],status:r.status,stdout:r.stdout,stderr:r.stderr },null,2));
  assert.equal(r.status,expected,`${name}: ${r.stderr}`); return r.stdout.trim() ? JSON.parse(r.stdout) : null;
};
const csvCell = s => /[",\r\n]/.test(s) ? `"${s.replaceAll('"','""')}"` : s;
const rows = Array.from({length:100},(_,i) => ({ id:String(i + 1).padStart(4,'0'),store:['Marché du Canal','Café Central','São Tomé Market','Jo\'s "Corner"','Montréal, Nord'][i % 5],offer:['Fresh finds, every day','Weekend special — 20%','Local favourites','“Fresh” & seasonal','Save £2 — today'][i % 5],price:['$12.50','€08,90','£9.95','$001.00','€4.50'][i % 5] }));
rows[87].store = 'WWW West Market'; rows[87].offer = 'Wide WWW — special'; rows[87].price = '$888.88';
rows[88].store = 'ÉTÉ À SÃO TOMÉ'; rows[88].offer = 'Crème, café & piñata'; rows[88].price = '€08,90';
rows[89].offer = 'Literal ${price} <b> & "hi"';
rows[90].price = '$99999999999999999999'; rows[91].store = 'W'.repeat(70); rows[92].offer = 'M'.repeat(80); rows[93].price = '';
rows[94].id = '../escape'; rows[95].id = 'CON'; rows[96].id = 'Store-X'; rows[97].id = 'store-x'; rows[98].store = '東京'; rows[99].store = 'Cafe\u0301';
await writeFile(path.join(root,'production.csv'),['id,store,offer,price',...rows.map(r => [r.id,r.store,r.offer,r.price].map(csvCell).join(','))].join('\r\n') + '\r\n');
await command('example',['example','--font',font,'--out',path.join(root,'example')]);
const approval = await command('prepare',['prepare','--template',path.join(root,'example/template.json'),'--sample',path.join(root,'production.csv'),'--out',path.join(root,'design')]);
const inputNames = ['production.csv','example/template.json','example/background.png','example/font.ttf','design/template.json','design/font.ttf','design/background.png'];
const before = Object.fromEntries(await Promise.all(inputNames.map(async f => [f,hash(await readFile(path.join(root,f)))])));
const runArgs = name => ['run','--design',path.join(root,'design'),'--approve',approval.approval,'--csv',path.join(root,'production.csv'),'--out',path.join(root,name)];
const a = await command('run-a',runArgs('run-a'),2); const b = await command('run-b',runArgs('run-b'),2);
assert.equal(a.completed,90); assert.equal(a.held,10); assert.equal(a.unfinished,0); assert.equal(b.completed,90);
const audit = await command('audit',['audit','--out',path.join(root,'run-a')],2);
assert.equal(audit.completed,90); assert.equal(audit.held,10); assert.deepEqual(audit.orphans,[]);
await command('overwrite',runArgs('run-a'),1);
for (const f of inputNames) assert.equal(hash(await readFile(path.join(root,f))),before[f]);
for (const file of audit.verifiedFiles) assert.deepEqual(await readFile(path.join(root,'run-a',file)),await readFile(path.join(root,'run-b',file)));

// The oracle does not import producer, fit, composition or row-plan implementations.
const template = JSON.parse(await readFile(path.join(root,'design/template.json'),'utf8'));
const background = PNG.sync.read(await readFile(path.join(root,'design/background.png')));
const fontBytes = await readFile(path.join(root,'design/font.ttf'));
const browser = await chromium.launch();
try {
  const context = await browser.newContext({offline:true,serviceWorkers:'block'}); await context.route('**/*',r => r.abort());
  const page = await context.newPage();
  await page.evaluate(async data => { const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)); const font = new FontFace('IndependentOracle',bytes); await font.load(); document.fonts.add(font); await document.fonts.ready; },fontBytes.toString('base64'));
  for (let index = 0; index < rows.length; index++) {
    const record = JSON.parse(await readFile(path.join(root,'run-a',`receipt-${String(index + 1).padStart(4,'0')}.json`),'utf8'));
    assert.equal(record.id,rows[index].id); assert.deepEqual(record.fields,rows[index]);
    if (index >= 90) { assert.equal(record.status,'held'); continue; }
    const actual = PNG.sync.read(await readFile(path.join(root,'run-a',record.filename))); assert.equal(actual.width,1200); assert.equal(actual.height,800);
    const expected = Buffer.from(background.data);
    for (const slot of template.slots) {
      const oracle = await page.evaluate(({ text,slot }) => {
        const canvas = document.createElement('canvas'); canvas.width = 2400; canvas.height = 512;
        const ctx = canvas.getContext('2d',{willReadFrequently:true}); ctx.font = `${slot.fontSize}px IndependentOracle`; ctx.fontKerning = 'normal'; ctx.textBaseline = 'alphabetic'; ctx.fillStyle = 'black';
        document.documentElement.lang = 'en'; canvas.lang = 'en'; ctx.fontKerning = 'normal';
        const m = ctx.measureText(text);
        const pen = slot.x + slot.padding - Math.floor(Math.min(0,-m.actualBoundingBoxLeft)) + 2;
        const baseline = slot.y + slot.padding + Math.ceil(Math.max(m.fontBoundingBoxAscent,m.actualBoundingBoxAscent)) + 2;
        // Draw one native shaped string on a global plane independent of producer scratch geometry.
        canvas.height = 1000; const draw = canvas.getContext('2d',{willReadFrequently:true}); draw.font = `${slot.fontSize}px IndependentOracle`; draw.fontKerning = 'normal'; draw.textBaseline = 'alphabetic'; draw.fillStyle = 'black';
        draw.fillText(text,pen,baseline);
        return canvas.toDataURL('image/png').split(',')[1];
      },{text:rows[index][slot.field],slot});
      const mask = PNG.sync.read(Buffer.from(oracle,'base64')), rgb = [1,3,5].map(i => parseInt(slot.color.slice(i,i + 2),16));
      let changed = 0;
      for (let y = 0; y < actual.height; y++) for (let x = 0; x < actual.width; x++) {
        const alpha = mask.data[(y * mask.width + x) * 4 + 3]; if (!alpha) continue;
        assert.ok(x >= slot.x + slot.padding && x < slot.x + slot.width - slot.padding && y >= slot.y + slot.padding && y < slot.y + slot.height - slot.padding);
        const at = (y * actual.width + x) * 4;
        for (let c = 0; c < 3; c++) {
          const linear = v => v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055,2.4);
          const mixed = linear(rgb[c]) * alpha / 255 + linear(expected[at + c]) * (255 - alpha) / 255;
          expected[at + c] = Math.round(255 * (mixed <= 0.003130804954 ? 12.92 * mixed : 1.055 * Math.pow(mixed,1 / 2.4) - 0.055));
        }
        changed++;
      }
      assert.ok(changed > 0);
    }
    assert.deepEqual(actual.data,expected,`Row ${index + 1}: independent text/background raster`);
  }
  await context.unroute('**/*'); await context.route('**/*',r => r.request().url().startsWith('file:') ? r.continue() : r.abort());
  await page.goto(`file://${path.join(root,'run-a/review.html')}`);
  assert.match(await page.locator('body').innerText(), /90 completed · 10 held · 0 unfinished/);
  assert.equal(await page.getByRole('link',{name:/^Open PNG for row /}).count(),90);
  assert.match(await page.locator('body').innerText(), /price:.*overflow/);
  await page.screenshot({path:path.join(root,'review.png'),fullPage:false});
} finally { await browser.close(); }
const python = spawnSync('python3',['-c',`
import csv,json,hashlib,os,sys
from PIL import Image
root=sys.argv[1]; run=os.path.join(root,'run-a')
with open(os.path.join(root,'production.csv'),newline='',encoding='utf-8') as f: rows=list(csv.DictReader(f))
with open(os.path.join(run,'template.json')) as f: t=json.load(f)
bg=Image.open(os.path.join(run,'background.png')).convert('RGBA'); base=bg.tobytes(); mask=bytearray(bg.width*bg.height)
for s in t['slots']:
 for y in range(s['y'],s['y']+s['height']): mask[y*bg.width+s['x']:y*bg.width+s['x']+s['width']]=b'1'*s['width']
passed=0
for i,row in enumerate(rows):
 with open(os.path.join(run,f'receipt-{i+1:04}.json')) as f:r=json.load(f)
 assert r['fields']==row
 if r['status']!='completed':continue
 p=os.path.join(run,r['filename']); image=Image.open(p).convert('RGBA'); assert image.size==bg.size
 data=image.tobytes(); assert all(mask[j] or data[j*4:j*4+4]==base[j*4:j*4+4] for j in range(len(mask)))
 assert hashlib.sha256(open(p,'rb').read()).hexdigest()==r['fileSha256'];passed+=1
print(json.dumps({'decoder':'Pillow','verifiedOutputs':passed,'backgroundOutsideSlots':'identical','rowBinding':'all100'}))
`,root],{encoding:'utf8',maxBuffer:1024*1024});
assert.equal(python.status,0,python.stderr);
const receipt = { root,node:process.version,completed:a.completed,held:a.held,unfinished:a.unfinished,runAWallSeconds:a.wallSeconds,runBWallSeconds:b.wallSeconds,secondsPerOutput:a.secondsPerOutput,providerCalls:0,providerSpend:0,byteIdenticalRerun:true,independentTextRaster:90,pillow:JSON.parse(python.stdout),sourceHashesUnchanged:before,exceptions:audit.exceptions,files:(await readdir(path.join(root,'run-a'))).length };
await writeFile(path.join(root,'qualification.json'),JSON.stringify(receipt,null,2)); console.log(JSON.stringify(receipt,null,2));
