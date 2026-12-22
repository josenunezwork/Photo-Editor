// `npm run readme:film`: records the README's takes from the real app and cuts its GIFs and showcase video.
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { requireDriveUrl, startDevServer } from '../drive/lib';
import { concatList, planCut, type Segment, type TakeFrames } from './cut';
import { renderOverlays } from './overlays';
import { Stage } from './stage';
import { CLIPS, STILLS, TAKES, type Clip, type Still, type Take } from './takes';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SIZE = { width: 1440, height: 900 };
const USAGE = `Usage: npm run readme:film -- (--url URL | --serve dev) take NAME...   records takes
       npm run readme:film -- cut NAME...                             cuts clips from recorded takes
       npm run readme:film -- (--url URL | --serve dev) still NAME...  takes still pictures
  --out DIR     working folder (default .tmp/readme-film)
  --media DIR   where finished clips and stills go (default docs/readme)
Takes: ${Object.keys(TAKES).join(', ')}
Clips: ${Object.keys(CLIPS).join(', ')}
Stills: ${Object.keys(STILLS).join(', ')}`;

async function recordTake(name: string, take: Take, url: string, out: string): Promise<boolean> {
  const dir = join(out, name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  const stage = await Stage.open({ url, outDir: dir, scheme: take.scheme, ...SIZE, models: take.models });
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
  console.log(problems.length === 0 ? `${name}: recorded` : `${name}: not usable\n  ${problems.join('\n  ')}`);
  return problems.length === 0;
}

function ffmpeg(args: readonly string[]): void {
  const run = spawnSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', ...args], { stdio: 'inherit' });
  if (run.status !== 0) throw new Error(`ffmpeg failed (${String(run.error ?? run.status)}).`);
}

async function takeStill(name: string, still: Still, url: string, out: string, media: string): Promise<boolean> {
  const dir = join(out, 'stills');
  await mkdir(dir, { recursive: true });
  const stage = await Stage.open({ url, outDir: dir, scheme: 'dark', ...SIZE, models: still.models });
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
  await mkdir(work, { recursive: true });
  const takes = await loadTakes(out, clip.segments);
  const cards = clip.segments.flatMap((segment) => ('card' in segment ? [segment.card] : []));
  const plan = planCut(takes, clip.segments, (card) => join(work, `card-${String(cards.indexOf(card))}.jpg`));
  await renderOverlays(work, cards, plan.captions.map((caption) => caption.text), SIZE);
  const list = join(work, 'list.txt');
  await writeFile(list, concatList(plan));

  const { x, y, width, height } = clip.crop ?? { x: 0, y: 0, ...SIZE };
  const target = join(media, clip.file);
  const inputs = ['-f', 'concat', '-safe', '0', '-i', list, ...plan.captions.flatMap((_, index) => ['-i', join(work, `caption-${index.toString()}.png`)])];
  let chain = `[0:v]settb=1/1000,fps=${clip.fps.toString()}[v0]`;
  plan.captions.forEach((caption, index) => {
    chain += `;[v${index.toString()}][${(index + 1).toString()}:v]overlay=0:0:enable='gte(t,${caption.from.toFixed(3)})*lt(t,${caption.to.toFixed(3)})'[v${(index + 1).toString()}]`;
  });
  chain += `;[v${plan.captions.length.toString()}]crop=${[width, height, x, y].map((value) => (value * 2).toString()).join(':')},scale=${clip.width.toString()}:-2:flags=lanczos`;
  const length = ['-t', plan.seconds.toFixed(3)];
  if (clip.file.endsWith('.gif')) {
    chain += ',split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=3:diff_mode=rectangle';
    ffmpeg([...inputs, '-filter_complex', chain, ...length, target]);
  } else {
    chain += ':out_range=tv,format=yuv420p';
    ffmpeg([...inputs, '-filter_complex', chain, ...length, '-an', '-c:v', 'libx264', '-preset', 'slow', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', target]);
  }
  console.log(`${name}: ${target}, ${plan.seconds.toFixed(1)} s, ${(await stat(target)).size.toString()} bytes`);
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: { url: { type: 'string' }, serve: { type: 'string' }, out: { type: 'string', default: '.tmp/readme-film' }, media: { type: 'string', default: 'docs/readme' } },
  });
  const [action, ...names] = positionals;
  const out = resolve(ROOT, values.out);
  const media = resolve(ROOT, values.media);
  const known: Record<string, unknown> = action === 'take' ? TAKES : action === 'still' ? STILLS : CLIPS;
  if ((action !== 'take' && action !== 'cut' && action !== 'still') || names.length === 0 || names.some((name) => !(name in known))) {
    console.error(USAGE);
    return 2;
  }
  if (action === 'cut') {
    for (const name of names) await cutClip(name, (CLIPS as Record<string, Clip>)[name]!, out, media);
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
        ? await takeStill(name, (STILLS as Record<string, Still>)[name]!, url, out, media)
        : await recordTake(name, (TAKES as Record<string, Take>)[name]!, url, out);
      usable = done && usable;
    }
    return usable ? 0 : 1;
  } finally {
    await server?.stop();
  }
}

process.exitCode = await main();
