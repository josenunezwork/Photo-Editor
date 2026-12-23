import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type Browser, type Page } from 'playwright';
import { mkdtemp, realpath, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import type { Context, Draft, Item } from './contract';
import { html } from './html';
import { COPY } from './copy';
const item: Item = { id: 'A', photo: 'photo.jpg', title: 'Test object', labels: ['Upper detail', 'Lower detail'], sourceSha256: 'a'.repeat(64), sourceBytes: 100,
  width: 1969, height: 2560, format: 'jpeg', previewSha256: 'b'.repeat(64), previewBytes: 100, side: 960,
  placement: { scale: 3 / 8, translateX: 110, translateY: 0, left: 110, top: 0, right: 848.375, bottom: 960 } };
const ctx: Context = { edition: 'c'.repeat(64), manifestDigest: 'd'.repeat(64), designer: 'QA only', license: 'Supplied', items: [item] };
let browser: Browser, root: string, url: string, serial = 0;
let nextDownload = 0;
async function downloaded(page: Page): Promise<Draft> {
  // Chromium limits automatic downloads to ten per second; pace snapshots, not editor input.
  await delay(Math.max(0, nextDownload - performance.now())); nextDownload = performance.now() + 150;
  const promise = page.waitForEvent('download', { timeout: 5000 }); await page.locator('#save').click();
  const download = await promise.catch(async () => { throw new Error(await page.locator('#message').textContent() ?? 'Missing download'); });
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

describe('layout gestures and resumable optional scope', () => {
  it('uses the current disclosure state to cancel pointer previews and preserves only an open layout mode', async () => {
    const context = await browser.newContext({ offline: true, viewport: { width: 1440, height: 900 } });
    const page = await context.newPage(); await page.goto(url);
    await page.locator('#layout > summary').click(); await page.locator('#add-frame').click(); await page.locator('#confirm-frame').check();
    await page.locator('#add-area').click(); await page.locator('#layout-center').click(); await page.locator('#confirm-protection').check();
    for (const open of [true, false]) for (const kind of ['frame', 'protection', 'box']) {
      if (!await page.locator('#layout').evaluate(e => (e as HTMLDetailsElement).open)) {
        await page.locator('#layout').evaluate(e => new Promise<void>(resolve => {
          e.addEventListener('toggle', () => resolve(), { once: true }); (e as HTMLDetailsElement).open = true;
        }));
      }
      await page.locator('#layout-target').selectOption(kind === 'frame' ? 'frame' : 'area-1');
      await page.locator('#layout-edge').selectOption('top');
      if (kind === 'box') await page.locator('#tool-box').click();
      const stable = await downloaded(page); await reveal(page, 1000, 1400);
      const a = await point(page, 900, 1300), b = await point(page, 1050, 1450);
      await page.mouse.move(a.x, a.y); await page.mouse.down(); await page.mouse.move(b.x, b.y);
      if (kind !== 'frame') expect(await page.locator('.draft-region').count()).toBe(1);
      else expect(await page.locator('.hero-frame').getAttribute('y')).not.toBe('0');
      if (open) {
        // A stale event payload must not override the actual open disclosure state.
        await page.locator('#layout').dispatchEvent('toggle', { oldState: 'open', newState: 'closed' });
      } else await page.locator('#layout').evaluate(e => new Promise<void>(resolve => {
        e.addEventListener('toggle', () => resolve(), { once: true }); (e as HTMLDetailsElement).open = false;
      }));
      expect(await page.locator('.draft-region').count()).toBe(0);
      expect(await page.locator('.hero-frame').getAttribute('y')).toBe('0');
      expect(await page.locator('#layout-edit').getAttribute('aria-pressed')).toBe(String(open && kind !== 'box'));
      expect(await page.locator('#layout-state').textContent()).toBe(open && kind !== 'box' ? COPY.layoutActive : COPY.layoutInactive);
      await page.mouse.up(); expect(await downloaded(page)).toEqual(stable);
    }
    await context.close();
  });
  for (const touch of [false, true]) it(`preserves a newer layout selection across the queued opening toggle (${touch ? 'phone' : 'desktop'})`, async () => {
    const context = await browser.newContext({ offline: true, viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
    const page = await context.newPage(); await page.goto(url);
    await page.locator('#details > summary').click();
    for (const [key, value] of Object.entries({ left: 960, top: 1325, right: 1120, bottom: 1475, x: 1036, y: 1400 })) await page.locator('#' + key).fill(String(value));
    await page.locator('#apply').click(); await page.locator('#confirm-feature').check();
    await page.locator('#layout > summary').click(); await page.locator('#add-frame').click();
    await page.locator('#layout-top').fill('1200'); await page.locator('#layout-apply').click(); await page.locator('#confirm-frame').check();
    const approved = await downloaded(page);
    await page.locator('#layout').evaluate(e => new Promise<void>(resolve => {
      e.addEventListener('toggle', () => resolve(), { once: true }); (e as HTMLDetailsElement).open = false;
    }));
    // Synchronous selection dispatch forces the native queued toggle to run after both changes.
    const afterOpen = await page.locator('#layout').evaluate(e => new Promise(resolve => {
      e.addEventListener('toggle', event => resolve({ trusted: event.isTrusted,
        active: document.getElementById('layout-edit')!.getAttribute('aria-pressed'), focus: document.activeElement?.id }), { once: true });
      (e as HTMLDetailsElement).open = true;
      const edge = document.getElementById('layout-edge') as HTMLSelectElement; edge.focus();
      for (const value of ['bottom', 'top']) { edge.value = value; edge.dispatchEvent(new Event('change', { bubbles: true })); }
    }));
    expect(afterOpen).toEqual({ trusted: true, active: 'true', focus: 'layout-edge' });
    expect(await page.locator('#layout-state').textContent()).toBe(COPY.layoutActive);
    expect(await downloaded(page)).toEqual(approved);
    await page.locator('#surface').focus(); await page.keyboard.press('ArrowRight'); expect(await downloaded(page)).toEqual(approved);
    await page.locator('#layout-top').fill('unfinished'); const pending = await downloaded(page);
    await page.locator('#surface').focus(); await page.keyboard.press('ArrowRight'); expect(await downloaded(page)).toEqual(pending);
    await page.locator('#layout-reset').click(); await page.locator('#confirm-frame').check();
    await page.locator('#layout-edit').click(); await page.keyboard.press('ArrowDown'); const changed = await downloaded(page);
    expect(changed.rows[0]!.heroFrame!.bounds).toEqual({ ...approved.rows[0]!.heroFrame!.bounds, top: 1201 });
    expect(changed.rows[0]!.features).toEqual(approved.rows[0]!.features);
    expect(changed.rows[0]!.heroFrame!.confirmation).toBeNull();
    await context.close();
  });
  for (const touch of [false, true]) it(`routes the visible layout edge to the photo keyboard without moving a confirmed feature (${touch ? 'phone' : 'desktop'})`, async () => {
    const context = await browser.newContext({ offline: true, viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
    const page = await context.newPage(); await page.goto(url);
    await page.locator('#details > summary').click();
    for (const [n, values] of [
      { left: 960, top: 1325, right: 1120, bottom: 1475, x: 1036, y: 1400 },
      { left: 1600, top: 1450, right: 1750, bottom: 1600, x: 1675, y: 1525 },
    ].entries()) {
      await page.locator('#features').selectOption(String(n));
      for (const [key, value] of Object.entries(values)) await page.locator('#' + key).fill(String(value));
      await page.locator('#apply').click(); await page.locator('#confirm-feature').check();
    }
    await page.locator('#features').selectOption('0'); await page.locator('#details > summary').click();
    await page.locator('#layout > summary').click(); await page.locator('#add-frame').click();
    await page.locator('#layout-top').fill('1200'); await page.locator('#layout-apply').click(); await page.locator('#confirm-frame').check();
    await page.locator('#confirm-product').check(); await page.locator('#attest').check();
    const finish = page.waitForEvent('download'); await page.locator('#finish').click(); await finish;
    const approved = await downloaded(page);
    await page.locator('#layout-body details > summary').click();
    expect(await page.locator('#layout-body').textContent()).toContain(COPY.layoutHelp);
    await page.locator('#layout-edge').focus();
    await page.locator('#layout-edge').selectOption('bottom'); await page.locator('#layout-edge').selectOption('top');
    expect(await page.locator('#layout-edge').evaluate(e => document.activeElement === e)).toBe(true);
    expect(await downloaded(page)).toEqual(approved);
    await page.locator('#zoom').focus(); await page.keyboard.press('Tab');
    expect(await page.locator('#surface').evaluate(e => document.activeElement === e)).toBe(true);
    await page.keyboard.press('ArrowDown'); const changed = await downloaded(page);
    expect(changed.rows[0]!.heroFrame!.bounds.top).toBe(1201);
    expect(changed.rows[0]!.features).toEqual(approved.rows[0]!.features);
    expect(changed.rows[0]!.heroFrame!.confirmation).toBeNull(); expect(changed.rows[0]!.confirmation).toBeNull();
    expect(changed.attestation).toBeNull(); expect(changed.finished).toBe(false);
    expect(await page.locator('#layout-edit').getAttribute('aria-pressed')).toBe('true');
    expect(await page.locator('#layout-state').textContent()).toBe(COPY.layoutActive);
    await page.locator('#confirm-frame').check(); await page.locator('#confirm-product').check(); await page.locator('#attest').check();
    const stable = await downloaded(page);
    await page.locator('#layout-edge').selectOption('top'); await page.locator('#surface').focus(); await page.keyboard.press('ArrowRight');
    expect(await downloaded(page)).toEqual(stable);
    await page.locator('#layout-top').fill('unfinished'); await page.locator('#surface').focus(); await page.keyboard.press('ArrowRight');
    const pending = await downloaded(page); expect(pending.rows[0]!.heroFrame!.numbers.top).toBe('unfinished');
    const file = join(root, `keyboard-partial-${touch}.json`); await writeFile(file, JSON.stringify(pending));
    await page.reload(); await page.locator('#load').setInputFiles(file); await page.locator('#replace').click();
    expect(await downloaded(page)).toEqual(pending); await page.locator('#layout > summary').click();
    expect(await page.locator('#layout-edge').inputValue()).toBe('top'); expect(await page.locator('#layout-target').inputValue()).toBe('frame');
    expect(await page.locator('#layout-edit').getAttribute('aria-pressed')).toBe('false');
    expect(await page.locator('#layout-state').textContent()).toBe(COPY.layoutInactive);
    await page.locator('#layout-top').focus(); await page.keyboard.press('ArrowDown');
    await page.locator('#add-area').focus(); await page.keyboard.press('ArrowDown'); expect(await downloaded(page)).toEqual(pending);
    await page.locator('#layout-reset').click(); await page.locator('#layout-edit').click(); await page.keyboard.press('ArrowDown');
    const resumed = await downloaded(page); expect(resumed.rows[0]!.heroFrame!.bounds.top).toBe(1202);
    await page.locator('#tool-pan').click(); await page.locator('#surface').focus(); await page.keyboard.press('ArrowDown');
    const feature = await downloaded(page); expect(feature.rows[0]!.features[0].region!.top).toBe(1326);
    expect(feature.rows[0]!.features[0].anchor!.y).toBe(1401); expect(feature.rows[0]!.heroFrame).toEqual(resumed.rows[0]!.heroFrame);
    await page.locator('#layout-edit').click(); await page.locator('#details > summary').click(); await page.locator('#nudge').selectOption('anchor');
    await page.locator('#surface').focus(); await page.keyboard.press('ArrowRight'); const anchor = await downloaded(page);
    expect(anchor.rows[0]!.features[0].anchor!.x).toBe(1037); expect(anchor.rows[0]!.features[0].region).toEqual(feature.rows[0]!.features[0].region);
    expect(anchor.rows[0]!.heroFrame).toEqual(resumed.rows[0]!.heroFrame);
    await page.locator('#layout-edge').selectOption('top'); await page.locator('#surface').focus(); await page.keyboard.press('ArrowUp');
    const back = await downloaded(page); expect(back.rows[0]!.heroFrame!.bounds.top).toBe(1201); expect(back.rows[0]!.features).toEqual(anchor.rows[0]!.features);
    await context.close();
  });
  it('arms the selected protected area, keeps an unfinished selection, and returns from movement to a frame edge', async () => {
    const context = await browser.newContext({ offline: true }), page = await context.newPage(); await page.goto(url);
    await page.locator('#details > summary').click(); await page.locator('#centered').click(); await page.locator('#confirm-feature').check();
    await page.locator('#layout > summary').click(); await page.locator('#add-frame').click(); await page.locator('#confirm-frame').check();
    for (let n = 0; n < 2; n++) { await page.locator('#add-area').click(); await page.locator('#layout-center').click(); }
    await page.locator('#confirm-protection').check(); const approved = await downloaded(page);
    await page.locator('#layout-target').selectOption('area-1'); await page.locator('#layout-edge').selectOption('move');
    await page.locator('#surface').focus(); await page.keyboard.press('Shift+ArrowRight'); const moved = await downloaded(page);
    expect(moved.rows[0]!.heroKeepClear!.regions[0]!.bounds!.left).toBe(approved.rows[0]!.heroKeepClear!.regions[0]!.bounds!.left + 10);
    expect(moved.rows[0]!.heroKeepClear!.regions[1]).toEqual(approved.rows[0]!.heroKeepClear!.regions[1]);
    expect(moved.rows[0]!.features).toEqual(approved.rows[0]!.features); expect(moved.rows[0]!.heroFrame).toEqual(approved.rows[0]!.heroFrame);
    await page.locator('#layout-target').selectOption('frame'); expect(await page.locator('#layout-edge').inputValue()).toBe('top');
    await page.locator('#surface').focus(); await page.keyboard.press('ArrowDown'); const framed = await downloaded(page);
    expect(framed.rows[0]!.heroFrame!.bounds.top).toBe(1); expect(framed.rows[0]!.heroKeepClear).toEqual(moved.rows[0]!.heroKeepClear);
    await page.locator('#add-area').click(); await page.locator('#layout-left').fill('1e++');
    const partial = await downloaded(page), file = join(root, 'keyboard-unfinished.json'); await writeFile(file, JSON.stringify(partial));
    await page.reload(); await page.locator('#load').setInputFiles(file); await page.locator('#replace').click(); await page.locator('#layout > summary').click();
    expect(await downloaded(page)).toEqual(partial); expect(await page.locator('#layout-target').inputValue()).toBe('area-3');
    await page.locator('#layout-edge').selectOption('bottom'); await page.locator('#surface').focus(); await page.keyboard.press('ArrowDown');
    const refused = await downloaded(page); expect(refused.rows[0]!.heroKeepClear).toEqual(partial.rows[0]!.heroKeepClear);
    expect(refused.rows[0]!.features).toEqual(partial.rows[0]!.features); expect(refused.rows[0]!.heroFrame).toEqual(partial.rows[0]!.heroFrame);
    await context.close();
  });
  for (const touch of [false, true]) it(`keeps the whole source with ${touch ? 'touch' : 'mouse'} frame and protection controls`, async () => {
    const context = await browser.newContext({ offline: true, viewport: touch ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: touch, isMobile: touch, deviceScaleFactor: touch ? 2 : 1 });
    const page = await context.newPage(); page.setDefaultTimeout(4000); await page.goto(url);
    const errors: string[] = []; page.on('pageerror', e => errors.push(e.message));
    await box(page, touch);
    expect(await page.locator('#tool-anchor').getAttribute('aria-pressed')).toBe('true');
    await reveal(page, 1036, 1400); const a = await point(page, 1036.5, 1400.5);
    if (touch) await page.touchscreen.tap(a.x, a.y); else await page.mouse.click(a.x, a.y);
    await page.locator('#confirm-feature').check(); const fact = (await downloaded(page)).rows[0]!.features[0].confirmation;
    expect(await page.locator('#tool-pan').getAttribute('aria-pressed')).toBe('true');
    expect(await page.locator('#active').textContent()).toContain(COPY.direction('pan', true, true, true));
    await page.locator('#layout > summary').click(); await page.locator('#add-frame').click();
    await reveal(page, 1000, 1200); const from = await point(page, 1000, 300), to = await point(page, 1000, 1200.5);
    if (touch) {
      const session = await context.newCDPSession(page);
      await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [to] });
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await session.detach();
    } else { await page.mouse.move(from.x, from.y); await page.mouse.down(); await page.mouse.move(to.x, to.y); await page.mouse.up(); }
    expect((await downloaded(page)).rows[0]!.heroFrame!.bounds.top).toBe(1200);
    expect(await page.locator('.discarded').count()).toBe(1);
    await page.locator('#confirm-frame').check();
    await page.locator('#layout-edit').click(); await page.locator('#surface').press('ArrowRight');
    expect(await page.locator('#confirm-frame').isChecked()).toBe(true); expect(await page.locator('#confirm-feature').isChecked()).toBe(true);
    await page.locator('#layout-edit').click(); await page.locator('#surface').press('ArrowDown');
    expect(await page.locator('#confirm-frame').isChecked()).toBe(false);
    await page.locator('#layout-top').fill('oops'); await page.locator('#layout-apply').click();
    expect(await page.locator('#message').textContent()).toContain(COPY.unsafe);
    await page.locator('#layout-edge').selectOption('bottom');
    const partial = await downloaded(page); expect(partial.rows[0]!.heroFrame!.numbers.top).toBe('oops');
    expect(partial.rows[0]!.features[0].confirmation).toBe(fact);
    const file = join(root, `layout-partial-${touch}.json`); await writeFile(file, JSON.stringify(partial));
    await page.reload(); await page.locator('#load').setInputFiles(file); await page.locator('#keep').click();
    expect(await page.locator('#frame-review').isVisible()).toBe(false);
    await page.locator('#load').setInputFiles(file); await page.locator('#replace').click();
    expect(await downloaded(page)).toEqual(partial); await page.locator('#layout > summary').click();
    expect(await page.locator('#layout-edge').inputValue()).toBe('bottom');
    expect(await page.locator('#layout-top').inputValue()).toBe('oops'); await page.locator('#layout-reset').click();
    await page.locator('#add-area').click();
    const unfinished = await downloaded(page); expect(unfinished.rows[0]!.heroKeepClear!.regions[0]!.bounds).toBeNull();
    await page.locator('#confirm-protection').click(); expect(await page.locator('#confirm-protection').isChecked()).toBe(false);
    await page.locator('#layout-center').click();
    for (const [k, v] of Object.entries({ left: 10, top: 1300, right: 11, bottom: 1301 })) await page.locator('#layout-' + k).fill(String(v));
    await page.locator('#layout-apply').click(); await page.locator('#confirm-protection').check();
    expect(await page.locator('#protection-approval').textContent()).toContain('[10, 1300, 11, 1301)');
    for (let n = 1; n < 8; n++) await page.locator('#add-area').click();
    expect(await page.locator('#add-area').isDisabled()).toBe(true);
    expect((await downloaded(page)).rows[0]!.heroKeepClear!.confirmation).toBeNull();
    await page.locator('#layout-remove').click(); await page.locator('#add-area').click();
    expect((await downloaded(page)).rows[0]!.heroKeepClear!.regions.at(-1)!.id).toBe('area-9');
    await page.locator('#remove-protection').click(); await page.locator('#layout-remove').click();
    const absent = await downloaded(page); expect(absent.rows[0]!.heroFrame).toBeUndefined(); expect(absent.rows[0]!.heroKeepClear).toBeUndefined();
    expect(absent.rows[0]!.features[0].confirmation).toBe(fact);
    await page.locator('#layout > summary').click(); await page.locator('#fit').click(); await page.evaluate(() => window.scrollTo(0, 0));
    expect(await page.locator('#surface').evaluate(e => e.getBoundingClientRect().bottom < window.innerHeight)).toBe(true);
    expect(errors).toEqual([]); await context.close();
  });
  it('preserves a confirmed feature on a perpendicular no-op arrow and saves invalid feature correction text', async () => {
    const context = await browser.newContext({ offline: true }), page = await context.newPage(); await page.goto(url);
    await page.locator('#details > summary').click(); await page.locator('#centered').click(); await page.locator('#confirm-feature').check();
    const before = await downloaded(page);
    await page.locator('#nudge').selectOption('right'); await page.locator('#surface').press('ArrowDown');
    expect(await downloaded(page)).toEqual(before);
    await page.locator('#x').fill('1e++'); await page.locator('#apply').click();
    const pending = await downloaded(page); expect(pending.rows[0]!.features[0].numbers.x).toBe('1e++');
    expect(pending.rows[0]!.features[0].region).toEqual(before.rows[0]!.features[0].region);
    await context.close();
  });
});
