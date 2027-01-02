/** What a chain may call, outside the app: the cut-out model of this tree, Claude through a command, and the image model. */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { AnswerMemory } from '@/lib/automation/askChain/memory';
import { inOrder } from '@/lib/automation/askChain/inOrder';
import { NoAnswer, type ChainPorts, type ModelAsk, type ModelAnswer, type Pixels } from '@/lib/automation/askChain/types';
import type { Said, Talk, Turn } from '@/lib/automation/askDesk/talk';
import { coverAt } from '@/lib/automation/askSet/coverAt';
import { usdFor } from '@/lib/automation/askWay/askWay';
import { pageAndTask } from '@/lib/automation/program/programTask';

import { saveHandImage } from '../../../scripts/hand/io';
import { chainPainter, type SendPicture } from '../../../scripts/generalImageWorker/chainPaint';
import { openLocalObjectModel } from '../../../scripts/marketplaceBatch/localObjectModel';
import { parseVersion } from '../../src/aiCliCatalog';
import { AskedBefore, hadTooManyMarks, takesMarks } from '../../src/askedBefore';
import { CLAUDE_ALONE, claudeKeeps } from '../../src/claudeAlone';
import { spawnTied } from '../../src/spawnTied';
import type { Purse } from './purse';

export { takeSecrets } from './takeSecrets';

/** What one question may cost at most; its price stands in askWay.ts. */
const MODELS = { small: { name: 'claude-haiku-5-5', most: 0.01 }, large: { name: 'claude-sonnet-5-6', most: 0.15 }, /** Only over the signed-in command, never for API money. */ lead: { name: 'claude-opus-5-6', most: 0 } } as const;
interface Usage { readonly input_tokens: number; readonly output_tokens: number; readonly cache_read_input_tokens?: number; readonly cache_creation_input_tokens?: number }

async function jpeg({ data, height, width }: Pixels, path: string): Promise<string> {
  await saveHandImage(path, width, height, data, { quality: 90 });
  return readFileSync(path).toString('base64');
}

/** `asker`: a command that takes the request on stdin and gives {text, usage} or {none, maybe}, `maybe` when it may have been paid all the same; null for the signed-in `claude` command, which costs no API money and touches no purse. */
export interface AskOptions { readonly asker: string | null; readonly env: NodeJS.ProcessEnv; readonly desk: string; readonly effort: string; readonly purse: Purse }
export function askClaude({ asker, desk, effort, env, purse }: AskOptions): ChainPorts['ask'] {
  let count = 0;
  const before = new AskedBefore();
  /** Our own mark may stand there: this `claude` knows it, and no question came back for too many of them. */
  let canMark: Promise<boolean> | null = null;
  const marks = (signal: AbortSignal): Promise<boolean> => (canMark ??= commandSays('claude', ['--version'], '', signal, plainEnv()).then((said) => takesMarks(parseVersion(said) ?? ''), () => false));
  mkdirSync(desk, { recursive: true });
  // Several processes ask from one folder: without its own name one sends the picture that another has just written.
  const mine = process.pid.toString();
  return async ({ for: what, model, page: given, pictures, words: all }: ModelAsk, signal): Promise<ModelAnswer> => {
    // A wish's own page goes first and alone, as the app sends it (writeProgram.ts, howToAsk).
    const own = pageAndTask(all), { page, words } = own.page ? { page: own.page, words: own.task } : { page: given, words: all };
    const from = Date.now(), n = (count += 1), { most, name } = MODELS[model];
    const shown = await Promise.all(pictures.map(async (one, k) => ({ type: 'image' as const, source: { type: 'base64', media_type: 'image/jpeg', data: await jpeg(one, join(desk, `${mine}-${n.toString().padStart(2, '0')}-${what}-${(k + 1).toString()}.jpg`)) } }))), content = what === 'desk' ? inOrder(words, shown.length).map((one) => (typeof one === 'number' ? shown[one]! : { type: 'text' as const, text: one })) : [...shown, { type: 'text' as const, text: words }];
    writeFileSync(join(desk, `${mine}-${n.toString().padStart(2, '0')}-${what}.txt`), words);
    if (asker === null) {
      const plain = (): Promise<ModelAnswer> => byCommand(name, page, content, effort, from, signal, plainEnv()), laid = what === 'desk' ? before.laid(page, content) : content;
      if (laid === content || !await marks(signal)) return plain();
      try { return await byCommand(name, page, laid, effort, from, signal, plainEnv()); } catch (error) {
        if (signal.aborted || !hadTooManyMarks(String((error as { readonly heard?: string }).heard ?? ''))) throw error;
        canMark = Promise.resolve(false);
        return plain();
      }
    }
    if (name === 'claude-opus-5-6') throw new NoAnswer('This model is only asked over the signed-in command.');
    // Killed or broken off, or answered without its count, the hold stays: it may have been paid.
    const hold = purse.hold('claude', most), said = JSON.parse(await commandSays('node', [asker], JSON.stringify({ model: name, effort, page, content }), signal, env)) as { text?: string; stop?: string; usage?: Usage; none?: string; maybe?: boolean };
    if (said.text === undefined || !said.usage) { if (said.text === undefined && !said.maybe) hold.settle(0, { none: said.none }); throw new NoAnswer(said.none ?? 'Claude gave no answer.'); }
    const { cache_creation_input_tokens: written = 0, cache_read_input_tokens: read = 0, input_tokens: fresh, output_tokens: out } = said.usage, usd = usdFor(name, { fresh, out, read, written });
    hold.settle(usd, { for: what, model: name, ...said.usage });
    return { text: said.text, usd, ms: Date.now() - from };
  };
}

/** One more turn of a conversation with tools (askDesk/takeDesk.ts), over the same kind of command: it takes the whole request on stdin. The page, the tools and all that was said before are read from the provider's memory. */
export function talkClaude({ asker, desk, effort, env, purse }: Omit<AskOptions, 'asker'> & { readonly asker: string }): Talk {
  mkdirSync(desk, { recursive: true });
  const known = new WeakMap<Pixels, Promise<unknown>>(), mine = process.pid.toString();
  let count = 0;
  const shown = (pixels: Pixels): Promise<unknown> => { const before = known.get(pixels); if (before) return before; const now = jpeg(pixels, join(desk, `${mine}-view-${(count += 1).toString().padStart(3, '0')}.jpg`)).then((data) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data } })); known.set(pixels, now); return now; };
  const parts = (said: readonly Said[]): Promise<unknown[]> => Promise.all(said.map((one) => (one.is === 'words' ? { type: 'text', text: one.text } : shown(one.pixels))));
  const messageOf = async (turn: Turn): Promise<{ role: string; content: unknown[] }> => (turn.by === 'model' ? { role: 'assistant', content: [...turn.blocks] } : { role: 'user', content: [...await Promise.all(turn.replies.map(async ({ id, isError, said }) => ({ type: 'tool_result', tool_use_id: id, ...(isError && said.every((one) => one.is === 'words') ? { is_error: true } : {}), content: await parts(said) }))), ...await parts(turn.said)] });
  return async ({ model, page, tools, turns }, signal) => {
    const from = Date.now(), { most, name } = MODELS[model];
    if (name === 'claude-opus-5-6') throw new NoAnswer('This model is only asked over the signed-in command.');
    const messages = await Promise.all(turns.map(messageOf)), mark = { cache_control: { type: 'ephemeral' } };
    for (const { content } of messages.filter(({ role }) => role === 'user').slice(-2)) Object.assign(content, { [content.length - 1]: { ...content.at(-1) as object, ...mark } });
    const hold = purse.hold('claude', most), said = JSON.parse(await commandSays('node', [asker], JSON.stringify({ model: name, max_tokens: 16_000, system: [{ type: 'text', text: page, ...mark }], ...(tools.length ? { tools } : {}), output_config: { effort }, messages }), signal, env)) as { content?: { type: string }[]; stop?: string; usage?: Usage; none?: string; maybe?: boolean };
    if (!said.content || !said.usage) { if (!said.maybe) hold.settle(0, { none: said.none }); throw new NoAnswer(said.none ?? 'Claude gave no answer.'); }
    const { cache_creation_input_tokens: written = 0, cache_read_input_tokens: read = 0, input_tokens: fresh, output_tokens: out } = said.usage, usd = usdFor(name, { fresh, out, read, written });
    hold.settle(usd, { for: tools.length ? 'desk' : 'eye', model: name, ...said.usage });
    return { blocks: said.content, usd, ms: Date.now() - from, isCut: said.stop === 'max_tokens' };
  };
}

/** Without a key and without another sign-in. */
export const plainEnv = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([name]) => name !== 'CLAUDE_CONFIG_DIR' && !/ANTHROPIC|EMAIL|KEY|TOKEN|SECRET/u.test(name)));
/** One question over the signed-in `claude` command, words and pictures in the order they are said. No key and no other sign-in goes along. */
export function eyeByCommand(desk: string, signal: AbortSignal, model: keyof typeof MODELS = 'large', effort = 'low') {
  let count = 0;
  mkdirSync(desk, { recursive: true });
  return async (page: string, said: readonly Said[]): Promise<{ readonly text: string; readonly usd: number }> => {
    const n = (count += 1).toString(), content = await Promise.all(said.map(async (one, k) => (one.is === 'words' ? { type: 'text', text: one.text } : { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await jpeg(one.pixels, join(desk, `${process.pid.toString()}-eye-${n}-${k.toString()}.jpg`)) } })));
    return byCommand(MODELS[model].name, page, content, effort, Date.now(), signal, plainEnv());
  };
}

/** `isAll`: whether what it has said so far is all that it will say. Then nobody waits for its end, which `onEnd` hears of; the tie and `signal` hold it until then. */
interface Told { readonly cwd?: string; readonly isAll?: (out: string) => boolean; readonly onEnd?: () => void }
const AFTER_MS = 10_000;
function commandSays(command: string, args: readonly string[], given: string, signal: AbortSignal, env = process.env, { cwd, isAll, onEnd = () => undefined }: Told = {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const after = new AbortController(), child = spawnTied(command, args, { stdio: ['pipe', 'pipe', 'inherit'], signal: isAll ? AbortSignal.any([signal, after.signal]) : signal, env, ...(cwd === undefined ? {} : { cwd }) });
    let out = '', isDone = false, grace: ReturnType<typeof setTimeout> | undefined;
    child.stdout.setEncoding('utf8').on('data', (piece: string) => {
      if (isDone) return;
      out += piece;
      if (piece.includes('\n') && isAll?.(out)) {
        isDone = true;
        grace = setTimeout(() => { after.abort(); }, AFTER_MS);
        grace.unref();
        resolve(out);
      }
    });
    child.once('error', reject);
    child.once('close', () => { clearTimeout(grace); isDone = true; resolve(out); onEnd(); });
    child.stdin.on('error', () => undefined).end(given);
  });
}

interface ClaudeResult { readonly type?: unknown; readonly is_error?: boolean; readonly result?: string; readonly total_cost_usd?: number }
/** The last whole line that ends a question. Behind it comes nothing of the answer, and the command takes another half second to end. */
const resultIn = (out: string): ClaudeResult | undefined => out.slice(0, out.lastIndexOf('\n') + 1).split('\n').filter((line) => line.includes('"type"') && line.includes('"result"')).flatMap((line) => { try { const one = JSON.parse(line) as ClaudeResult; return one && typeof one === 'object' && one.type === 'result' ? [one] : []; } catch { return []; } }).at(-1);
const isAnswer = (one: ClaudeResult | undefined): one is ClaudeResult & { readonly result: string } => one !== undefined && !one.is_error && typeof one.result === 'string';
/** In a fresh folder each time: the command keeps notes of its own for each folder that it was ever started in. */
async function byCommand(model: string, page: string, content: unknown, effort: string, from: number, signal: AbortSignal, env = process.env): Promise<ModelAnswer> {
  const folder = mkdtempSync(join(tmpdir(), 'ask-claude-')), leave = (): void => { try { rmSync(folder, { recursive: true, force: true }); } catch { /* The system clears it. */ } };
  const out = await commandSays('claude', ['-p', '--model', model, '--effort', effort, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', page, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`, signal, { ...env, ...CLAUDE_ALONE, ...claudeKeeps(page) }, { cwd: folder, isAll: (said) => isAnswer(resultIn(said)), onEnd: leave }).catch((error: unknown) => { leave(); throw error; });
  const last = resultIn(`${out}\n`);
  if (!isAnswer(last)) throw Object.assign(new NoAnswer(`claude gave no answer${last?.result ? `: ${last.result.slice(0, 200)}` : ''}.`), { heard: out });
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

/** No model is fetched: what is not on this Mac is not there. */
export function localTools(): Pick<ChainPorts, 'cutout'> & { close(): void } {
  const model = openLocalObjectModel({ fetch: () => Promise.reject(new Error('The cut-out model is not on this Mac.')) });
  return {
    async cutout({ data, height, width }) {
      return coverAt(await model.segmentObject({ width, height, rgba: new Uint8Array(data) }), { width, height });
    },
    close: () => { model.close(); },
  };
}

