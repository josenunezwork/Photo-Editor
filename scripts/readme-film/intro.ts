// The README's opening, where the app's icons turn into what they do: made anew from the app's present name, logo and icons
// and from results of its own (intro/), then filmed for the video as a take called `intro`.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { chromium } from '@playwright/test';

import { APP_NAME, APP_TAGLINE } from '@/lib/brand';
import { BRAND_DRAWING } from '@/lib/brandDrawing';

import { photoFolder } from './photos';

const MAKER = fileURLToPath(new URL('./intro/', import.meta.url));
/** Moments of the story in intro/make.mjs, in seconds, for the video to cut on. */
const MARKS = { start: 0, brush: 1, crop: 3.25, framed: 4.78, shop: 14.1, home: 16.25, end: 17 };
const FPS = 60;

function node(script: string, args: readonly string[]): void {
  const run = spawnSync(process.execPath, [join(MAKER, script), ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (run.status !== 0) throw new Error(`intro/${script} failed.`);
}

/** Writes the .svg. The app's results in it come out of the takes `peak`, `recolour` and `shop`, which mark where they lie. */
export async function makeIntro(out: string, target: string): Promise<void> {
  const kit = join(out, 'intro');
  await mkdir(kit, { recursive: true });
  // The opening draws the logo on a grid of 24, and its own ids must not meet the logo's.
  const mark = `<g transform='scale(.24)'>${BRAND_DRAWING.replace(/(\bid="|url\(#|href="#)/gu, '$1mark-')}</g>`;
  await writeFile(join(kit, 'brand.json'), JSON.stringify({ name: APP_NAME, tagline: APP_TAGLINE, mark }));
  const small = join(kit, 'small');
  node('pictures.mjs', [out, photoFolder(), small]);
  node('make.mjs', [kit, small, target]);
}

/** The opening's first moment as a picture, clear outside its round corners: for people who have moving pictures switched off. */
export async function stillIntro(svg: string, picture: string): Promise<void> {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
    await page.setContent(`<body style="margin:0">${await readFile(svg, 'utf8')}</body>`);
    await page.waitForTimeout(400);
    await page.screenshot({ path: picture, omitBackground: true });
  } finally {
    await browser.close();
  }
}

/** Films the opening picture by picture in the video's shape: the ground goes on above and below the stage. */
export async function filmIntro(out: string, svg: string): Promise<void> {
  const dir = join(out, 'intro', 'frames');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const markup = await readFile(svg, 'utf8');
  const count = MARKS.end * FPS + 1;
  const name = (index: number): string => `f${index.toString().padStart(6, '0')}.jpg`;
  const browser = await chromium.launch();
  try {
    const tabs = 5;
    await Promise.all(Array.from({ length: tabs }, async (_, tab) => {
      const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
      await page.setContent(`<body style="margin:0">${markup}</body>`);
      await page.evaluate(() => {
        const picture = document.querySelector('svg')!;
        picture.setAttribute('viewBox', '0 -80 1280 800');
        picture.setAttribute('height', '800');
        for (const ground of [document.querySelector('#stagebox rect')!, document.querySelector('[fill="url(#ground)"]')!]) {
          ground.setAttribute('y', '-80');
          ground.setAttribute('height', '800');
          ground.removeAttribute('rx');
        }
        picture.pauseAnimations();
      });
      await page.waitForTimeout(400);
      for (let index = tab; index < count; index += tabs) {
        // The very last moment is the first one again.
        await page.evaluate((t) => { document.querySelector('svg')!.setCurrentTime(t); return new Promise((done) => { requestAnimationFrame(() => { requestAnimationFrame(done); }); }); }, index === count - 1 ? 0 : index / FPS);
        await page.screenshot({ path: join(dir, name(index)), type: 'jpeg', quality: 95 });
      }
    }));
  } finally {
    await browser.close();
  }
  const frames = Array.from({ length: count }, (_, index) => ({ file: name(index), t: index / FPS }));
  await writeFile(join(dir, 'frames.json'), JSON.stringify({ full: true, frames, marks: Object.entries(MARKS).map(([label, t]) => ({ label, t })) }));
}
