/**
 * How well the app mends what is soft, grainy, small or saved too often. A good photo is damaged by arithmetic, opened in the
 * running app, mended the way a person would find first (words to Ask, or Image Size), kept, and compared at full size with
 * the photo as it was. No model judges, nothing leaves this computer.
 *   npx vite-node scripts/score/detail.ts -- --url http://127.0.0.1:5173/      every case, first the table, last one line of JSON
 *   … --half work | count       one half; look at the pictures of the work half only
 *   … --only <text>             cases whose photo and damage match this pattern
 *   … --say "<words>"           these words for every case instead of its first way
 *   … --out <folder>            writes a part of each case (was, damaged, now) and `cases.json`
 *   … --read <folder>           the table of an earlier run, without a browser
 *   … --patience 5              waits five times as long before a case counts as stopped, for a machine that is busy
 *   … --pages 4                 windows side by side; with 1 the times are those of a person who does one thing
 * Needs a development server (`detailPage.ts` runs in the page) and the demo photos (`GIMPSHOP_FILM_PHOTOS`).
 * Large cases are 24 megapixels: the photo is laid out again and again, mirrored, so each pixel stays as sharp as a camera's.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { complaint } from './detailBar';
import { detailCases, FIRST_ROAD, type Case, type Road } from './detailCases';
import type { Reading } from './detailMeasure';
import type * as InPage from './detailPage';

declare global { interface Window { detailScore: typeof InPage } }

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out'), say = option('--say');
/** How many times longer than usual every wait may take, for a machine that is busy with other work. */
const patience = Number(option('--patience') ?? 1);
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const began = Date.now();

const idle = (page: Page, quietMs = 150) => page.evaluate(([quiet, limit]) => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: limit }).catch(() => null), [quietMs, 20_000 * patience] as const);

/** Says the words and keeps what Ask drafts. Null when it was kept; otherwise what Ask said instead. */
async function askFor(page: Page, words: string): Promise<string | null> {
  await page.locator('textarea[data-ask-composer="true"]').fill(words);
  await page.locator('[data-testid="drive-ask-send"]').click();
  const keep = page.getByRole('button', { name: 'Keep', exact: true }).first();
  let said = '';
  for (const start = Date.now(), quiet = { at: Date.now() }; Date.now() - start < 40_000 * patience; await page.waitForTimeout(60)) {
    if (await keep.isVisible() && await keep.isEnabled()) {
      const steps = await page.evaluate(() => window.__gimpshopDriver!.openDocument!()!.undo.length);
      await keep.click();
      await page.waitForFunction((had) => window.__gimpshopDriver!.openDocument!()!.undo.length > had, steps, { timeout: 60_000 * patience });
      return null;
    }
    const now = (await page.locator('[data-ask-reply="true"], [data-ask-question="true"]').allInnerTexts()).join(' / ').replace(/\s+/gu, ' ');
    const answered = await page.getByRole('button', { name: 'Ask Again', exact: true }).count();
    if (now !== said) { said = now; quiet.at = Date.now(); }
    if ((said || answered) && Date.now() - quiet.at > 1500 * patience) break;
  }
  return said || 'no answer';
}

interface Result { readonly index: number; readonly case: Case; readonly road: Road; readonly answer: string | null; readonly before: Reading; readonly after: Reading | null; readonly seconds: number; readonly still: number }

const NOT_READ: Reading = { edges: 0, texture: 0, invented: 0, grain: 0, blotches: 0, specks: 0, halo: 0, color: 0, apart: 0 };

async function runCase(page: Page, one: Case, index: number): Promise<Result> {
  const road: Road = say ? { say } : FIRST_ROAD[one.kind];
  const opened = await page.evaluate((given) => window.detailScore.openDamaged(given), { photo: readFileSync(join(photos, `${one.photo}.jpg`)).toString('base64'), one, seed: index * 7919 + 1 });
  await idle(page);
  await page.evaluate(() => { window.detailScore.watch(); });
  const started = Date.now();
  let answer: string | null = null;
  if (road === 'image size') {
    answer = await page.evaluate(async ({ width, height }) => {
      const run = await window.gimpshopAutomation!.runEditorCommand({ id: 'editor.image.image-size', parameters: { width, height, keepShape: false, pixels: 'detail' } }) as unknown as { status?: string; message?: string };
      return window.__gimpshopDriver!.openDocument!()!.width === width ? null : run.message ?? run.status ?? 'not enlarged';
    }, opened);
  } else answer = await askFor(page, road.say);
  await idle(page, 100);
  const seconds = (Date.now() - started) / 1000, still = await page.evaluate(() => window.detailScore.stoodStill());
  const after = answer === null ? await page.evaluate(() => window.detailScore.readNow()) : null;
  if (out) for (const [name, jpeg] of Object.entries(await page.evaluate(() => window.detailScore.pictures()))) writeFileSync(join(out, `${String(index).padStart(3, '0')}-${name}.jpg`), Buffer.from(jpeg, 'base64'));
  // The photo is closed again: a hundred large ones do not fit into one window.
  const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true }));
  const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  await Promise.race([closing, unsaved.waitFor({ timeout: 15_000 * patience }).then(() => unsaved.click()).catch(() => null)]);
  await closing;
  return { index, case: one, road, answer, before: opened.before, after, seconds, still };
}

async function main(): Promise<void> {
  const earlier = option('--read');
  if (earlier) { report(JSON.parse(readFileSync(join(earlier, 'cases.json'), 'utf8')) as Result[]); return; }
  const waiting = detailCases().map((one, index) => ({ one, index })).filter(({ one }) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(`${one.photo} ${one.kind}${one.large ? ' large' : ''}`)));
  if (out) mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  const results: Result[] = [];
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    context.setDefaultTimeout(30_000 * patience);
    const origin = new URL(url).origin;
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
    const openPage = async () => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'commit' });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 90_000 * patience });
      await page.evaluate((limit) => window.__gimpshopDriver!.ready!({ timeoutMs: limit }), 60_000 * patience);
      // As text, because vite-node would rewrite the import for itself.
      await page.evaluate(`import('/scripts/score/detailPage.ts').then((all) => { window.detailScore = all; })`);
      return page;
    };
    await Promise.all(Array.from({ length: Math.min(waiting.length, Number(option('--pages') ?? 4)) }, async () => {
      let page = await openPage();
      console.error(`a window is ready after ${((Date.now() - began) / 1000).toFixed(0)} s`);
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        try { results.push(await runCase(page, next.one, next.index)); }
        catch (error) {
          // A case the app did not finish counts as stopped, not as a case less.
          const answer = `not finished: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`;
          console.error(`${String(next.index)} ${next.one.photo}, ${next.one.kind}: ${answer}`);
          results.push({ index: next.index, case: next.one, road: say ? { say } : FIRST_ROAD[next.one.kind], answer, before: NOT_READ, after: null, seconds: 0, still: 0 });
          await page.close(); page = await openPage();
        }
        if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
      }
    }));
  } finally { await browser.close(); }
  results.sort((a, b) => a.index - b.index);
  report(results);
  console.error(`done after ${((Date.now() - began) / 1000).toFixed(0)} s`);
}

type Mark = 'right' | 'wrong' | 'stopped';
function report(results: readonly Result[]): void {
  const marked = results.map((r) => { const why = r.after && complaint(r.case.kind, r.before, r.after); return { ...r, why, mark: (r.after === null ? 'stopped' : why ? 'wrong' : 'right') as Mark }; });
  const line = (d: Reading) => `${(d.edges * 100).toFixed(0).padStart(4)}${(d.texture * 100).toFixed(0).padStart(4)}${[d.invented, d.grain, d.blotches, d.specks, d.halo, d.color, d.apart].map((v) => v.toFixed(1).padStart(6)).join('')}`;
  console.log(`${' '.repeat(64)}edges, texture %, invented, grain, blotches, specks, halo, color, apart: damaged | now | seconds, longest standstill`);
  for (const r of marked) console.log(`${String(r.index).padStart(3)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${(r.case.kind + (r.case.large ? ' L' : '')).padEnd(27)}${r.case.photo.replace('skin/', '').padEnd(20)}${line(r.before)} |${r.after ? line(r.after) : ''} |${r.seconds.toFixed(1).padStart(5)}${(r.still / 1000).toFixed(1).padStart(5)} | ${r.why ?? r.answer ?? ''}`);
  const count = (some: typeof marked, mark: Mark) => some.filter((r) => r.mark === mark).length;
  console.log(`\n${'damage'.padEnd(26)}${['cases', 'right', 'wrong', 'stopped'].map((head) => head.padStart(8)).join('')}   work  count  worse than nothing`);
  for (const kind of [...new Set(marked.map((r) => r.case.kind))]) {
    const some = marked.filter((r) => r.case.kind === kind), part = (which: string) => { const of = some.filter((r) => r.case.half === which); return `${String(count(of, 'right'))}/${String(of.length)}`.padStart(7); };
    console.log(`${kind.padEnd(26)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map((value) => String(value).padStart(8)).join('')}${part('work')}${part('count')}${String(some.filter((r) => r.after && r.after.apart > r.before.apart).length).padStart(8)}`);
  }
  const sum = (some: typeof marked) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  console.log(JSON.stringify({ area: 'detail', ...sum(marked), ...Object.fromEntries((['work', 'count'] as const).map((which) => [which, sum(marked.filter((r) => r.case.half === which))])) }));
}
await main();
process.exit(0);
