/**
 * A question to Claude with the person's own API key, over the Messages API. Only the Mac app's main process and the command
 * line load this; the page never does. The key goes into one header and nowhere else: no error, answer or log of this file
 * holds it, nor anything the other side wrote about it.
 */
import { isKeyModel, KEY_PRICES, mostTokensIn, usdFor, type KeyModel, type KeyTokens, type KeyTrouble } from '@/lib/automation/askWay/askWay';

export type KeyContent = { readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly source: { readonly type: 'base64'; readonly media_type: string; readonly data: string } };
export interface KeyQuestion {
  readonly model: string;
  readonly effort?: 'low' | 'medium' | 'high';
  readonly system: string;
  readonly content: readonly KeyContent[];
  readonly onPiece?: (text: string) => void;
}
/** `usd` of a failure: what it may have cost all the same. */
export type KeyAnswer = { readonly is: 'answer'; readonly text: string; readonly usd: number } | { readonly is: 'none'; readonly why: KeyTrouble; readonly usd: number };

export const KEYS_AT_ONCE = 12;
const API = 'https://api.anthropic.com', MOST_OUT = 12_000, LEAST_OUT = 1000, TRIES = 4, WAIT_MS = 2000, MOST_WAIT_MS = 30_000, MOST_LETTERS = 4 * 1024 * 1024;

/** Another address only for tests, and only on this computer: a key is sent to nobody else. */
export function apiAddress(env: Readonly<Record<string, string | undefined>>): string {
  const other = env.GIMPSHOP_CLAUDE_API;
  if (!other) return API;
  const url = new URL(other);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('GIMPSHOP_CLAUDE_API may only name this computer.');
  return url.origin;
}

/** Money for one wish. What a question can cost at most is set aside before it leaves, so questions side by side never pass the limit together. */
export class WishPurse {
  private gone = 0;
  private held = 0;
  constructor(readonly mostUsd: number) { if (!(mostUsd > 0)) throw new Error('A limit is needed.'); }
  get spentUsd(): number { return this.gone; }
  get leftUsd(): number { return this.mostUsd - this.gone - this.held; }
  hold(usd: number): (real: number) => void {
    let isOpen = true;
    this.held += usd;
    return (real) => { if (!isOpen) return; isOpen = false; this.held -= usd; this.gone += real; };
  }
}

/** Many questions side by side; half as many after a "too many", and one more again after each ten answers. */
export class Lanes {
  private going = 0;
  private most: number;
  private good = 0;
  private readonly waiting: (() => void)[] = [];
  constructor(private readonly cap = KEYS_AT_ONCE) { this.most = cap; }
  get atOnce(): number { return this.most; }
  async enter(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.going < this.most) { this.going += 1; return; }
    await new Promise<void>((done, fail) => {
      const next = (): void => { signal.removeEventListener('abort', stop); done(); }, stop = (): void => { this.waiting.splice(this.waiting.indexOf(next), 1); fail(signal.reason as Error); };
      this.waiting.push(next);
      signal.addEventListener('abort', stop, { once: true });
    });
  }
  leave(): void { this.going -= 1; this.fill(); }
  slower(): void { this.most = Math.max(1, Math.floor(this.most / 2)); this.good = 0; }
  answered(): void { this.good += 1; if (this.good >= 10 && this.most < this.cap) { this.most += 1; this.good = 0; this.fill(); } }
  private fill(): void { while (this.going < this.most && this.waiting.length > 0) { this.going += 1; this.waiting.shift()!(); } }
}

export interface KeyDeps {
  readonly address: string;
  readonly fetch: typeof fetch;
  readonly lanes: Lanes;
  readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;
}
const waited = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done, fail) => {
  const stop = (): void => { clearTimeout(timer); fail(signal.reason as Error); }, timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});
export const keyDeps = (env: Readonly<Record<string, string | undefined>>): KeyDeps => ({ address: apiAddress(env), fetch: (...given) => fetch(...given), lanes: new Lanes(), wait: waited });

const none = (why: KeyTrouble, usd = 0): KeyAnswer => ({ is: 'none', why, usd });
/** Connection errors after which surely nothing had left. */
const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

export async function askByKey({ address, fetch: send, lanes, wait }: KeyDeps, key: string, { content, effort, model, onPiece, system }: KeyQuestion, purse: WishPurse, signal: AbortSignal, timeoutMs: number): Promise<KeyAnswer> {
  if (!isKeyModel(model)) return none('failed');
  const late = AbortSignal.timeout(timeoutMs), stop = AbortSignal.any([signal, late]), ended = (usd = 0): KeyAnswer => none(signal.aborted ? 'cancelled' : 'timeout', usd);
  try { await lanes.enter(stop); } catch { return ended(); }
  try {
    const letters = system.length + content.reduce((sum, one) => sum + (one.type === 'text' ? one.text.length : 0), 0), inUsd = usdFor(model, { fresh: 0, read: 0, written: mostTokensIn(letters, content.filter(({ type }) => type === 'image').length), out: 0 });
    const out = Math.min(MOST_OUT, Math.floor((purse.leftUsd - inUsd) * 1e6 / KEY_PRICES[model].out));
    if (out < LEAST_OUT) return none('limit');
    const most = inUsd + usdFor(model, { fresh: 0, read: 0, written: 0, out }), settle = purse.hold(most);
    /** Until the other side has said what it counted, anything that left may have cost all of it. */
    let real = most;
    const free = (answer: KeyAnswer): KeyAnswer => { real = 0; return answer; };
    try {
      const body = JSON.stringify({ model, max_tokens: out, stream: true, ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}), ...(effort ? { output_config: { effort } } : {}), messages: [{ role: 'user', content: keptPictures(content) }] });
      for (let tries = 1; ; tries += 1) {
        let response: Response;
        try {
          response = await send(`${address}/v1/messages`, { method: 'POST', redirect: 'error', credentials: 'omit', headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' }, body, signal: stop });
        } catch (error) {
          if (stop.aborted) return ended(most);
          if (!NEVER_LEFT.has(codeOf(error))) return none('offline', most);
          if (tries >= TRIES) return free(none('offline'));
          try { await wait(WAIT_MS * 2 ** (tries - 1), stop); } catch { return free(ended()); }
          continue;
        }
        if (response.ok) {
          const said = await heard(response, model, stop, onPiece);
          if (said.usd !== null) real = said.usd;
          if (said.text === null) return stop.aborted ? ended(real) : none(said.isCut ? 'too-long' : 'failed', real);
          lanes.answered();
          return { is: 'answer', text: said.text, usd: real };
        }
        const why = await whyNot(response);
        if (response.status === 429) lanes.slower();
        if (why !== 'busy' || tries >= TRIES) return free(none(why));
        const after = Number(response.headers.get('retry-after'));
        try { await wait(Math.min(MOST_WAIT_MS, after > 0 ? after * 1000 : WAIT_MS * 2 ** (tries - 1)), stop); } catch { return free(ended()); }
      }
    } finally { settle(real); }
  } finally { lanes.leave(); }
}

/** The pictures of a wish go along with each of its questions: they are kept with the page. */
function keptPictures(content: readonly KeyContent[]): readonly object[] {
  const last = content.findLastIndex(({ type }) => type === 'image');
  return content.map((one, at) => (at === last ? { ...one, cache_control: { type: 'ephemeral' } } : one));
}
const codeOf = (error: unknown): string => { const cause = (error as { cause?: { code?: unknown } } | null)?.cause; return typeof cause?.code === 'string' ? cause.code : ''; };

/** Read for its kind only. Its words go no further: they could hold what was sent. */
async function whyNot(response: Response): Promise<KeyTrouble> {
  const { status } = response, text = await response.text().then((all) => all.slice(0, 4000), () => '');
  if (status === 402 || /credit balance|billing/iu.test(text)) return 'no-credit';
  if (status === 401 || status === 403) return 'key-refused';
  return status === 429 || status >= 500 ? 'busy' : 'failed';
}

interface Usage { readonly input_tokens?: unknown; readonly output_tokens?: unknown; readonly cache_read_input_tokens?: unknown; readonly cache_creation_input_tokens?: unknown }
async function heard(response: Response, model: KeyModel, signal: AbortSignal, onPiece?: (text: string) => void): Promise<{ readonly text: string | null; readonly usd: number | null; readonly isCut: boolean }> {
  const count = (value: unknown, before: number): number => (typeof value === 'number' && value >= 0 ? value : before), decoder = new TextDecoder();
  let tokens: KeyTokens | null = null, text = '', rest = '', stopped: string | null = null, isWhole = false;
  const take = (line: string): void => {
    if (!line.startsWith('data:')) return;
    let event: { type?: string; message?: { usage?: Usage }; usage?: Usage; delta?: { type?: string; text?: unknown; stop_reason?: unknown } };
    try { event = JSON.parse(line.slice(5)) as typeof event; } catch { return; }
    const usage = event.message?.usage ?? event.usage;
    if (usage) {
      const was: KeyTokens = tokens ?? { fresh: 0, written: 0, read: 0, out: 0 };
      tokens = { fresh: count(usage.input_tokens, was.fresh), written: count(usage.cache_creation_input_tokens, was.written), read: count(usage.cache_read_input_tokens, was.read), out: count(usage.output_tokens, was.out) };
    }
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') { text += event.delta.text; if (!signal.aborted) onPiece?.(event.delta.text); }
    if (event.type === 'message_delta' && typeof event.delta?.stop_reason === 'string') stopped = event.delta.stop_reason;
    if (event.type === 'message_stop') isWhole = true;
  };
  try {
    for await (const chunk of response.body ?? []) {
      const lines = (rest + decoder.decode(chunk as Uint8Array, { stream: true })).split(/\r?\n/u);
      rest = lines.pop()!;
      lines.forEach(take);
      if (text.length > MOST_LETTERS) break;
    }
  } catch { /* It broke off: what was counted so far is not all of it. */ }
  const isGood = isWhole && (stopped === 'end_turn' || stopped === 'stop_sequence') && text.trim() !== '';
  return { text: isGood ? text : null, usd: isWhole && tokens ? usdFor(model, tokens) : null, isCut: stopped === 'max_tokens' };
}
