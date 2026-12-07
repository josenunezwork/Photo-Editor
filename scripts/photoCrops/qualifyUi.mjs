import { homedir } from 'node:os';
import { chromium } from 'playwright';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
const [mode, job, evidence, widthText = '1440'] = process.argv.slice(2);
const width = Number(widthText), mobile = width === 390;
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch(headlessLaunchOptions({ channel: 'chromium' }));
const context = await browser.newContext({ viewport: { width, height: mobile ? 844 : 900 }, hasTouch: mobile, offline: true, acceptDownloads: true });
const page = await context.newPage(), errors = [], requests = [];
page.on('pageerror', error => errors.push(error.message));
page.on('request', request => requests.push(request.url()));
const cdp = mobile ? await context.newCDPSession(page) : null;
const plan = JSON.parse(await readFile(join(job, 'plan.json'), 'utf8'));
const click = async selector => mobile ? page.locator(selector).tap() : page.locator(selector).click();
const waitImage = async () => { await page.waitForFunction(() => { const i = document.querySelector('#photo'); return i.complete && i.naturalWidth > 0 && i.style.width; }); };
const download = async (button, name) => { const event = page.waitForEvent('download'); await click(button); const d = await event; await d.saveAs(join(evidence, name)); return JSON.parse(await readFile(join(evidence, name), 'utf8')); };
async function draw(rect, dimensions) {
  const b = await page.locator('#photo').boundingBox();
  const at = (x, y) => ({ x: b.x + x / dimensions.width * b.width, y: b.y + y / dimensions.height * b.height });
  const a = at(rect[0] + 0.2, rect[1] + 0.2), z = at(rect[2] - 0.2, rect[3] - 0.2);
  if (mobile) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ ...a, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ ...z, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  } else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(z.x, z.y, { steps: 8 }); await page.mouse.up(); }
}
try {
  await page.goto(pathToFileURL(join(job, 'review.html')).href);
  if (plan.kind !== 'photo-crop-job' || plan.photos[0].status === 'admitted') await waitImage();
  await page.screenshot({ path: join(evidence, `first-screen-${width}.png`) });
  if (mode === 'mark') {
    const independent = `${homedir()}/Projects/Photo Editor Research/subject-crops-20261106/independent`;
    const supplement = JSON.parse(await readFile(join(independent, 'camera-positive/probe-candidates.json'), 'utf8'));
    const primary = JSON.parse(await readFile(join(independent, 'PRIMARY-BANK.json'), 'utf8'));
    const bank = JSON.parse(await readFile(join(independent, 'BANK.json'), 'utf8'));
    const specs = new Map(supplement.assets.map(a => [a.path.split('/').at(-1), a]));
    for (const a of bank.assets) { const spec = { regions: a.marks, focus: a.focalPoint, margin: 0, scope: a.markScope }; specs.set(a.source.split('/').at(-1), spec); specs.set(a.source.split('/').at(-1).replace(/\.jpg$/, '.png'), spec); }
    for (const a of primary.assets) specs.set(a.path.split('/').at(-1), { regions: a.marks, focus: a.focal, margin: a.id === 'S01' ? 20 : 0, scope: a.markScope });
    const portrait = bank.assets.find(a => a.id === 'P01'); specs.set('curly-hair-portrait.png', { regions: portrait.marks, focus: portrait.focalPoint, margin: 0, scope: portrait.markScope + ' QA creative-hold control.' });
    const mapping = [];
    for (let i = 0; i < plan.photos.length; i++) {
      const photo = plan.photos[i]; await page.locator('#item').selectOption(String(i)); if (photo.status !== 'admitted') continue; await waitImage();
      const spec = specs.get(photo.name); if (!spec) throw Error('No prospectively supplied photo brief: ' + photo.name);
      await page.locator('#scope').fill(spec.scope);
      for (const rect of spec.regions) await draw(rect, photo);
      if (i === 0 && !job.includes('bank-')) {
        if (mobile) await click('#tuning summary');
        await page.locator('#area').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowLeft');
        await page.keyboard.press('Shift+ArrowDown'); await page.keyboard.press('Shift+ArrowUp');
        await page.locator('#step').selectOption('10'); await click('#nudge→'); await click('#nudge←');
        if (mobile) await click('#tuning summary');
      }
      if (spec.focus) {
        await click('#focus'); const b = await page.locator('#photo').boundingBox();
        const x = b.x + spec.focus[0] / photo.width * b.width, y = b.y + spec.focus[1] / photo.height * b.height;
        if (mobile) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
        await click('#draw');
      }
      await page.locator('#margin').fill(String(spec.margin)); await page.locator('#margin').press('Tab'); await click('#grant');
      if (!(await page.locator('#grant').isChecked())) throw Error('Crop grant failed');
      await page.screenshot({ path: join(evidence, `marked-${width}-${i + 1}.png`) });
      mapping.push({ name: photo.name, original: await page.locator('#photo').boundingBox(), grant: await page.locator('#grant').boundingBox() });
      if (i === 0) {
        await download('#save', 'framing-partial.json'); await page.reload(); await waitImage();
        await page.locator('#loadFile').setInputFiles(join(evidence, 'framing-partial.json'));
        await page.waitForFunction(() => document.querySelector('#message').textContent.includes('loaded'));
        if (!(await page.locator('#grant').isChecked())) throw Error('Partial reload lost grant');
      }
    }
    const returned = await download('#download', 'framing.json');
    await writeFile(join(evidence, 'ui-receipt.json'), JSON.stringify({ kind: 'actual-browser-operator-QA', mobile, viewport: { width, height: mobile ? 844 : 900 }, errors, externalRequests: requests.filter(u => !u.startsWith('file:')), mapping, returnedPhotos: returned.photos.length, note: 'Mouse/CDP touch and keyboard events; native coordinates only read from resulting download. No browser-state injection, client approval or human claim.' }, null, 2));
  } else if (mode === 'inspect') {
    for (let i = 0; i < plan.rows.length; i++) {
      const row = plan.rows[i]; await page.locator('#item').selectOption(String(i));
      if (row.status !== 'ready') continue;
      await waitImage(); await click('#fit'); await page.screenshot({ path: join(evidence, `${row.id}-fit.png`) });
      await click('#center'); await waitImage(); await click('#fit'); await page.screenshot({ path: join(evidence, `${row.id}-center-fit.png`) });
      await click('#original'); await waitImage(); await click('#fit'); await page.screenshot({ path: join(evidence, `${row.id}-original.png`) });
      await click('#actual'); await waitImage(); await click('#native'); await page.screenshot({ path: join(evidence, `${row.id}-native.png`) });
    }
    await download('#save', 'selection-partial.json');
    await writeFile(join(evidence, 'inspection-receipt.json'), JSON.stringify({ kind: 'actual-browser-inspection-views', errors, externalRequests: requests.filter(u => !u.startsWith('file:')), rows: plan.rows.length, note: 'Visited real fit/native/center/original views, no approval yet.' }, null, 2));
  } else if (mode === 'select') {
    const decisions = JSON.parse(await readFile(join(evidence, 'creative-decisions.json'), 'utf8'));
    await page.locator('#loadFile').setInputFiles(join(evidence, 'selection-partial.json'));
    await page.waitForFunction(() => document.querySelector('#message').textContent.includes('loaded'));
    for (let i = 0; i < plan.rows.length; i++) {
      const r = plan.rows[i]; if (r.status !== 'ready') continue;
      const d = decisions[r.id]; if (!d) throw Error('Missing actual creative decision');
      await page.locator('#item').selectOption(String(i)); await waitImage(); await click('#fit'); await click('#native');
      await page.locator('#note').fill(d.note); await click(d.selected ? '#selectOutput' : '#rejectOutput');
    }
    await download('#download', 'selection.json'); await page.screenshot({ path: join(evidence, 'review-completed.png') });
    await writeFile(join(evidence, 'selection-ui-receipt.json'), JSON.stringify({ kind: 'actual-browser-operator-QA-selection', errors, externalRequests: requests.filter(u => !u.startsWith('file:')), note: 'Finite decisions entered through real controls after root image inspection; no customer approval claim.' }, null, 2));
  } else throw Error('Unknown mode');
  if (errors.length) throw Error(errors.join('\n'));
} finally { await context.close(); await browser.close(); }
