/**
 * How well does an AI work with the brush? A hundred and fifty photos with a damage of our own making and a wish in plain words. Any program
 * that has the command `hand` may be the one that works: it reads `DIR/cases/KEY.jpg` and `KEY.txt` and leaves its finished
 * photo in `DIR/rounds/ROUND/KEY/result.jpg`. The photo as it was is the answer; no model judges. By hand only, all of it offline:
 *
 *   npx vite-node scripts/score/hand.ts make DIR PHOTOS [case ...]    does the damage (PHOTOS: a folder of good photos)
 *   npx vite-node scripts/score/hand.ts replay DIR ROUND NEW [case ...] plays the strokes of ROUND again with today's brush, free
 *   npx vite-node scripts/score/hand.ts score DIR ROUND [case ...]     one line for each case, the number as the last line
 *
 * Cases named by their half (`work`, `held`, `new`) or their beginning (`cable`) are chosen together.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadHandImage, saveHandImage } from '../hand/io';
import { HAND_CASES } from './handCases';
import { damaged, enlarged } from './handDamage';
import { judge, picture } from './handJudge';

const [verb, dirArg, ...rest] = process.argv.slice(2), DIR = resolve(dirArg ?? '.');
const chosen = (names: readonly string[]) => Object.entries(HAND_CASES).filter(([key, one]) => !names.length || names.some((name) => name === one.half || key.startsWith(name)));
const photoOf = (key: string) => join(DIR, 'cases', `${key}.jpg`), truthOf = (key: string) => join(DIR, 'truth', `${key}.jpg`), placeOf = (round: string, key: string) => join(DIR, 'rounds', round, key);

async function make([photos, ...names]: readonly string[]): Promise<void> {
  for (const [key, one] of chosen(names)) {
    const source = loadHandImage(join(photos!, `${one.photo}.jpg`)).photo, { truth, photo, hex } = damaged(one.long ? enlarged(source, one.long) : source, one.damage);
    await saveHandImage(truthOf(key), truth.width, truth.height, truth.data, { quality: 95 });
    await saveHandImage(photoOf(key), photo.width, photo.height, photo.data, { quality: 95 });
    writeFileSync(join(DIR, 'cases', `${key}.txt`), one.wish.replace('{hex}', hex ?? ''));
    console.log(key, photo.width, photo.height);
  }
}

/** The newest photo that `play` or `adjust` wrote: also what a person would have if the model ran out of turns. */
function resultIn(folder: string): string | null {
  if (!existsSync(folder)) return null;
  const made = readdirSync(folder).filter((name) => name.endsWith('.hand.json')).map((name) => join(folder, name.slice(0, -'.hand.json'.length))).filter(existsSync);
  return made.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
}

const run = (command: string, args: readonly string[], env: NodeJS.ProcessEnv, minutes: number) => new Promise<string>((done) => {
  const child = spawn(command, args, { env, stdio: ['ignore', 'pipe', 'pipe'] }), stop = setTimeout(() => child.kill(), minutes * 60_000);
  let out = '';
  child.stdout.on('data', (part: Buffer) => { out += part.toString(); });
  child.stderr.on('data', (part: Buffer) => { out += part.toString(); });
  child.on('close', () => { clearTimeout(stop); done(out); });
});
async function threeAtATime<T>(list: readonly T[], work: (one: T) => Promise<void>): Promise<void> {
  const left = [...list];
  await Promise.all([0, 1, 2].map(async () => { for (let one = left.shift(); one; one = left.shift()) await work(one); }));
}

async function replay([round, next, ...names]: readonly string[]): Promise<void> {
  await threeAtATime(chosen(names).filter(([key]) => existsSync(photoOf(key))), async ([key]) => {
    const result = resultIn(placeOf(round!, key)), folder = placeOf(next!, key);
    if (!result) return;
    const { entries } = JSON.parse(readFileSync(`${result}.hand.json`, 'utf8')) as { entries: { seen?: unknown; stroke: object; strength: number }[] }, plan = join(folder, 'plan.json');
    mkdirSync(folder, { recursive: true });
    writeFileSync(plan, JSON.stringify({ strokes: entries.filter((one) => one.strength > 0).map((one) => ({ ...one.stroke, ...(one.seen ? { seen: one.seen } : {}) })) }));
    writeFileSync(join(folder, 'said.txt'), await run('node', ['scripts/hand/start.mjs', 'play', photoOf(key), plan, '--out', join(folder, 'result.jpg')], process.env, 5));
  });
}

async function score([round, ...names]: readonly string[]): Promise<void> {
  const count = { of: 0, right: 0, better: 0, untouched: 0, worse: 0 };
  for (const [key, one] of chosen(names).filter(([name]) => existsSync(photoOf(name)))) {
    const result = resultIn(placeOf(round!, key)), truth = loadHandImage(truthOf(key)).photo, photo = loadHandImage(photoOf(key)).photo;
    const { verdict, outcome, why, numbers, box } = judge(one.damage, photo, result ? loadHandImage(result).photo : photo, truth);
    count.of += 1; count[outcome] += 1;
    console.log(JSON.stringify({ key, half: one.half, verdict, outcome, why, ...numbers }));
    const row = picture([photo, result ? loadHandImage(result).photo : photo, truth], box);
    await saveHandImage(join(DIR, 'rounds', round!, 'sheets', `${key}.jpg`), row.width, row.height, row.data, { quality: 90 });
  }
  console.log(JSON.stringify({ area: 'hand', ...count }));
}

const VERBS: Readonly<Record<string, (args: readonly string[]) => Promise<void>>> = { make, replay, score };
await (VERBS[verb ?? ''] ?? (async () => { console.log('make, replay or score: see the top of this file.'); }))(rest);
