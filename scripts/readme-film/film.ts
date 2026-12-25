// `npm run readme:film`: records the README's takes from the real app and cuts its clips and showcase video.
import { spawn, spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { requireDriveUrl, startDevServer } from '../drive/lib';
import { cameraFilter } from './camera';
import { concatList, planCut, type Segment, type TakeFrames } from './cut';
import { renderOverlays, windowBox } from './overlays';
import { Stage } from './stage';
import { CLIPS, STILLS, TAKES } from './takes';
import type { Clip, Still, Take } from './takes/types';
import { writeWebp } from './webp';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = { width: 1280, height: 800 };
const USAGE = `Usage: npm run readme:film -- (--url URL | --serve dev) take NAME...      records takes
       npm run readme:film -- (--url URL | --serve dev) rehearse NAME...  plays takes with a picture at each mark
       npm run readme:film -- cut NAME...                                cuts clips from recorded takes
       npm run readme:film -- (--url URL | --serve dev) still NAME...     takes still pictures
  --out DIR     working folder (default .tmp/readme-film); a cut leaves sheet.jpg, twelve moments of the clip, there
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

/** Sends the clip's pictures to `writeWebp` as they are made. */
async function ffmpegWebp(args: readonly string[], target: string, clip: Parameters<typeof writeWebp>[2]): Promise<void> {
  const run = spawn(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'pipe', 'inherit'] });
  const ended = new Promise<number | null>((done, fail) => { run.on('error', fail); run.on('close', done); });
  await writeWebp(run.stdout, target, clip);
  const code = await ended;
  if (code !== 0) throw new Error(`ffmpeg failed (${String(code)}). FFMPEG names the program to use.`);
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
  const names = new Set(segments.flatMap((segment) => ('take' in segment ? [segment.take] : [])));
  return Object.fromEntries(await Promise.all([...names].map(async (name) => {
    const dir = join(out, name, 'frames');
    const recorded = JSON.parse(await readFile(join(dir, 'frames.json'), 'utf8')) as Omit<TakeFrames, 'dir'>;
    return [name, { ...recorded, dir }] as const;
  })));
}

async function cutClip(name: string, clip: Clip, out: string, media: string): Promise<void> {
  const work = join(out, 'cut', name);
  await rm(work, { recursive: true, force: true });
  await mkdir(work, { recursive: true });
  const cards = clip.segments.flatMap((segment) => ('card' in segment ? [segment.card] : []));
  const plan = planCut(await loadTakes(out, clip.segments), clip.segments);
  const size = { width: clip.width, height: even(clip.width * (clip.shape ?? PAGE.height / PAGE.width)) };
  // A .webp keeps see-through corners, so it looks right on GitHub's light and dark pages.
  const window = clip.backdrop ? { ...windowBox(size), radius: size.width * 0.0125 } : clip.file.endsWith('.webp') ? { x: 0, y: 0, ...size, radius: size.width * 0.011 } : null;
  const outer = clip.backdrop && clip.file.endsWith('.webp');
  await renderOverlays(work, { cards, captions: plan.captions.map((caption) => caption.text), out: size, window, ...(outer ? { outerRadius: size.width * 0.0125 } : {}) });
  const list = join(work, 'list.txt');
  await writeFile(list, concatList(plan));

  const inputs = ['-f', 'concat', '-safe', '0', '-i', list];
  const links: string[] = [];
  let pictures = 0;
  let video = '0:v';
  /** Runs `filters` on the clip so far; `under` and `over` are more inputs before and after it. */
  const then = (filters: string, o: { under?: string; over?: string } = {}): void => {
    const next = `v${links.length.toString()}`;
    links.push(`${o.under === undefined ? '' : `[${o.under}]`}[${video}]${o.over === undefined ? '' : `[${o.over}]`}${filters}[${next}]`);
    video = next;
  };
  /** A still picture that lasts as long as the clip. */
  const picture = (file: string, filters = ''): string => {
    inputs.push('-i', join(work, file));
    pictures += 1;
    links.push(`[${pictures.toString()}:v]format=rgba,loop=loop=-1:size=1,settb=1/90000,setpts=N/(${clip.fps.toString()}*TB)${filters}[p${pictures.toString()}]`);
    return `p${pictures.toString()}`;
  };
  /** Fades a picture in at `from` and out before `to`; null leaves that end hard. */
  const fade = (from: number | null, to: number | null, seconds: number): string => (from === null ? '' : `,fade=t=in:st=${from.toFixed(3)}:d=${seconds.toString()}:alpha=1`)
    + (to === null ? '' : `,fade=t=out:st=${(to - seconds).toFixed(3)}:d=${seconds.toString()}:alpha=1`);
  const during = (from: number, to: number): string => `enable='gte(t,${from.toFixed(3)})*lt(t,${to.toFixed(3)})'`;

  then(`settb=1/90000,fps=${clip.fps.toString()},${cameraFilter(plan.shots, PAGE, window ?? size)},format=rgba`);
  if (window !== null) then('alphamerge', { over: picture('mask.png', `,crop=${window.width.toString()}:${window.height.toString()}:0:0,format=gray`) });
  if (window !== null && clip.backdrop) then(`overlay=${window.x.toString()}:${window.y.toString()}`, { under: picture('backdrop.png') });
  for (const [index, { from, to }] of plan.captions.entries()) {
    then(`overlay=x=(W-w)/2:y=H-h-H*0.015:${during(from, to)}`, { over: picture(`caption-${index.toString()}.png`, fade(from, to, 0.2)) });
  }
  // Cards cover the whole picture, backdrop and all, and fade into what follows.
  for (const [index, { from, to }] of plan.cards.entries()) {
    then(`overlay=0:0:${during(from, to)}`, { over: picture(`card-${index.toString()}.jpg`, fade(from === 0 ? null : from, to >= plan.seconds ? null : to, 0.4)) });
  }
  if (outer) then('alphamerge', { over: picture('outer.png', ',format=gray') });
  links.push(`[${video}]trim=duration=${plan.seconds.toFixed(3)},split[clip][moments]`, `[moments]fps=${(12 / plan.seconds).toFixed(5)},scale=560:-2,tile=3x4:padding=6[sheet]`);

  const target = join(media, clip.file);
  const sheet = ['-map', '[sheet]', '-frames:v', '1', '-q:v', '3', join(work, 'sheet.jpg')];
  const encode = (last: readonly string[], options: readonly string[]): void => {
    ffmpeg([...inputs, '-filter_complex', [...links, ...last].join(';'), '-map', '[done]', ...options, target, ...sheet]);
  };
  if (clip.file.endsWith('.gif')) {
    encode(['[clip]split[a][b]', '[a]palettegen=stats_mode=full[colors]', '[b][colors]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle[done]'], []);
  } else if (clip.file.endsWith('.webp')) {
    await ffmpegWebp([...inputs, '-filter_complex', [...links, '[clip]format=rgba[done]'].join(';'), '-map', '[done]', '-f', 'rawvideo', '-', ...sheet], target, { ...size, fps: clip.fps, quality: clip.quality ?? 72 });
  } else {
    encode(['[clip]scale=out_color_matrix=bt709:out_range=tv,format=yuv420p[done]'], ['-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-movflags', '+faststart']);
  }
  console.log(`${name}: ${target}, ${plan.seconds.toFixed(1)} s, ${((await stat(target)).size / 1024).toFixed(0)} kB; look at ${join(work, 'sheet.jpg')}`);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { url: { type: 'string' }, serve: { type: 'string' }, out: { type: 'string', default: '.tmp/readme-film' }, media: { type: 'string', default: 'docs/readme' } },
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
    for (const name of names) await cutClip(name, CLIPS[name]!, out, media);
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
