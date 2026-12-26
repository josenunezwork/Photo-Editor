// `npm run readme:film`: films the README's takes in the real app and cuts its clips, its opening and its video from them.
import { spawnSync } from 'node:child_process';
import { access, mkdir, readFile, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { requireDriveUrl, startDevServer } from '../drive/lib';
import { planCut, pointerJumps, type Step, type TakeFrames } from './cut';
import { filmIntro, makeIntro, stillIntro } from './intro';
import { drawReel, type Reel } from './reel';
import { Stage } from './stage';
import { CLIPS, STILLS, TAKES } from './takes';
import type { Clip, Still, Take } from './takes/types';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const PAGE = { width: 1280, height: 800 };
/** The opening: an .svg for the README, and a take of that name for the video. */
const INTRO = 'intro';
const USAGE = `Usage: npm run readme:film -- (--url URL | --serve dev) all                films all of it and cuts all of it; goes on when a part fails
       npm run readme:film -- (--url URL | --serve dev) take NAME...       films takes
       npm run readme:film -- (--url URL | --serve dev) rehearse NAME...   plays takes with a picture at each mark
       npm run readme:film -- (--url URL | --serve dev) still NAME...      takes still pictures
       npm run readme:film -- cut NAME...                                 cuts clips from filmed takes; "${INTRO}" makes the opening
  --glance      cut: only the contact sheet, in a few seconds
  --part 12-20  cut: only these seconds, beside the contact sheet
  --out DIR     working folder (default .tmp/readme-film); a cut leaves sheet.jpg, moments of the clip, in its cut/NAME
  --media DIR   where finished clips and stills go (default docs/readme)
Takes: ${Object.keys(TAKES).join(', ')}
Clips: ${Object.keys(CLIPS).join(', ')}
Stills: ${Object.keys(STILLS).join(', ')}`;

interface Folders { readonly out: string; readonly media: string }

const even = (value: number): number => Math.round(value / 2) * 2;
const framesOf = (out: string, take: string): string => join(out, take, 'frames');
const isThere = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

function ffmpeg(args: readonly string[]): void {
  const run = spawnSync(process.env.FFMPEG ?? 'ffmpeg', ['-v', 'error', '-y', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
  if (run.status !== 0) throw new Error(`ffmpeg failed (${String(run.error ?? run.status)}). FFMPEG names the program to use.`);
}

/** Plays one piece of work on a fresh stage and says what makes it unusable. */
async function onStage(options: Parameters<typeof Stage.open>[0], failed: string, work: (stage: Stage) => Promise<void>): Promise<string[]> {
  const stage = await Stage.open(options);
  const problems: string[] = [];
  try {
    await work(stage);
  } catch (error) {
    problems.push(String(error));
    await stage.shot(failed).catch(() => undefined);
  }
  return [...problems, ...(await stage.close())];
}

/** A take is filmed beside the one that is there and takes its place only when it is usable. */
async function recordTake(name: string, take: Take, url: string, { out }: Folders, rehearse: boolean): Promise<string> {
  const dir = join(out, rehearse ? 'rehearsals' : 'filming', name);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  let way: readonly Step[] = [];
  const problems = await onStage({ url, outDir: dir, scheme: take.scheme, ...PAGE, models: take.models, rehearse }, 'failed', async (stage) => {
    await take.prepare(stage);
    await stage.record();
    await take.play(stage);
    await stage.stop();
    way = stage.pointer.way;
  });
  if (problems.length > 0) throw new Error(`${problems.join('\n  ')}\n  See ${dir}.`);
  if (rehearse) return `played; look at ${dir}`;
  await rm(join(out, name), { recursive: true, force: true });
  await rename(dir, join(out, name));
  const filmed = await readTake(out, name);
  const jumps = pointerJumps(filmed, way);
  return `filmed, ${(filmed.marks.at(-1)!.t - filmed.marks[0]!.t).toFixed(1)} s; ${jumps.length === 0 ? 'the pointer never jumps' : `the pointer jumps ${jumps.join(', ')}`}`;
}

async function takeStill(name: string, still: Still, url: string, { out, media }: Folders): Promise<string> {
  const dir = join(out, 'stills');
  await mkdir(dir, { recursive: true });
  const picture = join(dir, `${name}.png`);
  const problems = await onStage({ url, outDir: dir, scheme: 'dark', ...PAGE, models: still.models }, `${name}-failed`, async (stage) => {
    await still.prepare(stage);
    await stage.still(picture);
  });
  if (problems.length > 0) throw new Error(`${problems.join('\n  ')}\n  See ${dir}.`);
  ffmpeg(['-i', picture, '-q:v', '3', join(media, still.file)]);
  return join(media, still.file);
}

async function readTake(out: string, name: string): Promise<TakeFrames> {
  const dir = framesOf(out, name);
  return { ...(JSON.parse(await readFile(join(dir, 'frames.json'), 'utf8')) as Omit<TakeFrames, 'dir'>), dir };
}

async function cutClip(name: string, clip: Clip, { out, media }: Folders, only?: Reel['only']): Promise<string> {
  const names = [...new Set(clip.segments.map((segment) => segment.take))];
  const takes = Object.fromEntries(await Promise.all(names.map(async (take) => [take, await readTake(out, take)] as const)));
  const timeline = planCut(takes, clip.segments, clip.travels ?? false);
  const work = join(out, 'cut', name);
  await mkdir(work, { recursive: true });
  const target = only === undefined ? join(media, clip.file) : join(work, `part-${clip.file}`);
  const sheet = join(work, 'sheet.jpg');
  await drawReel({
    timeline, width: clip.width, height: even(clip.width * (clip.shape ?? PAGE.height / PAGE.width)), fps: clip.fps, page: PAGE, backdrop: clip.backdrop ?? false, travels: clip.travels ?? false,
    quality: clip.quality ?? 72, target, sheet: { path: sheet, count: clip.backdrop ? 24 : 12 }, only,
  });
  const made = only === 'sheet' ? '' : `${target}, ${((await stat(target)).size / 1024).toFixed(0)} kB, `;
  return `${made}${timeline.seconds.toFixed(1)} s in all; look at ${sheet}`;
}

async function makeOpening({ out, media }: Folders): Promise<string> {
  const svg = join(media, `${INTRO}.svg`);
  await makeIntro(out, svg, join(media, `${INTRO}-light.svg`));
  const picture = join(out, INTRO, 'still.png');
  await stillIntro(svg, picture);
  ffmpeg(['-i', picture, '-c:v', 'libwebp', '-q:v', '92', join(media, `${INTRO}-still.webp`)]);
  await filmIntro(out, svg);
  return `${svg}, ${((await stat(svg)).size / 1024).toFixed(0)} kB, the same on a light ground, and its still`;
}

/** Does one part, prints one line about it, and says whether it went well. */
async function part(name: string, work: () => Promise<string>, whole: boolean): Promise<boolean> {
  try {
    console.log(`${name}: ${await work()}`);
    return true;
  } catch (error) {
    const text = error instanceof Error ? error.message : String(error);
    console.log(`${name}: failed. ${whole ? text : text.split('\n', 1)[0]!.slice(0, 300)}`);
    return false;
  }
}

/** Everything README.md shows. Its video and its first clip come first, so a run that is broken off gives those. */
async function filmAll(url: string, folders: Folders): Promise<string[]> {
  const failed: string[] = [];
  const run = async (name: string, work: () => Promise<string>): Promise<void> => { if (!(await part(name, work, false))) failed.push(name); };
  const readme = await readFile(join(ROOT, 'README.md'), 'utf8');
  const shown = new Set<string>();
  for (const name of new Set(['showcase', 'hero', ...Object.keys(CLIPS)])) {
    if (readme.includes(CLIPS[name]!.file)) shown.add(name);
    else console.log(`clip ${name}: left out, because README.md does not show ${CLIPS[name]!.file}`);
  }
  const again: string[] = [];
  for (const name of new Set([...shown].flatMap((clip) => CLIPS[clip]!.segments.map((segment) => segment.take)))) {
    const take = TAKES[name];
    if (take?.off !== undefined) console.log(`${name}: left out, because ${take.off}`);
    else if (take && !(await part(name, () => recordTake(name, take, url, folders, false), false))) again.push(name);
  }
  // A busy machine can make a page come too late. What fails twice is broken.
  for (const name of again) await run(name, () => recordTake(name, TAKES[name]!, url, folders, false));
  for (const [name, still] of Object.entries(STILLS)) await run(`still ${name}`, () => takeStill(name, still, url, folders));
  await run(INTRO, () => makeOpening(folders));
  for (const name of shown) {
    const clip = CLIPS[name]!, missing = [] as string[];
    for (const take of new Set(clip.segments.map((segment) => segment.take))) if (!(await isThere(join(framesOf(folders.out, take), 'frames.json')))) missing.push(take);
    if (missing.length > 0) console.log(`clip ${name}: left out, because these takes are not filmed: ${missing.join(', ')}`);
    else await run(`clip ${name}`, () => cutClip(name, clip, folders));
  }
  return failed;
}

async function main(): Promise<number> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: 'string' }, serve: { type: 'string' }, out: { type: 'string', default: '.tmp/readme-film' }, media: { type: 'string', default: 'docs/readme' },
      glance: { type: 'boolean', default: false }, part: { type: 'string' },
    },
  });
  const [action = '', ...names] = positionals;
  const known: Readonly<Record<string, Readonly<Record<string, unknown>>>> = { all: {}, take: TAKES, rehearse: TAKES, still: STILLS, cut: { ...CLIPS, [INTRO]: true } };
  const usable = known[action] !== undefined && (action === 'all') === (names.length === 0) && names.every((name) => name in known[action]!);
  const filming = action !== 'cut';
  if (!usable || (filming && (values.url === undefined) === (values.serve !== 'dev'))) {
    console.error(USAGE);
    return 2;
  }
  const folders: Folders = { out: resolve(ROOT, values.out), media: resolve(ROOT, values.media) };
  await mkdir(folders.media, { recursive: true });
  // Better now than after a quarter of an hour of filming.
  if (action !== 'take' && action !== 'rehearse' && !values.glance) {
    try { ffmpeg(['-version']); } catch (error) { console.error((error as Error).message); return 1; }
  }
  const failed: string[] = [];
  const run = async (name: string, work: () => Promise<string>): Promise<void> => { if (!(await part(name, work, true))) failed.push(name); };
  if (!filming) {
    const [from, to] = (values.part ?? '').split('-').map(Number);
    for (const name of names) await run(name, () => (name === INTRO ? makeOpening(folders) : cutClip(name, CLIPS[name]!, folders, values.glance ? 'sheet' : to === undefined ? undefined : [from!, to])));
    return failed.length === 0 ? 0 : 1;
  }
  if (values.url !== undefined) requireDriveUrl(values.url);
  const server = values.url === undefined ? await startDevServer(ROOT) : null;
  const url = values.url ?? server!.url;
  try {
    if (action === 'all') failed.push(...await filmAll(url, folders));
    for (const name of names) await run(name, () => (action === 'still' ? takeStill(name, STILLS[name]!, url, folders) : recordTake(name, TAKES[name]!, url, folders, action === 'rehearse')));
  } finally {
    await server?.stop();
  }
  if (failed.length > 0) console.log(`Failed: ${failed.join(', ')}`);
  return failed.length === 0 ? 0 : 1;
}

process.exitCode = await main();
