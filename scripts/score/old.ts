/**
 * How well does the app bring an old print back? A good photo gets scratches, a fold, stains, faded colors or an album page
 * around it by program, is opened in the running app and repaired with Restore Old Photo as its window opens (the same
 * command, the same values), and compared with the photo as it was. No model judges, nothing leaves this computer.
 *   npx vite-node scripts/score/old.ts -- --url http://127.0.0.1:5173/    every case, first the table, last one line of JSON
 *   … --half work | count      one half; look at the pictures of the work half only
 *   … --only <text>            cases whose name matches this pattern
 *   … --out <folder>           writes each case as pictures (was, damaged, now, and one place of each at 100 percent) and what `--read` needs;
 *                              `oldFrame.ts` makes the second count of them: would you frame it?
 *   … --read <folder>          judges an earlier run again, without a browser
 *   … --pages 2                windows side by side
 *   … --browser <address>      a browser that already runs (its debugging address), which has the app in its cache
 * Needs a development server and the demo photos (`GIMPSHOP_FILM_PHOTOS`, see scripts/readme-film/photos.ts).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { oldCases, type OldCase } from './oldCases';
import { verdictOf, type Judged, type Small } from './oldJudge';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out');
/** The same folder as `scripts/readme-film/photos.ts`, which would load half the app for this one line. */
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
/** About as large as the photo stands on a screen. */
const EDGE = 1200;

/** The one place that is looked at in full size: so large, and where the most damage is. */
const NEAR = { width: 640, height: 860 } as const;

/** How long a window may take to come up: a busy computer needs minutes for the first. */
const PATIENCE = 420_000;

/** What the page holds of the case that is open. The pictures stay there: to send them out takes longer than to judge them. */
interface Opened { readonly full: { readonly width: number; readonly height: number }; readonly was: Small; readonly photo: Small; readonly cover: Uint8Array; readonly near: { readonly x: number; readonly y: number; readonly was: string; readonly damaged: string } | null }
type OldWindow = typeof window & { readonly oldDamage: typeof import('./oldDamage'); readonly oldJudge: typeof import('./oldJudge'); oldOpened: Opened };

/** Runs in the page: damages the photo at full size and opens it. */
async function openDamaged({ bytes, one, edge, near }: { bytes: string; one: OldCase; edge: number; near: typeof NEAR | null }): Promise<void> {
  const { oldDamage: { damagePrint }, oldJudge: { onScreen } } = window as OldWindow;
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0))]));
  const scale = one.long ? one.long / Math.max(bitmap.width, bitmap.height) : 1, width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const done = damagePrint(pen.getImageData(0, 0, width, height), one);
  pen.putImageData(new ImageData(new Uint8ClampedArray(done.photo.data), width, height), 0, 0);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  let place: Opened['near'] = null;
  if (near) {
    let most = -1, at = { x: 0, y: 0 };
    const wide = Math.min(near.width, width), high = Math.min(near.height, height);
    for (let y = 0; y <= height - high; y += Math.max(1, Math.min(high >> 2, height - high))) for (let x = 0; x <= width - wide; x += Math.max(1, Math.min(wide >> 2, width - wide))) {
      let sum = 0;
      for (let v = y; v < y + high; v += 4) for (let u = x; u < x + wide; u += 4) sum += Number(done.cover[v * width + u]! > 20);
      if (sum > most) { most = sum; at = { x, y }; }
    }
    const cut = async (data: Uint8ClampedArray | Uint8Array): Promise<string> => {
      const part = new OffscreenCanvas(wide, high);
      part.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), -at.x, -at.y);
      const letters = new Uint8Array(await (await part.convertToBlob({ type: 'image/jpeg', quality: 0.92 })).arrayBuffer());
      return btoa(Array.from(letters, (value) => String.fromCharCode(value)).join(''));
    };
    place = { ...at, was: await cut(done.was.data), damaged: await cut(done.photo.data) };
  }
  (window as OldWindow).oldOpened = { near: place, full: { width, height }, was: onScreen({ width, height, data: done.was.data }, edge), photo: onScreen({ width, height, data: done.photo.data }, edge), cover: onScreen({ width, height, data: done.cover }, edge, 1).data };
  await window.__gimpshopDriver!.seed!.openImage({ name: `${one.key}.jpg`, type: 'image/jpeg', bytes: jpeg });
  await window.__gimpshopDriver!.goto!('editor', { workspace: 'simple' });
}

/** Runs in the page: judges the photo as it is now, and packs what `--read` and the eye need when `isKept`. */
async function judgeOpened({ one, edge, near }: { one: OldCase; edge: number; near: typeof NEAR | null }) {
  const { oldOpened: { full, was, photo, cover, near: place }, oldJudge: { onScreen, verdictOf } } = window as OldWindow, driver = window.__gimpshopDriver!;
  // Read at full size and made smaller just as the photo before it: a quicker way picks single pixels out of the grain, and the rest of a large scan looks damaged.
  const size = driver.openDocument!()!, read = driver.photoPixels!(Math.max(size.width, size.height))!, isCut = size.width !== full.width || size.height !== full.height;
  const letterCodes = atob(read.rgba), pixels = new Uint8Array(letterCodes.length);
  for (let i = 0; i < pixels.length; i += 1) pixels[i] = letterCodes.charCodeAt(i);
  const now = onScreen({ width: read.width, height: read.height, data: pixels }, edge);
  const letters = async (blob: Blob): Promise<string> => new Promise((resolve) => { const reader = new FileReader(); reader.onload = () => resolve((reader.result as string).split(',')[1]!); reader.readAsDataURL(blob); });
  const verdict = verdictOf(one.kind, was, photo, now, cover, isCut);
  if (!near || !place) return { verdict, isCut, kept: null };
  const jpeg = async ({ width, height, data }: Small): Promise<string> => {
    const canvas = new OffscreenCanvas(width, height);
    canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(data), width, height), 0, 0);
    return letters(await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 }));
  };
  const part = new OffscreenCanvas(Math.min(near.width, read.width), Math.min(near.height, read.height));
  part.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(pixels), read.width, read.height), -Math.min(place.x, read.width - part.width), -Math.min(place.y, read.height - part.height));
  const nearNow = await letters(await part.convertToBlob({ type: 'image/jpeg', quality: 0.92 }));
  const raw = new Blob([was.data, photo.data, now.data, cover] as BlobPart[]).stream().pipeThrough(new CompressionStream('deflate'));
  return { verdict, isCut, kept: { width: was.width, height: was.height, wide: now.width, high: now.height, pixels: await letters(await new Response(raw).blob()), pictures: { was: await jpeg(was), damaged: await jpeg(photo), now: await jpeg(now), 'near-was': place.was, 'near-damaged': place.damaged, 'near-now': nearNow } } };
}

const idle = (page: Page, quietMs = 150) => page.evaluate((quiet) => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: 15_000 }).catch(() => null), quietMs);

interface Result { readonly case: OldCase; readonly mark: 'right' | 'wrong' | 'stopped'; readonly why: string; readonly found: string; readonly judged: Judged | null; readonly seconds: number }
/** What one case left behind beside its pixels: enough to judge it again. */
type Seen = Pick<Result, 'case' | 'found' | 'seconds'> & { readonly isCut: boolean; readonly isRepaired: boolean };
type Kept = Seen & Record<'width' | 'height' | 'wide' | 'high', number>;

const resultOf = ({ case: one, isRepaired, found, seconds }: Seen, { judged, why }: ReturnType<typeof verdictOf>): Result =>
  ({ case: one, mark: why === null ? 'right' : isRepaired ? 'wrong' : 'stopped', why: why ?? '', found, judged, seconds });

function readAgain(folder: string, key: string): Result {
  const seen = JSON.parse(readFileSync(join(folder, `${key}.json`), 'utf8')) as Kept, { width, height, wide, high } = seen, bytes = new Uint8Array(inflateSync(readFileSync(join(folder, `${key}.seen`))));
  let at = 0;
  const next = (size: number): Uint8Array => bytes.subarray(at, at += size);
  const was = { width, height, data: next(width * height * 4) }, photo = { width, height, data: next(width * height * 4) }, now = { width: wide, height: high, data: next(wide * high * 4) };
  return resultOf(seen, verdictOf(seen.case.kind, was, photo, now, next(width * height), seen.isCut));
}

async function runCase(page: Page, one: OldCase): Promise<Result> {
  await page.evaluate(openDamaged, { bytes: readFileSync(join(photos, `${one.photo}.jpg`)).toString('base64'), one, edge: EDGE, near: out ? NEAR : null });
  await idle(page);
  const started = Date.now();
  const { receipt: answer } = await page.evaluate(async () => await window.gimpshopAutomation!.runEditorCommand({
    id: 'editor.image.restore-old-photo', parameters: { angle: true, dust: 100, lines: 100, torn: 100, stains: 100, contrast: 100, faded: 100, yellowing: 100, soft: 100, toning: 100, unsure: false },
  }) as unknown as { readonly receipt: { readonly status?: string; readonly reason?: string; readonly repaired?: readonly { readonly fault: string; readonly count?: number }[]; readonly left?: readonly { readonly fault: string }[] } });
  const seconds = (Date.now() - started) / 1000;
  await idle(page);
  const { verdict, isCut, kept } = await page.evaluate(judgeOpened, { one, edge: EDGE, near: out ? NEAR : null });
  const found = [...(answer.repaired ?? []).map(({ fault, count }) => `${fault}${count === undefined ? '' : ` ${String(count)}`}`), ...(answer.left ?? []).map(({ fault }) => `(${fault})`)].join(', ') || answer.reason || answer.status || '';
  const seen: Seen = { case: one, isCut, isRepaired: Boolean(answer.repaired?.length), found, seconds };
  if (out && kept) {
    const { pixels, pictures, ...sizes } = kept;
    writeFileSync(join(out, `${one.key}.seen`), Buffer.from(pixels, 'base64'));
    writeFileSync(join(out, `${one.key}.json`), JSON.stringify({ ...seen, ...sizes } satisfies Kept));
    for (const [which, jpeg] of Object.entries(pictures)) writeFileSync(join(out, `${one.key}-${which}.jpg`), Buffer.from(jpeg, 'base64'));
  }
  return resultOf(seen, verdict);
}

/** Closes the photo again: eighty large ones do not fit into one window. False when the window does not answer. */
async function closed(page: Page): Promise<boolean> {
  const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true })).then(() => true, () => false);
  const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  void unsaved.waitFor({ timeout: 15_000 }).then(() => unsaved.click()).catch(() => undefined);
  return Promise.race([closing, page.waitForTimeout(20_000).then(() => false, () => false)]);
}

function report(results: readonly Result[]): void {
  const n = (value: number | undefined, digits = 1) => (value === undefined ? '–' : value.toFixed(digits)).padStart(6);
  for (const { case: one, mark, why, found, judged: j, seconds } of results) {
    console.log(`${mark.padEnd(7)} ${one.half.padEnd(5)} ${one.key.padEnd(42)}${one.long ? '24MP' : '    '}${one.mono ? ' bw' : '   '} left${n(j?.left, 2)} trace${n(j?.trace)}${n(j?.traces, 2)} rim${n(j?.rim)} away${n(j?.away)}${n(j?.lost, 2)} tone${n(j?.tone)} light${n(j?.light)} darks${n(j?.darks)} cast${n(j?.cast)} colorful${n(j?.colorful, 2)} ${seconds.toFixed(0).padStart(3)} s | ${why} | ${found}`);
  }
  const count = (some: readonly Result[], mark: Result['mark']) => some.filter((r) => r.mark === mark).length;
  const line = (some: readonly Result[]) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  const of = (which: string) => results.filter((r) => r.case.half === which);
  console.log(`\n${'damage'.padEnd(17)}${['cases', 'right', 'wrong', 'stopped', 'work', 'count'].map((head) => head.padStart(8)).join('')}`);
  for (const kind of new Set(results.map((r) => r.case.kind))) {
    const some = results.filter((r) => r.case.kind === kind), sum = line(some), part = (which: string) => { const own = of(which).filter((r) => r.case.kind === kind); return `${String(count(own, 'right'))}/${String(own.length)}`; };
    console.log(`${kind.padEnd(17)}${[sum.of, sum.right, sum.wrong, sum.stopped, part('work'), part('count')].map((value) => String(value).padStart(8)).join('')}`);
  }
  console.log(JSON.stringify({ area: 'old photos', ...line(results), work: line(of('work')), count: line(of('count')) }));
}

async function main(): Promise<void> {
  const cases = oldCases().filter((one) => (!half || one.half === half) && (!only || new RegExp(only, 'u').test(one.key))), earlier = option('--read');
  if (earlier) { report(cases.filter(({ key }) => existsSync(join(earlier, `${key}.json`))).map(({ key }) => readAgain(earlier, key))); return; }
  const waiting = [...cases], results: Result[] = [];
  if (out) mkdirSync(out, { recursive: true });
  const running = option('--browser');
  const browser = running ? await chromium.connectOverCDP(running) : await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  try {
    const context = (running ? browser.contexts()[0] : undefined) ?? await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' }), origin = new URL(url).origin;
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
    const openPage = async (): Promise<Page> => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'commit', timeout: PATIENCE });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: PATIENCE });
      await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 180_000 }));
      await page.addScriptTag({ type: 'module', content: "import * as oldDamage from '/scripts/score/oldDamage.ts'; import * as oldJudge from '/scripts/score/oldJudge.ts'; Object.assign(window, { oldDamage, oldJudge });" });
      await page.waitForFunction(() => 'oldJudge' in window, undefined, { timeout: PATIENCE });
      return page;
    };
    // The first window fills the cache for the others.
    const first = await openPage(), pages = new Set([first]);
    await Promise.all(Array.from({ length: Math.min(cases.length, Number(option('--pages') ?? 2)) }, async (_, index) => {
      // On a busy computer one more window may not come up. The others do its cases.
      let page = index ? await openPage().catch(() => null) : first;
      if (!page) return;
      pages.add(page);
      for (let one = waiting.shift(); one; one = waiting.shift()) {
        let isFine = true;
        try { results.push(await runCase(page, one)); isFine = await closed(page); }
        catch (error) {
          console.error(`${one.key}: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
          results.push({ case: one, mark: 'stopped', why: 'the app did not answer', found: '', judged: null, seconds: 0 });
          isFine = false;
        }
        if (!isFine) { await page.close(); pages.delete(page); page = await openPage().catch(() => null); if (!page) return; pages.add(page); }
      }
    }));
    await Promise.all([...pages].map((page) => page.close()));
    if (waiting.length) throw new Error('The app does not answer any more.');
  } finally { await browser.close(); }
  results.sort((a, b) => a.case.key.localeCompare(b.case.key));
  report(results);
}
await main();
process.exit(0);
