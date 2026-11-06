import { describe, expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { PNG } from 'pngjs';
import { proof, seal } from './proof';
import { CHANNELS, TARGETS, SIZES, digest, type Plan, type SourceRecord } from './contract';

const source: SourceRecord = { version: 1, catalog: '/synthetic-catalog', catalogApproval: 'a'.repeat(64), catalogPlanSha256: 'b'.repeat(64),
  treeSha256: 'c'.repeat(64), fontSha256: 'd'.repeat(64), productField: 'product', priceField: 'price', rows: [] };
const plan: Plan = { version: 1, request: { catalog: source.catalog, brand: { name: 'Test', accent: '#28544c', priceLabel: 'Price' },
  productField: 'product', priceField: 'price', allowHeld: false }, sourceSha256: digest(source), files: [], pages: [{ page: 1, rowIds: ['R001'] }],
  rows: [{ row: 1, id: 'R001', sku: 'SKU', product: 'Keyboard preview', price: '12.00', status: 'included', reasons: [],
    cells: TARGETS.map(target => ({ target, status: 'ready' })) }] };
const syntheticImages = Object.fromEntries(CHANNELS.map(channel => {
  const image = new PNG(SIZES[channel]); image.data.fill(Buffer.from([100, 120, 140, 255]));
  return [channel, PNG.sync.write(image)];
}));

describe('painted preview keyboard focus', () => {
  it('preserves the frozen v1 proof and approval bytes', () => {
    expect(digest(proof(plan, source, 1))).toBe('b319bf6f764a02b0dd0b3e9d6f4f5e8cd8b102a330acd4f57f5ff182ffe342ed');
    expect(seal(plan, source, 1).approval).toBe('b3771c290320628d75df5efb2847791bef79196c60e7f03ec5adf40c08ff5a81');
  });
  it.each([{ width: 390, height: 844 }, { width: 1440, height: 1000 }])('paints all four outer edges at $width px using native Tab', async viewport => {
    const input = process.env.CAMPAIGN_FOCUS_PLAN, output = process.env.CAMPAIGN_FOCUS_EVIDENCE;
    const currentPlan: Plan = input ? JSON.parse(await readFile(join(input, 'private/plan.json'), 'utf8')) : plan;
    const currentSource: SourceRecord = input ? JSON.parse(await readFile(join(input, 'private/source.json'), 'utf8')) : source;
    const previews = currentPlan.rows.flatMap(row => CHANNELS.filter(channel => row.cells.some(c => c.target === channel && c.status === 'ready')).map(channel => ({ row, channel })));
    expect(previews.length).toBeGreaterThan(0);
    const server = createServer(async (request, response) => {
      const path = new URL(request.url!, 'http://localhost').pathname;
      if (path === '/proof-1.html' || path === '/proof-2.html') {
        response.setHeader('Content-Type', 'text/html; charset=utf-8');
        response.end(proof(currentPlan, currentSource, path === '/proof-1.html' ? 1 : 2));
      } else if (currentPlan.rows.some(r => CHANNELS.some(channel => path === `/public/${channel}/${r.id}.png`))) {
        response.setHeader('Content-Type', 'image/png');
        try { response.end(input ? await readFile(join(input, path.slice(1))) : syntheticImages[path.split('/')[2]!]!); }
        catch { response.statusCode = 404; response.end(); }
      } else { response.statusCode = 404; response.end(); }
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    const address = server.address(); if (!address || typeof address === 'string') throw new Error('missing-test-port');
    const browser = await chromium.launch({ headless: true });
    const receipts = [];
    try {
      for (const version of [1, 2] as const) {
        const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
        await page.goto(`http://127.0.0.1:${address.port}/proof-${version}.html`);
        await page.locator('img').evaluateAll(async elements => {
          await Promise.all(elements.map(async element => { const image = element as HTMLImageElement; image.loading = 'eager'; await image.decode(); }));
        });
        for (const { row, channel } of previews) {
          const selector = `#promotion-${row.row} a[href="public/${channel}/${row.id}.png"]:has(img)`;
          const anchor = page.locator(selector);
          let tabs = 0;
          while (!(await anchor.evaluate(element => element === document.activeElement)) && tabs < 1000) {
            await page.keyboard.press('Tab'); tabs++;
          }
          expect(tabs).toBeLessThan(1000);
          await anchor.locator('img').evaluate(async image => { await (image as HTMLImageElement).decode(); });
          await anchor.evaluate(element => {
            const rect = element.getBoundingClientRect(); window.scrollTo(0, rect.top + scrollY - (innerHeight - rect.height) / 2);
          });
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
          const state = await anchor.evaluate(element => {
            const rect = element.getBoundingClientRect(), style = getComputedStyle(element);
            return { focused: element === document.activeElement, focusVisible: element.matches(':focus-visible'), display: style.display,
              outline: style.outline, offset: style.outlineOffset, scrollY, x: rect.x, y: rect.y, width: rect.width, height: rect.height,
              image: element.querySelector('img')!.getBoundingClientRect().toJSON(), textDisplay: getComputedStyle(element.nextElementSibling!.querySelector('a')!).display,
              navDisplay: getComputedStyle(document.querySelector('nav a')!).display };
          });
          expect(state.focused && state.focusVisible).toBe(true);
          expect(state.display).toBe(version === 2 ? 'block' : 'inline');
          expect(state.textDisplay).toBe('inline'); expect(state.navDisplay).toBe('inline-block');
          expect(state.width).toBe(state.image.width); expect(state.height).toBe(state.image.height);
          const focused = await page.screenshot();
          await page.keyboard.press('Tab');
          expect(await anchor.evaluate(element => element === document.activeElement)).toBe(false);
          expect(await page.locator(':focus').getAttribute('href')).toBe(`public/${channel}/${row.id}.png`);
          await page.evaluate(y => window.scrollTo(0, y), state.scrollY);
          await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())));
          const blurred = await page.screenshot();
          const a = PNG.sync.read(focused), b = PNG.sync.read(blurred);
          expect([a.width, a.height]).toEqual([b.width, b.height]);
          const rgba = (image: PNG, x: number, y: number): number[] => [...image.data.subarray((y * image.width + x) * 4, (y * image.width + x) * 4 + 4)];
          const sides = ['top', 'right', 'bottom', 'left'] as const;
          const samples = sides.flatMap(side => [0.25, 0.5, 0.75].map(fraction => {
            const x = Math.round(side === 'left' ? state.x - 5 : side === 'right' ? state.x + state.width + 5 : state.x + state.width * fraction);
            const y = Math.round(side === 'top' ? state.y - 5 : side === 'bottom' ? state.y + state.height + 5 : state.y + state.height * fraction);
            return { side, x, y, focused: rgba(a, x, y), blurred: rgba(b, x, y) };
          }));
          const painted = samples.filter(s => s.focused.slice(0, 3).every(v => v === 255) && s.blurred.slice(0, 3).every(v => v < 250));
          let paintedOuterPixels = 0;
          for (let y = Math.floor(state.y) - 8; y <= Math.ceil(state.y + state.height) + 8; y++) {
            for (let x = Math.floor(state.x) - 8; x <= Math.ceil(state.x + state.width) + 8; x++) {
              if (x >= state.x && x < state.x + state.width && y >= state.y && y < state.y + state.height) continue;
              if (rgba(a, x, y).slice(0, 3).every(v => v === 255) && rgba(b, x, y).slice(0, 3).every(v => v < 250)) paintedOuterPixels++;
            }
          }
          const name = `${viewport.width}-v${version}-${row.id}-${channel}`;
          if (output) {
            await mkdir(output, { recursive: true });
            await writeFile(join(output, `${name}-focused.png`), focused); await writeFile(join(output, `${name}-blurred.png`), blurred);
          }
          receipts.push({ name, viewport, browser: browser.version(), nativeTabs: tabs, state, paintedOuterSamples: painted.length, paintedOuterPixels, samples });
          if (output) await writeFile(join(output, `keyboard-${viewport.width}.json`), JSON.stringify(receipts, null, 2) + '\n');
          expect(painted, JSON.stringify(samples)).toHaveLength(version === 2 ? 12 : 0);
          if (version === 2) expect(paintedOuterPixels).toBeGreaterThan(2 * (state.width + state.height));
          else expect(paintedOuterPixels).toBe(0);
          for (const sample of samples) expect(sample.blurred).toEqual([38, 38, 43, 255]);
        }
        await page.close();
      }
      if (output) await writeFile(join(output, `keyboard-${viewport.width}.json`), JSON.stringify(receipts, null, 2) + '\n');
    } finally { await browser.close(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())); }
  }, 60_000);
});
