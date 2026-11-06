import { mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { launchModuleBrowser } from '@/test/moduleBrowser';
import { decodeSource } from '../graphicsPack/decode';
import * as capture from './appearanceCapture';
import { prepareAppearance } from './appearanceMain';
import { APPEARANCE_COPY as COPY } from './appearanceCopy';
import { decisionTemplate } from './appearanceProof';
import { photo } from './fixtures.test-support';

afterEach(() => vi.restoreAllMocks());

describe('native Chromium appearance review', () => {
  it('requests only opened pairs, identifies controls, and exports only explicitly selected loaded candidates', async () => {
    const root = await mkdtemp(join(await realpath(tmpdir()), 'appearance-review-'));
    const input = join(root, 'input'), out = join(root, 'prepared');
    await mkdir(input);
    await writeFile(join(input, 'private-one.jpg'), photo()); await writeFile(join(input, 'private-two.jpg'), photo());
    await writeFile(join(input, 'held.jpg'), Buffer.from([255, 216, 255, 217])); await writeFile(join(input, 'skip.txt'), 'inert');
    const raster = await decodeSource(photo());
    vi.spyOn(capture, 'captureAppearance').mockResolvedValue({ ...raster, renderer: { browser: 'fixture-only', version: 'test', executableSha256: 'a'.repeat(64), playwright: 'test',
      platform: process.platform, arch: process.arch, flags: [], workerSha256: 'b'.repeat(64) } });
    const report = await prepareAppearance({ input, out, assumeSrgb: true, allowHeld: true });
    const candidates = report.rows.filter(row => row.status === 'candidate'), first = candidates[0]!, second = candidates[1]!;
    const browser = await launchModuleBrowser();
    try {
      for (const width of [1440, 390]) {
        const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: true, viewport: { width, height: 900 } });
        const page = await context.newPage(), requests: string[] = [];
        const cdp = await context.newCDPSession(page); await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
        page.on('request', request => requests.push(request.url()));
        await page.goto(pathToFileURL(join(out, 'review.html')).href);
        const save = async (name: string) => {
          const download = page.waitForEvent('download'); await page.getByRole('button', { name: COPY.save, exact: true }).click();
          const file = join(root, name); await (await download).saveAs(file); return JSON.parse(await readFile(file, 'utf8')) as ReturnType<typeof decisionTemplate>;
        };
        expect(await save(`unopened-${width}.json`)).toEqual(decisionTemplate(report));
        expect(requests.filter(url => url.endsWith('.png'))).toEqual([]);
        expect(requests.every(url => url.startsWith('file:'))).toBe(true);
        expect(await page.locator('article').count()).toBe(report.rows.length);
        expect(await page.getByText(COPY.skipped, { exact: false }).count()).toBe(1);
        for (const row of candidates) {
          const checkbox = page.getByRole('checkbox', { name: COPY.approvePhoto(row.id), exact: true });
          expect(await checkbox.count()).toBe(1); expect(await checkbox.isDisabled()).toBe(true); expect(await checkbox.isChecked()).toBe(false);
        }
        const summary = page.locator(`details[data-photo="${first.id}"] summary`);
        await summary.focus(); await page.keyboard.press('Enter');
        await page.waitForFunction(id => !(document.getElementById(id) as HTMLInputElement).disabled, first.id);
        expect(requests.filter(url => url.endsWith('.png'))).toEqual([pathToFileURL(join(out, first.display!)).href, pathToFileURL(join(out, first.candidate!)).href]);
        for (const [name, href] of [[COPY.sourcePhoto(first.id), first.display], [COPY.candidatePhoto(first.id), first.candidate]]) {
          expect(await page.getByRole('link', { name: name!, exact: true }).getAttribute('href')).toBe(href);
        }
        const checkbox = page.getByRole('checkbox', { name: COPY.approvePhoto(first.id), exact: true });
        expect(await checkbox.isChecked()).toBe(false); await checkbox.focus(); await page.keyboard.press('Space');
        const expected = decisionTemplate(report); expected.decisions[0]!.decision = 'approve';
        expect(await save(`selected-${width}.json`)).toEqual(expected);
        expect(await page.getByRole('checkbox', { name: COPY.approvePhoto(second.id), exact: true }).isDisabled()).toBe(true);
        expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false);
        await context.close();
      }
      const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: true });
      await context.route('**/deliverables/*.png', route => route.abort());
      const page = await context.newPage(); await page.goto(pathToFileURL(join(out, 'review.html')).href);
      await page.locator(`details[data-photo="${first.id}"] summary`).click();
      await page.getByText(COPY.failed, { exact: true }).waitFor();
      expect(await page.getByRole('checkbox', { name: COPY.approvePhoto(first.id), exact: true }).isDisabled()).toBe(true);
      const download = page.waitForEvent('download'); await page.getByRole('button', { name: COPY.save, exact: true }).click();
      const saved = join(root, 'failed.json'); await (await download).saveAs(saved);
      expect(JSON.parse(await readFile(saved, 'utf8'))).toEqual(decisionTemplate(report));
      await context.close();
    } finally { await browser.close(); await rm(root, { recursive: true, force: true }); }
  }, 60_000);
});
