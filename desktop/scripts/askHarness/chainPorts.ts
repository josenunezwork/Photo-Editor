/** What a chain may call, outside the app: the cut-out model and the fill of this tree, and Claude through a command. */
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { AnswerMemory } from '@/lib/automation/askChain/memory';
import { NoAnswer, type ChainPorts, type ChainStore, type ModelAsk, type ModelAnswer, type Pixels, type State } from '@/lib/automation/askChain/types';
import { flat } from '@/lib/automation/askChain/picture';
import { encodeRgba8PngFastBytes } from '@/lib/export/pngWriter';
import { fillContentAware } from '@/lib/fill/contentAwareFill';

import { saveHandImage } from '../../../scripts/hand/io';
import { chainPainter, type SendPicture } from '../../../scripts/generalImageWorker/chainPaint';
import { openLocalObjectModel } from '../../../scripts/marketplaceBatch/localObjectModel';
import { resize } from '@/lib/automation/programBox/kit/pictures';
import type { Purse } from './purse';

/** Haiku and Sonnet only: dollars for a million tokens in and out, list prices of 29 December 2026. A cached token costs a tenth to read, a quarter more to write. */
const MODELS = { small: { name: 'claude-haiku-5-5', in: 0.1, out: 0.5, most: 0.01 }, large: { name: 'claude-sonnet-5-6', in: 2, out: 10, most: 0.15 } } as const;
interface Usage { readonly input_tokens: number; readonly output_tokens: number; readonly cache_read_input_tokens?: number; readonly cache_creation_input_tokens?: number }

/** Everything secret leaves the environment at once and goes only to the one command that asks; what is started later (the program box, Python) cannot see it. */
export function takeSecrets(): NodeJS.ProcessEnv {
  const all = { ...process.env };
  for (const name of Object.keys(process.env)) if (/KEY|TOKEN|SECRET/u.test(name)) Reflect.deleteProperty(process.env, name);
  return all;
}

async function jpeg({ data, height, width }: Pixels, path: string): Promise<string> {
  await saveHandImage(path, width, height, data, { quality: 90 });
  return readFileSync(path).toString('base64');
}

/** `asker`: a command that takes the request on stdin and gives {text, usage} or {none, maybe}, `maybe` when it may have been paid all the same; null for the signed-in `claude` command, which costs no API money and touches no purse. */
export interface AskOptions { readonly asker: string | null; readonly env: NodeJS.ProcessEnv; readonly desk: string; readonly effort: string; readonly purse: Purse }
export function askClaude({ asker, desk, effort, env, purse }: AskOptions): ChainPorts['ask'] {
  let count = 0;
  mkdirSync(desk, { recursive: true });
  return async ({ for: what, model, page, pictures, words }: ModelAsk, signal): Promise<ModelAnswer> => {
    const from = Date.now(), n = (count += 1), { in: inPrice, most, name, out: outPrice } = MODELS[model];
    const content = [...await Promise.all(pictures.map(async (one, k) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await jpeg(one, join(desk, `${n.toString().padStart(2, '0')}-${what}-${(k + 1).toString()}.jpg`)) } }))), { type: 'text', text: words }];
    writeFileSync(join(desk, `${n.toString().padStart(2, '0')}-${what}.txt`), words);
    if (asker === null) return byCommand(name, page, content, effort, from, signal);
    // Killed or broken off, the hold stays: it may have been paid.
    const hold = purse.hold('claude', most), said = JSON.parse(await commandSays('node', [asker], JSON.stringify({ model: name, effort, page, content }), signal, env)) as { text?: string; stop?: string; usage?: Usage; none?: string; maybe?: boolean };
    if (said.text === undefined || !said.usage) { if (!said.maybe) hold.settle(0, { none: said.none }); throw new NoAnswer(said.none ?? 'Claude gave no answer.'); }
    const { cache_creation_input_tokens: written = 0, cache_read_input_tokens: read = 0, input_tokens: fresh, output_tokens: out } = said.usage, usd = ((fresh + written * 1.25 + read * 0.1) * inPrice + out * outPrice) / 1e6;
    hold.settle(usd, { for: what, model: name, ...said.usage });
    return { text: said.text, usd, ms: Date.now() - from };
  };
}

function commandSays(command: string, args: readonly string[], given: string, signal: AbortSignal, env = process.env): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { stdio: ['pipe', 'pipe', 'inherit'], signal, env });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => { out += piece; });
    child.once('error', reject);
    child.once('close', () => { resolve(out); });
    child.stdin.on('error', () => undefined).end(given);
  });
}

async function byCommand(model: string, page: string, content: unknown, effort: string, from: number, signal: AbortSignal): Promise<ModelAnswer> {
  const out = await commandSays('claude', ['-p', '--model', model, '--effort', effort, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', page, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`, signal);
  const last = out.split('\n').filter((line) => line.includes('"type":"result"')).map((line) => JSON.parse(line) as { is_error?: boolean; result?: string; total_cost_usd?: number }).at(-1);
  if (!last || last.is_error || typeof last.result !== 'string') throw new NoAnswer(`claude gave no answer${last?.result ? `: ${last.result.slice(0, 200)}` : ''}.`);
  return { text: last.result, usd: last.total_cost_usd ?? 0, ms: Date.now() - from };
}

/** Answers in a folder, one file each under the print of what was asked. Shared by all runs, so that a change of the code is tried on what was answered before. */
export function answersIn(folder: string): AnswerMemory {
  mkdirSync(folder, { recursive: true });
  return {
    // One that cannot be read was never whole: it is asked again.
    get: (key) => { const path = join(folder, `${key}.json`); try { return Promise.resolve(existsSync(path) ? (JSON.parse(readFileSync(path, 'utf8')) as { answer?: ModelAnswer }).answer ?? null : null); } catch { return Promise.resolve(null); } },
    put: (key, answer, { for: what, model, words }) => { const path = join(folder, `${key}.json`), scratch = `${path}.${process.pid.toString()}.tmp`; writeFileSync(scratch, JSON.stringify({ for: what, model, answer, words })); renameSync(scratch, path); return Promise.resolve(); },
  };
}

/** Stands in for a model, for nothing: the answers of a list, in their order for each kind of question. After the last it is content with everything, and stops. */
export function madeUp(answers: Readonly<Partial<Record<ModelAsk['for'], readonly unknown[]>>>): ChainPorts['ask'] {
  const at: Partial<Record<ModelAsk['for'], number>> = {}, last = { steer: { do: 'stop', say: 'No more answers on the list.' }, mask: { whole: true, only: true, solid: true, shadow: 'none', see: '' }, result: { lines: Array.from({ length: 8 }, () => ({ is: 'yes', see: '' })), other: '' }, hunt: { pairs: [], faults: [] } };
  return ({ for: what }) => { const n = at[what] ?? 0, said = answers[what]?.[n] ?? last[what]; at[what] = n + 1; return Promise.resolve({ text: typeof said === 'string' ? said : JSON.stringify(said), usd: 0, ms: 0 }); };
}

const MOST_PICTURE = 0.16;
/** The image model through a command: {png, words, ratio, size} on stdin, {raw, picture, mime, usd} or {none, notSent} back. Everything paid lies in `folder`. */
export function paintBy(painter: string, folder: string, env: NodeJS.ProcessEnv, purse: Purse): NonNullable<ChainPorts['paint']> {
  const send: SendPicture = async ({ height, others, png, shape, width, words }, signal) => {
    const hold = purse.hold('pictures', MOST_PICTURE), said = JSON.parse(await commandSays('node', [painter], JSON.stringify({ pictures: [png, ...others].map((one) => ({ mime: 'image/png', data: Buffer.from(one).toString('base64') })), words, ratio: shape, size: Math.max(width, height) > 1100 ? '2K' : '1K' }), signal, env)) as { raw?: string; picture?: string; mime?: string; usd?: number; none?: string; notSent?: boolean };
    if (said.raw !== undefined || said.notSent) hold.settle(said.usd ?? 0, { shape });
    if (said.raw === undefined) throw Object.assign(new NoAnswer(said.none ?? 'The image model gave no answer.'), { notSent: said.notSent === true });
    return { raw: Buffer.from(said.raw), image: said.picture ? { bytes: Buffer.from(said.picture, 'base64'), mimeType: said.mime ?? 'image/jpeg' } : null, usd: said.usd ?? 0 };
  };
  mkdirSync(folder, { recursive: true });
  return chainPainter({ folder, send });
}

/** Leaves each question to the image model in the folder, with its answer: what is laid over the photo can be made again from it. Hole red, what stays green. */
export function recordedIn(folder: string, paint: NonNullable<ChainPorts['paint']>): NonNullable<ChainPorts['paint']> {
  let count = 0;
  return async (ask, signal) => {
    const name = join(folder, `paint-${(count += 1).toString()}`), { height, width } = ask.part, marks = new Uint8Array(width * height * 4), png = (data: Uint8Array): Uint8Array => encodeRgba8PngFastBytes({ width, height, data });
    for (let p = 0; p < width * height; p += 1) marks.set([ask.hole[p] ? 255 : 0, ask.keep?.[p] ? 255 : 0, 0, 255], p * 4);
    mkdirSync(folder, { recursive: true });
    writeFileSync(`${name}.part.png`, png(new Uint8Array(ask.part.data)));
    writeFileSync(`${name}.marks.png`, png(marks));
    writeFileSync(`${name}.json`, JSON.stringify({ words: ask.words, attempt: ask.attempt, shape: ask.shape }));
    const made = await paint(ask, signal);
    writeFileSync(`${name}.patch.png`, png(new Uint8Array(made.patch.data)));
    return made;
  };
}

/** No model is fetched: what is not on this Mac is not there. */
export function localTools(): Pick<ChainPorts, 'cutout' | 'fill'> & { close(): void } {
  const model = openLocalObjectModel({ fetch: () => Promise.reject(new Error('The cut-out model is not on this Mac.')) });
  return {
    async cutout({ data, height, width }) {
      const found = await model.segmentObject({ width, height, rgba: new Uint8Array(data) }), gray = new Uint8ClampedArray(found.width * found.height * 4);
      found.alpha.forEach((value, p) => { gray.fill(value, p * 4, p * 4 + 3); gray[p * 4 + 3] = 255; });
      const large = resize({ width: found.width, height: found.height, left: 0, top: 0, data: gray }, { width, height, fit: 'stretch' }), cover = new Uint8Array(width * height);
      for (let p = 0; p < cover.length; p += 1) cover[p] = large.data[p * 4]!;
      return cover;
    },
    fill(photo, roles) {
      const data = fillContentAware(photo, roles);
      return Promise.resolve(data && { width: photo.width, height: photo.height, data: data as Uint8ClampedArray<ArrayBuffer> });
    },
    close: () => { model.close(); },
  };
}

/** A folder: a line for everything that happened, and a picture for each state that shows one. */
export function folderStore(folder: string): ChainStore {
  mkdirSync(folder, { recursive: true });
  const line = (what: unknown): void => { appendFileSync(join(folder, 'diary.jsonl'), `${JSON.stringify(what)}\n`); };
  return {
    note: (what) => { line(what); return Promise.resolve(); },
    async save(state: State) {
      const picture = state.shows === null ? null : state.pictures.get(state.shows)!;
      if (picture) { const { data, height, width } = flat(picture); await saveHandImage(join(folder, `s${state.number.toString()}.png`), width, height, data); }
      line({ state: state.number, from: state.parent, did: state.did, note: state.note, facts: state.facts, usd: state.usd, ms: state.ms });
    },
  };
}

type RunProgram = NonNullable<ChainPorts['program']>;
/** One box: programs of jobs that run side by side wait for each other. */
export function oneAtATime(run: RunProgram): RunProgram {
  let isFree: Promise<unknown> = Promise.resolve();
  return (ask, signal) => { const mine = isFree.then(() => run(ask, signal)); isFree = mine.catch(() => undefined); return mine; };
}
/** Leaves each program and what became of it in the folder of its job. */
export const programsIn = (folder: string, run: RunProgram): RunProgram => async (ask, signal) => {
  const made = await run(ask, signal), n = readdirSync(folder).filter((name) => /^program-\d+\.js$/u.test(name)).length + 1;
  writeFileSync(join(folder, `program-${n.toString()}.js`), `${ask.program}\n/* ${made.say.replaceAll('*/', '* /')} */\n`);
  return made;
};
