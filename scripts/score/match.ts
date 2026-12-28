/**
 * How well the app makes many photos look like one set. Six photos that are alike are harmed by known amounts, brought into
 * a project of the running app, mended the way a person would, kept, and compared with each other and with what they were.
 * No model judges, nothing leaves this computer.
 *   npx vite-node scripts/score/match.ts -- --url http://127.0.0.1:5173/      every set, first the table, last one line of JSON
 *   … --half work | count | pale | new | sealed   one part; never look at the pictures of the sealed sets
 *   … --only <text>            sets whose kind matches this pattern; --sets 3,14 names them by number
 *   … --road "<words to Ask>" | check | shop       another road than "make them all look the same"; several with / between them
 *   … --out <folder>           writes each set as pictures (was, harmed, now) and `sets.json`; --read <folder> prints that table again
 *   … --pages 4                windows side by side; --browser <address> uses a browser that already runs, and the
 *                              windows of the app that are open in it
 * Needs a development server and the demo photos (`GIMPSHOP_FILM_PHOTOS`, see scripts/readme-film/photos.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join } from 'node:path';
import { chromium, type BrowserContext, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { apart, AWAY, awayBy, complaints, picture, unlike, type Apart, type Unlike } from './matchMeasure';
import type { Built, Read, Scene } from './matchScene';
import { KINDS, matchCases, type Case } from './matchSets';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out'), numbers = option('--sets')?.split(',').map(Number);
const roads = (option('--road') ?? 'make them all look the same').split('/').map(one => one.trim());
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const EDGE = 400;

/** What the page needs beside its driver: the builder, the library and a saved photo's pixels. */
const IN_PAGE = `import { buildSet } from '/scripts/score/matchScene.ts';
import { useLibraryStore } from '/src/state/libraryStore.ts';
import { loadProjectDocumentFittedComposite } from '/src/lib/library/projectDocuments.ts';
const project = id => useLibraryStore.getState().projects.find(one => one.id === id);
const base64 = bytes => { let text = ''; for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(text); };
window.__score = {
  async open({ scene, edge }) {
    const built = await buildSet({ scene, folder: '/__photos', edge }), driver = window.__gimpshopDriver;
    const { projectId } = await driver.seed.project({ name: 'Set', files: built.map(one => one.file) });
    for (let left = 4; ; left -= 1) try { await driver.goto('project', { projectId, ask: 'open' }); break; } catch (error) { if (!left) throw error; }
    return { projectId, built: built.map(({ was, harmed, product }) => ({ was, harmed, product })) };
  },
  versions: id => project(id).documents.map(ref => ref.source.tileDocumentId).join(' '),
  async read({ id, edge }) {
    const titled = [...project(id).documents].sort((a, b) => a.title.localeCompare(b.title, 'en', { numeric: true }));
    return Promise.all(titled.map(async ref => { const { pixels } = await loadProjectDocumentFittedComposite(ref.source.tileDocumentId, edge); return { width: pixels.width, height: pixels.height, rgba: base64(new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength)) }; }));
  },
  close: id => useLibraryStore.getState().deleteProject?.(id),
};`;
interface InPage {
  open(o: { scene: Scene; edge: number }): Promise<{ projectId: string; built: Omit<Built, 'file'>[] }>;
  versions(id: string): string;
  read(o: { id: string; edge: number }): Promise<Read[]>;
}
declare global { interface Window { __score?: InPage } }

const settled = (page: Page, id: string, before: string) => page.waitForFunction(({ id, before }) => {
  const now = window.__score!.versions(id), mark = window as { __last?: [string, number] };
  if (now === before || /Keeping \d/u.test(document.body.innerText)) { delete mark.__last; return false; }
  if (mark.__last?.[0] !== now) mark.__last = [now, Date.now()];
  return Date.now() - mark.__last[1] > 700;
  // Large photos on a busy computer take minutes to keep, and a set given up on is a set not measured.
}, { id, before }, { timeout: 420_000, polling: 100 });

interface Went { readonly presses: number; readonly said: string }

/** Waits for the drafts on the grid and keeps them; null once kept, otherwise what the page says instead. */
async function keepDrafts(page: Page, id: string, heard: string[] = []): Promise<string | null> {
  const keep = page.getByRole('button', { name: /^Keep (?:All|\d+ Selected)$/u }).first();
  let said = '';
  for (let quiet = Date.now(), start = Date.now(); Date.now() - start < 120_000; await page.waitForTimeout(100)) {
    const text = (await page.locator('body').innerText()).replace(/\s+/gu, ' ');
    // While the page says it is at work the wait goes on: on a busy computer measuring alone can take half a minute.
    if (/Making drafts|Preparing|Checking these photos/u.test(text)) { quiet = Date.now(); continue; }
    if (await keep.isVisible() && await keep.isEnabled()) {
      if (Date.now() - quiet < 400) continue;
      const before = await page.evaluate(one => window.__score!.versions(one), id);
      heard.push(await reply(page));
      await keep.click();
      await settled(page, id, before);
      return null;
    }
    const now = /waiting for the image engine|No drafts were made[^.]*\.[^.]*\./u.exec(text)?.[0] ?? '';
    if (now !== said) { said = now; quiet = Date.now(); }
    if (Date.now() - quiet > (said ? 1200 : 30_000)) break;
  }
  return said || 'no answer';
}
const reply = async (page: Page) => (await page.locator('[data-ask-reply="true"], [data-ask-question="true"]').allInnerTexts()).join(' / ').replace(/\s+/gu, ' ');

/** The ways a person can take. Each ends with the photos kept, or says why not. */
async function mend(page: Page, id: string, road: string): Promise<Went> {
  const menu = async (name: RegExp) => { await page.getByRole('button', { name: 'Project options' }).click(); await page.getByRole('menuitem', { name }).click(); };
  if (road === 'shop') {
    await menu(/^Make Shop-Ready/u);
    await page.locator('[data-project-shop-ready="done"]').waitFor({ timeout: 90_000 });
    const said = (await page.getByRole('dialog').innerText()).replace(/\s+/gu, ' ');
    await page.getByRole('button', { name: 'Done' }).click();
    return { presses: 3, said };
  }
  if (road === 'check') {
    let presses = 0; const said: string[] = [], tried = new Set<string>();
    for (let round = 0; round < 7; round += 1) {
      await menu(/^Check Consistency/u); presses += 2;
      await page.locator('[data-consistency-check="done"]').waitFor({ timeout: 60_000 });
      const kinds = await page.locator('[data-consistency-fix]').evaluateAll(all => all.map(one => one.getAttribute('data-consistency-fix')!));
      said.push((await page.locator('[data-consistency-group] h3').allInnerTexts()).join(', '));
      const kind = kinds.find(one => !tried.has(one));
      if (!kind) { await page.getByRole('button', { name: 'Close', exact: true }).last().click(); break; }
      tried.add(kind);
      await page.locator(`[data-consistency-fix="${kind}"]`).click(); presses += 1;
      const why = await keepDrafts(page, id); presses += 1;
      if (why) said.push(`(${kind}: ${why})`);
      const done = page.getByRole('button', { name: /^(?:Done|Discard)$/u }).first();
      if (await done.isVisible()) await done.click();
    }
    return { presses, said: said.join(' | ') };
  }
  await page.locator('textarea[data-ask-composer="true"]').fill(road);
  await page.locator('[data-testid="drive-ask-send"]').click();
  const heard: string[] = [], why = await keepDrafts(page, id, heard);
  return { presses: why ? 1 : 2, said: [why, ...heard, await reply(page)].filter(Boolean).join(': ') };
}

interface Result { readonly road: string; readonly index: number; readonly case: Case; readonly before: Unlike; readonly after: Unlike; readonly photos: readonly (Apart | null)[]; readonly changed: readonly boolean[]; readonly strangerMoved: number; readonly away?: ReturnType<typeof awayBy>; readonly went: Went; readonly seconds: number }

async function runCase(page: Page, one: Case, index: number, road: string): Promise<Result> {
  const { projectId, built } = await page.evaluate(o => window.__score!.open(o), { scene: one.scene, edge: EDGE });
  await page.waitForTimeout(600);
  const first = (await page.evaluate(id => window.__score!.versions(id), projectId)).split(' '), started = Date.now();
  const went = await mend(page, projectId, road), seconds = (Date.now() - started) / 1000;
  const last = (await page.evaluate(id => window.__score!.versions(id), projectId)).split(' ');
  const now = await page.evaluate(o => window.__score!.read(o), { id: projectId, edge: EDGE });
  const compare = (reads: readonly Read[]) => built.map((b, i) => b.product === null ? null : apart(picture(b.was), new Uint8Array(Buffer.from(b.product, 'base64')), picture(reads[i]!)));
  const harmed = compare(built.map(b => b.harmed)), mended = compare(now), set = (all: readonly (Apart | null)[]) => unlike(all.filter(p => p !== null));
  const strange = one.scene.shots.findIndex(shot => shot.stranger);
  let strangerMoved = 0;
  if (strange >= 0 && first[strange] !== last[strange]) {
    const was = picture(built[strange]!.harmed), is = picture(now[strange]!);
    if (was.width !== is.width || was.height !== is.height) strangerMoved = 255;
    else for (let i = 0; i < was.data.length; i += 1) strangerMoved += Math.abs(was.data[i]! - is.data[i]!) / was.data.length;
  }
  if (out) {
    const strip = await page.evaluate(({ rows }) => {
      const size = 400, canvas = Object.assign(document.createElement('canvas'), { width: size * 6, height: size * rows.length }), pen = canvas.getContext('2d')!;
      pen.fillStyle = '#fff'; pen.fillRect(0, 0, canvas.width, canvas.height); pen.imageSmoothingQuality = 'high';
      rows.forEach((row, y) => row.forEach((read, x) => {
        const from = Object.assign(document.createElement('canvas'), { width: read.width, height: read.height });
        from.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(atob(read.rgba), letter => letter.charCodeAt(0)), read.width, read.height), 0, 0);
        const scale = (size - 8) / Math.max(read.width, read.height), w = read.width * scale, h = read.height * scale;
        pen.drawImage(from, x * size + (size - w) / 2, y * size + (size - h) / 2, w, h);
      }));
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1]!;
    }, { rows: [built.map(b => b.was), built.map(b => b.harmed), now] });
    writeFileSync(join(out, `${String(index).padStart(2, '0')}${roads.length > 1 ? `-${road.replace(/\W+/gu, '-')}` : ''}.jpg`), Buffer.from(strip, 'base64'));
  }
  return { road, index, case: one, before: set(harmed), after: set(mended), photos: mended, changed: first.map((v, i) => v !== last[i]), strangerMoved, away: awayBy(harmed, mended), went, seconds };
}

type Mark = 'right' | 'wrong' | 'stopped';
function judge(r: Result): { mark: Mark; why: string[] } {
  if (!r.changed.some(Boolean)) return { mark: 'stopped', why: [r.went.said.slice(0, 90)] };
  const why = complaints(r.after);
  if (r.away && r.away.color > AWAY) why.push(`color put on photo ${r.away.photo.toString()}`);
  if (r.case.kind === 'a stranger') {
    if (r.strangerMoved > 1.5) why.push('stranger bent');
    else if (!/Photo 4|busy background/u.test(r.went.said)) why.push('stranger not named');
  }
  return { mark: why.length ? 'wrong' : 'right', why };
}

function report(all: readonly Result[]): void { for (const road of new Set(all.map(r => r.road))) reportRoad(road, all.filter(r => r.road === road)); }
function reportRoad(road: string, results: readonly Result[]): void {
  const marked = results.map(r => ({ ...r, ...judge(r) }));
  const n = (v: number, digits = 1) => v.toFixed(digits).padStart(5);
  for (const r of marked) {
    const u = r.mark === 'stopped' ? r.before : r.after;
    console.log(`${String(r.index).padStart(2)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(18)} ${r.case.mixed ? 'mixed' : 'same '} ${String(r.went.presses).padStart(2)}p ${n(r.seconds)}s | light${n(u.light)} tint${n(u.tint)} back${n(u.backdrop)} slope${n(u.slope)} size${n(u.size, 2)} place${n(u.place, 3)} turn${n(u.turn)} tones${n(u.tones, 2)} color${n(u.color, 2)} | off tint${n(u.wrongTint)} light${n(u.wrongLight)} found${n(u.found, 2)} shreds${n(u.shreds, 3)} patches${n(u.patches ?? 0, 3)} away color${n(r.away?.color ?? 0)} light${n(r.away?.light ?? 0)} | ${r.why.join(', ')}`);
  }
  const count = (some: typeof marked, mark: Mark) => some.filter(r => r.mark === mark).length;
  console.log(`\n${'harmed in'.padEnd(20)}${['sets', 'right', 'wrong', 'stopped'].map(head => head.padStart(8)).join('')}   work  count   pale    new sealed`);
  for (const kind of KINDS) {
    const some = marked.filter(r => r.case.kind === kind); if (!some.length) continue;
    const part = (which: string) => { const of = some.filter(r => r.case.half === which); return `${count(of, 'right').toString()}/${of.length.toString()}`.padStart(7); };
    console.log(`${kind.padEnd(20)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map(v => String(v).padStart(8)).join('')}${part('work')}${part('count')}${part('pale')}${part('new')}${part('sealed')}`);
  }
  const line = (some: typeof marked) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  console.log(JSON.stringify({ area: 'a set that looks alike', road, ...line(marked), ...Object.fromEntries((['work', 'count', 'pale', 'new', 'sealed'] as const).map(which => [which, line(marked.filter(r => r.case.half === which))])) }));
}

async function main(): Promise<void> {
  const earlier = option('--read');
  if (earlier) { report(earlier.split(',').flatMap(folder => JSON.parse(readFileSync(join(folder, 'sets.json'), 'utf8')) as Result[]).sort((a, b) => a.index - b.index)); return; }
  const waiting = matchCases().flatMap((one, index) => roads.map(road => ({ one, index, road }))).filter(({ one, index }) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(one.kind)) && (!numbers || numbers.includes(index)));
  // The large sets first, so that none of them runs alone at the end.
  waiting.sort((a, b) => b.one.scene.width - a.one.scene.width);
  if (out) mkdirSync(out, { recursive: true });
  const running = option('--browser'), origin = new URL(url).origin, results: Result[] = [];
  const browser = running ? await chromium.connectOverCDP(running) : await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  // Every window has a library of its own: in a shared one, adding photos in one window holds up the others.
  const fence = async (context: BrowserContext) => {
    await context.route(address => address.protocol.startsWith('http') && address.origin !== origin, route => route.abort());
    await context.route('**/__photos/*', route => route.fulfill({ contentType: 'image/jpeg', body: readFileSync(join(photos, basename(new URL(route.request().url()).pathname))) }));
  };
  const kept = running ? browser.contexts()[0]!.pages().filter(page => page.url().startsWith(origin)) : [];
  if (kept.length) await fence(browser.contexts()[0]!);
  const work = async (_: unknown, place: number) => {
      const old = kept[place], context = old ? null : await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
      if (context) await fence(context);
      const openPage = async (again = false) => {
        const page = old ?? await context!.newPage();
        page.setDefaultTimeout(120_000);
        if (old) { await page.setViewportSize({ width: 1440, height: 900 }); await page.emulateMedia({ colorScheme: 'dark' }); }
        if (!old || again) await page.goto(url, { waitUntil: 'commit' });
        await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 240_000 });
        await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 120_000 }));
        await page.addScriptTag({ type: 'module', content: IN_PAGE });
        await page.waitForFunction(() => window.__score !== undefined);
        return page;
      };
      let page = await openPage();
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        try {
          results.push(await runCase(page, next.one, next.index, next.road));
          // Each set is saved as it is measured, so that a run cut short keeps what it has.
          if (out) writeFileSync(join(out, 'sets.json'), JSON.stringify(results));
        }
        catch (error) {
          console.error(`${next.index.toString()} ${next.one.kind} (${next.road}): ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
          if (out) await page.screenshot({ path: join(out, `${next.index.toString()}-stuck.png`) }).catch(() => undefined);
          if (!old) await page.close();
          page = await openPage(true);
        }
      }
      await context?.close();
  };
  try { await Promise.all(Array.from({ length: Math.min(waiting.length, kept.length || Number(option('--pages') ?? 4)) }, work)); }
  finally { if (!running) await browser.close(); }
  results.sort((a, b) => a.index - b.index);
  if (out) writeFileSync(join(out, 'sets.json'), JSON.stringify(results));
  report(results);
}
await main();
process.exit(0);
