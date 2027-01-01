/**
 * Which commands make the window stand still, and how long: runs every command of the editor on one photo with five layers,
 * then Undo and Redo by the real keys, and notes the longest time the window could not answer.
 *
 *   VITE_GIMPSHOP_DRIVER=true GIMPSHOP_FAST_BUILD=1 npx vite build --outDir .tmp/map-dist
 *   npx vite preview --outDir .tmp/map-dist --port 8911
 *   node scripts/standstillMap/map.mjs --photo <24 MP jpeg> --out .tmp/map.jsonl
 *
 * All commands take about 25 minutes; `--shard 0/2` and `--shard 1/2` side by side, each with an --out of its own, half that.
 * A second run with the same --out goes on where the first stopped. --only <words> takes the commands whose id has one of
 * them, --reps <n> repeats each, --pixels adds a number for the picture after each step, --table <file…> prints and ends.
 * Times depend on the machine and on what else runs: compare two builds in turns, never with a time written down.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { chromium } from 'playwright';

const { values: options, positionals } = parseArgs({ allowPositionals: true, options: {
  url: { type: 'string', default: 'http://127.0.0.1:8911/' }, photo: { type: 'string' }, out: { type: 'string', default: '.tmp/standstill-map.jsonl' },
  only: { type: 'string' }, situation: { type: 'string' }, reps: { type: 'string', default: '1' }, shard: { type: 'string', default: '0/1' }, minutes: { type: 'string', default: '60' }, pixels: { type: 'boolean' }, table: { type: 'boolean' },
} });
const PHASES = ['do', 'undo', 'redo'];
const rowsOf = (file) => fs.existsSync(file) ? fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line)) : [];

function table(files) {
  const rows = files.flatMap(rowsOf), steps = rows.flatMap((row) => PHASES.filter((phase) => row[phase]).map((phase) => ({ ...row[phase], phase, id: row.id })));
  const over = (ms) => new Set(steps.filter((step) => step.longest > ms).map((step) => step.id)).size;
  console.log(`${rows.length} runs; commands that stand still over 0.5 s: ${over(500)}, over 0.2 s: ${over(200)}, over 0.1 s: ${over(100)}`);
  for (const step of steps.toSorted((a, b) => b.longest - a.longest).slice(0, 40)) {
    console.log(`${String(step.longest).padStart(5)} ms  ${step.phase.padEnd(4)} ${step.id}  ${Object.entries(step.waited).filter(([, ms]) => ms > 4).map(([name, ms]) => `${name} ${ms}`).join(', ')}`);
  }
}

if (options.table) { table(positionals.length > 0 ? positionals : [options.out]); process.exit(0); }
if (!options.photo) throw new Error('Name a photo: --photo <file>.');
const photo = fs.readFileSync(options.photo).toString('base64'), [shard, shards] = options.shard.split('/').map(Number), endsAt = Date.now() + Number(options.minutes) * 60_000;
fs.mkdirSync(path.dirname(path.resolve(options.out)), { recursive: true });
const finished = new Map();
for (const { id } of rowsOf(options.out)) finished.set(id, (finished.get(id) ?? 0) + 1);

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'standstill-map-'));
const context = await chromium.launchPersistentContext(profile, { headless: true, executablePath: chromium.executablePath(), viewport: { width: 1440, height: 900 }, args: ['--headless=new', '--use-angle=metal', '--ignore-gpu-blocklist'] });
await context.route((address) => address.protocol.startsWith('http') && address.origin !== new URL(options.url).origin, (route) => route.abort());
const page = context.pages()[0] ?? await context.newPage();
page.setDefaultTimeout(6_000);
page.on('dialog', (dialog) => { dialog.accept().catch(() => {}); });
await page.addInitScript(() => {
  for (const name of ['showOpenFilePicker', 'showSaveFilePicker', 'showDirectoryPicker']) Object.defineProperty(window, name, { configurable: true, value: async () => { throw new DOMException('', 'AbortError'); } });
});
await page.addInitScript({ path: path.join(import.meta.dirname, 'page.js') });
const ask = (method, ...args) => page.evaluate(([name, given]) => window.__standstill[name](...given), [method, args]);
const settled = (quiet = 350) => ask('settled', quiet, 25_000);

let situation = null, before = null, opened = 0;
async function build(name) {
  if (situation === null || opened % 8 === 0) {
    await page.goto(options.url, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__gimpshopDriver?.ready, null, { timeout: 60_000 });
    await page.evaluate(() => window.__gimpshopDriver.ready({ timeoutMs: 60_000 }));
  }
  opened += 1;
  await page.evaluate((bytes) => window.__gimpshopDriver.seed.openImage({ name: 'photo.jpg', type: 'image/jpeg', bytes }), photo);
  await ask('findStore');
  await settled();
  await page.evaluate((wanted) => window.__standstill.situations[wanted](), name);
  await settled();
  situation = name;
  before = await ask('state');
}
/** Presses what a person would press to accept: the last button of the window that is no way out of it. */
async function accept() {
  for (let window = 0; window < 3; window += 1) {
    const box = page.locator('[role=dialog],[role=alertdialog],dialog[open]').last();
    let button;
    for (let turn = 0; turn < 12 && !button; turn += 1) {
      const buttons = (await ask('dialogs')).at(-1);
      if (!buttons) return true;
      const last = buttons.findLast(({ name }) => !/^(cancel|close|reset|\?|×)/i.test(name));
      if (last && !last.off) { button = last.name; break; }
      if (turn === 0) {
        const number = box.locator('input[type=number]:visible, input[type=range]:visible, [role=slider]:visible, [role=spinbutton]:visible').first(), words = box.locator('input[type=text]:visible, input:not([type]):visible, textarea:visible').first();
        if (await number.count() > 0) { await number.focus(); for (let press = 0; press < 4; press += 1) await page.keyboard.press('ArrowUp'); await page.keyboard.press('Tab'); }
        else if (await words.count() > 0) await words.fill('Trial');
      }
      await page.waitForTimeout(250);
    }
    if (!button) return false;
    await settled(200);
    const { undo } = await ask('state');
    if (!await box.getByRole('button', { name: button, exact: true }).last().click({ timeout: 2_500 }).then(() => true, () => false)) return false;
    for (let turn = 0; turn < 60 && (await ask('state')).undo === undo; turn += 1) { if (turn > 12 && (await ask('dialogs')).length > 0) break; await page.waitForTimeout(100); }
  }
  return true;
}
async function press(key, times) {
  let worst = null;
  for (let turn = 0; turn < times; turn += 1) {
    await page.evaluate(() => { document.activeElement?.blur?.(); });
    await ask('start');
    await page.keyboard.press(key);
    await page.waitForTimeout(40);
    await settled(300);
    const read = await ask('read');
    if (!worst || read.longest > worst.longest) worst = read;
  }
  return worst;
}
const picture = async (row, name) => { if (options.pixels) row.pictures = { ...row.pictures, [name]: await ask('picture', 8192) }; };
async function measure(id, input) {
  const row = { id, situation, load: Math.round(os.loadavg()[0]) };
  await picture(row, 'before');
  await ask('start');
  await ask('run', id);
  await page.waitForTimeout(60);
  await settled();
  for (let turn = 0; input && turn < 10 && (await ask('dialogs')).length === 0; turn += 1) await page.waitForTimeout(100);
  if ((await ask('dialogs')).length > 0) { if (!await accept()) row.stuck = true; await settled(); }
  row.do = await ask('read');
  row.steps = (await ask('state')).undo - before.undo;
  await picture(row, 'do');
  if (!row.stuck && row.steps > 0 && row.steps < 5) {
    row.undo = await press('Meta+z', row.steps);
    await picture(row, 'undo');
    row.redo = await press('Meta+Shift+z', row.steps);
    await picture(row, 'redo');
    await press('Meta+z', row.steps);
  }
  return row;
}

const skipped = /\.(undo|redo|step-backward|step-forward|clear-history)$/, asked = options.only?.split(',');
const seen = new Set();
for (const name of await (async () => { await build('selection'); return page.evaluate(() => Object.keys(window.__standstill.situations)); })()) {
  if (options.situation && name !== options.situation) continue;
  if (Date.now() >= endsAt || asked?.every((word) => [...seen].some((id) => id.includes(word)))) break;
  if (situation !== name) await build(name);
  const enabled = (await ask('list')).filter(({ id, enabled: on, group, effect }) => on && group !== 'File' && effect !== 'external' && !skipped.test(id) && !seen.has(id) && (!asked || asked.some((word) => id.includes(word))));
  for (const [at, { id, input }] of enabled.entries()) {
    seen.add(id);
    if (at % shards !== shard) continue;
    for (let turn = finished.get(id) ?? 0; turn < Number(options.reps) && Date.now() < endsAt; turn += 1) {
      let row;
      try { row = await measure(id, input); } catch (error) { row = { id, situation: name, failed: String(error?.message ?? error).slice(0, 160) }; }
      fs.appendFileSync(options.out, `${JSON.stringify(row)}\n`);
      const state = await ask('state').catch(() => null), open = await ask('dialogs').catch(() => [0]);
      if (row.failed || open.length > 0) situation = null;
      if (situation === null || JSON.stringify(state) !== JSON.stringify(before)) await build(name);
    }
  }
}
await context.close();
fs.rmSync(profile, { recursive: true, force: true });
table([options.out]);
