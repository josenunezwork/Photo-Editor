/**
 * How well does the app bring an old print back? A good photo gets scratches, a fold, stains, faded colors or an album page
 * around it by program, is opened in the running app and repaired with Restore Old Photo as its window opens (the same
 * command, the same values), and compared with the photo as it was. No model judges, nothing leaves this computer.
 *   npx vite-node scripts/score/old.ts -- --url http://127.0.0.1:5173/    every case, first the table, last one line of JSON
 *   … --half work | count      one half; look at the pictures of the work half only
 *   … --only <text>            cases whose name matches this pattern
 *   … --out <folder>           writes each case as pictures (was, damaged, now) and what `--read` needs
 *   … --read <folder>          judges an earlier run again, without a browser
 *   … --pages 2                windows side by side
 *   … --browser <address>      a browser that already runs (its debugging address), which has the app in its cache
 * Needs a development server and the demo photos (`GIMPSHOP_FILM_PHOTOS`, see scripts/readme-film/photos.ts).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { deflateSync, inflateSync } from 'node:zlib';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { oldCases, type OldCase } from './oldCases';
import { cutOutComplaint, judgeOld, oldComplaint, type Judged, type Small } from './oldJudge';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out');
/** The same folder as `scripts/readme-film/photos.ts`, which would load half the app for this one line. */
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
/** About as large as the photo stands on a screen. */
const EDGE = 1200;

/** Runs in the page: damages the photo at full size, opens it, and hands back how it was, where the damage lies and how it is. */
async function openDamaged({ bytes, one, edge }: { bytes: string; one: OldCase; edge: number }) {
  const { damagePrint } = (window as unknown as { oldDamage: typeof import('./oldDamage') }).oldDamage;
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(bytes), (letter) => letter.charCodeAt(0))]));
  const scale = one.long ? one.long / Math.max(bitmap.width, bitmap.height) : 1, width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d', { willReadFrequently: true })!;
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const done = damagePrint(pen.getImageData(0, 0, width, height), one), by = Math.min(1, edge / Math.max(width, height)), w = Math.round(width * by), h = Math.round(height * by);
  /** Means of the pixels, as a screen shows them; of the damage the strongest pixel counts. */
  const text = (small: Uint8Array): string => { let letters = ''; for (let at = 0; at < small.length; at += 0x8000) letters += String.fromCharCode(...small.subarray(at, at + 0x8000)); return btoa(letters); };
  const smaller = (data: Uint8ClampedArray | Uint8Array, channels: 1 | 4): string => {
    const small = new Uint8Array(w * h * channels);
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
      const x0 = Math.floor(x / by), x1 = Math.min(width, Math.max(x0 + 1, Math.floor((x + 1) / by))), y0 = Math.floor(y / by), y1 = Math.min(height, Math.max(y0 + 1, Math.floor((y + 1) / by)));
      for (let c = 0; c < channels; c += 1) {
        let sum = 0, most = 0;
        for (let j = y0; j < y1; j += 1) for (let i = x0; i < x1; i += 1) { const value = data[(j * width + i) * channels + c]!; sum += value; most = Math.max(most, value); }
        small[(y * w + x) * channels + c] = channels === 1 ? most : Math.round(sum / ((x1 - x0) * (y1 - y0)));
      }
    }
    return text(small);
  };
  pen.putImageData(new ImageData(new Uint8ClampedArray(done.photo.data), width, height), 0, 0);
  const jpeg = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  const answer = { width: w, height: h, full: { width, height }, was: smaller(done.was.data, 4), photo: smaller(done.photo.data, 4), cover: smaller(done.cover, 1) };
  await window.__gimpshopDriver!.seed!.openImage({ name: `${one.key}.jpg`, type: 'image/jpeg', bytes: jpeg });
  await window.__gimpshopDriver!.goto!('editor', { workspace: 'simple' });
  return answer;
}

const bytesOf = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64'));
const idle = (page: Page, quietMs = 150) => page.evaluate((quiet) => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: 15_000 }).catch(() => null), quietMs);

/** What one case left behind: enough to judge it again. */
interface Seen { readonly case: OldCase; readonly was: Small; readonly photo: Small; readonly now: Small; readonly cover: Uint8Array; readonly isCut: boolean; readonly isRepaired: boolean; readonly found: string; readonly seconds: number }
interface Result { readonly case: OldCase; readonly mark: 'right' | 'wrong' | 'stopped'; readonly why: string; readonly found: string; readonly judged: Judged | null; readonly seconds: number }

function resultOf({ case: one, was, photo, now, cover, isCut, isRepaired, found, seconds }: Seen): Result {
  const judged = isCut ? null : judgeOld(was, photo, now, cover);
  const why = one.kind === 'album page' ? cutOutComplaint(was, now, isCut) : judged ? oldComplaint(one.kind, judged) : 'a part of the photo is cut off';
  return { case: one, mark: why === null ? 'right' : isRepaired ? 'wrong' : 'stopped', why: why ?? '', found, judged, seconds };
}

function save(folder: string, { was, photo, now, cover, ...rest }: Seen): void {
  const head = Buffer.from(JSON.stringify({ ...rest, width: was.width, height: was.height, wide: now.width, high: now.height })), length = Buffer.alloc(4);
  length.writeUInt32LE(head.length);
  writeFileSync(join(folder, `${rest.case.key}.seen`), deflateSync(Buffer.concat([length, head, was.data, photo.data, now.data, cover]), { level: 1 }));
}
function load(file: string): Seen {
  const bytes = inflateSync(readFileSync(file)), end = 4 + bytes.readUInt32LE(0), { width, height, wide, high, ...rest } = JSON.parse(bytes.subarray(4, end).toString()) as Omit<Seen, 'was' | 'photo' | 'now' | 'cover'> & Record<'width' | 'height' | 'wide' | 'high', number>;
  let at = end;
  const next = (size: number): Uint8Array => new Uint8Array(bytes.subarray(at, at += size));
  const was = next(width * height * 4), photo = next(width * height * 4), now = next(wide * high * 4);
  return { ...rest, was: { width, height, data: was }, photo: { width, height, data: photo }, now: { width: wide, height: high, data: now }, cover: next(width * height) };
}

async function runCase(page: Page, one: OldCase): Promise<Result> {
  const opened = await page.evaluate(openDamaged, { bytes: readFileSync(join(photos, `${one.photo}.jpg`)).toString('base64'), one, edge: EDGE });
  await idle(page);
  const started = Date.now();
  const { receipt: answer } = await page.evaluate(async () => await window.gimpshopAutomation!.runEditorCommand({
    id: 'editor.image.restore-old-photo', parameters: { angle: true, dust: 100, lines: 100, stains: 100, contrast: 100, faded: 100, yellowing: 100, soft: 100, toning: 100, unsure: false },
  }) as unknown as { readonly receipt: { readonly status?: string; readonly reason?: string; readonly repaired?: readonly { readonly fault: string; readonly count?: number }[]; readonly left?: readonly { readonly fault: string }[] } });
  const seconds = (Date.now() - started) / 1000;
  await idle(page);
  const read = await page.evaluate((edge) => window.__gimpshopDriver!.photoPixels!(edge)!, EDGE), now: Small = { width: read.width, height: read.height, data: bytesOf(read.rgba) };
  const { width, height } = opened, was: Small = { width, height, data: bytesOf(opened.was) }, photo: Small = { width, height, data: bytesOf(opened.photo) }, cover = bytesOf(opened.cover);
  const size = await page.evaluate(() => { const { width, height } = window.__gimpshopDriver!.openDocument!()!; return { width, height }; });
  if (out) for (const [which, { width: w, height: h, data }] of Object.entries({ was, damaged: photo, now })) {
    const jpeg = await page.evaluate(({ w: across, h: down, rgba }) => {
      const canvas = Object.assign(document.createElement('canvas'), { width: across, height: down });
      canvas.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(atob(rgba), (letter) => letter.charCodeAt(0)), across, down), 0, 0);
      return canvas.toDataURL('image/jpeg', 0.92).split(',')[1]!;
    }, { w, h, rgba: Buffer.from(data).toString('base64') });
    writeFileSync(join(out, `${one.key}-${which}.jpg`), Buffer.from(jpeg, 'base64'));
  }
  const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true })), unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  await Promise.race([closing, unsaved.waitFor({ timeout: 15_000 }).then(() => unsaved.click()).catch(() => undefined)]);
  await closing;

  const found = [...(answer.repaired ?? []).map(({ fault, count }) => `${fault}${count === undefined ? '' : ` ${String(count)}`}`), ...(answer.left ?? []).map(({ fault }) => `(${fault})`)].join(', ') || answer.reason || answer.status || '';
  const seen: Seen = { case: one, was, photo, now, cover, isCut: size.width !== opened.full.width || size.height !== opened.full.height, isRepaired: Boolean(answer.repaired?.length), found, seconds };
  if (out) save(out, seen);
  return resultOf(seen);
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
  if (earlier) { report(cases.map(({ key }) => join(earlier, `${key}.seen`)).filter(existsSync).map((file) => resultOf(load(file)))); return; }
  const waiting = [...cases], results: Result[] = [];
  if (out) mkdirSync(out, { recursive: true });
  const running = option('--browser');
  const browser = running ? await chromium.connectOverCDP(running) : await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  try {
    const context = (running ? browser.contexts()[0] : undefined) ?? await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' }), origin = new URL(url).origin;
    await context.route((address) => address.protocol.startsWith('http') && address.origin !== origin, (route) => route.abort());
    const openPage = async (): Promise<Page> => {
      const page = await context.newPage();
      await page.goto(url, { waitUntil: 'commit' });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 90_000 });
      await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 60_000 }));
      await page.addScriptTag({ type: 'module', content: "import * as oldDamage from '/scripts/score/oldDamage.ts'; window.oldDamage = oldDamage;" });
      await page.waitForFunction(() => 'oldDamage' in window, undefined, { timeout: 20_000 });
      return page;
    };
    // The first window fills the cache for the others.
    const first = await openPage(), pages = new Set([first]);
    await Promise.all(Array.from({ length: Math.min(cases.length, Number(option('--pages') ?? 2)) }, async (_, index) => {
      let page = index ? await openPage() : first;
      pages.add(page);
      for (let one = waiting.shift(); one; one = waiting.shift()) {
        try { results.push(await runCase(page, one)); }
        catch (error) {
          console.error(`${one.key}: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
          results.push({ case: one, mark: 'stopped', why: 'the app did not answer', found: '', judged: null, seconds: 0 });
          await page.close(); pages.delete(page); page = await openPage(); pages.add(page);
        }
      }
    }));
    await Promise.all([...pages].map((page) => page.close()));
  } finally { await browser.close(); }
  results.sort((a, b) => a.case.key.localeCompare(b.case.key));
  report(results);
}
await main();
process.exit(0);
