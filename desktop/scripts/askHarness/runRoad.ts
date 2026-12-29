/**
 * Runs programs of jobs through the whole road: passes, tools, box (docs/adr/draft-askroad.md). It writes nothing but its folder.
 *
 *   npx vite-node desktop/scripts/askHarness/runRoad.ts -- --jobs <folder> --programs <folder of ID.js> --out <folder> [--only J01,J02] [--drawings <run of runChain>] [--asker <file.mjs>] [--painter <file.mjs>] [--cap 1] [--picture-cap 0]
 *
 * For nothing: `--drawings` lays the pictures an earlier run paid for (`<job>/paint-N`), the first for the first drawing of the
 * job, and so on; answers of eyes come from <out>/../answers when they were given before. Without `--asker` nobody is asked
 * anew, without `--painter` nothing is drawn anew.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { remembered } from '@/lib/automation/askChain/memory';
import { NoAnswer, type Painted, type Pixels } from '@/lib/automation/askChain/types';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { cardOf, newMemory, runInPasses } from '@/lib/automation/askRoad/passes';
import { ProgramBoxError } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { answersIn, askClaude, localTools, paintBy, takeSecrets } from './chainPorts';
import { Purse } from './purse';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { jobs: { type: 'string' }, programs: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, drawings: { type: 'string' }, asker: { type: 'string' }, painter: { type: 'string' }, cap: { type: 'string', default: '1' }, 'picture-cap': { type: 'string', default: '0' } } });
if (!args.jobs || !args.programs || !args.out) throw new Error('Usage: runRoad.ts -- --jobs <folder> --programs <folder> --out <folder>');
const env = takeSecrets(), jobs = resolve(args.jobs), programs = resolve(args.programs), out = resolve(args.out), beside = dirname(out);
mkdirSync(out, { recursive: true });
const purse = new Purse(join(beside, 'spent.jsonl'), { claude: Number(args.cap), pictures: Number(args['picture-cap']) }, { run: basename(out), only: args.only });
const pixelsOf = (path: string): Pixels => { const { data, height, width } = loadHandImage(path).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

/** What an earlier run paid for, one picture after the other. */
function drawingsOf(id: string): (() => Promise<Painted>) | null {
  if (!args.drawings) return null;
  const folder = join(resolve(args.drawings), id), names = readdirSync(folder).filter((name) => /^paint-\d+\.patch\.png$/u.test(name)).sort((one, other) => one.localeCompare(other, 'en', { numeric: true }));
  return () => { const name = names.shift(); return name ? Promise.resolve({ patch: pixelsOf(join(folder, name)), placed: 'known', shift: 0, usd: 0, isNew: false }) : Promise.reject(new NoAnswer('No more drawings were recorded for this job.')); };
}

const tools = localTools(), box = await openBox(), asker = args.asker ? askClaude({ asker: resolve(args.asker), env, desk: join(out, 'asked'), effort: 'low', purse }) : null, painter = args.painter ? paintBy(resolve(args.painter), join(beside, 'paid'), env, purse) : null;
const only = args.only?.split(','), list = readdirSync(programs).flatMap((name) => { const id = /^(J\d+)\.js$/u.exec(name)?.[1]; return id && (!only || only.includes(id)) ? [id] : []; });
/** The model on this Mac gives the same outline for the same pixels, and takes long on a busy Mac: what it found once lies in <out>/../covers. */
const covers = join(beside, 'covers');
mkdirSync(covers, { recursive: true });
const cutout: typeof tools.cutout = async (photo, signal) => {
  const path = join(covers, `${createHash('sha256').update(`${photo.width.toString()} ${photo.height.toString()} `).update(photo.data).digest('hex')}.cover`), size = photo.width * photo.height;
  if (existsSync(path)) { const known = new Uint8Array(readFileSync(path)); if (known.length === size) return known; }
  const found = await tools.cutout(photo, signal);
  writeFileSync(`${path}.${process.pid.toString()}`, found); renameSync(`${path}.${process.pid.toString()}`, path);
  return found;
};
let isFree: Promise<unknown> = Promise.resolve();
/** One box: jobs beside each other wait for it, not for each other's tools. */
const inTurn = <T,>(work: () => Promise<T>): Promise<T> => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; };

await Promise.all(list.map(async (id) => {
  const home = join(jobs, id), { files, words: wish } = JSON.parse(readFileSync(join(home, 'job.json'), 'utf8')) as { files: string[]; words: string }, desk = join(out, id), from = Date.now(), memory = newMemory(), drawn = drawingsOf(id), seen = new Map<string, Pixels>();
  mkdirSync(desk, { recursive: true });
  const photo = (name: string): Promise<Pixels | null> => { if (!/\.(?:jpe?g|png|webp)$/iu.test(name)) return Promise.resolve(null); const known = seen.get(name) ?? pixelsOf(join(home, 'in', name)); seen.set(name, known); return Promise.resolve(known); };
  const program = readFileSync(join(programs, `${id}.js`), 'utf8'), log: string[] = [];
  let passes = 0;
  try {
    const outcome = await runInPasses(program, {
      wish, photo, memory, cutOut, imagine, signal: AbortSignal.timeout(5 * 60_000), onStep: ({ ms, of, said, state, tool, words }) => { log.push(`${((Date.now() - from) / 1000).toFixed(1)} s ${state} ${tool} “${words.slice(0, 60)}” of ${of}${state === 'doing' || state === 'noted' ? '' : ` in ${(ms / 1000).toFixed(1)} s: ${said}`}`); },
      ports: { cutout, ask: remembered(asker, answersIn(join(beside, 'answers'))), ...(drawn ? { paint: () => drawn() } : painter ? { paint: painter } : {}) },
      run: (text, still) => { passes += 1; return inTurn(() => runProgramInBox(box.port, { folder: { files, open: null }, program: text, tools: still, readFile: async (name) => { const own = await photo(name); return own ? { width: own.width, height: own.height, data: new Uint8Array(own.data.buffer, own.data.byteOffset, own.data.byteLength) } : { bytes: new Uint8Array(readFileSync(join(home, 'in', name))) }; } })); },
    });
    for (const one of outcome.results) if (one.kind === 'picture') await saveHandImage(join(desk, one.name.replaceAll('/', '_').replace(/\.\w+$/u, '.png')), one.width, one.height, new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength)); else if (one.kind !== 'move') writeFileSync(join(desk, one.name.replaceAll('/', '_')), one.bytes);
    log.push(`${id} came to its end in ${passes.toString()} passes and ${((Date.now() - from) / 1000).toFixed(1)} s: ${outcome.results.map((one) => `${one.name} ${'width' in one ? `${one.width.toString()} × ${one.height.toString()}` : one.kind}`).join(', ')}. It says: ${outcome.answer?.say ?? 'nothing'}`);
  } catch (error) {
    log.push(`${id} stopped after ${passes.toString()} passes and ${((Date.now() - from) / 1000).toFixed(1)} s: ${error instanceof ProgramBoxError ? `${error.code}${error.line ? ` in line ${error.line.toString()}` : ''}: ${error.detail}` : error instanceof Error ? error.message : String(error)}`);
  }
  writeFileSync(join(desk, 'log.txt'), `${log.join('\n')}\n\n${cardOf(memory)}\n`);
  console.log(log.at(-1));
}));
tools.close();
box.close();
if (existsSync(join(out, 'asked'))) console.log(`Asked anew: ${readdirSync(join(out, 'asked')).filter((name) => name.endsWith('.txt')).length.toString()}`);
