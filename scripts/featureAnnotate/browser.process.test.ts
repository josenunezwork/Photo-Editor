import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdtemp, realpath, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Context, Draft, Item } from './contract';
import { html } from './html';
import { COPY } from './copy';
const item: Item = { id: 'A', photo: 'photo.jpg', title: 'Test object', labels: ['Upper detail', 'Lower detail'], sourceSha256: 'a'.repeat(64), sourceBytes: 100,
  width: 1969, height: 2560, format: 'jpeg', previewSha256: 'b'.repeat(64), previewBytes: 100, side: 960,
  placement: { scale: 3 / 8, translateX: 110, translateY: 0, left: 110, top: 0, right: 848.375, bottom: 960 } };
const ctx: Context = { edition: 'c'.repeat(64), manifestDigest: 'd'.repeat(64), designer: 'QA only', license: 'Supplied', items: [item] };
let browser: Browser, root: string, url: string, serial = 0;
async function downloaded(page: Page): Promise<Draft> {
  const promise = page.waitForEvent('download'); await page.locator('#save').click(); const download = await promise;
  const p = join(root, `download-${serial++}.json`); await download.saveAs(p); return JSON.parse(await readFile(p, 'utf8')) as Draft;
}
async function point(page: Page, x: number, y: number) {
  return page.locator('#surface').evaluate((e, p) => {
    const m = (e as unknown as SVGSVGElement).getScreenCTM()!;
    return { x: m.a * p.x + m.c * p.y + m.e, y: m.b * p.x + m.d * p.y + m.f };
  }, { x: 110 + x * 3 / 8, y: y * 3 / 8 });
}
async function reveal(page: Page, x: number, y: number) {
  await page.locator('#viewport').scrollIntoViewIfNeeded(); const p = await point(page, x, y);
  await page.locator('#viewport').evaluate((e, p) => { const b = e.getBoundingClientRect(); e.scrollLeft += p.x - b.x - e.clientWidth / 2; e.scrollTop += p.y - b.y - e.clientHeight / 2; }, p);
}
async function box(page: Page, touch = false) {
  await page.locator('#tool-box').click(); await reveal(page, 1000, 1400);
  const a = await point(page, 1120 - .35, 1475 - .35), b = await point(page, 960 + .35, 1325 + .35);
  if (touch) {
    const session = await page.context().newCDPSession(page);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [a] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [b] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await session.detach();
  } else { await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y); await page.mouse.up(); }
  const d = await downloaded(page); expect(d.rows[0]!.features[0].region).toEqual({ left: 960, top: 1325, right: 1120, bottom: 1475 });
}
beforeAll(async () => {
  root = await mkdtemp(join(await realpath(tmpdir()), 'feature-annotate-browser-'));
  const image = Buffer.from(encodeRgba8Png({ width: 960, height: 960, data: new Uint8Array(960 * 960 * 4).fill(255) }));
  await writeFile(join(root, 'index.html'), html(ctx, [image])); url = pathToFileURL(join(root, 'index.html')).href;
  browser = await chromium.launch({ headless: true });
});
afterAll(async () => { await browser?.close(); if (root) await rm(root, { recursive: true, force: true }); });
describe('offline browser geometry and state', () => {
  it('uses the painted SVG transform at fit, native, zoom, padding and letterboxing', async () => {
    const context = await browser.newContext({ offline: true, viewport: { width: 1440, height: 1100 } }), page = await context.newPage();
    const errors: string[] = [], remote: string[] = []; page.on('pageerror', e => errors.push(e.message)); page.on('request', r => { if (!/^(file|data):/u.test(r.url())) remote.push(r.url()); });
    await page.goto(url);
    for (const zoom of ['fit', 'native', 'zoom']) { await page.locator('#' + zoom).click(); await box(page); }
    await page.locator('#surface').evaluate(e => { (e as unknown as SVGSVGElement).style.width = '650px'; (e as unknown as SVGSVGElement).style.height = '440px'; });
    await box(page);
    const before = await downloaded(page); await page.locator('#tool-box').click(); await reveal(page, 100, 1400);
    const a = await point(page, -100, 1400), b = await point(page, 100, 1450);
    await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y); await page.mouse.up();
    expect(await downloaded(page)).toEqual(before);
    expect(await page.locator('#save-status').textContent()).toBe(COPY.download);
    await page.locator('#tool-box').click(); const c = await point(page, 99.65, 1449.65), d = await point(page, -100, 1325.35);
    await page.mouse.move(c.x, c.y); await page.mouse.down(); await page.mouse.move(d.x, d.y); await page.mouse.up();
    expect((await downloaded(page)).rows[0]!.features[0].region).toEqual({ left: 0, top: 1325, right: 100, bottom: 1450 });
    expect(errors).toEqual([]); expect(remote).toEqual([]); await context.close();
  });
  it('supports DPR2 touch, orientation changes, keyboard nudges and safe cancellation', async () => {
    const context = await browser.newContext({ offline: true, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const page = await context.newPage(); await page.goto(url); await box(page, true);
    const before = await downloaded(page); await page.setViewportSize({ width: 844, height: 390 }); expect(await downloaded(page)).toEqual(before);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.locator('#tool-anchor').click(); await reveal(page, 1036, 1400); const p = await point(page, 1036.5, 1400.5);
    await page.touchscreen.tap(p.x, p.y); expect((await downloaded(page)).rows[0]!.features[0].anchor).toEqual({ x: 1036, y: 1400 });
    await page.locator('#details > summary').click();
    await page.locator('#nudge').selectOption('anchor'); await page.locator('#surface').focus(); await page.locator('#surface').press('ArrowRight'); await page.locator('#surface').press('Shift+ArrowDown');
    expect((await downloaded(page)).rows[0]!.features[0].anchor).toEqual({ x: 1037, y: 1410 });
    await page.locator('#confirm-feature').check(); await page.locator('#tool-pan').click();
    expect(await page.locator('#active').textContent()).toContain(COPY.direction('pan', true, true, true));
    expect(await page.locator('#message').isVisible()).toBe(false);
    const stable = await downloaded(page);
    await page.locator('#tool-anchor').click(); await reveal(page, 1040, 1420); const q = await point(page, 1040, 1420);
    const session = await context.newCDPSession(page); await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [q] });
    await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await session.detach();
    expect(await downloaded(page)).toEqual(stable);
    await page.locator('#tool-anchor').click(); await reveal(page, 1120, 1400); const edge = await point(page, 1120.5, 1400.5); await page.touchscreen.tap(edge.x, edge.y);
    expect(await downloaded(page)).toEqual(stable);
    await page.locator('#tool-pan').click(); await page.locator('#viewport').scrollIntoViewIfNeeded();
    const panStart = await page.evaluate(() => ({ page: window.scrollY, viewport: document.getElementById('viewport')!.scrollTop }));
    const hit = await page.locator('#surface').boundingBox();
    const pan = await context.newCDPSession(page);
    await pan.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: hit!.x + hit!.width / 2, y: hit!.y + hit!.height * .7 }] });
    for (const fraction of [.6, .5, .4, .3]) await pan.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: hit!.x + hit!.width / 2, y: hit!.y + hit!.height * fraction }] });
    await pan.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await pan.detach();
    await page.waitForFunction(before => window.scrollY !== before.page || document.getElementById('viewport')!.scrollTop !== before.viewport, panStart, { timeout: 2000 });
    expect(await downloaded(page)).toEqual(stable);
    await context.close();
  });
  it('keeps caret and pending work; refuses invalid imports; requires explicit replacement after async reads', async () => {
    const context = await browser.newContext({ offline: true, viewport: { width: 1440, height: 1100 } });
    const page = await context.newPage(); await page.goto(url); await page.locator('#details > summary').click(); await page.locator('#centered').click();
    await page.locator('#title').fill('Partial '); await page.locator('#title').press('End'); await page.locator('#title').press('X');
    expect(await page.locator('#title').evaluate(e => (e as HTMLInputElement).selectionStart)).toBe(9);
    const baseline = await downloaded(page); const p = join(root, 'import.json'); await writeFile(p, JSON.stringify(baseline));
    await page.reload(); await page.locator('#load').setInputFiles(p); await page.locator('#replace-dialog').waitFor(); await page.locator('#replace').click();
    expect(await downloaded(page)).toEqual(baseline);
    const bads = [JSON.stringify({ ...baseline, edition: '0'.repeat(64) }), JSON.stringify({ ...baseline, finished: true }),
      JSON.stringify(baseline).replace('"version":1', '"version":1,"version":1'), JSON.stringify({ ...baseline, execute: 'script' }),
      JSON.stringify({ ...baseline, rows: [] })];
    for (const value of bads) {
      await writeFile(p, value); await page.locator('#load').setInputFiles(p);
      await page.waitForFunction(prefix => document.getElementById('message')!.textContent!.startsWith(prefix), COPY.invalid);
      expect(await downloaded(page)).toEqual(baseline);
    }
    await writeFile(p, JSON.stringify(baseline));
    await page.evaluate(() => {
      const original = File.prototype.arrayBuffer;
      File.prototype.arrayBuffer = async function () {
        await new Promise<void>(resolve => { Object.assign(window, { releaseAnnotationRead: resolve }); });
        return original.call(this);
      };
    });
    await page.locator('#load').setInputFiles(p); await page.locator('#title').fill('Changed during read');
    await page.evaluate(() => (window as unknown as { releaseAnnotationRead(): void }).releaseAnnotationRead());
    await page.locator('#replace-dialog').waitFor(); expect(await page.locator('#replace-dialog').getAttribute('data-edits-during-read')).toBe('true');
    await page.locator('#keep').click(); expect(await page.locator('#title').inputValue()).toBe('Changed during read');
    await context.close();
  });
});

describe('fit-first workspace', () => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
    it(`fits the entire painted frame and exposes local refusals at ${viewport.width}`, async () => {
      const context = await browser.newContext({ offline: true, viewport }), page = await context.newPage();
      await page.goto(url);
      async function bounds() {
        return page.evaluate(() => {
          const stage = document.getElementById('viewport')!, surface = document.getElementById('surface')!, frame = document.getElementById('boundary')!.getBoundingClientRect();
          const painted = surface.getBoundingClientRect(), b = stage.getBoundingClientRect();
          return { top: painted.top, bottom: painted.bottom, frameInside: frame.left >= b.left && frame.right <= b.right && frame.top >= b.top && frame.bottom <= b.bottom,
            horizontal: stage.scrollWidth - stage.clientWidth, vertical: stage.scrollHeight - stage.clientHeight, body: document.body.scrollWidth,
            scroll: [stage.scrollLeft, stage.scrollTop], header: document.querySelector('header')!.getBoundingClientRect().height };
        });
      }
      const initial = await bounds();
      expect(initial.top).toBeLessThanOrEqual(viewport.width === 390 ? 235 : 200);
      expect(initial.bottom).toBeLessThan(viewport.height); expect(initial.frameInside).toBe(true);
      expect(initial.horizontal).toBe(0); expect(initial.vertical).toBe(0); expect(initial.body).toBe(viewport.width); expect(initial.header).toBeLessThan(50);
      expect(await page.locator('.detail:visible').count()).toBe(0);
      expect(await page.locator('#save-status').textContent()).toBe(COPY.initial);
      await page.locator('#native').click();
      await page.locator('#viewport').evaluate(e => { e.scrollLeft = e.scrollWidth; e.scrollTop = e.scrollHeight; });
      await page.locator('#fit').click(); expect(await bounds()).toEqual(initial);
      for (const id of ['confirm-feature', 'confirm-product', 'attest', 'finish']) {
        await page.locator('#' + id).click();
        const feedback = await page.locator('#message').evaluate(e => ({ top: e.getBoundingClientRect().top, bottom: e.getBoundingClientRect().bottom,
          focused: document.activeElement === e, live: e.getAttribute('aria-live'), text: e.textContent }));
        expect(feedback.focused).toBe(true); expect(feedback.live).toBe('polite'); expect(feedback.text).toBeTruthy();
        expect(feedback.top).toBeGreaterThanOrEqual(0); expect(feedback.bottom).toBeLessThanOrEqual(viewport.height);
        expect(await page.locator('input[type=checkbox]:checked').count()).toBe(0);
      }
      await context.close();
    });
  }
  it('tracks save state once, preserves matching imports, and disarms drawing after resize', async () => {
    const context = await browser.newContext({ offline: true, viewport: { width: 1440, height: 900 } }), page = await context.newPage();
    await page.goto(url); await box(page);
    await page.locator('#title').fill('Edited object'); expect(await page.locator('#save-status').textContent()).toBe(COPY.unsaved);
    const stable = await downloaded(page); expect(await page.locator('#save-status').textContent()).toBe(COPY.download);
    await page.locator('#tool-box').click(); const start = await point(page, 900, 1300);
    await page.mouse.move(start.x, start.y); await page.mouse.down();
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForFunction(() => document.getElementById('tool-pan')!.getAttribute('aria-pressed') === 'true');
    await page.mouse.up(); expect(await downloaded(page)).toEqual(stable);
    expect(await page.locator('#surface').evaluate(e => getComputedStyle(e).touchAction)).toBe('auto');
    const importPath = join(root, 'fit-import.json'); await writeFile(importPath, JSON.stringify(stable));
    await page.reload(); await page.locator('#load').setInputFiles(importPath); await page.locator('#replace').click();
    expect(await page.locator('#save-status').textContent()).toBe(COPY.loaded); expect(await downloaded(page)).toEqual(stable);
    await writeFile(importPath, JSON.stringify({ ...stable, edition: '0'.repeat(64) })); await page.locator('#load').setInputFiles(importPath);
    await page.waitForFunction(text => document.getElementById('message')!.textContent === text, COPY.invalid + COPY.stale);
    expect(await downloaded(page)).toEqual(stable);
    await page.locator('#title').fill('Further edit'); expect(await page.locator('#save-status').textContent()).toBe(COPY.unsaved);
    await context.close();
  });
});
