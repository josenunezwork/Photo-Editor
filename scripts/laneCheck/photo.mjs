// Says what a change to product preparation or Ask's background replacement makes worse, photo by photo, against
// another commit. Run by hand; see "Checking photos against main" in scripts/README.md.
//   node scripts/laneCheck/photo.mjs --base main --set quick
import { fork } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { chromium } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { REPO, WORK, buildSide, git } from './photoBuild.mjs';
import { CHANGES, REFUSED, SCENE_NAMES, loadPhoto, saveJpeg } from './photoScenes.mjs';
import { hash } from './photoMeasure.mjs';

const { values: args } = parseArgs({ options: {
  base: { type: 'string', default: 'main' }, head: { type: 'string', default: '.' }, set: { type: 'string', default: 'quick' }, part: { type: 'string', default: 'both' },
  only: { type: 'string' }, photos: { type: 'string', default: process.env.PHOTO_CHECK_PHOTOS ?? path.join(os.homedir(), '.gimpshop-tools/photo-check/photos.json') },
  jobs: { type: 'string', default: '10' }, fresh: { type: 'boolean', default: false }, noise: { type: 'boolean', default: false }, help: { type: 'boolean', default: false } } });
if (args.help || !['quick', 'full'].includes(args.set) || !['product', 'ask', 'both'].includes(args.part)) {
  console.log('node scripts/laneCheck/photo.mjs [--base main] [--head . (working tree) | commit] [--set quick|full] [--part product|ask|both]\n  [--only <text in a case name>] [--jobs 10] [--fresh (ignore stored results)] [--noise (how much the measures move between base and branch)] [--photos list.json]');
  process.exit(args.help ? 0 : 2);
}
const started = Date.now(), full = args.set === 'full', seconds = () => ((Date.now() - started) / 1000).toFixed(0);

/** The photo list lives outside git, because file names can name a shop. Paths are exact; no folder is ever listed. */
function readPhotos() {
  const root = process.env.PHOTO_CHECK_ROOT ?? path.join(path.dirname(git('rev-parse', '--path-format=absolute', '--git-common-dir')), 'tests/fixtures/photos'), names = new Map();
  if (!fs.existsSync(args.photos)) { console.log(`No photo list at ${args.photos}: only generated scenes are checked.`); return []; }
  return JSON.parse(fs.readFileSync(args.photos, 'utf8')).map(photo => {
    const file = photo.path.startsWith('~/') ? path.join(os.homedir(), photo.path.slice(2)) : path.resolve(root, photo.path), stem = path.basename(file).replace(/\.\w+$/, '').slice(0, 26), n = names.get(stem) ?? 0;
    if (REFUSED.test(file)) throw new Error('The photo list names a path a photo check may not open.');
    if (!fs.existsSync(file)) throw new Error(`The photo list names a missing file: ${photo.path}`);
    names.set(stem, n + 1); return { ...photo, file, name: n ? `${stem}~${n + 1}` : stem };
  });
}

const SHOP = ['ffffff', '2f4858', '808080', 'c8102e'], ASK = ['ffffff', '000000', 'e1bec8'];
function plan(photos) {
  const units = [], add = (part, name, rest, kind, colours, frames = [null]) => units.push({ part, name, ...rest, cases: frames.flatMap(frame => colours.map(colour => ({ frame, colour, id: [part, name, kind, frame, colour].filter(Boolean).join('/') }))) });
  photos.filter(p => p.product).forEach((p, i) => {
    const rest = { file: p.file, batch: p.batch };
    if (p.batch || full || p.quick) add('product', p.name, rest, 'as-is', p.batch ? SHOP : ['ffffff', 'c8102e'], p.batch ? ['own', 'shop'] : ['own']);
    for (const [k, change] of CHANGES.entries()) if (p.batch && (full || p.quick || i % 25 === k * 5)) add('product', p.name, { ...rest, change }, change, ['ffffff', 'c8102e'], ['own']);
  });
  photos.filter(p => p.ask).forEach((p, i) => {
    if (full || p.quick) add('ask', p.name, { file: p.file, longest: 1000 }, 'as-is', ASK);
    for (const [k, change] of CHANGES.entries()) if (full || p.quick && i % CHANGES.length === k) add('ask', p.name, { file: p.file, longest: 1000, change }, change, full ? ASK.slice(1) : ASK.slice(2));
    if (!p.batch && full) add('ask', p.name, { file: p.file, longest: 2400 }, 'large', ASK.slice(1));
  });
  SCENE_NAMES.forEach((scene, i) => { for (const [b, backdrop] of ['white', 'cream', 'grey'].entries()) {
    const rest = { scene, backdrop }, name = `${scene} on ${backdrop}`;
    if (full || b < 2) add('ask', name, { ...rest, scale: 1.6 }, 'as-is', ASK);
    for (const [k, change] of CHANGES.entries()) if (full ? b < 2 : b === 1 && i % CHANGES.length === k) add('ask', name, { ...rest, scale: 1.6, change }, change, ASK.slice(1));
    if (b !== 1 || full) add('ask', name, { ...rest, scale: 1.6, outline: true }, 'true outline', ASK);
    if (b === 1 || full && b === 0) add('ask', name, { ...rest, scale: 4 }, 'large', full ? ASK : ASK.slice(2));
  } });
  return units.filter(u => args.part === 'both' || u.part === args.part).map(u => args.only ? { ...u, cases: u.cases.filter(c => c.id.includes(args.only)) } : u).filter(u => u.cases.length);
}

/** Runs jobs on a few processes. A job that kills its process or takes over five minutes counts against the side it was running. */
async function pool(jobs, setup, onDone) {
  let next = 0; const children = new Set(), size = Math.min(Math.max(1, Number(args.jobs) || 1), jobs.length, os.availableParallelism());
  try { await Promise.all(Array.from({ length: size }, async () => { while (next < jobs.length) await new Promise((finished, broke) => {
    const child = fork(path.join(import.meta.dirname, 'photoWorker.mjs'), [], { serialization: 'advanced', execArgv: ['--max-old-space-size=4096'], env: { ...process.env, GIMPSHOP_OBJECT_MODEL_THREADS: '2', PHOTO_CHECK_SETUP: JSON.stringify(setup), ...(fs.existsSync(setup.models) ? { GIMPSHOP_MODEL_CACHE: setup.models } : {}) } });
    children.add(child); let job = null, side = 'base', timer, ready = false;
    const give = () => { job = jobs[next++] ?? null; if (job) job.at = Date.now(); side = 'base'; if (!job) { child.send({ end: true }); return; } clearTimeout(timer); timer = setTimeout(() => child.kill('SIGKILL'), 300_000); child.send(job); };
    child.on('message', message => { if (message.stop) broke(new Error(message.stop)); else if (message.doing) side = message.doing; else if (message.ready) { ready = true; give(); } else { onDone(job, message.done, message.failed, side); job = null; give(); } });
    child.on('exit', code => { children.delete(child); clearTimeout(timer); if (!ready) { broke(new Error('A photo process could not start; its error is above.')); return; } if (job) onDone(job, null, `the process stopped (${code ?? 'killed after five minutes'})`, side); finished(); });
  }); })); } finally { for (const child of children) child.kill('SIGKILL'); }
}

const sides = { base: await buildSide(args.base), branch: await buildSide(args.head) }, photos = readPhotos(), all = plan(photos);
const parts = ['product', 'ask'].filter(part => args.part === 'both' || args.part === part), idle = args.fresh || args.noise ? [] : parts.filter(part => sides.base.key[part] === sides.branch.key[part]);
const units = all.filter(u => !idle.includes(u.part)).sort((a, b) => Number(b.change === undefined && !b.batch) - Number(a.change === undefined && !a.batch));
console.log(`Base ${sides.base.label}, branch ${sides.branch.label}, ${args.set} set: ${units.reduce((n, u) => n + u.cases.length, 0)} cases.`);
for (const part of idle) console.log(`${part}: both sides run the same code, so nothing can differ. Not run.`);
const out = path.join(WORK, 'runs', new Date().toISOString().slice(0, 19).replaceAll(':', '-')), rows = [], broken = [];
fs.mkdirSync(path.join(out, 'strips'), { recursive: true });
const batches = {}; for (const p of photos) if (p.product && p.batch) (batches[p.batch] ??= []).push(p.file);
const server = units.some(u => u.part === 'ask') ? await chromium.launchServer(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] })) : null;
const setup = { sides, work: WORK, out, batches, fresh: args.fresh, noise: args.noise, browser: server?.wsEndpoint(), models: path.join(path.dirname(args.photos), 'models'),
  checkerKey: hash(...['photoWorker.mjs', 'photoScenes.mjs'].map(f => fs.readFileSync(path.join(import.meta.dirname, f)))) };
let stopped = null;
try {
  const used = [...new Set(units.filter(u => u.part === 'product' && u.batch).map(u => u.batch))];
  await pool(used.flatMap(batch => ['base', 'branch'].map(side => ({ learn: { side, batch } }))), setup, (job, done, failed) => { if (!done) throw new Error(`Could not learn the shared logos: ${failed}`); });
  let told = Date.now(), finished = 0;
  await pool(units.map(unit => ({ unit })), setup, (job, done, failed, side) => {
    finished++; if (process.env.PHOTO_CHECK_TIMES) console.log(((Date.now() - job.at) / 1000).toFixed(1), job.unit.cases[0].id, job.unit.cases.length);
    if (done) rows.push(...done);
    else for (const one of job.unit.cases) (side === 'branch' ? rows : broken).push({ id: one.id, verdict: 'WORSE', score: 100, why: `fails: ${failed.split('\n')[0]}`, base: {}, branch: {}, m: null });
    if (Date.now() - told > 60_000) { told = Date.now(); console.log(`  ${finished} of ${units.length} photos, ${seconds()} s, ${rows.filter(r => r.verdict === 'WORSE').length} worse so far`); }
  });
} catch (error) { stopped = error; } finally { await server?.close(); }
if (stopped) { console.error(`\nStopped, nothing was judged. ${stopped.message}`); process.exit(2); }

rows.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(rows, null, 1));
const VERDICTS = ['WORSE', 'HELD', 'LOOK', 'BETTER', 'SAME'], count = (list, verdict) => list.filter(r => r.verdict === verdict).length;
console.log(`\n${'part'.padEnd(10)}${VERDICTS.map(v => v.padStart(8)).join('')}`);
for (const part of parts) if (!idle.includes(part)) console.log(part.padEnd(10) + VERDICTS.map(v => String(count(rows.filter(r => r.id.startsWith(part)), v)).padStart(8)).join(''));
const shown = rows.filter(r => r.strip).slice(0, 40), replay = id => `node scripts/laneCheck/photo.mjs --base ${args.base}${args.head === '.' ? '' : ` --head ${args.head}`} --set ${args.set} --only '${id}'`;
/** One entry per photo and reason; its other colours and frames are counted, and all of them are in results.json. */
function list(verdict, title) {
  const groups = new Map(); for (const r of rows) if (r.verdict === verdict) { const key = r.id.split('/').slice(0, 2).join('/'); (groups.get(key) ?? groups.set(key, []).get(key)).push(r); }
  if (groups.size) console.log(`\n${title}`);
  for (const group of [...groups.values()].slice(0, 60)) { const [r] = group, n = shown.indexOf(r) + 1; console.log(`- ${n ? `[${n}] ` : ''}${r.id}: ${r.why}${group.length > 1 ? ` (and ${group.length - 1} more of this photo)` : ''}\n    ${replay(r.id)}`); }
  if (groups.size > 60) console.log(`- and ${groups.size - 60} more photos in results.json`);
}
list('WORSE', 'WORSE'); list('HELD', 'HELD: base finishes these, the branch asks for a look. That can be right.');
list('LOOK', 'LOOK: the branch takes out a patch the base kept. A gap or a shadow is right, a pale label is not.');
if (broken.length) console.log(`\nNot checked, because the base itself failed: ${broken.map(r => `${r.id} (${r.why})`).slice(0, 10).join('; ')}`);
const off = side => rows.filter(r => r[side].state === 'done' && r[side].centre > .02), keepOnly = side => rows.filter(r => r[side].refusedAtKeep).length, gap = side => rows.filter(r => r[side].keepGap > 1);
if (parts.includes('product') && !idle.includes('product')) console.log(`\nFinished off centre: base ${off('base').length}, branch ${off('branch').length} of ${rows.filter(r => r.id.startsWith('product')).length}. First refused at Keep: base ${keepOnly('base')}, branch ${keepOnly('branch')}. Keep differs from the preview on over 1% of the product: base ${gap('base').length}, branch ${gap('branch').length}${gap('base').length ? ` (base: ${[...new Set(gap('base').map(r => r.id.split('/')[1]))].slice(0, 4).join(', ')})` : ''}.${off('base').length ? ` Off centre on base, for example: ${[...new Set(off('base').map(r => r.id.split('/')[1]))].slice(0, 5).join(', ')}.` : ''}`);
if (args.noise) { // how much the base's own measures move when a photo is only saved again or cropped by a pixel: what a margin has to clear
  const asIs = new Map(rows.filter(r => r.m && r.id.includes('/as-is/')).map(r => [r.id, r])), read = { left: r => r.m.left[0], edge: r => r.m.edge[0], streaks: r => r.m.streak[0], centre: r => r.base.centre, keep: r => r.base.keepGap };
  for (const part of parts) { console.log(`\n${part}: base against itself on photos saved again or cropped by 1 px, less a tenth of the value`);
    for (const [k, f] of Object.entries(read)) { const moved = []; for (const r of rows) { const still = r.m && r.id.startsWith(part) && /\/(crop1|q85)\//.test(r.id) && asIs.get(r.id.replace(/\/(crop1|q85)\//, '/as-is/')); if (still && f(r) !== undefined && f(still) !== undefined) moved.push([Math.abs(f(r) - f(still)) - (k === 'centre' ? 0 : .1 * Math.min(f(r), f(still))), r.id]); }
      moved.sort((x, y) => x[0] - y[0]); if (moved.length) console.log(`  ${k.padEnd(8)} of ${moved.length}: ${[.9, .95, .99].map(q => `${q * 100}% under ${Math.max(0, moved[moved.length * q | 0][0]).toFixed(3)}`).join(', ')}; most: ${moved.slice(-3).reverse().map(([v, id]) => `${v.toFixed(3)} ${id}`).join(', ')}`); } }
}
if (shown.length) { // one sheet, worst first, numbered as in the lists
  const FONT = ['7555557', '2622227', '7117447', '7117117', '5557111', '7447117', '7447557', '7111111', '7557557', '7557117'];
  const strips = shown.map(r => loadPhoto(r.strip)), w = strips[0].w, h = strips[0].h + 6, sheet = { w, h: h * strips.length, d: new Uint8Array(w * h * strips.length * 4).fill(255) };
  strips.forEach((s, n) => { sheet.d.set(s.d, n * h * w * 4); [...String(n + 1)].forEach((digit, k) => { for (let y = -1; y < 22; y++) for (let x = -1; x < 10; x++) { const on = y >= 0 && x >= 0 && y < 21 && x < 9 && (Number(FONT[digit][y / 3 | 0]) >> (2 - (x / 3 | 0)) & 1), i = ((n * h + 5 + y) * w + 5 + k * 12 + x) * 4; sheet.d.set(on ? [210, 0, 40, 255] : [255, 255, 255, 255], i); } }); });
  saveJpeg(path.join(out, 'sheet.jpg'), sheet);
  console.log(`\nSheet (original, base, branch, then a close-up of each): ${path.relative(REPO, path.join(out, 'sheet.jpg'))}`);
}
console.log(`Every case: ${path.relative(REPO, path.join(out, 'results.json'))}. Took ${seconds()} s.`);
process.exit(count(rows, 'WORSE') ? 1 : broken.length ? 2 : 0);
