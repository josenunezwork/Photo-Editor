/**
 * A question to Claude with the person's own API key, over the Messages API. Only the Mac app's main process and the command
 * line load this; the page never does. The key goes into one header and nowhere else: no error, answer or log of this file
 * holds it, nor anything the other side wrote about it.
 */
import { inOrder } from '@/lib/automation/askChain/inOrder';
import type { AnswerTokens } from '@/lib/automation/askChain/types';
import { isKeyModel, mostTokensIn, PICTURE_TOKENS, pictureTokens, pricesFor, usdFor, type KeyModel, type KeyTokens, type KeyTrouble } from '@/lib/automation/askWay/askWay';

import { readGeminiJpegGeometry } from '../generalImageWorker/geminiJpegGeometry';

export type KeyContent = { readonly type: 'text'; readonly text: string } | { readonly type: 'image'; readonly source: { readonly type: 'base64'; readonly media_type: string; readonly data: string } };
export interface KeyQuestion {
  readonly model: string;
  readonly effort?: 'low' | 'medium' | 'high';
  readonly system: string;
  readonly content: readonly KeyContent[];
  readonly onPiece?: (text: string) => void;
}
/** `usd` of a failure: what it may have cost all the same. */
export type KeyAnswer = { readonly is: 'answer'; readonly text: string; readonly usd: number; readonly tokens?: AnswerTokens } | { readonly is: 'none'; readonly why: KeyTrouble; readonly usd: number };

export const KEYS_AT_ONCE = 12;
const API = 'https://api.anthropic.com', MOST_OUT = 12_000, LEAST_OUT = 1000, TRIES = 4, WAIT_MS = 2000, MOST_WAIT_MS = 30_000, MOST_LETTERS = 4 * 1024 * 1024, ENOUGH_WORDS = 1000;
/** Tokens that stand around the words and pictures of a message, rather too many; and the most that one picture has with today's models, whatever its size. */
const AROUND_A_QUESTION = 500, MOST_A_PICTURE = 4784;
/** Claude calls its own count an estimate from which the bill may differ "by a small amount", and names no number. This much more is taken, and more as soon as one answer of the wish differed further. */
const COUNT_MARGIN = 1.05, COUNT_MS = 10_000;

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
  private open = 0;
  private denser = 1;
  private further = 1;
  private readonly waiting = new Set<() => void>();
  /** `isToTheByte`: words are reckoned at a token for each of their bytes. No token is smaller, so nothing that is sent can come to more. */
  constructor(readonly mostUsd: number, readonly isToTheByte = false) { if (!(mostUsd > 0)) throw new Error('A limit is needed.'); }
  get spentUsd(): number { return this.gone; }
  get leftUsd(): number { return this.mostUsd - this.gone - this.held; }
  get isHeld(): boolean { return this.open > 0; }
  reckoned(words: string): number { return this.isToTheByte ? Buffer.byteLength(words) + AROUND_A_QUESTION : mostTokensIn(words, []); }
  /** What words that were reckoned at so many tokens may have at most: as many more as in the densest answer of this wish so far. */
  most(words: number): number { return Math.ceil(words * this.denser); }
  /** Claude counted `real` tokens for them. In a short question the few that every message has beside its words would weigh too much. */
  heard(words: number, real: number): void { if (words >= ENOUGH_WORDS) this.denser = Math.max(this.denser, real / words); }
  /** What a question may have at most that Claude itself counted beforehand. */
  mostOf(counted: number): number { return Math.ceil(counted * COUNT_MARGIN * this.further); }
  billed(counted: number, real: number): void { if (counted >= ENOUGH_WORDS) this.further = Math.max(this.further, real / counted); }
  /** Until a question under way has said what it really cost. */
  changed(signal: AbortSignal): Promise<void> {
    return new Promise((done, fail) => {
      const next = (): void => { this.waiting.delete(next); signal.removeEventListener('abort', stop); done(); }, stop = (): void => { this.waiting.delete(next); fail(signal.reason as Error); };
      if (signal.aborted) { fail(signal.reason as Error); return; }
      this.waiting.add(next);
      signal.addEventListener('abort', stop, { once: true });
    });
  }
  hold(usd: number): (real: number) => void {
    let isOpen = true;
    this.held += usd;
    this.open += 1;
    return (real) => { if (!isOpen) return; isOpen = false; this.open -= 1; this.held = this.open === 0 ? 0 : this.held - usd; this.gone += real; for (const next of [...this.waiting]) next(); };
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
  /** Changes with every slowing down. */
  pace = 0;
  /** `first`: before all who wait, for one that was sent back. */
  async enter(signal: AbortSignal, first = false): Promise<void> {
    signal.throwIfAborted();
    if (this.going < this.most) { this.going += 1; return; }
    await new Promise<void>((done, fail) => {
      const next = (): void => { signal.removeEventListener('abort', stop); done(); }, stop = (): void => { this.waiting.splice(this.waiting.indexOf(next), 1); fail(signal.reason as Error); };
      if (first) this.waiting.unshift(next); else this.waiting.push(next);
      signal.addEventListener('abort', stop, { once: true });
    });
  }
  leave(): void { this.going -= 1; this.fill(); }
  /** `sentAt`: the pace when the refused question left. Those that left together slow it down once. */
  slower(sentAt: number): void { if (sentAt !== this.pace) return; this.pace += 1; this.most = Math.max(1, Math.floor(this.most / 2)); this.good = 0; }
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

/** What a header can carry; anything else came along when it was copied. */
export const isSendableKey = (key: string): boolean => /^[\x21-\x7e]+$/u.test(key);
const none = (why: KeyTrouble, usd = 0): KeyAnswer => ({ is: 'none', why, usd });
/** Connection errors after which surely nothing had left. */
const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);

export async function askByKey({ address, fetch: send, lanes, wait }: KeyDeps, key: string, { content, effort, model, onPiece, system }: KeyQuestion, purse: WishPurse, signal: AbortSignal, timeoutMs: number): Promise<KeyAnswer> {
  if (!isKeyModel(model)) return none('failed');
  if (!isSendableKey(key)) return none('key-refused');
  const late = AbortSignal.timeout(timeoutMs), stop = AbortSignal.any([signal, late]), ended = (usd = 0): KeyAnswer => none(signal.aborted ? 'cancelled' : 'timeout', usd);
  const said = system + content.map((one) => (one.type === 'text' ? one.text : '')).join(''), images = content.flatMap((one) => (one.type === 'image' ? [one.source.data] : []));
  const words = purse.reckoned(said), pictures = mostTokensIn('', images.map((data) => tokensOf(data, PICTURE_TOKENS)));
  /** No token is smaller than a byte, so no question can have more. */
  const utmost = Buffer.byteLength(said) + AROUND_A_QUESTION + images.reduce((sum, data) => sum + tokensOf(data, MOST_A_PICTURE), 0);
  const sent = (written: number, out: number): KeyTokens => ({ fresh: 0, read: 0, written, out }), costs = (written: number, out: number): number => usdFor(model, sent(written, out));
  const room = (written: number): number => Math.min(MOST_OUT, Math.floor((purse.leftUsd - costs(written, 0)) * 1e6 / pricesFor(model, written).out));
  const headers = { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' };
  const question = { model, ...(system ? { system: [{ type: 'text', text: system, cache_control: { type: 'ephemeral' } }] } : {}), ...(effort ? { output_config: { effort } } : {}), messages: [{ role: 'user', content: keptPictures(content) }] };
  /** Claude's own count, which costs nothing. Undefined: not asked yet. Null: there is none. Where the key itself is refused, the question would be too: that is the answer then. A wish held to the byte never asks for it. */
  let counted: number | null | undefined = purse.isToTheByte ? null : undefined;
  const count = async (): Promise<number | null | KeyTrouble> => {
    try {
      const response = await send(`${address}/v1/messages/count_tokens`, { method: 'POST', redirect: 'error', credentials: 'omit', headers, body: JSON.stringify(question), signal: AbortSignal.any([stop, AbortSignal.timeout(COUNT_MS)]) });
      if ([401, 402, 403].includes(response.status)) return await whyNot(response);
      const { input_tokens: tokens } = (response.ok ? await response.json() : {}) as { readonly input_tokens?: unknown };
      return typeof tokens === 'number' && Number.isSafeInteger(tokens) && tokens > 0 ? tokens : null;
    } catch { return null; }
  };
  /**
   * So many tokens of the question and of its answer are set aside. Usual words decide whether it may go at all. Where the utmost fits too, that is held. Only where it does not is Claude asked for its count, so nothing is counted
   * that would not be sent; and without a count the utmost decides. A count below the usual reckoning is not believed. It is set aside in the same moment in which it fits: another question would take the same money a moment later.
   */
  const setAside = async (): Promise<{ readonly most: number; readonly out: number; readonly settle: (real: number) => void } | KeyTrouble> => {
    const held = (written: number, out: number) => { const most = costs(written, out); return { most, out, settle: purse.hold(most) }; };
    for (;;) {
      const usual = purse.most(words) + pictures, exact = counted === undefined ? null : counted === null ? (purse.isToTheByte ? Math.max(usual, utmost) : utmost) : Math.min(utmost, Math.max(usual, purse.mostOf(counted))), written = exact ?? usual, out = room(written);
      // What others have set aside mostly comes back: it is waited for before this one is cut short or refused.
      if (out < MOST_OUT && purse.isHeld) { await purse.changed(stop); continue; }
      if (out < LEAST_OUT) return 'limit';
      if (exact !== null) return held(written, out);
      if (costs(utmost, out) <= purse.leftUsd) return held(utmost, out);
      const heardOf = await count();
      stop.throwIfAborted();
      if (typeof heardOf === 'string') return heardOf;
      counted = heardOf;
    }
  };
  /** One question, once. With `waitMs` it was sent back for nothing, and may go again after that. */
  const once = async (tries: number): Promise<KeyAnswer & { readonly waitMs?: number }> => {
    let aside: Awaited<ReturnType<typeof setAside>>;
    try { aside = await setAside(); } catch { return ended(); }
    if (typeof aside === 'string') return none(aside);
    const { most, out, settle } = aside, sentAt = lanes.pace, waitMs = WAIT_MS * 2 ** (tries - 1);
    /** Until the other side has said what it counted, anything that left may have cost all of it. */
    let real = most;
    try {
      const body = JSON.stringify({ ...question, max_tokens: out, stream: true });
      let response: Response;
      try {
        response = await send(`${address}/v1/messages`, { method: 'POST', redirect: 'error', credentials: 'omit', headers, body, signal: stop });
      } catch (error) {
        if (stop.aborted) return ended(most);
        if (!NEVER_LEFT.has(codeOf(error))) return none('offline', most);
        real = 0;
        return { ...none('offline'), waitMs };
      }
      if (response.ok) {
        const heardOf = await heard(response, model, stop, key, onPiece);
        if (heardOf.usd !== null) real = heardOf.usd;
        if (heardOf.read !== null) { purse.heard(words, heardOf.read - pictures); if (counted) purse.billed(counted, heardOf.read); }
        if (heardOf.text === null) return stop.aborted ? ended(real) : none(heardOf.isCut ? (out < MOST_OUT ? 'limit' : 'too-long') : heardOf.isBusy ? 'busy' : 'failed', real);
        lanes.answered();
        return { is: 'answer', text: heardOf.text, usd: real, ...(heardOf.tokens ? { tokens: heardOf.tokens } : {}) };
      }
      const why = await whyNot(response), after = Number(response.headers.get('retry-after'));
      if (response.status === 429) lanes.slower(sentAt);
      real = 0;
      return why === 'busy' ? { ...none(why), waitMs: Math.min(MOST_WAIT_MS, after > 0 ? after * 1000 : waitMs) } : none(why);
    } finally { settle(real); }
  };
  for (let tries = 1; ; tries += 1) {
    try { await lanes.enter(stop, tries > 1); } catch { return ended(); }
    try {
      const { waitMs, ...answer } = await once(tries);
      if (waitMs === undefined || tries >= TRIES) return answer;
      // Its money is free again, its place is not: nobody else is sent into the same refusal.
      try { await wait(waitMs, stop); } catch { return ended(); }
    } finally { lanes.leave(); }
  }
}

/** What a picture counts at most, by the size in its head. `unknown`: one that cannot be read. */
function tokensOf(base64: string, unknown: number): number {
  const size = readGeminiJpegGeometry(Buffer.from(base64, 'base64'));
  return size ? pictureTokens(size) : unknown;
}
/** Pictures where the words name them, as the engine lays a question of the desk; without such a place they stand in front (askChain/inOrder.ts). */
export const inPlaces = (words: string, pictures: readonly KeyContent[]): readonly KeyContent[] => inOrder(words, pictures.length).map((one) => (typeof one === 'number' ? pictures[one]! : { type: 'text', text: one }));

/** The pictures of a wish go along with each of its questions: they are kept with the page. */
function keptPictures(content: readonly KeyContent[]): readonly object[] {
  const last = content.map(({ type }) => type).lastIndexOf('image');
  return content.map((one, at) => (at === last ? { ...one, cache_control: { type: 'ephemeral' } } : one));
}
const codeOf = (error: unknown): string => { const cause = (error as { cause?: { code?: unknown } } | null)?.cause; return typeof cause?.code === 'string' ? cause.code : ''; };

/** Read for its kind only. Its words go no further: they could hold what was sent. */
async function whyNot(response: Response): Promise<KeyTrouble> {
  const { status } = response, text = await response.text().then((all) => all.slice(0, 4000), () => '');
  if (status === 402 || /credit balance|billing|usage limits?\b/iu.test(text)) return 'no-credit';
  if (status === 401 || status === 403) return 'key-refused';
  return status === 429 || status >= 500 ? 'busy' : 'failed';
}

const inOf = ({ fresh, read, written }: KeyTokens): number => fresh + read + written;
interface Usage { readonly input_tokens?: unknown; readonly output_tokens?: unknown; readonly cache_read_input_tokens?: unknown; readonly cache_creation_input_tokens?: unknown }
async function heard(response: Response, model: KeyModel, signal: AbortSignal, key: string, onPiece?: (text: string) => void): Promise<{ readonly text: string | null; readonly usd: number | null; /** Tokens of the question. */ readonly read: number | null; readonly isCut: boolean; readonly isBusy: boolean; readonly tokens?: AnswerTokens }> {
  const count = (value: unknown, before: number): number => (typeof value === 'number' && value >= 0 ? value : before), decoder = new TextDecoder();
  let tokens: KeyTokens | null = null, text = '', rest = '', stopped: string | null = null, isWhole = false, isCounted = false, isBusy = false, told = 0;
  /** The other side has the key; should it write it back, no letter of it goes on. */
  const tell = (to: number): void => { if (to > told && !signal.aborted && !text.includes(key)) { onPiece?.(text.slice(told, to)); told = to; } };
  const take = (line: string): void => {
    if (!line.startsWith('data:')) return;
    let event: { type?: string; message?: { usage?: Usage }; usage?: Usage; delta?: { type?: string; text?: unknown; stop_reason?: unknown }; error?: { type?: unknown } };
    try { event = JSON.parse(line.slice(5)) as typeof event; } catch { return; }
    const usage = event.message?.usage ?? event.usage;
    if (usage) {
      isCounted ||= typeof usage.input_tokens === 'number';
      const was: KeyTokens = tokens ?? { fresh: 0, written: 0, read: 0, out: 0 };
      tokens = { fresh: count(usage.input_tokens, was.fresh), written: count(usage.cache_creation_input_tokens, was.written), read: count(usage.cache_read_input_tokens, was.read), out: count(usage.output_tokens, was.out) };
    }
    if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta' && typeof event.delta.text === 'string') { text += event.delta.text; tell(text.length - key.length + 1); }
    if (event.type === 'error') isBusy = event.error?.type === 'overloaded_error' || event.error?.type === 'rate_limit_error';
    if (event.type === 'message_delta' && typeof event.delta?.stop_reason === 'string') stopped = event.delta.stop_reason;
    if (event.type === 'message_stop') isWhole = true;
  };
  try {
    const reader = response.body?.getReader();
    for (;;) {
      const piece = await reader?.read();
      if (!piece || piece.done) break;
      const lines = (rest + decoder.decode(piece.value, { stream: true })).split(/\r?\n/u);
      rest = lines.pop()!;
      lines.forEach(take);
      if (text.length > MOST_LETTERS) { await reader!.cancel(); break; }
    }
  } catch { /* It broke off: what was counted so far is not all of it. */ }
  const isGood = isWhole && (stopped === 'end_turn' || stopped === 'stop_sequence') && text.trim() !== '' && !text.includes(key);
  if (isGood) tell(text.length);
  const finalTokens = tokens as KeyTokens | null;
  const countedTokens: AnswerTokens | undefined = isWhole && isCounted && finalTokens ? { in: inOf(finalTokens), out: finalTokens.out, ...(finalTokens.read > 0 ? { cached: finalTokens.read } : {}) } : undefined;
  return { text: isGood ? text : null, usd: isWhole && isCounted && finalTokens ? usdFor(model, finalTokens) : null, read: isCounted && finalTokens ? inOf(finalTokens) : null, isCut: stopped === 'max_tokens', isBusy, ...(countedTokens ? { tokens: countedTokens } : {}) };
}
