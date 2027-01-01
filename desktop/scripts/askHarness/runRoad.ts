/**
 * Takes jobs down the whole road: write, passes with the photo tools, look, mend (docs/adr/2208-one-wish-one-program-and-the-program-calls-the-photo-tools.md). It writes nothing
 * but its folder.
 *
 *   npx vite-node desktop/scripts/askHarness/runRoad.ts -- --jobs <folder> --out <folder> [--only J01,J02] [--programs <folder of ID.js>] [--cases <cases.json>] [--asker <file.mjs>] [--painter <file.mjs>] [--cap 1] [--picture-cap 0] [--minutes 8] [--writer app] [--shell <folder of a desktop.json>] [--no-sam]
 *
 * `--as-app` (with `--desk`): only what is hard by kind, or did not end well down the road (whoGoes.ts), goes to the desk.
 * `--advise small|large|lead` (with `--desk`): that model is asked for the way when the first one is stuck (askDesk/advice.ts); `--advise-tool`: the first one may ask by itself, too. `--take-over large|lead`: that model goes on in its place at the same sign, `lead` from a page of what stands (`isBriefed`), `large` in the conversation. `lead` only over the signed-in command.
 * `--once` (with `--desk words:large --asker command`): the job holds a whole set, and one program is worked out for all of it (askSet/onceForAll.ts).
 * `--desk <talker.mjs>[:large]`: the free way instead (askDesk/takeDesk.ts), the model leading one conversation with tools; `--desk-usd` is the most of it, `--effort` how long it thinks. `--desk command:<model>`: the signed-in `claude` leads, for no API money.
 * `--front 4`: every program is written, told and run in the words of front 4 (program/askFront.ts says which one the app speaks); 3 without it. A result, an answer and a kept mask of one front are not those of the other, so each front gets an `--out` in a folder of its own.
 * Every program is written by the model of the app, and looked at when the app looks (writerGears.ts). `--writer turns` lets the small model
 * write the first two and always looks: answers that were saved that way are only found again with it. `--first-only` stops when the first program is written. With `--programs` the first program of each job is the given one, and ID-2.js to ID-6.js the next; the asked model writes the rest. For nothing: `--cases` lays pictures that were paid for before; answers of eyes come from <out>/../answers when they were given before. Without `--asker` nobody is asked
 * anew, without `--painter` nothing is drawn anew. `--stop-at-price` ends a job where the person would see the price of its first
 * picture, and keeps what that card says in ID/price.json. With `--shell` things are cut out as in the Mac app: its own models section, set up by that
 * `desktop.json`, gives the free finder and SAM (`--no-sam`: as on a Mac without it). Without it the free finder is the web's and there is no SAM.
 *
 * `--chain`: the writer gets the guide for programs of one line (chainPage.ts) in place of the usual one.
 *
 * `--paint played[:google|:agy][:good|:usual|:bad]` `[--paint-seed 1]`: nothing is sent and nothing paid; an image model is played from the truth of a
 * made case (playedPainter.ts). Each result says that it was played, and how far it is from the truth. A job without a truth has no image model.
 * `--replies <folder>[,<folder>]`: a real reply that lies there for the same photo, place and words comes first. The folders are only read.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { remembered } from '@/lib/automation/askChain/memory';
import { cut, printOf as partPrint, sized } from '@/lib/automation/askChain/picture';
import { sentOf } from '@/lib/automation/askChain/shown';
import { NoAnswer, type Box, type PaintAsk, type Painted, type Pixels } from '@/lib/automation/askChain/types';
import { clearAway } from '@/lib/automation/askRoad/clearAway';
import { cutOut } from '@/lib/automation/askRoad/cutOut';
import { cutOut as cutFree } from '@/lib/automation/cutTool/cutOut';
import type { Imagine } from '@/lib/automation/askRoad/contract';
import { pairOf } from '@/lib/automation/askLook/pairs';
import { imagine } from '@/lib/automation/askRoad/imagine';
import { leavesPlaceOpen } from '@/lib/automation/askRoad/leftOpen';
import { cardOf, newMemory, printOf, type Memory } from '@/lib/automation/askRoad/passes';
import { takeRoad, type RoadJob } from '@/lib/automation/askRoad/road';
import { Desk, type DeskFiles, type DeskLeft } from '@/lib/automation/askDesk/desk';
import { deskPage } from '@/lib/automation/askDesk/page';
import { deskFor, stayOf, stoodWords } from '@/lib/automation/askDesk/stays';
import { factsTable } from '@/lib/automation/askSet/factsTable';
import { withTable } from '@/lib/automation/askSet/setTable';
import { desksAtOnce, oneOf } from '@/lib/automation/askSet/sideBySide';
import { chainPage } from '@/lib/automation/program/chainPage';
import { NO_MODEL } from '@/lib/automation/program/chainPage4';
import { takeDesk, type DeskTask } from '@/lib/automation/askDesk/takeDesk';
import { roadOrDesk } from '@/lib/automation/askDesk/whoGoes';
import { lookAtFiles, lookAtOutcome, type LookTools } from '@/lib/automation/program/programLook';
import { programIn } from '@/lib/automation/program/programTask';
import { gearOf } from '@/lib/automation/program/writerGears';
import { KeptShelf } from '@/lib/automation/programBox/keptShelf';
import { LinesLeft } from '@/lib/automation/askDesk/linesLeft';
import { boxesAtOnce, ProgramBoxError, type Front, type ProgramBoxGiven, type ProgramBoxOutcome } from '@/lib/automation/programBox/programBox';
import { asksAtOnce } from '@/lib/automation/askSet/sideBySide';
import { textOf } from '@/lib/automation/programBox/wordFiles';
import { runProgramInBox, type ProgramBoxTools } from '@/lib/automation/programBox/programBoxRun';

import { chainPainter } from '../../../scripts/generalImageWorker/chainPaint';
import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { takeDeskByCommand } from './deskByCommand';
import { factsOf } from './wishFolder';
import { fillHere } from './fillHere';
import { onceHere } from './onceHere';
import { talkInWords } from '@/lib/automation/askDesk/talkInWords';
import { textIn, type Talk } from '@/lib/automation/askDesk/talk';
import { answersIn, askClaude, eyeByCommand, localTools, paintBy, takeSecrets, talkClaude } from './chainPorts';
import { openMadeTruth, PLAYED_SORTS, playedPainter, savedFirst, type PlayedReply } from './playedPainter';
import { lineUseOf, type LineUse } from './lineUse';
import { Purse } from './purse';
import { openShellModels } from './shellModels';
import { isNearTruth, scoreAgainstTruth } from './truthScore';
import { strongFinder } from './strongFinder';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { front: { type: 'string', default: '3' }, chain: { type: 'boolean', default: false }, afresh: { type: 'boolean', default: false }, strong: { type: 'string' }, advise: { type: 'string' }, 'advise-tool': { type: 'boolean', default: false }, 'take-over': { type: 'string' }, once: { type: 'boolean', default: false }, boxes: { type: 'string' }, jobs: { type: 'string' }, programs: { type: 'string' }, out: { type: 'string' }, only: { type: 'string' }, cases: { type: 'string' }, asker: { type: 'string' }, painter: { type: 'string' }, cap: { type: 'string', default: '1' }, 'picture-cap': { type: 'string', default: '0' }, 'first-only': { type: 'boolean', default: false }, minutes: { type: 'string', default: '8' }, 'stop-at-price': { type: 'boolean', default: false }, writer: { type: 'string', default: 'app' }, shell: { type: 'string' }, 'no-sam': { type: 'boolean', default: false }, /** As on a Mac to which no cut-out model was ever loaded. */ 'no-finder': { type: 'boolean', default: false }, desk: { type: 'string' }, 'as-app': { type: 'boolean', default: false }, 'desk-usd': { type: 'string', default: '0.06' }, effort: { type: 'string', default: 'medium' }, paint: { type: 'string' }, 'paint-seed': { type: 'string', default: '1' }, replies: { type: 'string' }, without: { type: 'string', default: '' } } });
/** Parts of the road that are left out, to see what each is worth: `large`, the next larger model; else the name of a command, whose lines then are not in the guide. */
const without = new Set(args.without.split(',').filter(Boolean)), isLeftOut = (line: string): boolean => { const name = /^(?:- )?`(?:await )?(\w+)\(/u.exec(line)?.[1]; return name !== undefined && without.has(name); };
if (args.front !== '3' && args.front !== '4') throw new Error('--front is 3 or 4.');
const front: Front = args.front === '4' ? 4 : 3, atFront = front === 4 ? { front } : {};
if (front === 4 && !args.chain && !args.desk) throw new Error('--front 4 is a guide for lines: it goes with --chain or --desk.');
if (args.writer !== 'app' && args.writer !== 'turns') throw new Error('--writer is app or turns.');
const isApp = args.writer === 'app', gear = gearOf('claude'), [talker, talks = 'small'] = (args.desk ?? '').split(':');
if (args.desk !== undefined && talker !== 'command' && talks !== 'small' && talks !== 'large' && !(talker === 'words' && talks === 'lead')) throw new Error('--desk is a file, and may end in :small or :large; `words` may end in :lead, too.');
const [paintWay, whosePaint = 'google', paintSort = 'mixed'] = (args.paint ?? '').split(':');
if (args.paint !== undefined && (paintWay !== 'played' || !['google', 'agy'].includes(whosePaint) || !['mixed', ...PLAYED_SORTS].includes(paintSort) || args.painter || args.cases)) throw new Error('--paint is played, played:google or played:agy, and may end in :good, :usual or :bad. It goes with neither --painter nor --cases.');
if (args.replies !== undefined && !args.paint) throw new Error('--replies goes with --paint played.');
const replies = (args.replies ?? '').split(',').filter(Boolean).map((folder) => resolve(folder));
if (!args.jobs || !args.out) throw new Error('Usage: runRoad.ts -- --jobs <folder> --out <folder>');
const KIT = join(import.meta.dirname, '../../../src/lib/automation/programBox/kit'), page = ['PAGE.md', 'PHOTO.md'].map((name) => readFileSync(join(KIT, name), 'utf8').trim()).join('\n\n').split('\n').filter((line) => !isLeftOut(line)).join('\n');
const env = takeSecrets(), jobs = resolve(args.jobs), programs = args.programs ? resolve(args.programs) : null, out = resolve(args.out), beside = dirname(out);
mkdirSync(out, { recursive: true });
const purse = new Purse(join(beside, 'spent.jsonl'), { claude: Number(args.cap), pictures: Number(args['picture-cap']) }, { run: basename(out), only: args.only });
const pixelsOf = (path: string): Pixels => { const { data, height, width } = loadHandImage(path).photo; return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };

interface Case { readonly id: string; readonly job: string; readonly photo: string; readonly drawn: string; readonly words: string }
const cases = args.cases ? (JSON.parse(readFileSync(resolve(args.cases), 'utf8')) as Case[]) : null;
const wordsOf = (text: string): Set<string> => new Set((text.toLowerCase().match(/\p{L}{3,}/gu) ?? []).filter((one) => !['the', 'and', 'with', 'its', 'stays', 'exactly', 'where'].includes(one)));
const likeness = (one: string, other: string): number => { const a = wordsOf(one), b = wordsOf(other), both = [...a].filter((word) => b.has(word)).length; return both / Math.max(1, a.size + b.size - both); };
/** How far two pictures lie apart, seen very small; another shape is another picture. */
function apart(one: Pixels, other: Pixels): number {
  if (Math.abs(one.width / one.height / (other.width / other.height) - 1) > 0.04) return Infinity;
  const [a, b] = [one, other].map((from) => sized(from, { width: 24, height: 24 }).data) as [Uint8ClampedArray, Uint8ClampedArray];
  return a.reduce((sum, value, at) => sum + (at % 4 === 3 ? 0 : Math.abs(value - b[at]!)), 0) / (24 * 24 * 3);
}
/** Of what a drawing was asked for: a place of a photo can be laid from a drawing of the whole one. Known by the pixels sent: the gate that pays hands on a copy of the question. */
const sentFrom = new WeakMap<Pixels, { readonly photo: Pixels; readonly area: Box }>(), cutFrom = new Map<string, { readonly photo: Pixels; readonly area: Box }>();
const told: Imagine = (ask, ports, signal) => imagine(ask, { ...ports, ...(ports.paint ? { paint: (one, stop) => { const whence = { photo: ask.photo, area: sentOf(ask.at, ask.photo) }; sentFrom.set(one.part, whence); if (args.paint) cutFrom.set(partPrint(one.part.data), whence); return ports.paint!(one, stop); } } : {}) }, signal);

/** Pictures that were paid for before: for each question the one of the same photo whose words are nearest, and each only once. The edge of a cut-out was never among them. */
function drawingsOf(id: string, note: (line: string) => void, halt: AbortController): ((ask: PaintAsk) => Promise<Painted>) | null {
  if (!cases) return null;
  const left = cases.filter(({ job }) => job === id);
  return (question) => {
    const { words } = question, from = sentFrom.get(question.part);
    if (!from) return Promise.resolve({ patch: { width: 1, height: 1, data: new Uint8ClampedArray(4) }, placed: 'unknown', shift: 0, usd: 0, isNew: false });
    const [best] = left.filter(({ photo }) => apart(pixelsOf(photo), from.photo) < 9).sort((one, other) => likeness(words, other.words) - likeness(words, one.words));
    // Without its picture a job says nothing about the road, so it ends here and asks nobody for a way around.
    if (!best) { halt.abort(new Error('No picture that was paid for before fits this question.')); return Promise.reject(halt.signal.reason as Error); }
    left.splice(left.indexOf(best), 1);
    note(`laid the picture ${best.id}, asked for with: “${best.words.slice(0, 160)}”`);
    const all = pixelsOf(best.drawn), { area, photo } = from, x = all.width / photo.width, y = all.height / photo.height;
    const laid = cut(all, { left: Math.round(area.left * x), top: Math.round(area.top * y), right: Math.round(area.right * x), bottom: Math.round(area.bottom * y) }), { part } = question;
    // The model answers in the shape it was asked in, and that is not always the one of the place. What is only rounded stays, to the pixel: the looks that were recorded know it.
    const off = (laid.width / laid.height) * (part.height / part.width) - 1;
    return Promise.resolve({ patch: Math.abs(off) > 0.02 ? sized(laid, { width: laid.width, height: Math.round((laid.width * part.height) / part.width) }) : laid, placed: 'unknown', shift: 0, usd: 0, isNew: false });
  };
}

const shell = args.shell ? await openShellModels(args.shell) : null, tools = shell ? { cutout: shell.cutout, close: () => { void shell.close(); } } : localTools(), sam = args['no-sam'] ? null : shell?.sam ?? null, box = await openBox(), asker = args.asker ? askClaude({ asker: args.asker === 'command' ? null : resolve(args.asker), env, desk: join(out, 'asked'), effort: 'low', purse }) : null, talk = talker === 'words' ? talkInWords(askClaude({ asker: talks !== 'small' ? null : resolve(args.asker!), env, desk: join(out, 'asked'), effort: args.effort, purse }), front) : talker && talker !== 'command' ? talkClaude({ asker: resolve(talker), env, desk: join(out, 'asked'), effort: args.effort, purse }) : null, painter = args.painter ? paintBy(resolve(args.painter), join(beside, 'paid'), env, purse) : null;
const only = args.only?.split(','), list = readdirSync(jobs).filter((id) => (only ? only.includes(id) : /^J\d+$/u.test(id)));
/** The model on this Mac gives the same outline for the same pixels, and takes long on a busy Mac: what it found once lies in <out>/../covers. */
const strong = args.strong ? strongFinder(resolve(args.strong)) : null, covers = join(beside, strong ? 'covers-strong' : shell ? 'covers-mac' : 'covers');
mkdirSync(covers, { recursive: true });
const cutout: typeof tools.cutout = async (photo, signal) => {
  if (args['no-finder']) throw new NoAnswer('The cut-out model is not on this Mac.');
  const path = join(covers, `${createHash('sha256').update(`${photo.width.toString()} ${photo.height.toString()} `).update(photo.data).digest('hex')}.cover`), size = photo.width * photo.height;
  if (existsSync(path)) { const known = new Uint8Array(readFileSync(path)); if (known.length === size) return known; }
  const found = await (strong ? strong(photo) : tools.cutout(photo, signal));
  writeFileSync(`${path}.${process.pid.toString()}`, found); renameSync(`${path}.${process.pid.toString()}`, path);
  return found;
};
console.log(`Cuts out with ${strong ? 'the strong' : shell ? 'the Mac app’s' : 'the web’s'} free finder and ${sam ? 'SAM' : 'no SAM'}.`);
let isFree: Promise<unknown> = Promise.resolve();
/** One box: jobs beside each other wait for it, not for each other's tools. */
const inTurn = <T,>(work: () => Promise<T>): Promise<T> => { const mine = isFree.then(work); isFree = mine.catch(() => undefined); return mine; };

const NO_WRITER = 'Nobody was asked for a program.', isPhoto = (name: string): boolean => /\.(?:jpe?g|png|webp)$/iu.test(name);
await Promise.all(list.map(async (id) => {
  const home = join(jobs, id), { files, first: made, then: next, words: wish } = JSON.parse(readFileSync(join(home, 'job.json'), 'utf8')) as { files: string[]; words: string; /** The program that makes the first picture. */ first?: string; /** What the person says when they have it. */ then?: string }, desk = join(out, id), from = Date.now(), memory = newMemory(), seen = new Map<string, Pixels>(), halt = new AbortController(), signal = AbortSignal.any([halt.signal, AbortSignal.timeout(Number(args.minutes) * 60_000)]);
  const leftOpen = files.length === 1 ? leavesPlaceOpen(wish) : null;
  mkdirSync(desk, { recursive: true });
  const photo = (name: string): Promise<Pixels | null> => { if (!isPhoto(name)) return Promise.resolve(null); const known = seen.get(name) ?? pixelsOf(join(home, 'in', name)); seen.set(name, known); return Promise.resolve(known); };
  const drawn = drawingsOf(id, (line) => { note(line); }, halt), real = openMadeTruth(home), played: PlayedReply[] = [], saved: string[] = [], used: LineUse[] = [];
  const player = args.paint && real ? playedPainter({ truth: real, by: whosePaint as 'google' | 'agy', sort: paintSort as 'mixed', seed: `${args['paint-seed']} ${id}`, whence: (part) => cutFrom.get(partPrint(part.data)) ?? null, onNone: (why) => { note(`nothing was played: ${why}`); }, onPlayed: (one) => { played.push(one); note(`PLAYED, no real picture: ${one.by}, ${one.sort}${one.miss ? `, ${one.miss}` : ''}, for “${one.words.slice(0, 240).replace(/\s+/gu, ' ')}”`); } }) : null;
  const playing = player || replies.length ? chainPainter({ folder: join(desk, 'played'), send: savedFirst(replies, (key, words) => { saved.push(key); note(`A SAVED REAL REPLY, paid for before: ${key.slice(0, 12)}, for “${words.slice(0, 240).replace(/\s+/gu, ' ')}”`); }, player) }) : null;
  const timed = async <T,>(work: () => Promise<T>): Promise<T> => { const start = Date.now(); try { return await work(); } finally { note(`the box worked for ${((Date.now() - start) / 1000).toFixed(1)} s`); } };
  const readFile = async (name: string): Promise<ProgramBoxGiven> => { const own = await photo(name); return own ? { width: own.width, height: own.height, data: new Uint8Array(own.data.buffer, own.data.byteOffset, own.data.byteLength) } : { bytes: new Uint8Array(readFileSync(join(home, 'in', name))) }; };
  const log: string[] = [], since = (): string => `${((Date.now() - from) / 1000).toFixed(1)} s`, note = (line: string): void => { log.push(`${since()} ${line}`); writeFileSync(join(desk, 'log.txt'), `${log.join('\n')}\n\n${cardOf(memory)}\n`); };
  // Whoever is asked gets pixels here and makes JPEGs of them itself; the road hands on what \`jpeg\` gave.
  const pixelsBehind = new WeakMap<Uint8Array, Pixels>(), jpeg = (picture: Pixels): Promise<Uint8Array<ArrayBuffer>> => { const token = new Uint8Array(1); pixelsBehind.set(token, picture); return Promise.resolve(token); };
  const looking: LookTools = { port: box.port, readFile, signal, jpeg: ({ bytes, height, width }) => jpeg({ width, height, data: new Uint8ClampedArray(bytes) }) };
  const ask = remembered(asker, answersIn(join(beside, 'answers'))), given = programs ? ['', '-2', '-3', '-4', '-5', '-6'].map((n) => `${id}${n}.js`).map((name) => join(programs, name)).filter((path) => existsSync(path)).map((path) => readFileSync(path, 'utf8')) : [];
  let passes = 0, written = 0, refused = 0, thenFrom = 0, answered = '', truth: object | null = null;
  const keep = async (outcome: ProgramBoxOutcome, folder: string): Promise<void> => {
    mkdirSync(folder, { recursive: true });
    for (const one of outcome.results) if (one.kind === 'picture') await saveHandImage(join(folder, one.name.replaceAll('/', '_').replace(/\.\w+$/u, '.png')), one.width, one.height, new Uint8ClampedArray(one.bytes.buffer as ArrayBuffer, one.bytes.byteOffset, one.bytes.byteLength)); else if (one.kind !== 'move') writeFileSync(join(folder, one.name.replaceAll('/', '_')), one.bytes);
  };
  try {
    const about = await inTurn(() => lookAtFiles(looking, files, true, front)), lists = files.filter((name) => /\.(?:csv|txt)$/iu.test(name)).map((name) => `${name}:\n${(textOf(name, readFileSync(join(home, 'in', name))) ?? '').slice(0, 2000)}`).join('\n');
    const road: Omit<RoadJob, 'run'> & { readonly memory: Memory; readonly run: (program: string, tools: ProgramBoxTools, names: readonly string[], kept?: Parameters<RoadJob['run']>[2], front?: Front) => Promise<ProgramBoxOutcome> } = {
      // The one who started this run said yes to its pictures; a reply that was lost is not paid a second time.
      agree: (plan) => {
        note(`the price: about $${plan.aboutUsd.toFixed(2)} for ${plan.pictures.map(({ of, tool, words }) => `${tool} of ${of}: “${words}”`).join('; ')}`);
        if (!args['stop-at-price']) return Promise.resolve(plan.pictures.every(({ isAgain }) => !isAgain));
        writeFileSync(join(desk, 'price.json'), JSON.stringify(plan, null, 1));
        halt.abort(new Error('It needs a picture that is paid.'));
        return Promise.reject(halt.signal.reason as Error);
      },
      wish, files, lists, page: front === 4 && !(drawn ?? playing ?? painter) ? `${page}\n\n${NO_MODEL}` : page, photo, memory, cutOut, clear: clearAway, imagine: told, standsOut: cutout, signal, look: isApp ? gear.look : 'always', jpeg, pictures: about.pictures, task: { words: wish, about: about.words, pictures: about.pictures.length, ...(args.chain ? { inLines: true } : {}), ...atFront, ...(leftOpen ? { leftOpen } : {}) }, ...atFront, ...(front === 4 ? { shelf: new KeptShelf(new LinesLeft()) } : {}),
      onStage: (stage) => { note(stage); },
      onStep: ({ ms, nearly, of, said, state, tool, words }) => { if (state === 'refused' && nearly) { const { is, thing: { box: at, pixels }, why } = nearly, name = `nearly-${(refused += 1).toString()}`; void saveHandImage(join(desk, `${name}.png`), pixels.width, pixels.height, pixels.data); writeFileSync(join(desk, `${name}.json`), JSON.stringify({ is, why, words, of, at })); } note(`${state} ${tool} “${words.slice(0, 60)}” of ${of}${state === 'doing' || state === 'noted' ? '' : ` in ${(ms / 1000).toFixed(1)} s: ${said}`}`); },
      ports: { ...(front === 4 ? { counted: front } : {}), cutout, sam, asks: asksAtOnce(totalmem()), fill: fillHere, cut: async (how, stop) => {
        const start = Date.now(), one = await cutFree(how, stop);
        note(`cut “${how.thing.slice(0, 60)}” ${sam ? 'with' : 'without'} SAM in ${((Date.now() - start) / 1000).toFixed(1)} s: ${one.ok ? `${one.use}, found by ${one.report.by}` : 'nothing found'}`);
        return one;
      }, ask: async (one, stop) => { const got = await ask(one, stop); note(`eyes (${one.for}): ${got.text.replace(/\s+/gu, ' ').slice(0, 700)}`); return got; }, ...(drawn ? { paint: drawn } : playing ? { paint: playing } : painter ? { paint: painter } : {}) },
      glance: (outcome) => inTurn(() => lookAtOutcome(looking, files, outcome)),
      write: async (prompt, pictures, asked, stop) => {
        const who = without.has('large') ? 'small' : asked;
        const first = given.shift();
        if (first !== undefined) return `\`\`\`js\n${first}\n\`\`\``;
        if (!asker) throw new NoAnswer(NO_WRITER);
        const { ms, text, usd } = await ask({ for: 'steer', model: isApp ? 'large' : who, page, words: prompt.startsWith(page) ? prompt.slice(page.length).trim() : prompt, pictures: pictures.map(({ jpeg: token }) => pixelsBehind.get(token)!) }, stop);
        note(`the ${isApp ? 'large' : who} model answered in ${(ms / 1000).toFixed(1)} s for $${usd.toFixed(4)}`);
        if (args['first-only']) { writeFileSync(join(desk, 'program-1.js'), programIn(text)); throw new NoAnswer('Only the first program was asked for.'); }
        return text;
      },
      run: (text, still, names, kept, front) => { passes += 1; if (!existsSync(join(desk, `program-${written.toString()}.js`)) || readFileSync(join(desk, `program-${written.toString()}.js`), 'utf8') !== text) { written += 1; writeFileSync(join(desk, `program-${written.toString()}.js`), text); if (args.chain) used.push(lineUseOf(text)); } return inTurn(async () => {
        const once = (): Promise<ProgramBoxOutcome> => timed(() => runProgramInBox(box.port, { folder: { files: [...names, ...kept?.names ?? []], open: null }, program: text, front, ...(leftOpen ? { leftOpen } : {}), ...(kept?.isShelf ? { desk: false } : {}), tools: still, readFile: (name) => { const own = kept?.read(name); return own ? Promise.resolve(own) : readFile(name); }, readFacts: (name) => factsOf(join(home, 'in'), name) }, signal));
        // As in the app (programOver.ts): a full Mac ends the box or does not open it, and that says nothing of the program.
        const outcome = await once().catch((error: unknown) => { if (!(error instanceof ProgramBoxError) || !['crashed', 'unavailable'].includes(error.code) || signal.aborted) throw error; note('the box ended or did not open; the program runs once more'); return once(); }).catch((error: unknown) => { if (error instanceof ProgramBoxError) note(`program ${written.toString()} was sent back: ${error.code}${error.line ? ` in line ${error.line.toString()}` : ''}: ${error.detail}`); throw error; });
        // What each program made, so that who chose between them can be judged, too.
        if (outcome.answer?.did === 'done') await keep(outcome, join(desk, `program-${written.toString()}`));
        return outcome;
      }); },
    };
    /** As in the app (photoRoad.ts): measured once, when a program of front 4 speaks of its photos together. */
    const facts = factsTable({ load: (name) => photo(name), print: async (name) => { const one = await photo(name); if (!one) throw new Error(name); return printOf(one); }, find: (one) => road.ports.cutout(one, signal).catch(() => null), cutter: 'here', kept: { get: () => Promise.resolve(null), put: () => Promise.resolve() } });
    const runDesk: Parameters<typeof takeDesk>[0]['run'] = withTable<ProgramBoxTools, DeskFiles>((program, still, kept, front?: Front) => { passes += 1; written += 1; writeFileSync(join(desk, `program-${written.toString()}.js`), program); return inTurn(() => timed(() => runProgramInBox(box.port, { folder: { files: [...files, ...kept!.names], open: null }, program, front, tools: still, readFile: (name) => { const own = kept!.read(name); return own ? Promise.resolve(own) : readFile(name); }, readFacts: (name) => factsOf(join(home, 'in'), name), pack: (one) => { kept!.onResult(one); return Promise.resolve(one); } }, signal))); }, facts, files) as Parameters<typeof takeDesk>[0]['run'];
    /** Opus never goes over the key: it leads, and is asked, by the signed-in command alone. */
    const helpFrom = (own: Talk): Pick<Parameters<typeof takeDesk>[0], 'advisor' | 'isEarly' | 'stronger' | 'talk'> => {
      const byHand = eyeByCommand(join(desk, 'views'), signal, 'lead', args.effort), leads = talkInWords(askClaude({ asker: null, env, desk: join(out, 'asked'), effort: args.effort, purse }), front);
      const whole: Talk = Object.assign(async (one: Parameters<Talk>[0], stop: AbortSignal) => { const start = Date.now(), got = await (one.model === 'lead' ? leads : own)(one, stop); if (one.model === 'lead') note(`the lead model: ${((Date.now() - start) / 1000).toFixed(1)} s, $${got.usd.toFixed(4)} by the command`); return got; }, own.mostShown === undefined ? {} : { mostShown: own.mostShown });
      return {
        talk: whole, ...(args['take-over'] ? { stronger: args['take-over'] as 'large' | 'lead', isEarly: true, isBriefed: args['take-over'] !== 'large' } : {}),
        ...(args.advise ? { advisor: { isAsked: args['advise-tool'], ask: async (advicePage, said) => {
          if (args.advise === 'lead') return byHand(advicePage, said);
          const { blocks, usd } = await own({ page: advicePage, tools: [], turns: [{ by: 'desk', said, replies: [] }], model: args.advise as 'large' | 'small' }, signal);
          return { text: textIn(blocks), usd };
        } } } : {}),
      };
    };
    const deskTask: Omit<DeskTask, 'model' | 'talk'> = { ...road, run: runDesk, photo: (name) => photo(name), page: deskPage(readFileSync(join(KIT, '../../askDesk', front === 4 ? 'DESK-4.md' : 'DESK.md'), 'utf8'), page, Boolean(drawn ?? playing ?? painter), road.task, front), limits: { usd: Number(args['desk-usd']), ms: (Number(args.minutes) - 0.5) * 60_000 }, onTurn: note, freshEye: talk && talker !== 'words' ? async (eyePage, said, size) => { const { blocks, usd } = await talk({ page: eyePage, tools: [], turns: [{ by: 'desk', said, replies: [] }], model: size }, signal); return { text: blocks.map((one) => (one.type === 'text' && typeof one.text === 'string' ? one.text : '')).join(''), usd }; } : ((small: ReturnType<typeof eyeByCommand>, large: ReturnType<typeof eyeByCommand>): NonNullable<Parameters<typeof takeDesk>[0]['freshEye']> => (eyePage, said, size) => (size === 'large' ? large(eyePage, said) : small(eyePage, said)))(talk ? async (eyePage, said) => { const { blocks, usd } = await talk({ page: eyePage, tools: [], turns: [{ by: 'desk', said, replies: [] }], model: 'small' }, signal); return { text: blocks.map((one) => (one.type === 'text' && typeof one.text === 'string' ? one.text : '')).join(''), usd }; } : eyeByCommand(join(desk, 'views'), signal, 'small'), eyeByCommand(join(desk, 'views'), signal)) }, /** What the short road took is gone: the desk ends by itself, with what is saved, before this run is cut off. */ msLeft = (): number => Math.max(1000, Number(args.minutes) * 60_000 - (Date.now() - from) - 15_000), toDesk = (handed = '', more: Partial<Parameters<typeof takeDesk>[0]> = {}): ReturnType<typeof takeDesk> => (talk ? takeDesk({ ...deskTask, limits: { ...deskTask.limits, ms: Math.min(deskTask.limits.ms, msLeft()) }, ...helpFrom(talk), handed, ...more, model: talks as 'small' | 'large' | 'lead', ...(talker === 'words' && talks === 'large' ? { stronger: 'lead' as const } : {}) }) : takeDeskByCommand({ ...deskTask, limits: { ...deskTask.limits, ms: Math.min(deskTask.limits.ms, msLeft()) } }, { model: talks, effort: args.effort, desk: join(desk, 'views') }));
    /** The next words as one more wish about the finished picture: on the desk that stayed (askDesk/stays.ts) or, with `--afresh`, on an empty one that hears of the first wish. With the program of the first wish in the job both begin with the same picture, and nobody is asked for it. */
    const twice = async (then: string): ReturnType<typeof takeDesk> => {
      const [name] = files as [string, ...string[]], before = await photo(name);
      if (!before) throw new Error(`${name} cannot be read.`);
      let left: DeskLeft | null = null, stands: Pixels | null = null, program = made ?? '', one: Awaited<ReturnType<typeof takeDesk>> | null = null;
      if (made === undefined) {
        one = ended(await toDesk('', { onLeft: (all) => { left = all; } }));
        const its = one.outcome.results.find((result) => result.kind === 'picture');
        if (its?.kind !== 'picture') return one;
        stands = { width: its.width, height: its.height, data: new Uint8ClampedArray(its.bytes) }; program = one.program.split('\n\n// ---\n\n').at(-1) ?? '';
      } else {
        const first = new Desk(deskTask);
        await first.find();
        const { isError, words } = await first.run(made);
        if (isError) throw new Error(words);
        stands = first.pictures.get('result')!.pixels; left = first.left(stands);
      }
      await saveHandImage(join(desk, 'first.png'), stands.width, stands.height, stands.data);
      seen.set(name, stands); memory.prints.clear();
      const stay = left && stayOf({ before, stands, left, done: [{ words: wish, program }] }), stays = args.afresh || !stay ? null : deskFor(stay, stands, name);
      note(`AND THEN: ${then}`); thenFrom = Date.now();
      return toDesk('', { wish: then, ...(stay && stays ? { before: stays, stood: stoodWords(stay, stays) } : { stood: `Before this the owner asked for: “${wish}” That is done, and the photo you see has it.` }) });
    };
    const ended = (one: Awaited<ReturnType<typeof takeDesk>>): typeof one => { note(`the desk: ${one.turns.toString()} turns, $${one.usd.toFixed(4)}${one.isCutOff ? ', cut off' : ''}`); return one; }, short = (agree = road.agree, watched = (one: typeof road.cutOut): typeof road.cutOut => one): ReturnType<typeof takeRoad> => takeRoad({ ...road, agree, cutOut: watched(road.cutOut), run: withTable((program, still, kept, front?: Front) => road.run(program, still, files, kept, front), facts, files) });
    if (args.once) {
      if (!talk || !asker) throw new Error('--once needs --desk with a talker and --asker.');
      // Each photo is read when it is worked on: a set is not held in memory.
      const most = Number(args.boxes ?? desksAtOnce(totalmem())), more = await Promise.all(Array.from({ length: Math.min(most, boxesAtOnce(totalmem())) - 1 }, openBox)), inBox = oneOf([box, ...more].map(({ port }) => port));
      const { end: set, usd } = await onceHere({ files, from: join(home, 'in'), out: desk, words: wish, signal, note, lines: chainPage(page, front), ...atFront, most, run: (program, names, still, kept, front?: Front) => inBox((port) => timed(() => runProgramInBox(port, { folder: { files: [...names, ...kept?.names ?? []], open: null }, program, front, tools: still, readFile: (name) => { const own = kept?.read(name); return own ? Promise.resolve(own) : readFile(name).finally(() => { seen.delete(name); }); }, readFacts: (name) => factsOf(join(home, 'in'), name), ...(kept ? { pack: (one) => { kept.onResult(one); return Promise.resolve(one); } } : {}) }, signal))),
        work: { ...road, page: deskTask.page, talk, model: talks as 'small' | 'large' | 'lead', ...(talks === 'small' ? { stronger: 'large' as const } : {}), ports: { ...road.ports, asks: 6 } } });
      for (const one of more) one.close();
      answered = set.say;
      note(`${id} came to its end: ${set.say} ${set.rows.map(({ name, state, why }) => `${name} ${state}${why ? ` (${why})` : ''}`).join('; ')}. $ ${JSON.stringify(usd)}`);
      writeFileSync(join(desk, 'result.json'), JSON.stringify({ say: answered, seconds: Math.round((Date.now() - from) / 1000), usd }, null, 1));
      console.log(log.at(-1));
      return;
    }
    const end = args['as-app'] && talker ? await roadOrDesk({ wish, signal, ...atFront, road: short, desk: async (handed) => { note(handed ? `to the desk, with: ${handed.slice(0, 300)}` : 'to the desk at once'); return ended(await toDesk(handed)); } }) : talker ? ended(await (next === undefined ? toDesk() : twice(next))) : await short();
    await keep(end.outcome, desk);
    answered = end.outcome.answer?.say ?? '';
    const shown = end.outcome.results.flatMap((one) => (one.kind === 'picture' ? [{ width: one.width, height: one.height, data: new Uint8ClampedArray(one.bytes) }] : []))[0], score = real && shown ? scoreAgainstTruth(shown, real) : null;
    truth = real && { score, isNear: score && isNearTruth(score), doubts: end.looks.flatMap(({ doubts: found }) => (found ?? []).map(({ why }) => why)) };
    const doubts = end.looks.flatMap(({ doubts: found, name }) => (found === null ? [`${name}: nobody could say`] : found.map(({ place, why }) => `${name}${place ? ` at ${[place.box.left, place.box.top, place.box.right, place.box.bottom].join(', ')}` : ''}: ${why}`)));
    for (const [n, picture] of end.looks.flatMap(({ close, doubts: found }) => [...new Set([...(found ?? []).flatMap(({ place }) => place ?? []), ...close.places])].map(pairOf)).entries()) await saveHandImage(join(desk, `close-${(n + 1).toString()}.png`), picture.width, picture.height, picture.data);
    note(`${id} came to its end with program ${written.toString()}, ${passes.toString()} passes, ${memory.paid.pictures.toString()} pictures: ${end.outcome.results.map((one) => `${one.name} ${'width' in one ? `${one.width.toString()} × ${one.height.toString()}` : one.kind}`).join(', ')}. It says: ${end.outcome.answer?.say ?? 'nothing'}${doubts.length ? `\nStill in doubt:\n${doubts.join('\n')}` : ''}`);
  } catch (error) {
    note(`${id} stopped after ${passes.toString()} passes: ${error instanceof ProgramBoxError ? `${error.code}${error.line ? ` in line ${error.line.toString()}` : ''}: ${error.detail}` : error instanceof Error ? error.message : String(error)}`);
  }
  writeFileSync(join(desk, 'result.json'), JSON.stringify({ say: answered, states: memory.steps.size + passes, programs: written, passes, seconds: Math.round((Date.now() - from) / 1000), ...(thenFrom ? { thenSeconds: (Date.now() - thenFrom) / 1000 } : {}), usd: memory.paid.usd, ...(args.chain ? { used } : {}), ...(args.paint ? { paint: 'played', played, ...(replies.length ? { saved } : {}) } : {}), ...(truth ? { truth } : {}) }, null, 1));
  console.log(log.at(-1));
}));
tools.close();
box.close();
if (existsSync(join(out, 'asked'))) console.log(`Asked anew: ${readdirSync(join(out, 'asked')).filter((name) => name.endsWith('.txt')).length.toString()}`);
