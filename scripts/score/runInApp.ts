/** What `level.ts` and `pick.ts` share: the running app in several windows, one photo open in each at a time. */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';

export const option = (name: string): string | undefined => { const at = process.argv.indexOf(name); return at < 0 ? undefined : process.argv[at + 1]; };
/** The same folder as `scripts/readme-film/photos.ts`, which would load half the app for this one line. */
const photos = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const find = (photo: string) => {
  const clean = photo.replace(/\.jpg$/u, '');
  if (/(?:holdout|heldout)/iu.test(clean)) throw new Error(`Refused path: ${clean}`);
  return [join(photos, `${clean}.jpg`), join(photos, 'skin', `${clean}.jpg`), join('src/ui/canvas/segmentation-lazy/__fixtures__/generated-products', `${clean}.jpg`)].find(existsSync);
};
export const hasPhoto = (photo: string): boolean => find(photo) !== undefined;
export const fileOf = (photo: string): string => {
  const found = find(photo);
  if (!found) throw new Error(`No demo photo ${photo}.`);
  return found;
};
export const idle = (page: Page, quietMs = 200) => page.evaluate(quiet => window.__gimpshopDriver!.idle!({ quietMs: quiet, timeoutMs: 15_000 }).catch(() => null), quietMs);

/** A demo photo as base64, 6000 pixels long where `large`: made once and kept beside the other temporary files. */
export async function readPhoto(page: Page, photo: string, large: boolean): Promise<string> {
  const as = readFileSync(fileOf(photo)).toString('base64'), kept = join(tmpdir(), 'large-demo-photos'), file = join(kept, `${photo}.jpg`);
  if (!large) return as;
  if (!existsSync(file)) {
    const made = await page.evaluate(async jpeg => {
      const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(jpeg), letter => letter.charCodeAt(0))])), scale = 6000 / Math.max(bitmap.width, bitmap.height);
      const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale)), pen = canvas.getContext('2d')!;
      pen.imageSmoothingQuality = 'high'; pen.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const bytes = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.95 })).arrayBuffer());
      let text = '';
      for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
      return btoa(text);
    }, as);
    mkdirSync(kept, { recursive: true }); writeFileSync(file, Buffer.from(made, 'base64'));
  }
  return readFileSync(file).toString('base64');
}

/** Opens a photo given as base64. */
export async function openPhoto(page: Page, name: string, jpeg: string): Promise<void> {
  await page.evaluate(async given => {
    await window.__gimpshopDriver!.seed!.openImage({ name: given.name, type: 'image/jpeg', bytes: given.jpeg });
    await window.__gimpshopDriver!.goto!('editor', { ask: 'open', workspace: 'simple' });
  }, { name: `${name}.jpg`, jpeg });
  await idle(page);
}

export async function closePhoto(page: Page): Promise<void> {
  const closing = page.evaluate(() => window.gimpshopAutomation!.runEditorCommand({ id: 'editor.file.close-document', confirmed: true }));
  const unsaved = page.getByRole('button', { name: 'Close Without Saving' });
  await Promise.race([closing, unsaved.waitFor({ timeout: 60_000 }).then(() => unsaved.click(), () => undefined)]);
  await closing;
  await idle(page, 100);
}

/** Says the words to Ask. `done` ends the wait with null; otherwise what Ask answered, once it has said nothing new for a while. */
export async function sayToAsk(page: Page, words: string, done: () => Promise<boolean>): Promise<string | null> {
  await page.locator('textarea[data-ask-composer="true"]').fill(words);
  await page.locator('[data-testid="drive-ask-send"]').click();
  let said = '';
  for (const start = Date.now(), quiet = { at: 0 }; Date.now() - start < 15_000; await page.waitForTimeout(80)) {
    if (await done()) return null;
    const now = await page.evaluate(sent => {
      const spoken = [...document.querySelectorAll<HTMLElement>('main, aside, section, body')].map(part => part.innerText).filter(text => text.includes(sent)).sort((a, b) => a.length - b.length)[0] ?? '';
      return spoken.slice(spoken.lastIndexOf(sent) + sent.length).split(/\nIdeas/u)[0]!.replace(/\s+/gu, ' ').trim();
    }, words);
    if (now !== said) { said = now; quiet.at = Date.now(); }
    if (said && !/…/u.test(said) && Date.now() - quiet.at > 1800) break;
  }
  return said || 'no answer';
}

/** Puts the files of Ask's object finder from a folder on this Mac where the app keeps them, as after a person's yes. The app checks their length and hash itself. */
async function giveFinder(page: Page, folder: string): Promise<void> {
  await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { type: 'file', id: 'finder-files', multiple: true })); });
  await page.locator('#finder-files').setInputFiles(readdirSync(folder).map(name => join(folder, name)));
  await page.evaluate(`(async () => {
    const [{ PROMPT_OBJECT_MODEL }, { LOCAL_MODEL_CACHE }, { rememberPromptObjectModelYes }] = await Promise.all([import('/src/lib/segmentation/promptObjectModel.ts'), import('/src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts'), import('/src/lib/segmentation/promptObjectModelChoice.ts')]);
    const input = document.querySelector('#finder-files'), kept = await caches.open(LOCAL_MODEL_CACHE);
    for (const { url } of Object.values(PROMPT_OBJECT_MODEL.files)) await kept.put(url, new Response([...input.files].find(({ name }) => url.endsWith(name))));
    rememberPromptObjectModelYes();
    input.remove();
  })()`);
}

export interface RunInAppOptions<Case, Result> {
  readonly defaultUrl?: string;
  readonly isolateContext?: boolean;
  readonly onResult?: (results: readonly Result[]) => void;
  readonly onError?: (one: Case, message: string) => Result | undefined;
}

/** Runs every case in a few windows side by side. Nothing but the app itself can be reached. */
export async function runInApp<Case, Result>(
  cases: readonly Case[],
  nameOf: (one: Case) => string,
  run: (page: Page, one: Case) => Promise<Result>,
  options: RunInAppOptions<Case, Result> = {},
): Promise<Result[]> {
  const url = option('--url') ?? options.defaultUrl ?? 'http://127.0.0.1:5173/', origin = new URL(url).origin, results: Result[] = [], waiting = [...cases], finder = option('--finder');
  const browser = await chromium.launch(headlessLaunchOptions({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] }));
  try {
    const sharedContext = options.isolateContext ? null : await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
    if (sharedContext) await sharedContext.route(address => address.protocol.startsWith('http') && address.origin !== origin, route => route.abort());
    const openSlot = async () => {
      const ownContext = sharedContext ? null : await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'dark', serviceWorkers: 'block' });
      if (ownContext) await ownContext.route(address => address.protocol.startsWith('http') && address.origin !== origin, route => route.abort());
      const page = await (ownContext ?? sharedContext)!.newPage();
      await page.goto(url, { waitUntil: 'commit', timeout: 300_000 });
      await page.waitForFunction(() => window.__gimpshopDriver?.ready !== undefined, undefined, { timeout: 300_000 });
      await page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 120_000 }));
      if (finder && ownContext) await giveFinder(page, finder);
      return { page, close: () => (ownContext ? ownContext.close() : page.close()).catch(() => undefined) };
    };
    // The first window fills the cache for the others.
    const first = await openSlot();
    if (finder && sharedContext) await giveFinder(first.page, finder);
    await Promise.all(Array.from({ length: Math.min(cases.length, Number(option('--pages') ?? 3)) }, async (_, i) => {
      let slot = i ? await openSlot() : first;
      for (let next = waiting.shift(); next; next = waiting.shift()) {
        try {
          results.push(await run(slot.page, next));
          options.onResult?.(results);
        } catch (error) {
          const message = error instanceof Error ? error.message.split('\n')[0]! : String(error);
          console.error(`${nameOf(next)}: ${message}`);
          const fallback = options.onError?.(next, message);
          if (fallback !== undefined) {
            results.push(fallback);
            options.onResult?.(results);
          }
          await slot.close();
          slot = await openSlot();
        }
      }
      if (options.isolateContext) await slot.close();
    }));
  } finally { await browser.close(); }
  return results;
}

export type Mark = 'right' | 'wrong' | 'stopped';
/** The table by kind and the one line of JSON at the end. */
export function reportMarks(area: string, marked: readonly Readonly<{ mark: Mark; kind: string; half: string }>[], asked: number): void {
  const count = (some: typeof marked, mark: Mark) => some.filter(r => r.mark === mark).length;
  console.log(`\n${'kind'.padEnd(15)}${['cases', 'right', 'wrong', 'stopped'].map(head => head.padStart(8)).join('')}   work  count`);
  for (const kind of [...new Set(marked.map(r => r.kind))]) {
    const some = marked.filter(r => r.kind === kind), part = (which: string) => { const of = some.filter(r => r.half === which); return `${count(of, 'right').toString()}/${of.length.toString()}`.padStart(7); };
    console.log(`${kind.padEnd(15)}${[some.length, count(some, 'right'), count(some, 'wrong'), count(some, 'stopped')].map(value => String(value).padStart(8)).join('')}${part('work')}${part('count')}`);
  }
  if (marked.length < asked) console.log(`${(asked - marked.length).toString()} cases did not run.`);
  const line = (some: typeof marked) => ({ of: some.length, right: count(some, 'right'), wrong: count(some, 'wrong'), stopped: count(some, 'stopped') });
  console.log(JSON.stringify({ area, ...line(marked), ...Object.fromEntries((['work', 'count', 'work 2', 'count 2', 'count 3'] as const).map(which => [which, line(marked.filter(r => r.half === which))])) }));
}
