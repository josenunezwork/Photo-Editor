/**
 * How well the app mends color and light. A good photo is damaged by arithmetic, opened in the running app, mended the way
 * a person would find first (words to Ask, or a menu command), kept, and compared with the photo as it was. No model
 * judges, nothing leaves this computer.
 *   npx vite-node scripts/score/light.ts -- --url http://127.0.0.1:5173/       every case, first the table, last one line of JSON
 *   … --half work | count | new | auto | "auto work" | side | tints        one part; look at the pictures of the work parts only (`lightNewCases.ts`)
 *   … --only <text>             cases whose photo and fault match this pattern
 *   … --road "<words>" | "<words> > <button>" | editor.image.auto-color        one road for every case instead of its first one
 *   … --out <folder>            writes each case as pictures (was, damaged, now) and `cases.json`
 *   … --read <folder>          the table of an earlier run, without a browser
 *   … --pages 4                 windows side by side
 *   … --browser <address>       a browser that already runs (its debugging address): its windows stay open for the next run
 * Needs a development server and the demo photos (`GIMPSHOP_FILM_PHOTOS`, see scripts/readme-film/photos.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { FIRST_ROAD, lightCases, type Case, type Damage, type Road } from './lightCases';
import { newLightCases } from './lightNewCases';
import { tintCases } from './lightTintCases';
import { complaint, distance, type Distance, type Picture } from './lightMeasure';

const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
const url = option('--url') ?? 'http://127.0.0.1:5173/', only = option('--only'), half = option('--half'), out = option('--out'), given = option('--road');
/** The same folder as `scripts/readme-film/photos.ts`, which would load half the app for this one line. */
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const EDGE = 512;

/** Runs in the page: damages the photo in linear light at full size, rounds to 8 bits, opens it, and hands back how it was and how it is. */
async function openDamaged({ photo, name, damage, longEdge, edge, known }: { photo: string; name: string; damage: Damage; longEdge: number | null; edge: number; known: boolean }) {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(photo), letter => letter.charCodeAt(0))]));
  const scale = longEdge ? longEdge / Math.max(bitmap.width, bitmap.height) : 1;
  const width = Math.round(bitmap.width * scale), height = Math.round(bitmap.height * scale);
  const canvas = new OffscreenCanvas(width, height), context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.imageSmoothingQuality = 'high';
  context.drawImage(bitmap, 0, 0, width, height);
  bitmap.close();
  const jpeg = async () => new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
  const driver = window.__gimpshopDriver!;
  const read = async (title: string) => {
    await driver.seed!.openImage({ name: title, type: 'image/jpeg', bytes: await jpeg() });
    return driver.photoPixels!(edge)!;
  };
  const was = known ? null : await read(`${name} before.jpg`);
  const image = context.getImageData(0, 0, width, height), pixels = image.data;
  const linear = Float64Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  const encoded = Uint8ClampedArray.from({ length: 16385 }, (_, i) => { const v = i / 16384; return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055); });
  const light = [0, 1, 2].map(c => linear.map(v => v ** (damage.power?.[c] ?? 1) * (damage.gain?.[c] ?? 1) + (damage.veil?.[c] ?? 0)));
  /** How much light is left at each place: drawn small and soft, 255 is all of it. */
  let left: Uint8ClampedArray | null = null;
  if (damage.shade !== undefined || damage.backlit) {
    const mask = new OffscreenCanvas(width, height), pen = mask.getContext('2d')!;
    pen.fillStyle = '#fff'; pen.fillRect(0, 0, width, height);
    const edge = damage.edge ?? { side: 'left', top: 0.55, bottom: 0.45, soft: 0.02 }, far = edge.side === 'left' ? -0.2 : 1.2, lean = (edge.bottom - edge.top) / 5;
    pen.filter = `blur(${(width * (damage.backlit ? 0.004 : edge.soft)).toString()}px)`;
    pen.fillStyle = '#000'; pen.beginPath();
    const corners = damage.backlit?.outline ?? [[far, -0.2], [edge.top - lean, -0.2], [edge.bottom + lean, 1.2], [far, 1.2]];
    corners.forEach(([x, y], i) => { if (i) pen.lineTo(x! * width, y! * height); else pen.moveTo(x! * width, y! * height); });
    pen.closePath(); pen.fill();
    left = pen.getImageData(0, 0, width, height).data;
  }
  const share = damage.backlit?.share ?? damage.shade ?? 1;
  for (let at = 0; at < pixels.length; at += 4) {
    const keeps = left ? share + (1 - share) * left[at]! / 255 : 1;
    for (let c = 0; c < 3; c += 1) pixels[at + c] = encoded[Math.round(Math.min(1, light[c]![pixels[at + c]!]! * keeps) * 16384)]!;
  }
  context.putImageData(image, 0, 0);
  const damaged = await read(`${name}.jpg`);
  await driver.goto!('editor', { ask: 'open', workspace: 'simple' });
  return { was, damaged, megapixels: width * height / 1e6 };
}

type Read = Readonly<{ width: number; height: number; rgba: string }>;
const picture = (read: Read): Picture => ({ width: read.width, height: read.height, data: new Uint8Array(Buffer.from(read.rgba, 'base64')) });
const idle = (page: Page, quietMs = 200) => page.evaluate(quiet => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: 15_000 }).catch(() => null), quietMs);
const steps = (page: Page) => page.evaluate(() => window.__gimpshopDriver!.openDocument!()!.undo.length);

/** Says the words and keeps what Ask drafts. Null when it was kept; otherwise what Ask said instead. */
async function askFor(page: Page, words: string, press: string | undefined, one: Case): Promise<string | null> {
  await page.locator('textarea[data-ask-composer="true"]').fill(words);
  await page.locator('[data-testid="drive-ask-send"]').click();
  const keep = page.getByRole('button', { name: 'Keep', exact: true }).first();
  const wantsClick = page.getByText('Click the area on the photo first.');
  let clicked = false, pressed = false, said = '';
  for (const start = Date.now(), quiet = { at: 0 }; Date.now() - start < 30_000; await page.waitForTimeout(80)) {
    if (await keep.isVisible()) {
      await idle(page);
      await keep.click();
      await page.waitForFunction(() => window.__gimpshopDriver!.openDocument!()!.undo.length > 0, undefined, { timeout: 60_000 });
      return null;
    }
    if (!clicked && one.subject && await wantsClick.isVisible()) {
      const at = await page.evaluate(([x, y]) => window.__gimpshopDriver!.photoPoint!(x, y), [...one.subject.at] as [number, number]);
      await page.mouse.click(at!.x, at!.y); clicked = true; continue;
    }
    const choice = press ? page.getByRole('button', { name: press, exact: true }).last() : null;
    if (choice && !pressed && await choice.isVisible()) { await choice.click(); pressed = true; continue; }
    const now = (await page.locator('[data-ask-reply="true"], [data-ask-question="true"]').allInnerTexts()).join(' / ').replace(/\s+/gu, ' ');
    if (now !== said) { said = now; quiet.at = Date.now(); }
    if (said && Date.now() - quiet.at > 1500 && !(press && !pressed)) break;
  }
  return said || (clicked ? 'nothing after the click' : await wantsClick.isVisible() ? 'Click the area on the photo first.' : 'no answer');
}

/** How each photo looks undamaged, by name and size: it is opened once, not again for every fault. */
const undamaged = new Map<string, Read>();

interface Result { readonly case: Case; readonly road: Road; readonly megapixels: number; readonly answer: string | null; readonly before: Distance; readonly after: Distance | null; readonly seconds: number }

async function runCase(page: Page, one: Case, index: number): Promise<Result> {
  const started = Date.now();
  const road: Road = !given ? one.say ? { say: one.say, ...(one.then ? { then: one.then } : {}) } : FIRST_ROAD[one.kind](one) : given.startsWith('editor.') ? { command: given } : { say: given.split(' > ')[0]!, ...(given.includes(' > ') ? { press: given.split(' > ')[1]! } : {}) };
  const key = `${one.photo} ${String(one.large)}`, known = undamaged.get(key);
  const opened = await page.evaluate(openDamaged, { photo: readFileSync(join(photos, `${one.photo}.jpg`)).toString('base64'), name: one.photo, damage: one.damage, longEdge: one.large ? 6000 : null, edge: EDGE, known: known !== undefined });
  const good = known ?? opened.was!;
  undamaged.set(key, good);
  await idle(page);
  const before = await steps(page);
  let answer: string | null;
  if ('command' in road) {
    answer = await page.evaluate(async id => { const { status, message } = await window.gimpshopAutomation!.runEditorCommand({ id }) as unknown as { status?: string; message?: string }; return message ?? status ?? null; }, road.command);
    await idle(page);
    if (await steps(page) > before) answer = null;
  } else {
    answer = await askFor(page, road.say, road.press, one);
    if (answer === null && road.then) { await idle(page); answer = await askFor(page, road.then, undefined, one); }
  }
  await idle(page);
  const now = answer === null ? await page.evaluate(edge => window.__gimpshopDriver!.photoPixels!(edge)!, EDGE) : null;
  if (out) {
    const pictures = { was: good, damaged: opened.damaged, ...(now ? { now } : {}) };
    for (const [which, read] of Object.entries(pictures)) {
      const jpeg = await page.evaluate(({ width, height, rgba }) => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        canvas.getContext('2d')!.putImageData(new ImageData(Uint8ClampedArray.from(atob(rgba), letter => letter.charCodeAt(0)), width, height), 0, 0);
        return canvas.toDataURL('image/jpeg', 0.92).split(',')[1]!;
      }, read);
      writeFileSync(join(out, `${String(index).padStart(3, '0')}-${which}.jpg`), Buffer.from(jpeg, 'base64'));
    }
  }
  // Closed again: a hundred large photos do not fit into one window.
  for (let left = known ? 1 : 2; left > 0; left -= 1) {
    const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true }));
    const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
    await Promise.race([closing, unsaved.waitFor({ timeout: 60_000 }).then(() => unsaved.click())]);
    await closing;
    await idle(page, 100);
  }
  const was = picture(good);
  return { case: one, road, megapixels: opened.megapixels, answer, before: distance(one, was, picture(opened.damaged)), after: now && distance(one, was, picture(now)), seconds: (Date.now() - started) / 1000 };
}

async function main(): Promise<void> {
  const earlier = option('--read');
  if (earlier) { report(JSON.parse(readFileSync(join(earlier, 'cases.json'), 'utf8')) as (Result & { index: number })[]); return; }
  const cases = [...lightCases(), ...newLightCases(), ...tintCases()].map((one, index) => ({ one, index })).filter(({ one }) => (half ? one.half === half : one.half === 'work' || one.half === 'count') && (!only || new RegExp(only, 'u').test(`${one.photo} ${one.kind}`)));
  if (out) mkdirSync(out, { recursive: true });
  const running = option('--browser');
  const browser = running ? await chromium.connectOverCDP(running) : await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  const results: (Result & { index: number })[] = [];
  try {
    const context = browser.contexts()[0] ?? await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    const origin = new URL(url).origin;
    await context.route(address => address.protocol.startsWith('http') && address.origin !== origin, route => route.abort());
    const waiting = [...cases], again = new Set<number>();
    const spare = context.pages().filter(page => page.url().startsWith(url));
    let firstReady: Promise<unknown> | null = null;
    await Promise.all(Array.from({ length: Math.min(cases.length, Number(option('--pages') ?? 4)) }, async () => {
      const openPage = async () => {
        const open = spare.pop();
        if (open) return open;
        const page = await context.newPage();
        await page.goto(url, { waitUntil: 'commit' });
        await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 180_000 });
        await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 120_000 }));
        return page;
      };
      // The first window fills the cache for the others.
      const first = firstReady; let page: Page;
      if (first) { await first; page = await openPage(); } else { const opening = openPage(); firstReady = opening; page = await opening; }
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        try { results.push({ ...await runCase(page, next.one, next.index), index: next.index }); }
        catch (error) {
          console.error(`${next.one.photo}, ${next.one.kind}: ${error instanceof Error ? error.message.split('\n')[0]! : String(error)}`);
          // A busy computer, not the app, loses a case: it gets a second try, and one that is lost for good is named below.
          if (!again.has(next.index)) { again.add(next.index); waiting.push(next); }
          await page.close(); page = await openPage();
        }
      }
    }));
  } finally { if (!running) await browser.close(); }
  const lost = cases.length - results.length;
  if (lost) console.error(`${String(lost)} of ${String(cases.length)} cases were lost: this is no score.`);
  results.sort((a, b) => a.index - b.index);
  if (out) writeFileSync(join(out, 'cases.json'), JSON.stringify(results, null, 1));
  report(results);
}

type Mark = 'right' | 'wrong' | 'stopped';
function report(results: readonly (Result & { index: number })[]): void {
  const marked = results.map(r => { const why = r.after && complaint(r.case, r.after, r.before); return { ...r, why, mark: (r.after === null ? r.case.kind === 'nothing wrong' ? 'right' : 'stopped' : why ? 'wrong' : 'right') as Mark }; });
  for (const r of marked) {
    const d = r.after ?? r.before, n = (value: number | null) => (value === null ? '–' : value.toFixed(1)).padStart(6);
    console.log(`${String(r.index).padStart(3)} ${r.mark.padEnd(7)} ${r.case.half.padEnd(5)} ${r.case.kind.padEnd(13)} ${r.case.photo.padEnd(19)}${n(r.before.apart)} →${n(d.apart)} | light${n(d.light)} (${n(d.darks)}${n(d.middle)}${n(d.lights)} ) gray${n(d.gray)} tint${n(d.tint)} colorful ${d.colorful.toFixed(2)} skin${n(d.skinColor)}${n(d.skinLight)} | ${r.why ?? r.answer ?? ''}`);
  }
  const count = (some: typeof marked, mark: Mark) => some.filter(r => r.mark === mark).length;
  const parts = [...new Set(marked.map(r => r.case.half))];
  console.log(`\n${'fault'.padEnd(15)}${['cases', 'right', 'wrong', 'stopped'].map(head => head.padStart(8)).join('')}${parts.map(which => which.padStart(10)).join('')}`);
  for (const kind of [...new Set(marked.map(r => r.case.kind))]) {
    const some = marked.filter(r => r.case.kind === kind), part = (which: string) => { const of = some.filter(r => r.case.half === which); return `${count(of, 'right')}/${of.length}`.padStart(10); };
    console.log(`${kind.padEnd(15)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map(value => String(value).padStart(8)).join('')}${parts.map(part).join('')}`);
  }
  const line = (some: typeof marked) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  const both = parts.map(which => [which, line(marked.filter(r => r.case.half === which))]);
  console.log(JSON.stringify({ area: 'light and color', ...line(marked), ...Object.fromEntries(both) }));
}
await main();
process.exit(0);
