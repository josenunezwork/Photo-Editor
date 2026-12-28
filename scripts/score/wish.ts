/**
 * The whole way of a wish: somebody types what they want for their photo, and the app makes a picture of it.
 *
 *   npx vite-node scripts/score/wish.ts --out FOLDER [--url http://127.0.0.1:5173/]
 *
 * FOLDER/wishes.json holds the wishes: [{ "id": "f01", "photo": "clay-mug", "words": "can u brighten it? ..." }, ...], with a film photo by
 * its name or a file by its path ("shop": true keeps its pictures in FOLDER/private), "scheme" dark or light, and if wanted one
 * everyday "fault" with its "amount". It makes the photos, seals the list, types each wish into the app, takes the first offer and keeps
 * the picture, and lays before and after beside each other. What is done in FOLDER is not done again; `--only photos|run|sheets` does one
 * step, `--again ID,ID` runs those anew, `--pages 2` opens two windows, `--models` is somebody who said yes to the object finder and the large fill before. Nothing leaves this Mac, and a card that wants to send the
 * photo is never pressed. Where Ask asks for a tap, the wish's `taps` say where a person taps, twice at most; without one the question is skipped. The verdict is a person's: `verdict.json`.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, loadavg, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { fileOf, idle, openPhoto, option } from './runInApp';
import { SCENE_THINGS, type SceneThingName } from './sceneThings';
import { PROMPT_OBJECT_MODEL } from '@/lib/segmentation/promptObjectModel';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';

type Fault = 'dark' | 'yellow' | 'tilted' | 'soft' | 'noisy' | 'stray';
interface Wish { readonly id: string; readonly photo: string; readonly words: string; readonly shop?: boolean; readonly fault?: Fault | null; readonly amount?: number; readonly scheme?: 'dark' | 'light';
  /** Where a person would tap when Ask asks for a thing: a word of the question, and the places in shares of the photo, the second for a second try. */
  readonly taps?: Readonly<Record<string, readonly (readonly [number, number])[]>> }

const out = option('--out') ?? join(tmpdir(), 'wishes'), closed = join(out, 'private'), url = option('--url') ?? 'http://127.0.0.1:5173/';
const fileFor = (one: Wish, what: string): string => join(one.shop ? closed : join(out, 'pictures'), `${one.id}-${what}`);
const save = (name: string, value: unknown): void => writeFileSync(join(out, name), `${JSON.stringify(value, null, 1)}\n`);
const load = <T>(name: string): T => JSON.parse(readFileSync(join(out, name), 'utf8')) as T;
const MODELS = process.argv.includes('--models');
const ONLY = option('--only'), wants = (step: string): boolean => !ONLY || ONLY === step;

// 1. The photos, with one everyday fault in half of them.

async function makePhoto(page: Page, one: Wish): Promise<void> {
  const amount = one.amount ?? 0;
  const own = readFileSync(one.shop ? one.photo : fileOf(one.photo)).toString('base64');
  const names = (['mug', 'shoe', 'bag', 'flask'] as const satisfies readonly SceneThingName[]).filter(name => SCENE_THINGS[name].photo !== one.photo), thing = one.fault === 'stray' ? SCENE_THINGS[names[amount % names.length]!] : null;
  const made = await page.evaluate(async given => {
    const bitmapOf = async (jpeg: string) => createImageBitmap(new Blob([Uint8Array.from(atob(jpeg), letter => letter.charCodeAt(0))]));
    const photo = await bitmapOf(given.own), { width, height } = photo, canvas = new OffscreenCanvas(width, height), pen = canvas.getContext('2d')!, long = Math.max(width, height);
    pen.imageSmoothingQuality = 'high';
    if (given.fault === 'soft') pen.filter = `blur(${(given.amount * long).toFixed(2)}px)`;
    if (given.fault === 'tilted') {
      const angle = Math.abs(given.amount) * Math.PI / 180, scale = Math.cos(angle) + Math.sin(angle) * Math.max(width / height, height / width);
      pen.translate(width / 2, height / 2); pen.rotate(given.amount * Math.PI / 180); pen.scale(scale, scale); pen.translate(-width / 2, -height / 2);
    }
    pen.drawImage(photo, 0, 0); pen.resetTransform(); pen.filter = 'none';
    if (given.fault === 'dark' || given.fault === 'yellow' || given.fault === 'noisy') {
      const pixels = pen.getImageData(0, 0, width, height), { data } = pixels, gain = given.fault === 'dark' ? [given.amount, given.amount, given.amount] : given.fault === 'yellow' ? [given.amount, 1, 0.55] : null;
      let seed = 7;
      const random = () => { seed = Math.imul(seed ^ (seed >>> 15), 2246822519) + 0x6d2b79f5 | 0; return ((seed ^ (seed >>> 13)) >>> 0) / 4294967296; };
      const bell = () => random() + random() + random() + random() - 2;
      const light = (v: number) => (v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, code = (v: number) => 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.min(1, v) ** (1 / 2.4) - 0.055);
      const tables = gain?.map(by => Uint8ClampedArray.from({ length: 256 }, (_, v) => code(light(v) * by)));
      for (let i = 0; i < data.length; i += 4) {
        const shared = tables ? 0 : bell() * given.amount * 1.2;
        for (let c = 0; c < 3; c += 1) data[i + c] = tables ? tables[c]![data[i + c]!]! : data[i + c]! + shared + bell() * given.amount;
      }
      pen.putImageData(pixels, 0, 0);
    }
    if (given.thing) {
      const from = await bitmapOf(given.thing.jpeg), xs = given.thing.outline.map(p => p[0]!), ys = given.thing.outline.map(p => p[1]!), left = Math.min(...xs), top = Math.min(...ys), wide = Math.max(...xs) - left, high = Math.max(...ys) - top;
      const scale = 0.2 * long / Math.max(wide, high), x = given.amount % 2 ? width * 0.05 : width * 0.95 - wide * scale, y = height * 0.94 - high * scale, cut = new OffscreenCanvas(width, height), knife = cut.getContext('2d')!;
      const trace = (points: readonly (readonly number[])[]) => points.forEach(([px, py], i) => knife[i ? 'lineTo' : 'moveTo'](x + (px! - left) * scale, y + (py! - top) * scale));
      knife.beginPath(); trace(given.thing.outline); knife.closePath(); if (given.thing.hole) { trace(given.thing.hole); knife.closePath(); } knife.clip('evenodd');
      knife.imageSmoothingQuality = 'high'; knife.drawImage(from, x - left * scale, y - top * scale, from.width * scale, from.height * scale);
      pen.save(); pen.filter = `blur(${(long * 0.006).toFixed(1)}px)`; pen.fillStyle = 'rgba(0,0,0,.45)'; pen.beginPath(); pen.ellipse(x + wide * scale / 2, y + high * scale * 0.97, wide * scale * 0.48, high * scale * 0.06, 0, 0, 7); pen.fill(); pen.restore();
      pen.drawImage(cut, 0, 0);
    }
    const text = async (from: OffscreenCanvas, quality: number) => { const bytes = new Uint8Array(await (await from.convertToBlob({ type: 'image/jpeg', quality })).arrayBuffer()); let s = ''; for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768)); return btoa(s); };
    const small = new OffscreenCanvas(Math.round(width * Math.min(1, 1024 / long)), Math.round(height * Math.min(1, 1024 / long))), brush = small.getContext('2d')!;
    brush.imageSmoothingQuality = 'high'; brush.drawImage(canvas, 0, 0, small.width, small.height);
    return { full: given.fault ? await text(canvas, 0.94) : given.own, small: await text(small, 0.88) };
  }, { own, fault: one.fault ?? null, amount, thing: thing && { jpeg: readFileSync(fileOf(thing.photo)).toString('base64'), outline: thing.outline, hole: 'hole' in thing ? thing.hole : undefined } });
  writeFileSync(fileFor(one, 'photo.jpg'), Buffer.from(made.full, 'base64')); writeFileSync(fileFor(one, 'small.jpg'), Buffer.from(made.small, 'base64'));
}

async function several<T>(items: readonly T[], hands: number, work: (item: T, hand: number) => Promise<void>): Promise<void> {
  const waiting = [...items];
  await Promise.all(Array.from({ length: Math.min(hands, items.length) }, async (_, hand) => { for (let next = waiting.shift(); next; next = waiting.shift()) await work(next, hand); }));
}

// 2. The run: open the photo, open Ask, type, Enter, take the first offer, Keep.

interface Outcome { readonly id: string; end: 'kept' | 'asks to send' | 'no picture' | 'error'; seconds: number | null; keptAt: number | null; presses: string[]; taps?: string[]; questions: string[]; said: string; trail: { readonly at: number; readonly shows: string }[]; load: number; note?: string }
interface Offer { readonly at: number; readonly name: string; readonly sends: boolean; readonly starter: boolean }
interface Seen { readonly keep: boolean; readonly busy: boolean; readonly said: string; readonly question: string; readonly offers: Offer[] }

/** Names that are not an offer: the box's own controls, and what does nothing to the photo. */
const NO_OFFER = 'Write a Reply|Clear Steps|Back to .*|Earlier.*|Copy.*|Ask Again.*|Ideas|Add Image|Brush|Clear|Close.*|.*No change|More Options|More Ideas|Discard|Before|After|Keep|Edit Words|Edges|Undo|Cancel.*|Not Now|Stop|Send|Set It Aside|Engine .*|Request .*|.*Panels|Try Again|Show .*|Hide .*|Draft Steps|\\\\d.*';

/** What a person sees of Ask at this moment. */
const look = (page: Page, none: string, words: string): Promise<Seen> => page.evaluate(({ names, sent }) => {
  const seen = (element: Element) => { const box = element.getBoundingClientRect(); return box.width > 0 && box.height > 0 && getComputedStyle(element).visibility !== 'hidden'; };
  const flat = (text: string | null | undefined) => (text ?? '').replace(/\s+/gu, ' ').trim(), nameOf = (button: HTMLElement) => flat(button.innerText || button.ariaLabel), not = new RegExp(`^(?:${names})$`, 'u');
  const on = (button: HTMLElement) => button.getAttribute('aria-disabled') !== 'true' && !(button as HTMLButtonElement).disabled;
  for (const old of document.querySelectorAll<HTMLElement>('[data-wish-offer]')) delete old.dataset.wishOffer;
  const panel = document.querySelector<HTMLElement>('[data-ask-experience]'), form = document.querySelector('textarea[data-ask-composer="true"]')?.closest('form'), all = [...document.querySelectorAll<HTMLElement>('button')].filter(seen);
  const talk = flat([...document.querySelectorAll<HTMLElement>('[data-ask-experience] [data-ask-conversation-scroll], [role="dialog"], [role="alertdialog"], [data-object-model-ask]')].filter(seen).map(part => part.innerText).join(' / ')), wanted = flat(sent), at = talk.lastIndexOf(wanted);
  const aside = panel ? flat(panel.innerText.replace(form instanceof HTMLElement ? form.innerText : '', '')) : '', text = talk || aside, said = (at >= 0 ? text.slice(at + wanted.length) : text).trim();
  return {
    keep: all.some(button => nameOf(button) === 'Keep' && on(button)), busy: document.querySelector('[data-testid="drive-ask-stop"]') !== null || /Reading your request|Checking this photo|Working on your draft|Checking…|Finding|Preparing/u.test(aside) || /Selecting subject|Still working/u.test(document.body.innerText), said: said.slice(0, 900),
    question: flat(document.querySelector<HTMLElement>('[data-ask-question="true"], [data-object-model-ask="ask"]')?.innerText).slice(0, 300),
    offers: all.map((button, i) => ({ button, at: i })).filter(({ button }) => (button.closest('[data-ask-experience], [role="dialog"], [role="alertdialog"]') !== null && !form?.contains(button) && !button.closest('header, [data-ask-header]') && !nameOf(button).startsWith(wanted.slice(0, 24))) && on(button) && nameOf(button) && !not.test(nameOf(button))).map(({ button, at: i }) => {
      button.dataset.wishOffer = String(i);
      return { at: i, name: nameOf(button), sends: button.matches('[data-ask-engine-primary], [data-ask-question-engine]') || /\b(?:Image Engine|Send|Google|OpenAI)\b|image engine/u.test(nameOf(button)), starter: button.closest('[data-ask-refusal-starters]') !== null && button.closest('[data-ask-offers]') === null };
    }),
  };
}, { names: none, sent: words });

const blankPage = async (page: Page): Promise<void> => {
  await page.goto(new URL('icon-192.png', url).href);
  // Every wish is somebody's first: only the model files and the loaded program stay.
  await page.evaluate(async yes => { localStorage.clear(); sessionStorage.clear(); for (const key of yes) localStorage.setItem(key, '1'); for (const { name } of await indexedDB.databases()) if (name) await new Promise(done => { const gone = indexedDB.deleteDatabase(name); gone.onsuccess = gone.onerror = gone.onblocked = done; }); }, MODELS ? ['gimpshop.objectFinderAllowed.v1', 'gimpshop.largeFillAllowed.v1'] : []);
};
/** Where the app keeps its model files (`objectSegmentationRuntime.ts`), and where this Mac has them already. */
const MODEL_CACHE = 'gimpshop-local-models-v1';
const localModelFiles = (): readonly { readonly url: string; readonly file: string }[] => {
  const { encoder, decoder, promptConst } = PROMPT_OBJECT_MODEL.files, last = (address: string) => address.split('/').at(-1)!;
  return [{ url: SALIENT_OBJECT_MODEL.url, file: join(homedir(), '.cache/gimpshop/models', SALIENT_OBJECT_MODEL.fileName) },
    ...[encoder, decoder, promptConst].map(part => ({ url: part.url, file: join(homedir(), '.gimpshop-tools/models/sam2-tiny', last(part.url)) }))];
};
/** The app's own model files, handed to the window as files: no download, and far faster than through a route. */
async function giveModels(page: Page): Promise<void> {
  await blankPage(page);
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', multiple: true })); });
  await page.locator('input').setInputFiles(localModelFiles().map(({ file }) => file));
  await page.evaluate(async ({ cache, urls }) => { const kept = await caches.open(cache), files = [...document.querySelector('input')!.files!]; for (const [i, address] of urls.entries()) await kept.put(address, new Response(files[i], { headers: { 'content-type': 'application/octet-stream' } })); }, { cache: MODEL_CACHE, urls: localModelFiles().map(({ url: address }) => address) });
}
/** The open photo as the app shows it, as a JPEG at its own size (at most 3000 pixels long). */
async function picture(page: Page): Promise<Buffer> {
  return Buffer.from(await page.evaluate(async () => {
    const { width, height, rgba } = window.__gimpshopDriver!.photoPixels!(3000)!, canvas = new OffscreenCanvas(width, height), data = new Uint8ClampedArray(width * height * 4), text = atob(rgba);
    for (let i = 0; i < data.length; i += 1) data[i] = text.charCodeAt(i);
    canvas.getContext('2d')!.putImageData(new ImageData(data, width, height), 0, 0);
    const flat = new OffscreenCanvas(width, height), pen = flat.getContext('2d')!; pen.fillStyle = '#ff00ff'; pen.fillRect(0, 0, width, height); pen.drawImage(canvas, 0, 0);
    const bytes = new Uint8Array(await (await flat.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer()); let s = '';
    for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  }), 'base64');
}

async function runWish(page: Page, one: Wish): Promise<Outcome> {
  const result: Outcome = { id: one.id, end: 'no picture', seconds: null, keptAt: null, presses: [], questions: [], said: '', trail: [], load: Math.round(loadavg()[0]!) };
  await blankPage(page);
  await page.goto(url, { waitUntil: 'commit' });
  await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 240_000 });
  await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 120_000 }));
  await openPhoto(page, 'my photo', readFileSync(fileFor(one, 'photo.jpg')).toString('base64'));
  writeFileSync(fileFor(one, 'before.jpg'), await picture(page));
  const steps = () => page.evaluate(() => window.__gimpshopDriver!.openDocument!()!.undo.length);
  const box = page.locator('textarea[data-ask-composer="true"]'), had = await steps();
  await box.click(); await box.fill(one.words); await page.waitForTimeout(700);
  await page.keyboard.press('Enter');
  const start = Date.now(), since = () => Math.round((Date.now() - start) / 100) / 10;
  const taps: string[] = []; let tapped = 0, tries = 0, thing: string | undefined;
  let last = '', quietSince = Date.now(), firstKeep: number | null = null;
  for (; Date.now() - start < 110_000; await page.waitForTimeout(150)) {
    const now = await look(page, NO_OFFER, one.words), key = JSON.stringify([now.keep, now.busy, now.said, now.offers.map(offer => offer.name)]);
    if (now.keep) firstKeep ??= since(); else firstKeep = null;
    if (key !== last) { last = key; quietSince = Date.now(); result.trail.push({ at: since(), shows: `${now.busy ? '(busy) ' : ''}${now.keep ? '[Keep] ' : ''}${now.said} {${now.offers.map(offer => offer.name).join(' | ')}}`.slice(0, 700) }); }
    if (now.question && result.questions.at(-1) !== now.question) result.questions.push(now.question);
    result.said = now.said || result.said;
    const quiet = Date.now() - quietSince;
    // "Where is the marble? Tap it.": a person taps it, and once more where the first tap missed.
    const tap = page.locator('[data-ask-tap]:is([data-ask-tap="aim"], [data-ask-tap="unclear"])');
    if (!now.busy && quiet > 900 && await tap.count() > 0) {
      const asks = (await tap.first().innerText()).split('\n')[0]!, again = /^(?:I can’t tell|That didn’t work)/u.test(asks);
      thing = again ? thing : Object.keys(one.taps ?? {}).find(word => asks.includes(word)); tries = again ? tries + 1 : 0;
      const at = tapped < 2 && thing ? one.taps![thing]![tries] : undefined;
      await page.screenshot({ path: fileFor(one, `tap${(taps.length + 1).toString()}.png`) });
      taps.push(`${asks} ${at ? at.join(',') : 'skipped'}`); result.taps = taps;
      if (at) {
        tapped += 1;
        const seat = (await page.evaluate(([x, y]) => window.__gimpshopDriver!.photoPoint!(x!, y!), [...at]))!;
        await page.mouse.click(seat.x, seat.y);
      } else await tap.first().getByRole('button', { name: 'Skip' }).click();
      quietSince = Date.now(); last = ''; continue;
    }
    if (await page.locator('[data-ask-tap]').count() > 0) { if (await tap.count() === 0) quietSince = Date.now(); continue; }
    if (now.keep && !now.busy && quiet > 1500) { result.seconds = firstKeep; break; }
    const more = /in this order/u.test(now.said) && result.presses.length < 2 && now.offers.some(offer => !result.presses.includes(offer.name));
    if (await steps() > had && !now.keep && !now.busy && quiet > 2500 && !more) { result.seconds = Math.round((since() - 2.5) * 10) / 10; result.end = 'kept'; result.note = 'applied at once'; break; }
    if (now.keep || now.busy || quiet < 3500) continue;
    const offer = now.offers.find(({ starter, name }) => !starter && !result.presses.includes(name));
    if (!offer) { if (quiet > 6000) break; continue; }
    if (offer.sends) { result.end = 'asks to send'; result.presses.push(`(not pressed) ${offer.name}`); break; }
    if (result.presses.length === 2) { result.note = `a third press would be needed: ${offer.name}`; break; }
    await page.screenshot({ path: fileFor(one, `press${(result.presses.length + 1).toString()}.png`) });
    result.presses.push(offer.name);
    await page.locator(`[data-wish-offer="${offer.at.toString()}"]`).first().click({ timeout: 40_000 });
    quietSince = Date.now(); last = '';
  }
  await page.screenshot({ path: fileFor(one, 'asked.png') });
  if (result.end === 'no picture' && result.seconds === null && await steps() > had) { result.end = 'kept'; result.seconds = since(); result.note = `applied by the button; ${result.note ?? ''}`; }
  if (result.seconds !== null && result.end !== 'kept') {
    await page.getByRole('button', { name: 'Keep', exact: true }).locator('visible=true').first().click({ timeout: 60_000 });
    await page.waitForFunction(count => window.__gimpshopDriver!.openDocument!()!.undo.length > count, had, { timeout: 60_000 });
    result.keptAt = since(); result.end = 'kept';
  }
  if (result.end === 'kept') {
    await idle(page, 500);
    writeFileSync(fileFor(one, 'after.jpg'), await picture(page));
    await page.screenshot({ path: fileFor(one, 'kept.png') });
  }
  return result;
}

const browserWith = () => chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
/** A window with a profile of its own. All but the app's own server goes to a proxy that is not there, sockets and other ports of this Mac too; blocking request by request would switch the cache off. It reaches the app's own server and nothing else. The profile with the models is written once and cloned, which costs no disk. */
async function windowOf(hand: number): Promise<Page> {
  const own = new URL(url), first = join(out, 'work/profile'), mine = join(out, `work/profile-${hand.toString()}`);
  const launch = async (folder: string) => {
    const context = await chromium.launchPersistentContext(folder, { ...headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist', '--disk-cache-size=400000000'] }), viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', proxy: { server: 'http://127.0.0.1:9', bypass: `<-loopback>,${own.host}` } });
    return context.pages()[0] ?? context.newPage();
  };
  if (!existsSync(join(first, 'ready'))) {
    const page = await launch(first);
    await giveModels(page);
    await page.goto(url, { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 240_000 });
    await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 120_000 }));
    if (MODELS) {
      // The large fill, read from this Mac and kept the way the app keeps it (`largeFill.worker.ts`).
      await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'large-fill' })); });
      await page.locator('#large-fill').setInputFiles(join(homedir(), '.gimpshop-tools/models/big-lama/big-lama.safetensors'));
      await page.evaluate(`(async () => {
        const [{ packLamaWeights }, kept] = await Promise.all([import('/src/lib/fill/bigLamaWeights.ts'), caches.open('gimpshop-large-fill-v1')]);
        await kept.put('/large-fill/weights', new Response(packLamaWeights(new Uint8Array(await document.querySelector('#large-fill').files[0].arrayBuffer()))));
      })()`);
    }
    await page.context().close();
    writeFileSync(join(first, 'ready'), '');
  }
  if (!existsSync(mine)) execFileSync('/bin/cp', ['-cR', first, mine]);
  return launch(mine);
}

// 3. Before and after beside each other, one page for each wish.

const picturesOf = (file: string): string => `data:image/${file.endsWith('png') ? 'png' : 'jpeg'};base64,${readFileSync(file).toString('base64')}`;
const plain = (text: string): string => text.replace(/[&<>]/gu, letter => `&#${letter.charCodeAt(0).toString()};`);
async function sheetOf(page: Page, one: Wish, result: Outcome): Promise<void> {
  const after = existsSync(fileFor(one, 'after.jpg')) && result.end === 'kept' ? fileFor(one, 'after.jpg') : fileFor(one, 'asked.png');
  if (!existsSync(after)) return;
  await page.setContent(`<body style="margin:0;background:#777;color:#fff;font:19px/1.35 sans-serif;width:1700px"><div style="padding:8px 12px;background:#222"><b>${one.id}</b> ${plain(one.words)}<br><span style="color:#fb9">${plain(`${result.end}, ${String(result.seconds)} s. ${result.presses.join(' > ')} :: ${result.said.slice(0, 420)}`)}</span></div>
    <div style="display:flex;gap:8px;padding:8px">${[fileFor(one, 'photo.jpg'), after].map(file => `<img style="width:838px;max-height:900px;object-fit:contain" src="${picturesOf(file)}">`).join('')}</div>`, { waitUntil: 'load' });
  await page.locator('body').screenshot({ path: fileFor(one, 'sheet.jpg'), type: 'jpeg', quality: 88 });
}

for (const folder of [out, closed, join(out, 'pictures')]) mkdirSync(folder, { recursive: true });
chmodSync(closed, 0o700);
const wishes = load<Wish[]>('wishes.json'), again = option('--again')?.split(',');
let shared: Browser | null = null;
const browser = async (): Promise<Browser> => shared ??= await browserWith();
try {
  if (wants('photos')) {
    const page = await (await browser()).newPage();
    for (const one of wishes) if (!existsSync(fileFor(one, 'small.jpg'))) await makePhoto(page, one);
    console.log(`${wishes.length.toString()} photos are there.`);
  }
  if (!existsSync(join(out, 'SEALED.txt'))) writeFileSync(join(out, 'SEALED.txt'), `${new Date().toISOString()} ${wishes.length.toString()} wishes, sha256 ${createHash('sha256').update(readFileSync(join(out, 'wishes.json'))).digest('hex')}\n`);
  const results = new Map<string, Outcome>((existsSync(join(out, 'results.json')) ? load<Outcome[]>('results.json') : []).map(result => [result.id, result]));
  if (wants('run')) {
    const open = wishes.filter(one => again ? again.includes(one.id) : !results.has(one.id));
    if (!open.length) console.log('Every wish has run. --again ID,ID runs some anew.');
    const windows = new Map<number, Page>(), count = new Map<number, number>(); let turn: Promise<unknown> = Promise.resolve();
    await several(open, Number(option('--pages') ?? 1), async (one, hand) => {
      const key = hand, began = Date.now();
      let page = windows.get(key), result: Outcome;
      if (!page) { const opening = turn.then(() => windowOf(hand)); turn = opening.catch(() => undefined); page = await opening; windows.set(key, page); }
      await page.emulateMedia({ colorScheme: one.scheme ?? 'dark' });
      try { result = await runWish(page, one); } catch (error) {
        result = { id: one.id, end: 'error', seconds: null, keptAt: null, presses: [], questions: [], said: '', trail: [], load: Math.round(loadavg()[0]!), note: String(error).split('\n')[0]! };
        await page.screenshot({ path: fileFor(one, 'asked.png') }).catch(() => undefined);
      }
      results.set(one.id, result);
      save('results.json', wishes.flatMap(({ id }) => results.get(id) ?? []));
      // A window that has read ten photos holds gigabytes; the next wish gets a fresh one.
      const read = (count.get(key) ?? 0) + 1; count.set(key, read);
      if (result.end === 'error' || read % 10 === 0) { await page.context().close().catch(() => undefined); windows.delete(key); }
      console.log(`${one.id} (${((Date.now() - began) / 1000).toFixed(0)} s in all) ${result.end} ${String(result.seconds)} s ${result.presses.join(' > ')} :: ${result.note ?? result.said.slice(0, 160)}`);
    });
    await Promise.all([...windows.values()].map(page => page.context().close()));
  }
  if (wants('sheets')) {
    const page = await (await browser()).newPage({ viewport: { width: 1700, height: 900 } });
    for (const one of wishes) { const result = results.get(one.id); if (result && (!again || again.includes(one.id))) await sheetOf(page, one, result); }
  }
} finally { await (shared as Browser | null)?.close(); }

// 4. The table, once a person has looked: verdict.json is { "f01": { "verdict": "right", "link": "", "kind": "light" }, … }.
if (existsSync(join(out, 'verdict.json'))) {
  const verdicts = load<Record<string, { verdict: 'right' | 'half' | 'wrong' | 'nothing'; link?: string; kind: string }>>('verdict.json'), of = Object.values(verdicts), names = ['right', 'half', 'wrong', 'nothing'] as const;
  const row = (name: string, some: typeof of) => console.log(name.padEnd(34) + names.map(which => String(some.filter(({ verdict }) => verdict === which).length).padStart(9)).join(''));
  console.log(`\n${''.padEnd(34)}${names.map(name => name.padStart(9)).join('')}`);
  for (const kind of [...new Set(of.map(one => one.kind))].sort()) row(kind, of.filter(one => one.kind === kind));
  row('all', of);
  for (const link of [...new Set(of.map(one => one.link ?? ''))].filter(Boolean)) row(`broke at: ${link}`, of.filter(one => one.link === link));
  const times = load<Outcome[]>('results.json').flatMap(({ seconds }) => seconds ?? []).sort((a, b) => a - b);
  console.log(JSON.stringify({ area: 'wish', of: of.length, ...Object.fromEntries(names.map(name => [name, of.filter(({ verdict }) => verdict === name).length])), medianSeconds: times[times.length >> 1], worstSeconds: times.at(-1) }));
}
