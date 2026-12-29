/** What a chain may call, outside the app: the cut-out model and the fill of this tree, and Claude over the API or the signed-in command. */
import { spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { ChainPorts, ChainStore, ModelAsk, ModelAnswer, Pixels, State } from '@/lib/automation/askChain/types';
import { flat } from '@/lib/automation/askChain/picture';
import { fillContentAware } from '@/lib/fill/contentAwareFill';
import { FILL_HOLE } from '@/lib/fill/textureFill';

import { saveHandImage } from '../../../scripts/hand/io';
import { openLocalObjectModel } from '../../../scripts/marketplaceBatch/localObjectModel';
import { resize } from '../../src/codeBox/kit/pictures';

/** Haiku and Sonnet only: dollars for a million tokens in and out, list prices of 29 December 2026. A cached token costs a tenth to read, a quarter more to write. */
const MODELS = { small: { name: 'claude-haiku-5-5', in: 0.1, out: 0.5 }, large: { name: 'claude-sonnet-5-6', in: 2, out: 10 } } as const;
interface Usage { readonly input_tokens: number; readonly output_tokens: number; readonly cache_read_input_tokens?: number; readonly cache_creation_input_tokens?: number }

/** The keys leave the environment at once, so that nothing started later (the program box, Python) can see them. */
export function takeKeys(): { readonly claude: string | null; readonly gemini: string | null } {
  const claude = process.env.ANTHROPIC_API_KEY ?? null, gemini = process.env.GEMINI_API_KEY ?? null;
  for (const name of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENAI_API_KEY']) delete process.env[name];
  return { claude, gemini };
}

async function jpeg(desk: string, name: string, pixels: Pixels): Promise<string> {
  const { readFile } = await import('node:fs/promises'), path = join(desk, `${name}.jpg`);
  await saveHandImage(path, pixels.width, pixels.height, pixels.data, { quality: 90 });
  return (await readFile(path)).toString('base64');
}

export interface AskOptions { readonly key: string | null; readonly desk: string; readonly effort: string; readonly small: keyof typeof MODELS; readonly spent: (usd: number) => void }
export function askClaude({ desk, effort, key, small, spent }: AskOptions): ChainPorts['ask'] {
  let count = 0;
  mkdirSync(desk, { recursive: true });
  return async ({ for: what, model, page, pictures, words }: ModelAsk, signal): Promise<ModelAnswer> => {
    const from = Date.now(), n = (count += 1), { in: inPrice, name, out: outPrice } = MODELS[model === 'small' ? small : model];
    const content = [...await Promise.all(pictures.map(async (one, k) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: await jpeg(desk, `${n.toString().padStart(2, '0')}-${what}-${(k + 1).toString()}`, one) } }))), { type: 'text', text: words }];
    writeFileSync(join(desk, `${n.toString().padStart(2, '0')}-${what}.txt`), words);
    if (key === null) return byCommand(name, page, content, effort, from, signal);
    for (let again = 0; ; again += 1) {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal, headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: name, max_tokens: 12_000, system: [{ type: 'text', text: page, cache_control: { type: 'ephemeral' } }], output_config: { effort }, messages: [{ role: 'user', content }] }),
      });
      const answer = await response.json() as { content?: { type: string; text?: string }[]; usage?: Usage; error?: { message?: string } };
      if (response.ok && answer.usage) {
        const { cache_creation_input_tokens: written = 0, cache_read_input_tokens: read = 0, input_tokens: fresh, output_tokens: said } = answer.usage, usd = ((fresh + written * 1.25 + read * 0.1) * inPrice + said * outPrice) / 1e6;
        spent(usd);
        return { text: (answer.content ?? []).map((one) => one.text ?? '').join(''), usd, ms: Date.now() - from };
      }
      if (again >= 3 || ![429, 500, 502, 503, 529].includes(response.status)) throw new Error(`Claude gave no answer: ${response.status.toString()} ${answer.error?.message ?? ''}`);
      await new Promise((resolve) => { setTimeout(resolve, 2000 * 2 ** again); });
    }
  };
}

function byCommand(model: string, page: string, content: unknown, effort: string, from: number, signal: AbortSignal): Promise<ModelAnswer> {
  return new Promise((resolve, reject) => {
    const child = spawn('claude', ['-p', '--model', model, '--effort', effort, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence', '--system-prompt', page, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose'], { stdio: ['pipe', 'pipe', 'inherit'], signal });
    let out = '';
    child.stdout.setEncoding('utf8').on('data', (piece: string) => { out += piece; });
    child.once('error', reject);
    child.once('close', () => {
      const last = out.split('\n').filter((line) => line.includes('"type":"result"')).map((line) => JSON.parse(line) as { is_error?: boolean; result?: string; total_cost_usd?: number }).at(-1);
      if (!last || last.is_error || typeof last.result !== 'string') reject(new Error(`claude gave no answer${last?.result ? `: ${last.result.slice(0, 200)}` : ''}.`)); else resolve({ text: last.result, usd: last.total_cost_usd ?? 0, ms: Date.now() - from });
    });
    child.stdin.on('error', () => undefined).end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
  });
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
    fill(photo, hole) {
      const data = fillContentAware(photo, hole.map((is) => (is ? FILL_HOLE : 0)));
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
