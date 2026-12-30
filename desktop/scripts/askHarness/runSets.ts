/**
 * One sentence for each of some folders of photos, as the app would do it, with what it takes and how even each set is before and after.
 *   npx vite-node desktop/scripts/askHarness/runSets.ts -- --photos <folder of folders> --out <folder> --wishes <wishes.json> [--only S07,S09] [--answers <folder>] [--masks <folder>]
 * wishes.json: {"S07": "…"}. It asks through the signed-in `claude` command, no API. What was answered, cut out or made
 * before is not done again, so a run that was stopped goes on when it is started again.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';

import { cut, sized } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import { CUT, isEnlargedTooMuch, LAID, LINES_BEFORE, PLACED, SOFT, TOLD, wrapped, type ToldProduct } from '@/lib/automation/askSet/kit';
import { measureSetPhoto } from '@/lib/automation/askSet/measure';
import { knowPhoto, roomAround, widerBox, type KnownPhoto } from '@/lib/automation/askSet/photoFacts';
import { runSet, type SetEnd } from '@/lib/automation/askSet/runSet';
import type { Box, Own, RunOne, SetPorts } from '@/lib/automation/askSet/types';
import { SOFT_WORDS, whyNot } from '@/lib/automation/askSet/words';
import { ProgramBoxError, type ProgramBoxGiven } from '@/lib/automation/programBox/programBox';
import { runProgramInBox } from '@/lib/automation/programBox/programBoxRun';
import { isRecord } from '@/lib/guards';

import { loadHandImage, saveHandImage } from '../../../scripts/hand/io';
import { openBox } from './boxPort';
import { answersIn, askClaude, takeSecrets } from './chainPorts';
import { Purse } from './purse';
import { cutterIn } from './setCuts';

const { values: args } = parseArgs({ args: process.argv.slice(2).filter((arg) => arg !== '--'), options: { photos: { type: 'string' }, out: { type: 'string' }, wishes: { type: 'string' }, only: { type: 'string' }, answers: { type: 'string' }, masks: { type: 'string' }, effort: { type: 'string', default: 'low' } } });
if (!args.photos || !args.out || !args.wishes) throw new Error('It needs --photos, --out and --wishes.');
const env = takeSecrets(), photos = resolve(args.photos), out = resolve(args.out), wishes = JSON.parse(readFileSync(args.wishes, 'utf8')) as Record<string, string>, only = args.only?.split(',');
const page = readFileSync('src/lib/automation/programBox/kit/PAGE.md', 'utf8'), memory = answersIn(resolve(args.answers ?? join(out, 'answers'))), cutter = cutterIn(resolve(args.masks ?? join(out, 'masks'))), box = await openBox();
const claude = askClaude({ asker: null, env, desk: join(out, 'asked'), effort: args.effort, purse: new Purse(join(out, 'spent.jsonl'), { claude: 0, pictures: 0 }) });
const hash = (...parts: readonly (string | Uint8Array)[]): string => { const sum = createHash('sha256'); for (const part of parts) sum.update(part); return sum.digest('hex').slice(0, 24); };
const bytesOf = ({ data }: Pixels): Uint8Array => new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
const given = (one: Pixels): ProgramBoxGiven => ({ width: one.width, height: one.height, data: bytesOf(one) });
/** Whole or not at all, also when two runs write the same one. */
const save = (path: string, text: string): void => { const part = `${path}.${process.pid.toString()}.tmp`; writeFileSync(part, text); renameSync(part, path); };
const stop = new AbortController();
process.once('SIGINT', () => { stop.abort(); });

interface Bill { ms: Record<string, number>; asks: Record<string, number>; usd: number; repeated: number; made: number; found: number }

/** The product alone, small, beside each result: for the look at it. */
const ALONE = 640, aloneOf = (kept: string): string => `${kept}.alone.png`;
/** How often a box that cuts into the product may grow. */
const WIDER = 2;
/** How often the same run is tried again when the box, not the program, gave up: on a busy Mac it stops after some silence. */
const BOX_AGAIN = 2;
const isOfMac = (error: unknown): error is ProgramBoxError => error instanceof ProgramBoxError && ['crashed', 'reply', 'busy', 'unavailable'].includes(error.code);
/** Where the time goes. */
async function timed<T>({ ms }: Bill, what: string, work: () => Promise<T>): Promise<T> { const from = Date.now(); try { return await work(); } finally { ms[what] = (ms[what] ?? 0) + Date.now() - from; } }

function portsFor(set: string, folder: string, bill: Bill): SetPorts {
  const files = join(folder, 'made'), records = join(folder, 'record');
  mkdirSync(files, { recursive: true }); mkdirSync(records, { recursive: true });
  const load = (name: string): Pixels => { const { photo: { data, height, width } } = loadHandImage(join(photos, set, name)); return { width, height, data: data as Uint8ClampedArray<ArrayBuffer> }; };
  const printOf = (name: string): string => hash(readFileSync(join(photos, set, name)));
  /** Only the last photo is kept: a set of hundreds does not fit into the memory. */
  let last: { key: string; photo: Pixels; known: KnownPhoto } | null = null;
  const know = (name: string, how: Pick<Own, 'box' | 'near' | 'even' | 'solid'> = {}): Promise<{ photo: Pixels; known: KnownPhoto }> => timed(bill, 'know', async () => {
    const { box: looked, near } = how, print = printOf(name), at = (box: Box | undefined): string => `${print}${box ? `-${[box.left, box.top, box.right, box.bottom].join('-')}${near ? '-near' : ''}` : ''}`, id = `${at(looked)}${how.even ? ' even' : ''}${how.solid ? ' solid' : ''}`;
    if (last?.key === id) return last;
    const photo = load(name);
    let raw: Uint8Array, box = looked;
    if (!box) raw = await cutter.cover(photo, print);
    else for (let left = near ? 0 : WIDER; ; left -= 1) {
      // Looked for in that part alone, with some ground around it for the model.
      const part = roomAround(box, photo, near), wide = part.right - part.left, found = await cutter.cover(cut(photo, part), at(box)), wider = left > 0 ? widerBox(box, photo, part, found) : null;
      if (wider) { box = wider; continue; }
      raw = new Uint8Array(photo.width * photo.height);
      for (let y = 0; y < part.bottom - part.top; y += 1) raw.set(found.subarray(y * wide, (y + 1) * wide), (part.top + y) * photo.width + part.left);
      break;
    }
    last = { key: id, photo, known: knowPhoto(name, print, photo, raw, { ...how, ...(box ? { box } : {}) }) };
    return last;
  });
  return {
    know: async (name, how) => {
      try { return (await know(name, how)).known.facts; } catch (error) { console.error(set, name, String(error).slice(0, 160)); return { name, print: '', width: 0, height: 0, facts: null, product: null, not: 'unread', sides: [] }; }
    },
    small: (from, edge) => {
      const alone = 'aloneIn' in from ? join(files, aloneOf(from.aloneIn)) : '', one = 'name' in from ? load(from.name) : loadHandImage(alone && existsSync(alone) ? alone : join(files, 'kept' in from ? from.kept : from.aloneIn)).photo, by = Math.min(1, edge / Math.max(one.width, one.height));
      return Promise.resolve(sized({ width: one.width, height: one.height, data: one.data as Uint8ClampedArray<ArrayBuffer> }, { width: Math.max(1, Math.round(one.width * by)), height: Math.max(1, Math.round(one.height * by)) }));
    },
    async ask({ for: what, page: rules, pictures, words }, signal) {
      const key = hash('haiku', args.effort, rules, words, ...pictures.map(bytesOf)), before = await memory.get(key);
      bill.asks[what] = (bill.asks[what] ?? 0) + 1;
      if (before) { bill.repeated += 1; bill.usd += before.usd; return before.text; }
      const ask = { for: 'steer' as const, model: 'small' as const, page: rules, words, pictures }, answer = await timed(bill, 'ask', () => claude(ask, signal));
      bill.usd += answer.usd;
      await memory.put(key, answer, ask);
      return answer.text;
    },
    async run(program, name, { lies, own }, signal): Promise<RunOne> {
      const { known } = await know(name, own ?? {}), { box: _box, near: _near, even: _even, solid: _solid, ...rest } = own ?? {}, told: ToldProduct = { left: known.product?.left ?? 0, top: known.product?.top ?? 0, light: known.light, none: known.product ? null : whyNot('nothing'), lies, own: own ? rest : null };
      const photo = last!.photo, all = new Map<string, () => ProgramBoxGiven>([[`photo/${name}`, () => given(photo)], [CUT, () => given(known.product!)], [TOLD, () => ({ bytes: new TextEncoder().encode(JSON.stringify(told)) })]]);
      bill.made += 1;
      try {
        const once = (): ReturnType<typeof runProgramInBox> => runProgramInBox(box.port, { folder: { files: [...all.keys()], open: null }, program: wrapped(program), readFile: (file) => Promise.resolve(all.get(file)?.() ?? null) }, signal);
        const { results } = await timed(bill, 'box', async () => {
          for (let left = BOX_AGAIN; ; left -= 1) try { return await once(); } catch (error) { if (left === 0 || !isOfMac(error)) throw error; }
        });
        const made = results.find((one) => one.kind === 'picture' && one.name !== LAID), laid = results.find((one) => one.kind === 'picture' && one.name === LAID), placed: unknown = JSON.parse(new TextDecoder().decode(results.find((one) => one.kind === 'file' && one.name === PLACED)?.bytes) || '{}');
        if (made?.kind !== 'picture') return { made: null, why: 'It saved no picture.', isProgram: true };
        const picture: Pixels = { width: made.width, height: made.height, data: new Uint8ClampedArray(made.bytes) }, kept = `${name.replace(/\.[^.]*$/u, '')}.${hash(known.facts.print, program, JSON.stringify(own), lies ? 'lies' : '').slice(0, 8)}.jpg`;
        const cover = laid?.kind === 'picture' && isRecord(placed) ? laidOver(picture, laid, Number(placed.left), Number(placed.top)) : null, place = isRecord(placed) && typeof placed.width === 'number' && typeof placed.height === 'number' ? { width: placed.width, height: placed.height } : null;
        await saveHandImage(join(files, kept), made.width, made.height, picture.data, { quality: 92 });
        if (laid?.kind === 'picture') {
          const by = Math.min(1, ALONE / Math.max(laid.width, laid.height)), alone = sized({ width: laid.width, height: laid.height, data: new Uint8ClampedArray(laid.bytes) }, { width: Math.max(1, Math.round(laid.width * by)), height: Math.max(1, Math.round(laid.height * by)) });
          await saveHandImage(join(files, aloneOf(kept)), alone.width, alone.height, alone.data);
        }
        // The new ground says nothing of the light on the product: that is what the photo's own ground leaves over.
        const facts = cover && measureSetPhoto(picture, cover, place), tint = isRecord(placed) && placed.lit === true ? known.left : known.facts.facts?.tint ?? null;
        return { made: { name, kept, facts: facts && { ...facts, tint } }, say: isRecord(placed) && Number(placed.by) > SOFT ? SOFT_WORDS : '' };
      } catch (error) {
        if (!(error instanceof ProgramBoxError) || error.code === 'cancelled') throw error;
        if (isOfMac(error)) return { made: null, why: 'this Mac was too busy for it', isProgram: false, isMac: true };
        const isPhotos = isEnlargedTooMuch(error.detail) || error.detail.includes(whyNot('nothing'));
        return { made: null, why: isPhotos && isEnlargedTooMuch(error.detail) ? `${whyNot('small')} (${error.detail.replace(/^.*SMALL: /u, '')})` : `${error.line ? `in line ${Math.max(1, error.line - LINES_BEFORE).toString()}: ` : ''}${error.detail || error.code}`, isProgram: !isPhotos };
      }
    },
    record: {
      get: (key) => {
        const path = join(records, `${key}.json`);
        if (!existsSync(path)) return Promise.resolve(null);
        // A record that cannot be read is none: the photo is made again.
        let one: RunOne;
        try { one = JSON.parse(readFileSync(path, 'utf8')) as RunOne; } catch { return Promise.resolve(null); }
        if (one.made && !existsSync(join(files, one.made.kept))) return Promise.resolve(null);
        bill.found += 1;
        return Promise.resolve(one);
      },
      put: (key, one) => { save(join(records, `${key}.json`), JSON.stringify(one)); return Promise.resolve(); },
    },
  };
}

/** The product as it lies in the finished picture; null when the pixels there are not its own: something lies over it, or it was moved. */
function laidOver(picture: Pixels, laid: { readonly width: number; readonly height: number; readonly bytes: Uint8Array }, left: number, top: number): Uint8Array | null {
  const cover = new Uint8Array(picture.width * picture.height);
  let count = 0, off = 0;
  for (let y = 0; y < laid.height; y += 1) for (let x = 0; x < laid.width; x += 1) {
    const u = x + left, v = y + top, a = laid.bytes[(y * laid.width + x) * 4 + 3]!;
    if (u < 0 || v < 0 || u >= picture.width || v >= picture.height) { if (a >= 128) return null; continue; }
    cover[v * picture.width + u] = a;
    if (a === 255) { count += 1; for (let c = 0; c < 3; c += 1) if (Math.abs(picture.data[(v * picture.width + u) * 4 + c]! - laid.bytes[(y * laid.width + x) * 4 + c]!) > 6) { off += 1; break; } }
  }
  return count > 0 && off < count * 0.05 ? cover : null;
}

const ends: { set: string; end: SetEnd; bill: Bill; seconds: number }[] = [];
for (const set of readdirSync(photos).filter((name) => wishes[name] !== undefined && (!only || only.includes(name))).sort()) {
  const files = readdirSync(join(photos, set)).filter((name) => /\.(?:jpe?g|png|webp)$/iu.test(name)).sort(), folder = join(out, set), bill: Bill = { ms: {}, asks: {}, usd: 0, repeated: 0, made: 0, found: 0 }, from = Date.now();
  try {
    const end = await runSet({ words: wishes[set]!, files, lists: [] }, page, portsFor(set, folder, bill), stop.signal), seconds = Math.round((Date.now() - from) / 1000);
    ends.push({ set, end, bill, seconds });
    save(join(folder, 'end.json'), JSON.stringify({ ...end, bill, seconds }, null, 1));
    writeFileSync(join(folder, 'program.js'), end.program);
    console.log(`${set}: ${end.say} even ${(end.before.all * 100).toFixed(0)} -> ${(end.after.all * 100).toFixed(0)} %, ${seconds.toString()} s, ${(bill.usd * 100).toFixed(2)} cents, asked ${JSON.stringify(bill.asks)}, ms ${JSON.stringify(bill.ms)}, made ${bill.made.toString()}, found ${bill.found.toString()}`);
    for (const { name, state, why } of end.rows) if (state !== 'good') console.log(`   ${basename(name)} ${state}: ${why}`);
  } catch (error) { console.log(`${set}: ${String(error).slice(0, 400)}`); if (stop.signal.aborted) break; }
}
cutter.close(); box.close();
process.exit(0);
