/**
 * How well Move a Thing moves an object (and its shade) from Place A to Place B within the same photo, offline and free.
 *   npx vite-node scripts/score/move.ts -- --url http://127.0.0.1:8279/     all 68 cases, table + final JSON line
 *   … --half 'work' | 'count' | 'count 2' | 'count 3'   one part (only inspect pictures of `work`)
 *   … --only <regex>           cases matching `<photo> <surface> <ground> <light> <mount> <thing> [24mp] [overlap]`
 *   … --cases 0,1,3            specific case indices
 *   … --out <folder>           writes side-by-side pictures and `cases.json`
 *   … --read <folder>          reprints the table and JSON from an earlier `cases.json` without a browser
 *   … --pages 3                windows side by side
 *   … --patience 4             waits so many times as long, for a loaded machine
 * Needs a running dev server (`movePage.ts` runs in the page) and demo photos (`GIMPSHOP_FILM_PHOTOS`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { MOVE_CASES, type MoveCase } from './moveCases';
import { moveComplaints, SPLIT_FAULTS, type MoveFaults } from './moveMeasure';
import type * as MovePage from './movePage';
import { closePhoto, idle, option, reportMarks, type Mark } from './runInApp';

declare global { interface Window { __moveScore?: typeof MovePage } }

const url = option('--url') ?? 'http://127.0.0.1:5173/';
const only = option('--only');
const half = option('--half');
const out = option('--out');
const readDir = option('--read');
const caseIndices = option('--cases')?.split(',').map(Number);
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
/** On a loaded machine everything takes longer; that must not count as a miss. */
const patience = Number(option('--patience') ?? 1);
/** What was there a moment ago may close with the lift; without this the page waits its whole time for it. */
const GONE_SOON = 2_000;
const startedAll = Date.now();

interface MoveResult {
  readonly index: number;
  readonly case: MoveCase;
  readonly stopped: string | null;
  readonly askedFinder: boolean;
  readonly askedFill: boolean;
  readonly faults: MoveFaults | null;
  readonly seconds: number;
}

const caseTag = (one: MoveCase): string =>
  `${one.photo} ${one.surface} ${one.ground} ${one.light} ${one.mount} ${one.thing}${one.large ? ' 24mp' : ''}${one.overlap ? ' overlap' : ''}${one.long ? ' long' : ''}${one.scale && one.scale !== 1 ? ` scale${one.scale}` : ''}`;

/** What the app says while it waits for a press; the notice has a seat of its own, away from the photo. */
const hint = (page: Page) => page.evaluate(() => [...document.querySelectorAll('[role="status"], [role="alert"]')].map((one) => (one as HTMLElement).innerText.replace(/\s+/gu, ' ').trim()).filter(Boolean).join(' / '));

async function runCase(page: Page, one: MoveCase, index: number): Promise<MoveResult> {
  const begun = Date.now();
  const opened = await page.evaluate((arg) => window.__moveScore!.openCase(arg), { folder: '/__photos', one });
  await idle(page, 80);

  // Start Move a Thing the same way Edit ▸ Move a Thing… opens it for a person.
  await page.evaluate(() => window.__moveScore!.startMoveThing());
  const surface = page.locator('[aria-label="Move a thing"]');
  await surface.waitFor({ state: 'visible', timeout: 30_000 * patience });
  // Let openPhotoHere start before clicking.
  await page.waitForTimeout(80);

  const pt = await page.evaluate(([fx, fy]) => window.__gimpshopDriver!.photoPoint!(fx, fy), [...opened.clickA] as [number, number]);
  if (!pt) throw new Error('photoPoint returned null');
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.click(pt.x, pt.y);

  let askedFinder = false, askedFill = false;
  let stopped: string | null = null;
  const deadline = Date.now() + (one.large ? 150_000 : 75_000) * patience;

  while (Date.now() < deadline) {
    const done = await page.evaluate(() => {
      const doc = window.__gimpshopDriver?.openDocument?.();
      return Boolean(doc?.layers.some((l) => l.name === 'Moved Thing'));
    });
    if (done) break;

    // Offline first-day mode: decline optional download prompts so on-device fallback completes.
    const finderCard = page.locator('[aria-label="Object finder"]');
    if (await finderCard.isVisible().catch(() => false)) {
      askedFinder = true;
      await finderCard.getByRole('button', { name: 'Not Now', exact: true }).click({ timeout: GONE_SOON }).catch(() => undefined);
      await page.waitForTimeout(60);
      continue;
    }
    const fillCard = page.locator('[aria-label="Better fill"]');
    if (await fillCard.isVisible().catch(() => false)) {
      askedFill = true;
      await fillCard.getByRole('button', { name: 'Not Now', exact: true }).click({ timeout: GONE_SOON }).catch(() => undefined);
      await page.waitForTimeout(60);
      continue;
    }

    // Check if MoveThing finished with a refusal hint while no download card is asking.
    const surfaceVisible = await surface.isVisible().catch(() => false);
    if (surfaceVisible) {
      const text = await hint(page);
      // Every sentence of THING_REFUSAL_COPY ends in "try again".
      if (/Nothing stands out there|try again\./iu.test(text)) {
        // Double-check a model card didn't just mount on the same frame.
        await page.waitForTimeout(200);
        const cardNow = (await finderCard.isVisible().catch(() => false)) || (await fillCard.isVisible().catch(() => false));
        if (!cardNow) {
          stopped = text;
          await page.keyboard.press('Escape');
          break;
        }
      }
    }
    await page.waitForTimeout(50);
  }

  let faults: MoveFaults | null = null;
  if (!stopped) {
    const lifted = await page.evaluate(() => window.__gimpshopDriver?.openDocument?.()?.layers.some((l) => l.name === 'Moved Thing') ?? false);
    const putBack = lifted ? await page.evaluate(() => window.__moveScore!.putBackOff()) : 0;
    const moved = await page.evaluate(() => window.__moveScore!.moveThingToB());
    if (!moved.found) {
      stopped = `timed out waiting for Moved Thing: ${await hint(page)}`;
      await page.keyboard.press('Escape').catch(() => undefined);
    } else {
      await idle(page, 80);
      faults = await page.evaluate((off) => window.__moveScore!.measureNow(off), putBack);
    }
  }

  if (out) {
    const jpeg = await page.evaluate(() => window.__moveScore!.comparisonPicture());
    writeFileSync(join(out, `${String(index).padStart(2, '0')}-${one.half.replace(' ', '')}-${one.thing}.jpg`), Buffer.from(jpeg, 'base64'));
  }

  await page.evaluate(() => window.__moveScore!.clearActive());
  await closePhoto(page);
  const seconds = (Date.now() - begun) / 1000;
  const over = faults ? moveComplaints(faults) : [];
  console.error(`${String(index).padStart(2)} ${stopped ? 'stopped' : over.length ? 'wrong  ' : 'right  '} ${one.half.padEnd(7)} ${one.surface.padEnd(5)} ${one.ground.padEnd(9)} ${one.light.padEnd(5)} ${one.thing.padEnd(5)}${one.large ? ' 24MP' : '     '}${one.overlap ? ' ovlp' : '     '} (${seconds.toFixed(1)}s) ${stopped ?? (over.length ? over.join(',') : 'ok')}`);
  return { index, case: one, stopped, askedFinder, askedFill, faults, seconds };
}

function report(results: readonly MoveResult[], asked: number): void {
  const marked = results.map((r) => {
    const over = r.faults ? moveComplaints(r.faults) : [];
    const mark: Mark = r.stopped || !r.faults ? 'stopped' : over.length ? 'wrong' : 'right';
    return { ...r, over, mark };
  });
  const f = (v: number, d = 1) => v.toFixed(d).padStart(5);
  for (const r of marked) {
    const m = r.faults;
    const tags = [r.case.large ? '24MP' : '    ', r.case.overlap ? 'ovlp' : '    ', r.case.scale ? `${r.case.scale}x` : '    '].join(' ');
    const metrics = m
      ? `old${f(m.oldPlace)} scr${f(m.oldScrap)} sm${f(m.oldSeam)} grn${f(m.grain, 2)} | mis${f(m.missing * 100, 1)}% edg${f(m.edge)} | shM${f(m.shadeMiss, 2)} shE${f(m.shadeErr)} pale${f(m.pale)} out${f(m.outside)} | back${f(m.putBack, 0)} step${f(m.oldStep)}`
      : (r.stopped ?? 'stopped');
    const flags = [r.askedFinder ? 'noFinder' : '', r.askedFill ? 'noFill' : ''].filter(Boolean).join(',');
    console.log(`${String(r.index).padStart(2)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(7)} ${r.case.surface.padEnd(5)} ${r.case.ground.padEnd(9)} ${r.case.light.padEnd(5)} ${r.case.thing.padEnd(5)} ${tags} | ${metrics} | ${r.over.join(', ')}${flags ? ` [${flags}]` : ''} (${r.seconds.toFixed(1)}s)`);
  }

  // Breakdown by surface, ground, light, mount, size, overlap.
  const count = (some: typeof marked, mark: Mark) => some.filter((r) => r.mark === mark).length;
  console.log('\nBreakdown by slice:');
  const slices: readonly [string, (one: MoveCase) => boolean][] = [
    ['table', (c) => c.surface === 'table'],
    ['wall (hang)', (c) => c.surface === 'wall'],
    ['floor', (c) => c.surface === 'floor'],
    ['even ground', (c) => c.ground === 'even'],
    ['patterned', (c) => c.ground === 'patterned'],
    ['side light', (c) => c.light === 'side'],
    ['overhead light', (c) => c.light === 'above'],
    ['24 MP', (c) => Boolean(c.large)],
    ['overlap (0.5w)', (c) => Boolean(c.overlap)],
    ['scaled', (c) => Boolean(c.scale && c.scale !== 1)],
  ];
  for (const [label, pred] of slices) {
    const some = marked.filter((r) => pred(r.case));
    if (!some.length) continue;
    const w = some.filter((r) => r.case.half === 'work'), c = some.filter((r) => r.case.half === 'count');
    console.log(`  ${label.padEnd(16)} total ${String(count(some, 'right')).padStart(2)}/${String(some.length).padEnd(2)}  work ${String(count(w, 'right')).padStart(2)}/${String(w.length).padEnd(2)}  count ${String(count(c, 'right')).padStart(2)}/${String(c.length).padEnd(2)}  (wrong ${count(some, 'wrong')}, stopped ${count(some, 'stopped')})`);
  }

  const before = marked.filter((r) => r.mark !== 'stopped' && r.over.every((key) => SPLIT_FAULTS.includes(key)));
  console.log(`\nright without the two conditions ${SPLIT_FAULTS.join(', ')}: ${before.length} (${before.map((r) => r.index).join(' ')})`);
  reportMarks('move', marked.map((r) => ({ mark: r.mark, kind: r.case.surface, half: r.case.half })), asked);
}

async function main(): Promise<void> {
  if (readDir) {
    const loaded = JSON.parse(readFileSync(join(readDir, 'cases.json'), 'utf8')) as MoveResult[];
    report(loaded.sort((a, b) => a.index - b.index), loaded.length);
    return;
  }
  const chosen = MOVE_CASES.map((one, index) => ({ one, index })).filter(({ one, index }) =>
    (!half || one.half === half)
    && (!only || new RegExp(only, 'iu').test(caseTag(one)))
    && (!caseIndices || caseIndices.includes(index)),
  );
  if (out) mkdirSync(out, { recursive: true });
  // Interleave 24 MP cases with regular cases and cap concurrent 24 MP pages at 2 to avoid WebGL/CPU thrashing.
  const large = chosen.filter(({ one }) => one.large);
  const regular = chosen.filter(({ one }) => !one.large);
  const waiting: typeof chosen = [];
  for (let i = 0; i < Math.max(large.length, regular.length); i += 1) {
    if (i < large.length) waiting.push(large[i]!);
    if (i * 2 < regular.length) waiting.push(regular[i * 2]!);
    if (i * 2 + 1 < regular.length) waiting.push(regular[i * 2 + 1]!);
  }
  let largeInFlight = 0;
  const takeNext = (): (typeof chosen)[number] | undefined => {
    const idx = waiting.findIndex(({ one }) => !one.large || largeInFlight < 2);
    const pick = idx >= 0 ? idx : 0;
    return waiting.length ? waiting.splice(pick, 1)[0] : undefined;
  };
  const origin = new URL(url).origin;
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  const results: MoveResult[] = [];
  const fence = async (context: BrowserContext) => {
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
    await context.route('**/__photos/*', (route) => route.fulfill({ contentType: 'image/jpeg', body: readFileSync(join(photos, basename(new URL(route.request().url()).pathname))) }));
  };
  try {
    const pages = Math.min(waiting.length, Number(option('--pages') ?? 4));
    const openWorker = async () => {
      const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
      await fence(context);
      const page = await context.newPage();
      page.setDefaultTimeout(90_000 * patience);
      await page.goto(url, { waitUntil: 'commit' });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 180_000 * patience });
      await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 600_000 }));
      await page.evaluate(`import('/scripts/score/movePage.ts').then((mod) => { window.__moveScore = mod; })`);
      return { context, page };
    };
    // Warm Vite's module graph on the first page before starting parallel pages.
    const first = await openWorker();
    await Promise.all(Array.from({ length: pages }, async (_, slot) => {
      let worker = slot === 0 ? first : await openWorker();
      try {
        for (let next = takeNext(); next; next = takeNext()) {
          if (next.one.large) largeInFlight += 1;
          try {
            results.push(await runCase(worker.page, next.one, next.index));
          } catch (error) {
            const msg = error instanceof Error ? error.message.split('\n')[0]! : String(error);
            console.error(`${next.index} ${next.one.photo} ${next.one.thing}: error: ${msg}`);
            results.push({ index: next.index, case: next.one, stopped: `error: ${msg}`, askedFinder: false, askedFill: false, faults: null, seconds: 0 });
            await worker.context.close().catch(() => undefined);
            worker = await openWorker();
          } finally {
            if (next.one.large) largeInFlight -= 1;
          }
          if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
        }
      } finally {
        await worker.context.close().catch(() => undefined);
      }
    }));
  } finally {
    await browser.close();
  }
  results.sort((a, b) => a.index - b.index);
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
  report(results, chosen.length);
  console.error(`done in ${((Date.now() - startedAll) / 1000).toFixed(1)} s`);
}

await main();
process.exit(0);
