import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { html, script, type View } from './presentation';
import { COPY } from './copy';
import { framing, selection, type Framing, type Selection } from './contract';
let root: string, browser: Browser;
const view: View = { mode: 'prepare', binding: 'test-job', targets: [{ name: 'square', width: 20, height: 20 }],
  photos: [1, 2].map(i => ({ id: `photo-00${i}`, name: `photo-${i}.png`, sha256: String(i).repeat(64), bytes: 1,
    width: 100, height: 80, orientation: 1, status: 'admitted', reason: null, preview: 'photo.png' })) };
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'crop-authoring-')); const data = new Uint8Array(100 * 80 * 4).fill(255);
  await writeFile(join(root, 'photo.png'), encodeRgba8Png({ width: 100, height: 80, data }));
  await writeFile(join(root, 'review.html'), html(view)); await writeFile(join(root, 'review.js'), await script());
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => { await browser?.close(); await rm(root, { recursive: true, force: true }); });
async function download(page: Page, id: string): Promise<unknown> {
  const event = page.waitForEvent('download'); await page.locator(id).click(); const d = await event;
  return JSON.parse(await readFile((await d.path())!, 'utf8')) as unknown;
}
async function load(page: Page, value: unknown): Promise<void> {
  await page.locator('#loadFile').setInputFiles({ name: 'return.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) });
  await page.waitForFunction(() => !(document.querySelector<HTMLInputElement>('#loadFile')!.value));
}
async function draw(page: Page): Promise<void> {
  const b = (await page.locator('#photo').boundingBox())!;
  await page.mouse.move(b.x + 10.2, b.y + 10.2); await page.mouse.down(); await page.mouse.move(b.x + 49.8, b.y + 49.8); await page.mouse.up();
}
for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) describe(`native authoring ${viewport.width}`, () => {
  it('uses grouped keyboard Apply, preserves invalid drafts and requires deliberate regrant across pending actions', async () => {
    const context = await browser.newContext({ viewport, offline: true, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(5000);
    try {
      await page.goto(pathToFileURL(join(root, 'review.html')).href); await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#photo')!.style.width);
      expect(await page.locator('#coordinates').getAttribute('open')).toBeNull();
      await draw(page); await page.locator('#scope').fill('Shoe\nReflection and mark'); await page.locator('#grant').check();
      const initial = framing(await download(page, '#save'), view.binding, view.photos);
      await page.locator('#coordinates summary').focus(); await page.keyboard.press('Enter'); await page.keyboard.press('Tab');
      expect(await page.locator('#coordinate-left').evaluate(e => e === document.activeElement)).toBe(true);
      await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type('0');
      expect(await page.locator('#grant').isChecked()).toBe(false);
      let downloads = 0; page.on('download', () => { downloads++; });
      for (const action of ['#save', '#download', '#next', '#focus', '#clearFocus', '#remove', '#add', '#load']) {
        if (!(await page.locator(action).isVisible())) await page.locator('#tuning summary').click();
        await page.locator(action).click(); expect(await page.locator('#message').textContent()).toBe(COPY.pending);
      }
      await page.locator('#item').selectOption('1'); expect(await page.locator('#item').inputValue()).toBe('0');
      await load(page, initial); expect(await page.locator('#message').textContent()).toBe(COPY.pending);
      expect(downloads).toBe(0); expect(await page.locator('#coordinate-left').inputValue()).toBe('0');
      await page.locator('#coordinate-top').fill(''); await page.locator('#applyRectangle').click();
      expect(await page.locator('#coordinate-top').getAttribute('aria-invalid')).toBe('true');
      expect(await page.locator('#position').textContent()).toContain('[10, 10)');
      await page.locator('#coordinate-top').fill('0'); await page.locator('#coordinate-right').fill('101'); await page.locator('#applyRectangle').click();
      expect(await page.locator('#coordinate-right').getAttribute('aria-invalid')).toBe('true');
      await page.locator('#coordinate-left').focus();
      for (const value of ['0', '0', '100', '80']) { await page.keyboard.press('ControlOrMeta+A'); await page.keyboard.type(value); await page.keyboard.press('Tab'); }
      expect(await page.locator('#applyRectangle').evaluate(e => e === document.activeElement)).toBe(true);
      await page.keyboard.press('Enter'); expect(await page.locator('#grant').isChecked()).toBe(false);
      const applied = framing(await download(page, '#save'), view.binding, view.photos);
      expect(applied.photos[0]).toMatchObject({ id: view.photos[0]!.id, sourceSha256: view.photos[0]!.sha256, grant: false,
        regions: [{ left: 0, top: 0, right: 100, bottom: 80 }], focus: null, margin: 0, scope: 'Shoe\nReflection and mark' });
      await page.locator('#grant').check(); await page.locator('#margin').fill('');
      expect(await page.locator('#grant').isChecked()).toBe(false); await page.locator('#download').click(); expect(await page.locator('#message').textContent()).toBe(COPY.marginInvalid);
      await page.locator('#margin').fill('23'); await page.locator('#grant').check();
      await page.locator('#coordinate-left').fill('9'); await page.locator('#discardRectangle').click();
      expect(await page.locator('#coordinate-left').inputValue()).toBe('0'); expect(await page.locator('#grant').isChecked()).toBe(false);
      await page.locator('#grant').check(); const final = framing(await download(page, '#download'), view.binding, view.photos);
      expect(final.photos[0]).toMatchObject({ margin: 23, grant: true });
      await load(page, final); expect(await page.locator('#scope').inputValue()).toBe('Shoe\nReflection and mark');
      expect(await page.locator('#grant').isChecked()).toBe(true);
      const b = (await page.locator('#photo').boundingBox())!; await page.mouse.move(b.x + 5, b.y + 5); await page.mouse.down(); await page.mouse.move(b.x + 8, b.y + 8);
      expect(await page.locator('#grant').isChecked()).toBe(false);
      await page.dispatchEvent('#area', 'pointercancel'); await page.mouse.up();
      expect((framing(await download(page, '#save'), view.binding, view.photos)).photos[0]!.regions).toEqual(final.photos[0]!.regions);
      await page.locator('#coordinates summary').click(); await page.locator('#coordinate-left').fill('4');
      const dialog = page.waitForEvent('dialog'); const reload = page.reload(); await (await dialog).dismiss(); await reload.catch(() => {});
      expect(await page.locator('#coordinate-left').inputValue()).toBe('4');
    } finally { await context.close(); }
  });
  it('refuses malformed text, hollow grants, wrong imports and regions without replacing current work', async () => {
    const context = await browser.newContext({ viewport, offline: true, acceptDownloads: true }), page = await context.newPage(); page.setDefaultTimeout(5000);
    try {
      await page.goto(pathToFileURL(join(root, 'review.html')).href); await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#photo')!.style.width);
      await draw(page); await page.locator('#scope').fill('Keep shoe\nKeep <script>literal</script> mark'); await page.locator('#grant').check();
      const valid = framing(await download(page, '#save'), view.binding, view.photos);
      for (const value of ['Keep\tmark', 'Keep\x1bmark', 'Keep\u202emark']) {
        await page.locator('#scope').fill(value); await page.locator('#grant').click();
        expect(await page.locator('#grant').isChecked()).toBe(false); expect(await page.locator('#scope').inputValue()).toBe(value);
        expect(await page.locator('#scope-error').textContent()).toContain(COPY.descriptionControls);
        await page.locator('#download').click(); expect(await page.locator('#scope').inputValue()).toBe(value);
      }
      await page.locator('#scope').fill('Local draft');
      for (const change of [(v: Framing) => { v.job = 'old-job'; }, (v: Framing) => { v.photos[0]!.scope = ' \n '; },
        (v: Framing) => { v.photos[0]!.scope = 'control\0text'; }, (v: Framing) => { v.photos[0]!.regions = []; },
        (v: Framing) => { v.photos[0]!.regions[0]!.right = 101; }, (v: Framing) => { v.photos[0]!.sourceSha256 = '*'; }]) {
        const forged = structuredClone(valid); change(forged); await load(page, forged);
        expect(await page.locator('#message').textContent()).toContain(COPY.invalid); expect(await page.locator('#scope').inputValue()).toBe('Local draft'); expect(await page.locator('#grant').isChecked()).toBe(false);
      }
      await load(page, { kind: 'client-retouch-request' }); expect(await page.locator('#scope').inputValue()).toBe('Local draft');
      valid.photos[0]!.scope = '  Shoe\r\nReflection <b>exact</b>  '; await load(page, valid);
      expect(framing(await download(page, '#download'), view.binding, view.photos).photos[0]!.scope).toBe(valid.photos[0]!.scope);
    } finally { await context.close(); }
  });
});
it('preserves multiline review notes and inert exact scope while refusing invalid optional notes', async () => {
  const f: Framing = { version: 1, kind: 'photo-crop-framing', job: view.binding, photos: view.photos.map(p => ({ id: p.id, sourceSha256: p.sha256,
    width: p.width, height: p.height, orientation: 1, grant: true, scope: '  Shoe\n<script>literal</script>  ', regions: [{ left: 0, top: 0, right: 100, bottom: 80 }], focus: null, margin: 0 })) };
  const review: View = { ...view, mode: 'review', framing: f, rows: [{ id: 'row-1', photo: view.photos[0]!.id, target: { name: 'native', width: 100, height: 80 }, status: 'ready', reason: null,
    crop: { left: 0, top: 0, right: 100, bottom: 80 }, centered: { left: 0, top: 0, right: 100, bottom: 80 }, file: 'photo.png', sha256: 'b'.repeat(64), pixels: null, bytes: 1, oracleMaxError: 0 }] };
  await writeFile(join(root, 'selection.html'), html(review)); const context = await browser.newContext({ offline: true, acceptDownloads: true }), page = await context.newPage();
  try {
    await page.goto(pathToFileURL(join(root, 'selection.html')).href); await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#photo')!.style.width);
    expect(await page.locator('.description').textContent()).toBe(f.photos[0]!.scope); expect(await page.locator('.description script').count()).toBe(0);
    await page.locator('#note').fill('Outside this subset.\nKeep for separate review.'); await page.locator('#rejectOutput').click();
    const s = selection(await download(page, '#save'), review.binding, review.rows!, true); await load(page, s);
    expect(selection(await download(page, '#download'), review.binding, review.rows!).rows[0]!.note).toBe(s.rows[0]!.note);
    await page.locator('#native').click(); await page.locator('#note').fill('Bad\tcontrol'); await page.locator('#selectOutput').click();
    expect(await page.locator('#note-error').textContent()).toContain(COPY.descriptionControls);
    const bad: Selection = structuredClone(s); bad.rows[0]!.note = '\u200b'; await load(page, bad);
    expect(await page.locator('#message').textContent()).toContain(COPY.invalid); expect(await page.locator('#note').inputValue()).toBe('Bad\tcontrol');
  } finally { await context.close(); }
});
it('shows seeded marks unapproved, preserves later edits and refuses delayed or foreign partials', async () => {
  const original: Framing = { version: 1, kind: 'photo-crop-framing', job: view.binding, photos: view.photos.map(p => ({ id: p.id, sourceSha256: p.sha256,
    width: p.width, height: p.height, orientation: 1, grant: false, scope: '  Supplied\r\n<script>words</script>  ', regions: [{ left: 5.125, top: 2, right: 70, bottom: 60 }], focus: { x: 40.125, y: 30 }, margin: 3 })) };
  const seeded: View = { ...view, draft: { version: 1, kind: 'photo-crop-draft-seed', renderPath: '/test/render', framingPath: '/test/framing', priorJobPath: '/test/job',
    priorJob: 'a'.repeat(64), priorRender: 'b'.repeat(64), priorImplementation: 'c'.repeat(64), framingSha256: 'd'.repeat(64), priorJobSchema: 1, priorRenderSchema: 1,
    priorFramingSchema: 1, absentPriorPhotos: [], rows: original.photos.map(frame => ({ id: frame.id, reason: 'matched-unapproved', frame })) } };
  await writeFile(join(root, 'seeded.html'), html(seeded)); const context = await browser.newContext({ offline: true, acceptDownloads: true }), page = await context.newPage();
  try {
    await page.goto(pathToFileURL(join(root, 'seeded.html')).href); await page.waitForFunction(() => document.querySelector<HTMLImageElement>('#photo')!.style.width);
    expect(await page.locator('#draftSummary').textContent()).toContain(COPY.draftSummary);
    expect(await page.locator('#draftState').textContent()).toBe(COPY.draftReasons['matched-unapproved']);
    expect(await page.locator('#grant').isChecked()).toBe(false);
    expect(framing(await download(page, '#download'), view.binding, view.photos)).toEqual(original);
    await page.locator('#grant').check(); const granted = framing(await download(page, '#save'), view.binding, view.photos); expect(granted.photos[0]!.grant).toBe(true);
    await load(page, granted); expect(await page.locator('#grant').isChecked()).toBe(true);
    await page.locator('#coordinates summary').click(); await page.locator('#coordinate-left').fill('9');
    await load(page, original); expect(await page.locator('#message').textContent()).toBe(COPY.pending); expect(await page.locator('#coordinate-left').inputValue()).toBe('9');
    await page.locator('#discardRectangle').click();
    await page.evaluate(() => {
      const read = File.prototype.text;
      File.prototype.text = function () { return new Promise<string>(resolve => { Object.assign(window, { finishTestRead: async () => resolve(await read.call(this)) }); }); };
    });
    await page.locator('#loadFile').setInputFiles({ name: 'partial.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(granted)) });
    await page.waitForFunction(() => 'finishTestRead' in window);
    await page.locator('#scope').fill('Subsequent edit');
    await page.evaluate(() => (window as unknown as { finishTestRead: () => Promise<void> }).finishTestRead());
    await page.waitForFunction(() => !document.querySelector<HTMLInputElement>('#loadFile')!.value);
    expect(await page.locator('#message').textContent()).toBe(COPY.importInterrupted);
    expect(await page.locator('#scope').inputValue()).toBe('Subsequent edit'); expect(await page.locator('#grant').isChecked()).toBe(false);
  } finally { await context.close(); }
});
