// `npm run docs:pictures`: takes the pictures of the manual in the real app, all of them or the ones named, and puts them
// into docs/screenshots. They are played on the README's film stage: a real pointer, the demo photos, no outside host.
import { copyFile, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { chromium } from '@playwright/test';

import { canonicalScreenshotNames, MOVING_PICTURE, STILL_PICTURE, type CanonicalScreenshotName } from '../docs-screenshot-manifest';
import { requireDriveUrl, startDevServer } from '../drive/lib';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { planCut, type TakeFrames } from '../readme-film/cut';
import { drawReel } from '../readme-film/reel';
import { Stage } from '../readme-film/stage';
import { drawStill } from './draw';
import type { Clip, Picture, Still } from './picture';
import { PICTURES } from './pictures';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = { width: 1280, height: 800 };
const USAGE = `Usage: npm run docs:pictures -- (--url URL | --serve dev) [NAME...]   takes all pictures, or the ones named
  --out DIR     working folder (default .tmp/docs-pictures); sheet.png in it shows every picture of the manual
  --media DIR   where the finished pictures go (default docs/screenshots)
Pictures: ${canonicalScreenshotNames.map((name) => name.replace('.webp', '')).join(', ')}`;

interface Folders { readonly out: string; readonly media: string }

const kiloBytes = (bytes: number): string => `${(bytes / 1000).toFixed(0)} kB`;

/** Plays one piece of work on a fresh stage; an error on the page or a blocked request spoils it. */
async function onStage<T>(options: Omit<Parameters<typeof Stage.open>[0], 'scheme' | 'width' | 'height'>, work: (stage: Stage) => Promise<T>): Promise<T> {
  await rm(options.outDir, { recursive: true, force: true });
  await mkdir(options.outDir, { recursive: true });
  const stage = await Stage.open({ ...options, scheme: 'dark', ...PAGE });
  let made: T;
  try {
    made = await work(stage);
  } catch (error) {
    await stage.shot('failed').catch(() => undefined);
    await stage.close();
    throw new Error(`${String(error)}\n  See ${options.outDir}.`);
  }
  const problems = await stage.close();
  if (problems.length > 0) throw new Error(problems.join('\n  '));
  return made;
}

async function takeStill(target: string, picture: Still, url: string, outDir: string): Promise<string> {
  const { view, numbers = [] } = picture;
  // The app itself draws as many pixels as the picture needs, so nothing is made larger or smaller afterwards.
  const scale = STILL_PICTURE.width / view.width;
  const drawn = await onStage({ url, outDir, models: picture.models ?? false, scale }, async (stage) => {
    await picture.prepare(stage);
    if (!picture.held) await stage.page.evaluate(() => { document.getElementById('__drive-cursor')?.remove(); });
    await stage.pause(500);
    const whole = (await stage.page.screenshot()).toString('base64');
    return stage.page.evaluate(drawStill, {
      ...STILL_PICTURE, whole, x: Math.round(view.x * scale), y: Math.round(view.y * scale),
      numbers: numbers.map((at) => ({ x: (at.x - view.x) * scale, y: (at.y - view.y) * scale })),
    });
  });
  if (!drawn) throw new Error(`It weighs more than ${kiloBytes(STILL_PICTURE.maxBytes)}. Show less of the page, or a calmer photo.`);
  await writeFile(target, Buffer.from(drawn.data, 'base64'));
  return `quality ${drawn.quality.toString()}`;
}

async function takeClip(target: string, picture: Clip, url: string, outDir: string): Promise<string> {
  await onStage({ url, outDir, models: picture.models ?? false }, async (stage) => {
    await picture.prepare(stage);
    await stage.record();
    await picture.play(stage);
    await stage.stop();
  });
  const dir = join(outDir, 'frames');
  const take: TakeFrames = { ...(JSON.parse(await readFile(join(dir, 'frames.json'), 'utf8')) as Omit<TakeFrames, 'dir'>), dir };
  const timeline = planCut({ take }, picture.segments.map((segment) => ({ ...segment, take: 'take' })), false);
  const drawn = join(outDir, 'drawn.webp');
  for (let quality = 80; quality >= 56; quality -= 8) {
    await drawReel({ timeline, ...MOVING_PICTURE, fps: picture.fps ?? 15, page: PAGE, backdrop: false, travels: false, quality, target: drawn, sheet: { path: join(outDir, 'sheet.jpg'), count: 16 } });
    if ((await stat(drawn)).size > MOVING_PICTURE.maxBytes) continue;
    await copyFile(drawn, target);
    return `${timeline.seconds.toFixed(1)} s, quality ${quality.toString()}`;
  }
  throw new Error(`It weighs more than ${kiloBytes(MOVING_PICTURE.maxBytes)}. Make it shorter, or move less of it at once.`);
}

async function take(name: CanonicalScreenshotName, url: string, { out, media }: Folders): Promise<string> {
  const picture: Picture = PICTURES[name];
  const target = join(media, name);
  const outDir = join(out, name.replace('.webp', ''));
  const note = 'play' in picture ? await takeClip(target, picture, url, outDir) : await takeStill(target, picture, url, outDir);
  return `${kiloBytes((await stat(target)).size)}, ${note}`;
}

/** Every picture of the manual on one sheet; a clip as sixteen of its moments. */
async function drawSheet({ out, media }: Folders): Promise<string> {
  const cells = await Promise.all(canonicalScreenshotNames.map(async (name) => {
    const moments = join(out, name.replace('.webp', ''), 'sheet.jpg');
    const picture = 'play' in PICTURES[name] ? await readFile(moments).catch(() => null) : null;
    const data = picture ? `data:image/jpeg;base64,${picture.toString('base64')}` : await readFile(join(media, name)).then((bytes) => `data:image/webp;base64,${bytes.toString('base64')}`, () => '');
    return `<figure><img src="${data}"><figcaption>${name}</figcaption></figure>`;
  }));
  const browser = await chromium.launch(headlessLaunchOptions());
  try {
    const page = await browser.newPage({ viewport: { width: 2640, height: 800 } });
    await page.setContent(`<style>body{margin:20px;display:grid;grid-template-columns:repeat(4,1fr);gap:20px;background:#fff;font:600 20px system-ui}figure{margin:0}img{width:100%;aspect-ratio:1.6;display:block}</style>${cells.join('')}`);
    const path = join(out, 'sheet.png');
    await page.screenshot({ path, fullPage: true });
    return path;
  } finally {
    await browser.close();
  }
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { url: { type: 'string' }, serve: { type: 'string' }, out: { type: 'string', default: '.tmp/docs-pictures' }, media: { type: 'string', default: 'docs/screenshots' } },
  });
  const names = canonicalScreenshotNames.filter((name) => positionals.length === 0 || positionals.includes(name.replace('.webp', '')));
  if ((positionals.length > 0 && names.length !== new Set(positionals).size) || (values.url === undefined) === (values.serve !== 'dev')) {
    console.error(USAGE);
    return 2;
  }
  const folders: Folders = { out: resolve(ROOT, values.out), media: resolve(ROOT, values.media) };
  await mkdir(folders.media, { recursive: true });
  if (values.url !== undefined) requireDriveUrl(values.url);
  const server = values.url === undefined ? await startDevServer(ROOT) : null;
  const url = values.url ?? server!.url;
  const failed: string[] = [];
  try {
    for (const name of names) {
      // A busy machine can make a page come too late. What fails twice is broken.
      const note = await take(name, url, folders).catch(() => take(name, url, folders)).catch((error: unknown) => {
        failed.push(name);
        return `failed. ${error instanceof Error ? error.message : String(error)}`;
      });
      console.log(`${name}: ${note}`);
    }
  } finally {
    await server?.stop();
  }
  console.log(`Look at ${await drawSheet(folders)}`);
  if (failed.length > 0) console.log(`Failed: ${failed.join(', ')}`);
  return failed.length === 0 ? 0 : 1;
}

process.exitCode = await main();
