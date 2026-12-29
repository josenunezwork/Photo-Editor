/**
 * Takes jobs down the whole road: write, passes with the photo tools, look, mend (docs/adr/draft-askroad.md). It writes nothing
 * but its folder.
 *
 *   npx vite-node desktop/scripts/askHarness/runRoad.ts -- --jobs <folder> --out <folder> [--only J01,J02] [--programs <folder of ID.js>] [--drawings <run of runChain>] [--asker <file.mjs>] [--painter <file.mjs>] [--cap 1] [--picture-cap 0]
 *
 * `--first-only` stops when the first program is written. With `--programs` the first program of each job is the given one; the asked model writes the rest. For nothing: `--drawings` lays the pictures an earlier run paid for (`<job>/paint-N`), the first for the first drawing of the
 * job, and so on; answers of eyes come from <out>/../answers when they were given before. Without `--asker` nobody is asked
 * anew, without `--painter` nothing is drawn anew.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { remembered } from '@/lib/automation/askChain/memory';
import { NoAnswer, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { cardOf, newMemory } from '@/lib/automation/askRoad/passes';
import { takeRoad } from '@/lib/automation/askRoad/road';
import { lookAtFiles, lookAtOutcome, type LookTools } from '@/lib/automation/program/programLook';
import { programIn } from '@/lib/automation/program/programTask';
import { ProgramBoxError, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { answersIn, askClaude, localTools, paintBy, takeSecrets } from './chainPorts';
import { Purse } from './purse';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { jobs: { type: 'string' }, programs: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, drawings: { type: 'string' }, asker: { type: 'string' }, painter: { type: 'string' }, cap: { type: 'string', default: '1' }, 'picture-cap': { type: 'string', default: '0' }, 'first-only': { type: 'boolean', default: false } } });
if (!args.jobs || !args.out) throw new Error('Usage: runRoad.ts -- --jobs <folder> --out <folder>');
const KIT = join(import.meta.dirname, '../../../src/lib/automation/programBox/kit'), page = ['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(join(KIT, name), 'utf8').trim()).join('\n\n');
const env = takeSecrets(), jobs = resolve(args.jobs), programs = args.programs ? resolve(args.programs) : null, out = resolve(args.out), beside = dirname(out);
mkdirSync(out, { recursive: true });
const purse = new Purse(join(beside, 'spent.jsonl'), { claude: Number(args.cap), pictures: Number(args['picture-cap']) }, { run: basename(out), only: args.only });
const pixelsOf = (path: string): Pixels => { const { data, height, width } = loadHandImage(path).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

/** What an earlier run paid for, one picture after the other. The edge of a cut-out was never among them. */
function drawingsOf(id: string): ((ask: PaintAsk) => Promise<Painted>) | null {
  if (!args.drawings) return null;
  const folder = join(resolve(args.drawings), id), names = readdirSync(folder).filter((name) => /^paint-\d+\.patch\.png$/u.test(name)).sort((one, other) => one.localeCompare(other, 'en', { numeric: true }));
  return ({ words }) => { if (/one flat, pure/u.test(words)) return Promise.resolve({ patch: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, placed: 'unknown', shift: 0, usd: 0, isNew: false }); const name = names.shift(); return name ? Promise.resolve({ patch: pixelsOf(join(folder, name)), placed: 'known', shift: 0, usd: 0, isNew: false }) : Promise.reject(new NoAnswer('No more drawings were recorded for this job.')); };
}

const tools = localTools(), box = await openBox(), asker = args.asker ? askClaude({ asker: resolve(args.asker), env, desk: join(out, 'asked'), effort: 'low', purse }) : null, painter = args.painter ? paintBy(resolve(args.painter), join(beside, 'paid'), env, purse) : null;
const only = args.only?.split(','), list = readdirSync(jobs).filter((id) => (only ? only.includes(id) : /^J\d+$/u.test(id)));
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

const NO_WRITER = 'Nobody was asked for a program.', isPhoto = (name: string): boolean => /\.(?:jpe?g|png|webp)$/iu.test(name);
await Promise.all(list.map(async (id) => {
  const home = join(jobs, id), { files, words: wish } = JSON.parse(readFileSync(join(home, 'job.json'), 'utf8')) as { files: string[]; words: string }, desk = join(out, id), from = Date.now(), memory = newMemory(), drawn = drawingsOf(id), seen = new Map<string, Pixels>(), signal = AbortSignal.timeout(8 * 60_000);
  mkdirSync(desk, { recursive: true });
  const photo = (name: string): Promise<Pixels | null> => { if (!isPhoto(name)) return Promise.resolve(null); const known = seen.get(name) ?? pixelsOf(join(home, 'in', name)); seen.set(name, known); return Promise.resolve(known); };
  const readFile = async (name: string): Promise<ProgramBoxGiven> => { const own = await photo(name); return own ? { width: own.width, height: own.height, data: new Uint8Array(own.data.buffer, own.data.byteOffset, own.data.byteLength) } : { bytes: new Uint8Array(readFileSync(join(home, 'in', name))) }; };
  const log: string[] = [], since = (): string => `${((Date.now() - from) / 1000).toFixed(1)} s`, note = (line: string): void => { log.push(`${since()} ${line}`); writeFileSync(join(desk, 'log.txt'), `${log.join('\n')}\n\n${cardOf(memory)}\n`); };
  // Whoever is asked gets pixels here and makes JPEGs of them itself; the road hands on what \`jpeg\` gave.
  const pixelsBehind = new WeakMap<Uint8Array, Pixels>(), jpeg = (picture: Pixels): Promise<Uint8Array<ArrayBuffer>> => { const token = new Uint8Array(1); pixelsBehind.set(token, picture); return Promise.resolve(token); };
  const looking: LookTools = { port: box.port, readFile, signal, jpeg: ({ bytes, height, width }) => jpeg({ width, height, data: new Uint8ClampedArray(bytes) }) };
  const ask = remembered(asker, answersIn(join(beside, 'answers'))), given = programs && existsSync(join(programs, `${id}.js`)) ? [readFileSync(join(programs, `${id}.js`), 'utf8')] : [];
  let passes = 0, written = 0;
  const keep = async (outcome: ProgramBoxOutcome, folder: string): Promise<void> => {
    mkdirSync(folder, { recursive: true });
    for (const one of outcome.results) if (one.kind === 'picture') await saveHandImage(join(folder, one.name.replaceAll('/', '_').replace(/\.\w+$/u, '.png')), one.width, one.height, new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength)); else if (one.kind !== 'move') writeFileSync(join(folder, one.name.replaceAll('/', '_')), one.bytes);
  };
  try {
    const about = await inTurn(() => lookAtFiles(looking, files, true)), lists = files.filter((name) => /\.(?:csv|txt)$/iu.test(name)).map((name) => `${name}:\n${readFileSync(join(home, 'in', name), 'utf8').slice(0, 2000)}`).join('\n');
    const end = await takeRoad({
      wish, files, lists, page, photo, memory, cutOut, imagine, signal, look: 'always', jpeg, pictures: about.pictures, task: { words: wish, about: about.words, pictures: about.pictures.length },
      onStage: (stage) => { note(stage); },
      onStep: ({ ms, of, said, state, tool, words }) => { note(`${state} ${tool} “${words.slice(0, 60)}” of ${of}${state === 'doing' || state === 'noted' ? '' : ` in ${(ms / 1000).toFixed(1)} s: ${said}`}`); },
      ports: { cutout, ask, ...(drawn ? { paint: drawn } : painter ? { paint: painter } : {}) },
      glance: (outcome) => inTurn(() => lookAtOutcome(looking, files, outcome)),
      write: async (prompt, pictures, who, stop) => {
        const first = given.shift();
        if (first !== undefined) return `\`\`\`js\n${first}\n\`\`\``;
        if (!asker) throw new NoAnswer(NO_WRITER);
        const { ms, text, usd } = await ask({ for: 'steer', model: who, page, words: prompt.startsWith(page) ? prompt.slice(page.length).trim() : prompt, pictures: pictures.map(({ jpeg: token }) => pixelsBehind.get(token)!) }, stop);
        note(`the ${who} model answered in ${(ms / 1000).toFixed(1)} s for $${usd.toFixed(4)}`);
        if (args['first-only']) { writeFileSync(join(desk, 'program-1.js'), programIn(text)); throw new NoAnswer('Only the first program was asked for.'); }
        return text;
      },
      run: (text, still) => { passes += 1; if (!existsSync(join(desk, `program-${written.toString()}.js`)) || readFileSync(join(desk, `program-${written.toString()}.js`), 'utf8') !== text) { written += 1; writeFileSync(join(desk, `program-${written.toString()}.js`), text); } return inTurn(() => runProgramInBox(box.port, { folder: { files, open: null }, program: text, tools: still, readFile }, signal)); },
    });
    await keep(end.outcome, desk);
    const doubts = end.looks.flatMap(({ doubts: found, name }) => (found === null ? [`${name}: nobody could say`] : found.map(({ place, why }) => `${name}${place ? ` at ${[place.box.left, place.box.top, place.box.right, place.box.bottom].join(', ')}` : ''}: ${why}`)));
    for (const [n, { picture }] of end.looks.flatMap(({ close }) => close.places).entries()) await saveHandImage(join(desk, `close-${(n + 1).toString()}.png`), picture.width, picture.height, picture.data);
    note(`${id} came to its end with program ${written.toString()}, ${passes.toString()} passes, ${memory.paid.pictures.toString()} pictures: ${end.outcome.results.map((one) => `${one.name} ${'width' in one ? `${one.width.toString()} × ${one.height.toString()}` : one.kind}`).join(', ')}. It says: ${end.outcome.answer?.say ?? 'nothing'}${doubts.length ? `\nStill in doubt:\n${doubts.join('\n')}` : ''}`);
  } catch (error) {
    note(`${id} stopped after ${passes.toString()} passes: ${error instanceof ProgramBoxError ? `${error.code}${error.line ? ` in line ${error.line.toString()}` : ''}: ${error.detail}` : error instanceof Error ? error.message : String(error)}`);
  }
  console.log(log.at(-1));
}));
tools.close();
box.close();
if (existsSync(join(out, 'asked'))) console.log(`Asked anew: ${readdirSync(join(out, 'asked')).filter((name) => name.endsWith('.txt')).length.toString()}`);
