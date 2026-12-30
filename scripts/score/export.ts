// npx vite-node scripts/score/export.ts -- --url http://127.0.0.1:5173/
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { exportCases, SETTINGS, SIZES, type Case } from './exportCases';
import type * as InPage from './exportPage';
import type { Row } from './exportPage';
import { fileOf, option } from './runInApp';

declare global { interface Window { exportScore: typeof InPage } }

const SEEN = 1;
type Result = Row & { readonly case: Case };
type Mark = 'right' | 'wrong' | 'stopped';
const mark = ({ now, plain }: Result): Mark => !now ? 'stopped' : now.worst <= SEEN && (!plain || now.bytes <= plain.bytes || now.all < plain.all) ? 'right' : 'wrong';

type Size = (typeof SIZES)[number] | number;
function parseSizes(raw: string | undefined): Size[] {
  const parts = (raw ?? SIZES.join()).split(',').map((part) => part.trim()).filter(Boolean);
  if (!parts.length) throw new Error('Invalid --sizes: expected positive integers or "full".');
  return [...new Set(parts.map((part): Size => {
    if (part === 'full') return 'full';
    const size = Number(part);
    if (!Number.isInteger(size) || size <= 0) throw new Error(`Invalid --sizes entry "${part}": expected a positive integer or "full".`);
    return size;
  }))];
}
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out');
const sizes: Size[] = parseSizes(option('--sizes'));
const upscale = process.argv.includes('--upscale');
const settings = SETTINGS.filter((setting) => new RegExp(option('--settings') ?? '', 'u').test(`${setting.format} ${'quality' in setting ? String(Math.round(setting.quality * 100)) : ''}`));

async function main(): Promise<void> {
  const cases = exportCases.filter((one) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(one.name)));
  const waiting = [...cases], results: Result[] = [], began = Date.now();
  if (out) mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(headlessLaunchOptions({}));
  try {
    await Promise.all(Array.from({ length: Math.min(waiting.length, Number(option('--pages') ?? 8)) }, async () => {
      const page = await (await browser.newContext({ serviceWorkers: 'block' })).newPage(), empty = new URL('/export-score', url).href;
      await page.route(empty, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
      await page.goto(empty);
      // As text, because vite-node would rewrite the import for itself.
      await page.evaluate(`import('/scripts/score/exportPage.ts').then((all) => { window.exportScore = all; })`);
      for (let one = waiting.shift(); one; one = waiting.shift()) {
        const done = await page.evaluate((given) => window.exportScore.scoreCase(given), {
          photo: readFileSync(fileOf(one.photo)).toString('base64'), kind: one.kind, sizes, settings, sameLook: process.argv.includes('--same-look'), keep: out !== undefined, upscale,
        });
        for (const row of done.rows) results.push({ ...row, case: one });
        if (out) { const folder = join(out, one.name.replace(/\W+/gu, '-')); mkdirSync(folder, { recursive: true }); for (const { name, bytes } of done.files) writeFileSync(join(folder, name), Buffer.from(bytes, 'base64')); }
      }
    }));
  } finally { await browser.close(); }
  const sizeRank = (size: Size) => (size === 'full' ? Infinity : size);
  results.sort((a, b) => a.case.name.localeCompare(b.case.name) || sizeRank(a.size) - sizeRank(b.size) || a.setting.localeCompare(b.setting));
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results));
  report(results);
  console.error(`done after ${((Date.now() - began) / 1000).toFixed(0)} s`);
}

function report(results: readonly Result[]): void {
  const mean = (of: number[]) => of.length ? Math.exp(of.reduce((all, one) => all + Math.log(one), 0) / of.length) : NaN, percent = (v: number) => Number.isNaN(v) ? '    –' : `${((v - 1) * 100).toFixed(0)} %`.padStart(5);
  const line = (file: Row['now']) => file ? `${(file.bytes / 1000).toFixed(0).padStart(6)} kB ${file.seconds.toFixed(2)} s  all ${file.all.toFixed(2)} worst ${file.worst.toFixed(2)}` : 'not written';
  for (const r of results) if (process.argv.includes('--each') || mark(r) === 'wrong') console.log(`${mark(r).padEnd(8)}${r.case.name.padEnd(34)}${String(r.size).padEnd(5)} ${r.setting.padEnd(8)} ${line(r.now)}${r.plain ? ` | plain ${line(r.plain)}` : ''}${r.sameLook ? ` | same look ${percent(r.sameLook)}` : ''}`);
  console.log(`\n${'setting'.padEnd(10)}${'right wrong stopped'.padEnd(22)}bytes   same look (largest)   closer or as close   seconds, against a plain writer`);
  for (const setting of new Set(results.map((r) => r.setting))) {
    const some = results.filter((r) => r.setting === setting), against = some.filter((r) => r.now && r.plain), same = against.flatMap((r) => r.sameLook ?? []);
    const count = (which: Mark) => String(some.filter((r) => mark(r) === which).length).padStart(5), seconds = (which: 'now' | 'plain') => some.reduce((all, r) => all + (r[which]?.seconds ?? 0), 0).toFixed(1);
    console.log(`${setting.padEnd(10)}${count('right')} ${count('wrong')} ${count('stopped')}     ${percent(mean(against.map((r) => r.now!.bytes / r.plain!.bytes)))}   ${percent(mean(same))} (${percent(same.length ? Math.max(...same) : NaN)})   ${String(against.filter((r) => r.now!.all <= Math.max(r.plain!.all, 0.2)).length)} of ${String(against.length)}   ${seconds('now')} | ${seconds('plain')}`);
  }
  const sum = (some: readonly Result[]) => ({ of: some.length, right: some.filter((r) => mark(r) === 'right').length, wrong: some.filter((r) => mark(r) === 'wrong').length, stopped: some.filter((r) => mark(r) === 'stopped').length });
  console.log(JSON.stringify({ area: 'export', ...sum(results), work: sum(results.filter((r) => r.case.half === 'work')), count: sum(results.filter((r) => r.case.half === 'count')) }));
}
await main();
process.exit(0);
