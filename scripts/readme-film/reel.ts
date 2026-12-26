// Has a clip drawn by a page (reelPage.ts) and gives its pictures, in order, to the encoder. It opens no connection: pictures
// go into the page and out of it over Playwright's own line.
import { spawn } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';

import { chromium } from '@playwright/test';

import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { ENTER_SECONDS, type Timeline } from './cut';
import ICONS from './icons.json';
import { drawPictures, type Score } from './reelPage';
import { writeWebp } from './webp';

export interface Reel {
  readonly timeline: Timeline;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly page: { readonly width: number; readonly height: number };
  readonly backdrop: boolean;
  readonly travels: boolean;
  /** 0 to 100, for a .webp. */
  readonly quality: number;
  /** A .webp, or an .mp4. */
  readonly target: string;
  /** The contact sheet: `count` moments of the clip. */
  readonly sheet: { readonly path: string; readonly count: number };
  /** Only the contact sheet, or only the pictures between two seconds. */
  readonly only?: 'sheet' | readonly [from: number, to: number];
}

/** Copies of the drawings in src/ui/icons and of Ask's mark (src/ui/primitives/AskMark.tsx), which scripts may not import: one that is drawn anew there is copied again. */
function iconMarkup(name: string): string {
  const markup = (ICONS as Readonly<Record<string, string>>)[name];
  if (markup === undefined) throw new Error(`No icon "${name}" in scripts/readme-film/icons.json.`);
  return markup;
}

/** An .mp4 every browser plays, out of JPEG pictures. */
async function writeMp4(pictures: Readable, target: string, fps: number): Promise<void> {
  const run = spawn(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', fps.toString(), '-i', '-',
    '-vf', 'scale=in_color_matrix=bt601:in_range=pc:out_color_matrix=bt709:out_range=tv,format=yuv420p', '-an', '-c:v', 'libx264', '-preset', 'slower', '-crf', '32', '-x264-params', 'aq-mode=3:qcomp=0.5',
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart', target], { stdio: ['pipe', 'inherit', 'inherit'] });
  const ended = new Promise<number | null>((done, fail) => { run.on('error', fail); run.on('close', done); });
  run.stdin.on('error', () => undefined);
  pictures.pipe(run.stdin);
  const code = await ended;
  if (code !== 0) throw new Error(`ffmpeg failed (${String(code)}). FFMPEG names the program to use.`);
}

export async function drawReel(reel: Reel): Promise<void> {
  const { timeline, width, height, fps, backdrop, travels, target } = reel;
  const raw = target.endsWith('.webp');
  const files = [...new Set(timeline.scenes.flatMap((scene) => scene.pictures.map((picture) => picture.path)))];
  const numbers = new Map(files.map((path, index) => [path, index]));
  const whole = Math.round(timeline.seconds * fps);
  const [from, to] = Array.isArray(reel.only) ? (reel.only as readonly number[]).map((second) => Math.min(whole, Math.round(second * fps))) as [number, number] : [0, whole];
  const sheetOnly = reel.only === 'sheet';
  const step = sheetOnly ? whole / reel.sheet.count : 1;
  const count = sheetOnly ? reel.sheet.count : to - from;
  const score: Score = {
    width, height, fps, first: sheetOnly ? Math.floor(step / 2) : from, count, step, sheetOnly, page: reel.page, backdrop, travels, raw, enterSeconds: ENTER_SECONDS, captions: timeline.captions,
    scenes: timeline.scenes.map((scene) => ({ ...scene, pictures: scene.pictures.map(({ at, path }) => ({ at, file: numbers.get(path)! })) })),
    icons: Object.fromEntries(timeline.captions.flatMap(({ icon }) => (icon === null ? [] : [[icon, iconMarkup(icon)]]))),
    sheet: { count: reel.sheet.count, columns: 4 },
  };

  // Pictures come back a few at a time and out of order; the page goes on when the encoder has taken one.
  const waiting = new Map<number, { readonly body: Buffer; readonly taken: () => void }>();
  let next = 0;
  const pictures = new Readable({ read: () => { flush(); } });
  // Whoever broke off says why; without a listener the stream's own error would end the program.
  pictures.on('error', () => undefined);
  const flush = (): void => {
    for (let own = waiting.get(next); own; own = waiting.get(next)) {
      waiting.delete(next);
      next += 1;
      const more = pictures.push(own.body);
      own.taken();
      if (next === count) pictures.push(null);
      if (!more) return;
    }
  };
  const browser = await chromium.launch(headlessLaunchOptions());
  try {
    const page = await browser.newPage();
    await page.exposeBinding('readPicture', (_, file: number) => readFile(files[file]!, 'base64'));
    await page.exposeBinding('givePicture', async (_, number: number | null, data: string) => {
      const body = Buffer.from(data, 'base64');
      if (number === null) await writeFile(reel.sheet.path, body);
      else await new Promise<void>((taken) => { waiting.set(number, { body, taken }); flush(); });
    });
    if (sheetOnly) { await page.evaluate(drawPictures, score); return; }
    const written = raw ? writeWebp(pictures, target, { width, height, fps, quality: reel.quality }) : writeMp4(pictures, target, fps);
    await Promise.all([page.evaluate(drawPictures, score).catch((error: unknown) => { pictures.destroy(error as Error); throw error; }), written]);
  } finally {
    await browser.close();
  }
}
