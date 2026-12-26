// The image engine: an object is removed, and a logo is printed on a shoe box. These two takes need `npm run engine` running
// for this page (`--origin`), with its output in a private file that GIMPSHOP_FILM_ENGINE_LOG names. They stop at the
// Send card unless GIMPSHOP_FILM_SEND=1, because sending can cost money.
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';

import { photoFolder } from '../photos';
import type { Stage } from '../stage';
import type { Clip, Still, Take } from './types';

const RESULT_MS = 420_000;
const off = process.env.GIMPSHOP_FILM_SEND === '1' ? undefined : 'it sends a photo to a paid service, which only GIMPSHOP_FILM_SEND=1 allows';

/** Opens the app through the engine's own link. The token in it is never printed, not even in an error. */
async function connectEngine(s: Stage): Promise<void> {
  const file = process.env.GIMPSHOP_FILM_ENGINE_LOG;
  const token = file === undefined ? undefined : /worker paired at \S+#([0-9a-f]{64})/.exec(await readFile(file, 'utf8'))?.[1];
  if (token === undefined) throw new Error('No running engine: GIMPSHOP_FILM_ENGINE_LOG must name the output of `npm run engine`.');
  await s.page.goto('about:blank');
  await s.page.goto(`${new URL(s.options.url).origin}/#engine=${token}`, { waitUntil: 'domcontentloaded' }).catch(() => { throw new Error('The app did not open through the engine link.'); });
  await s.page.waitForFunction(() => window.__gimpshopDriver !== undefined, null, { timeout: 60_000 });
  await s.page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 60_000 }));
}

/** Opens the photo with Ask beside it, and marks and clears once so the model has read the photo before the camera starts. */
async function ready(s: Stage, photo: string, at: readonly [number, number]): Promise<void> {
  await connectEngine(s);
  await s.openPhoto(photo, { ask: 'open' });
  await s.idle();
  await s.click(await s.photo(...at), 0);
  await s.page.getByText('This Area').first().waitFor({ timeout: 90_000 });
  await s.click(s.role('button', 'Clear area'), 0);
  await s.pause(1500);
  await s.tidy();
}

/** `paid` allows one try of the paid image service; without it the service stays off for this request. */
async function sendAndWait(s: Stage, paid: boolean): Promise<void> {
  const send = s.role('button', 'Send with photo');
  await send.waitFor({ timeout: 90_000 });
  if (paid) {
    const limit = s.page.getByLabel(/Image limit/).first();
    await limit.fill('0.20');
    await limit.blur();
  } else {
    await s.page.getByRole('checkbox', { name: /Let the image service edit/ }).uncheck();
  }
  await s.pause(700);
  await s.mark('card');
  await s.pause(1500);
  if (process.env.GIMPSHOP_FILM_SEND !== '1') throw new Error('Rehearsed up to the Send card; nothing was sent.');
  await s.click(send, 900);
  await s.mark('sent');
  await s.role('button', 'Keep').or(s.role('button', 'Use Current Photo')).first().waitFor({ timeout: RESULT_MS });
  if (!await s.role('button', 'Keep').isVisible()) throw new Error('The engine did not take the request.');
  await s.mark('draft');
  // The engine checks its own draft and may better it: the result is what stands when it has stopped.
  for (let quiet = 0, waited = 0; quiet < 6; waited += 500) {
    if (waited > RESULT_MS) throw new Error('The engine did not finish.');
    quiet = await s.role('button', 'Keep').isVisible() && !/still improving|Comparing it with|Drafting|Checking the/i.test(await s.page.locator('body').innerText()) ? quiet + 1 : 0;
    await s.pause(500);
  }
  await s.mark('done');
}

async function keep(s: Stage): Promise<void> {
  await s.pause(2600);
  await s.click(s.role('button', 'Keep'), 1000);
  await s.mark('kept');
  await s.pause(900);
  // The mark outlives what it marked.
  await s.click(s.role('button', 'Clear area'), 700);
  // Off the photo, or Ask outlines what the pointer rests on.
  await s.hover({ x: s.options.width * 0.62, y: s.options.height * 0.9 }, 500);
  await s.mark('clear');
  await s.pause(2500);
}

/** `new-sneaker` is `sneaker` at 1650 px: with a logo attached, the box in the full photo is over the engine's size limit. */
const LID = [0.68, 0.25] as const;

/** One stroke over the spoon, from its handle to the bowl, and on over the shadow the bowl casts. */
const SPOON = [[0.537, 0.89], [0.63, 0.815], [0.722, 0.738], [0.788, 0.648], [0.772, 0.705], [0.812, 0.742], [0.862, 0.745]] as const;

export const takes: Record<string, Take> = {
  'engine-remove': {
    scheme: 'dark',
    models: true,
    off,
    prepare: (s) => ready(s, 'mug-spoon', [0.76, 0.69]),
    play: async (s) => {
      await s.pause(300);
      await s.click(s.role('button', /^Mark an area in Ask: Brush/), 800);
      await s.hover(await s.photo(...SPOON[0]), 900);
      // Wide enough to clear the rim: what lies right at the edge of a mark can leave a faint line.
      await s.key(']');
      await s.pause(300);
      await s.drag(await Promise.all(SPOON.map(([x, y]) => s.photo(x, y))), 2200);
      await s.page.getByText('This Area').first().waitFor({ timeout: 60_000 });
      await s.pause(1500);
      await s.mark('marked');
      await s.pause(600);
      await s.click(s.anchor('ask-composer'), 900);
      await s.type('remove the spoon and its shadow', 50);
      await s.pause(500);
      await s.mark('typed');
      await s.click(s.anchor('ask-send'), 600);
      await sendAndWait(s, true);
      await keep(s);
    },
  },
  'engine-logo': {
    scheme: 'dark',
    models: true,
    off,
    prepare: (s) => ready(s, 'new-sneaker', LID),
    play: async (s) => {
      await s.pause(500);
      await s.click(await s.photo(...LID), 1000);
      await s.page.getByText('This Area').first().waitFor({ timeout: 60_000 });
      await s.mark('marked');
      await s.pause(1000);
      const [chooser] = await Promise.all([s.page.waitForEvent('filechooser', { timeout: 20_000 }), s.click(s.role('button', /^Add Image/), 900)]);
      await chooser.setFiles(join(photoFolder(), 'logo.png'));
      await s.pause(1200);
      await s.mark('attached');
      await s.click(s.anchor('ask-composer'), 800);
      await s.type('print this logo on the front of the box lid', 50);
      await s.pause(500);
      await s.mark('typed');
      await s.click(s.anchor('ask-send'), 600);
      await sendAndWait(s, false);
      await keep(s);
    },
  },
};

export const stills: Record<string, Still> = {};

// Every view stays below the app's top bar: these two were filmed before the app had its name, and are not filmed again.
/** The photo and Ask, from under Ask's title to the bottom. */
const WORK = { x: 147, y: 124, width: 1081 };
const PHOTO = { x: 100, y: 205, width: 752 };
const COMPOSER = { x: 820, y: 512, width: 460 };
const NOTE = { x: 862, y: 232, width: 418 };
const READY = { x: 440, y: 130, width: 840 };

export const clips: Record<string, Clip> = {
  'engine-remove': {
    file: 'clip-engine-remove.webp', width: 1280, fps: 15,
    segments: [
      { take: 'engine-remove', from: 'start+0.3', to: 'start+1.5', view: WORK },
      { take: 'engine-remove', from: 'start+2.2', to: 'marked-0.9', view: PHOTO, seconds: 3.5 },
      { take: 'engine-remove', from: 'typed-2.7', to: 'typed+0.3', view: COMPOSER, seconds: 2.1 },
      { take: 'engine-remove', from: 'card+1.2', to: 'sent+0.2', view: READY },
      { take: 'engine-remove', from: 'done+0.2', to: 'done+1.3', view: WORK },
      { take: 'engine-remove', from: 'done+1.45', to: 'done+3.2', view: NOTE },
      { take: 'engine-remove', from: 'clear+0.3', to: 'end', view: PHOTO },
    ],
  },
  'engine-logo': {
    file: 'clip-engine-logo.webp', width: 1280, fps: 15,
    segments: [
      { take: 'engine-logo', from: 'start+0.2', to: 'marked+0.8', view: WORK },
      { take: 'engine-logo', from: 'attached-1.4', to: 'typed+0.3', view: COMPOSER, seconds: 3.5 },
      { take: 'engine-logo', from: 'card+1.2', to: 'sent+0.2', view: READY },
      { take: 'engine-logo', from: 'done+0.2', to: 'done+2.5', view: READY },
      { take: 'engine-logo', from: 'clear+0.1', to: 'end', view: PHOTO },
    ],
  },
};
