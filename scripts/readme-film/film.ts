// `npm run readme:film`: records the README's takes from the real app and cuts its clips and showcase video.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { requireDriveUrl, startDevServer } from '../drive/lib';
import { planCut, type Segment, type TakeFrames } from './cut';
import { drawReel, type Reel } from './reel';
import { Stage } from './stage';
import { CLIPS, STILLS, TAKES } from './takes';
import type { Clip, Still, Take } from './takes/types';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = { width: 1280, height: 800 };
const USAGE = `Usage: npm run readme:film -- (--url URL | --serve dev) take NAME...      records takes
       npm run readme:film -- (--url URL | --serve dev) rehearse NAME...  plays takes with a picture at each mark
       npm run readme:film -- cut NAME...                                cuts clips from recorded takes
       npm run readme:film -- (--url URL | --serve dev) still NAME...     takes still pictures
  --glance      cut: only the contact sheet, in a few seconds
  --part 12-20  cut: only these seconds, beside the contact sheet
  --out DIR     working folder (default .tmp/readme-film); a cut leaves sheet.jpg, moments of the clip, in its cut/NAME
  --media DIR   where finished clips and stills go (default docs/readme)
Takes: ${Object.keys(TAKES).join(', ')}
Clips: ${Object.keys(CLIPS).join(', ')}
Stills: ${Object.keys(STILLS).join(', ')}`;

const even = (value: number): number => Math.round(value / 2) * 2;

async function recordTake(name: string, take: Take, url: string, out: string, rehearse: boolean): Promise<boolean> {
  const dir = join(out, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const stage = await Stage.open({ url, outDir: dir, scheme: take.scheme, ...PAGE, models: take.models, rehearse });
  let failure: string | null = null;
  try {
    await take.prepare(stage);
    await stage.record();
    await take.play(stage);
    await stage.stop();
  } catch (error) {
    failure = String(error);
    await stage.shot('failed').catch(() => undefined);
  }
  const problems = [...(failure === null ? [] : [failure]), ...(await stage.close())];
  console.log(problems.length === 0 ? `${name}: ${rehearse ? 'played' : 'recorded'}` : `${name}: not usable\n  ${problems.join('\n  ')}`);
  return problems.length === 0;
}

function ffmpeg(args: readonly string[]): void {
  const run = spawnSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`ffmpeg failed (${String(run.error ?? run.status)}). FFMPEG names the program to use.`);
}

async function takeStill(name: string, still: Still, url: string, out: string, media: string): Promise<boolean> {
  const dir = join(out, 'stills');
  await mkdir(dir, { recursive: true });
  const stage = await Stage.open({ url, outDir: dir, scheme: 'dark', ...PAGE, models: still.models });
  const picture = join(dir, `${name}.png`);
  let failure: string | null = null;
  try {
    await still.prepare(stage);
    await stage.still(picture);
  } catch (error) {
    failure = String(error);
    await stage.shot(`${name}-failed`).catch(() => undefined);
  }
  const problems = [...(failure === null ? [] : [failure]), ...(await stage.close())];
  if (problems.length === 0) ffmpeg(['-i', picture, '-q:v', '3', join(media, still.file)]);
  console.log(problems.length === 0 ? `${name}: ${join(media, still.file)}` : `${name}: not usable\n  ${problems.join('\n  ')}`);
  return problems.length === 0;
}

async function loadTakes(out: string, segments: readonly Segment[]): Promise<Record<string, TakeFrames>> {
  const names = new Set(segments.map((segment) => segment.take));
  return Object.fromEntries(await Promise.all([...names].map(async (name) => {
    const dir = join(out, name, 'frames');
    const recorded = JSON.parse(await readFile(join(dir, 'frames.json'), 'utf8')) as Omit<TakeFrames, 'dir'>;
    return [name, { ...recorded, dir }] as const;
  })));
}

async function cutClip(name: string, clip: Clip, out: string, media: string, only?: Reel['only']): Promise<void> {
  const timeline = planCut(await loadTakes(out, clip.segments), clip.segments, clip.travels ?? false);
  const work = join(out, 'cut', name);
  await mkdir(work, { recursive: true });
  const target = only === undefined ? join(media, clip.file) : join(work, `part-${clip.file}`);
  const sheet = join(work, 'sheet.jpg');
  await drawReel({
    timeline, width: clip.width, height: even(clip.width * (clip.shape ?? PAGE.height / PAGE.width)), fps: clip.fps, page: PAGE, backdrop: clip.backdrop ?? false, travels: clip.travels ?? false,
    quality: clip.quality ?? 72, target, sheet: { path: sheet, count: clip.backdrop ? 24 : 12 }, only,
  });
  if (only === 'sheet') { console.log(`${name}: ${timeline.seconds.toFixed(1)} s; look at ${sheet}`); return; }
  console.log(`${name}: ${target}, ${timeline.seconds.toFixed(1)} s, ${((await stat(target)).size / 1024).toFixed(0)} kB; look at ${sheet}`);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' }, serve: { type: 'string' }, out: { type: 'string', default: '.tmp/readme-film' }, media: { type: 'string', default: 'docs/readme' },
      glance: { type: 'boolean', default: false }, part: { type: 'string' },
    },
  });
  const [action, ...names] = positionals;
  const out = resolve(ROOT, values.out);
  const media = resolve(ROOT, values.media);
  const known: Readonly<Record<string, unknown>> = action === 'take' || action === 'rehearse' ? TAKES : action === 'still' ? STILLS : CLIPS;
  if (!['take', 'rehearse', 'cut', 'still'].includes(action ?? '') || names.length === 0 || names.some((name) => !(name in known))) {
    console.error(USAGE);
    return 2;
  }
  if (action === 'cut') {
    const [from, to] = (values.part ?? '').split('-').map(Number);
    for (const name of names) await cutClip(name, CLIPS[name]!, out, media, values.glance ? 'sheet' : to === undefined ? undefined : [from!, to]);
    return 0;
  }
  if ((values.url === undefined) === (values.serve !== 'dev')) {
    console.error(USAGE);
    return 2;
  }
  if (values.url !== undefined) requireDriveUrl(values.url);
  const server = values.url === undefined ? await startDevServer(ROOT) : null;
  try {
    let usable = true;
    const url = values.url ?? server!.url;
    for (const name of names) {
      const done = action === 'still'
        ? await takeStill(name, STILLS[name]!, url, out, media)
        : await recordTake(name, TAKES[name]!, url, out, action === 'rehearse');
      usable = done && usable;
    }
    return usable ? 0 : 1;
  } finally {
    await server?.stop();
  }
}

process.exitCode = await main();
