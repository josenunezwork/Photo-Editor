/**
 * A question to Gemini Helium with the person's own Google API key, over Google's Generative Language API (v1 generateContent),
 * with no tools of any kind and thinking low. Shares WishPurse with claudeByKey.ts so all keyed steps on the ladder stay inside one ceiling.
 * The key goes into one header (`x-goog-api-key`) and nowhere else: no error, answer, URL or log of this file holds it.
 */
import type { AnswerTokens } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';
import type { KeyTrouble } from '@/lib/automation/askWay/askWay';
import { GEMINI_HELIUM_MODEL } from '@/lib/automation/provider/providerDefaults';

import { isSendableKey, Lanes, type KeyContent, type KeyDeps, type WishPurse } from './claudeByKey';

export type GoogleTrouble = KeyTrouble | 'safety';
export type GoogleAnswer =
  | { readonly is: 'answer'; readonly text: string; readonly usd: number; readonly isGuess?: boolean; readonly tokens?: AnswerTokens }
  | { readonly is: 'none'; readonly why: GoogleTrouble; readonly usd: number };

export interface GoogleQuestion {
  readonly model: string;
  readonly system: string;
  readonly content: readonly KeyContent[];
}

export interface GooglePrices { readonly in: number; readonly read: number; readonly out: number }
/**
 * Standard paid-tier Developer API prices (USD per million tokens) from https://ai.google.dev/gemini-api/docs/pricing:
 * input $1.50, implicit cached input $0.075, output (including thinking tokens) $7.50.
 * A model not listed here is never asked: an unknown price is never taken as zero.
 */
export const GOOGLE_KEY_PRICES: Readonly<Record<string, GooglePrices>> = Object.freeze({
  [GEMINI_HELIUM_MODEL]: { in: 1.5, read: 0.075, out: 7.5 },
});
export type GoogleKeyModel = keyof typeof GOOGLE_KEY_PRICES;
export const isGoogleKeyModel = (value: unknown): value is GoogleKeyModel => typeof value === 'string' && Object.hasOwn(GOOGLE_KEY_PRICES, value);

export interface GoogleTokens { readonly prompt: number; readonly cached: number; readonly out: number; readonly thoughts: number }
export function googleUsdFor(model: string, { cached, out, prompt, thoughts }: GoogleTokens): number {
  const price = isGoogleKeyModel(model) ? GOOGLE_KEY_PRICES[model] : undefined;
  if (!price) throw new Error(`Unknown Google model price: ${model}`);
  if (![prompt, cached, out, thoughts].every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) || cached > prompt) throw new Error('Invalid Google token counts.');
  return ((prompt - cached) * price.in + cached * price.read + (out + thoughts) * price.out) / 1e6;
}

const API = 'https://generativelanguage.googleapis.com', MOST_OUT = 12_000, LEAST_OUT = 1000, TRIES = 4, WAIT_MS = 2000, MOST_WAIT_MS = 30_000, MOST_BYTES = 4 * 1024 * 1024;
/**
 * Highest input tokens one image can cost for the default (omitted) media resolution we send
 * (`MEDIA_RESOLUTION_UNSPECIFIED` -> high = 1,120 tokens per image on Gemini 3/4 / Helium, regardless of size;
 * `ULTRA_HIGH` at 2,240 applies only when set per part, which we do not send).
 * Source: https://ai.google.dev/gemini-api/docs/media-resolution
 */
const GOOGLE_PICTURE_TOKENS = 1120;
const AROUND_A_QUESTION = 500, COUNT_MS = 10_000;
const NEVER_LEFT = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH', 'EHOSTUNREACH', 'UND_ERR_CONNECT_TIMEOUT']);
const SAFETY_REASONS = new Set(['SAFETY', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'SPII', 'RECITATION', 'IMAGE_SAFETY', 'IMAGE_PROHIBITED_CONTENT', 'IMAGE_RECITATION', 'ESCALATION']);

/** Another address only for tests, and only on this computer: a key is sent to nobody else. */
export function googleApiAddress(env: Readonly<Record<string, string | undefined>>): string {
  const other = env.GIMPSHOP_GOOGLE_API;
  if (!other) return API;
  const url = new URL(other);
  if (url.protocol !== 'http:' || !['127.0.0.1', '[::1]'].includes(url.hostname) || url.username || url.password) throw new Error('GIMPSHOP_GOOGLE_API may only name this computer.');
  return url.origin;
}

const waited = (ms: number, signal: AbortSignal): Promise<void> => new Promise((done, fail) => {
  const stop = (): void => { clearTimeout(timer); fail(signal.reason as Error); }, timer = setTimeout(() => { signal.removeEventListener('abort', stop); done(); }, ms);
  if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true });
});
export const googleKeyDeps = (env: Readonly<Record<string, string | undefined>>): KeyDeps => ({ address: googleApiAddress(env), fetch: (...given) => fetch(...given), lanes: new Lanes(), wait: waited });

const none = (why: GoogleTrouble, usd = 0): GoogleAnswer => ({ is: 'none', why, usd });
const codeOf = (error: unknown): string => { const cause = (error as { cause?: { code?: unknown } } | null)?.cause; return typeof cause?.code === 'string' ? cause.code : ''; };

/** Read for its kind only. Its words go no further: they could hold what was sent or the key. */
async function whyNotGoogle(response: Response): Promise<GoogleTrouble> {
  const { status } = response, text = await response.text().then((all) => all.slice(0, 4000), () => '');
  // A plain "slow down" (429) of Google names "plan and billing details", too: there only an allowance of zero or spent credit ends it.
  const isSpent = status === 429 ? /limit:\s*0\b|credits? (?:is|are|has been|have been) (?:depleted|used up|exhausted)/iu : /\b(?:billing|credit balance|insufficient credit|payment required|spending limit|budget exceeded)\b|limit:\s*0\b/iu;
  if (status === 402 || isSpent.test(text)) return 'no-credit';
  if (status === 401 || status === 403 || (status === 400 && /API_KEY_INVALID|API key not valid|API_KEY_EXPIRED|API_KEY_SERVICE_BLOCKED|API key expired/iu.test(text))) return 'key-refused';
  return status === 429 || status >= 500 ? 'busy' : 'failed';
}

async function readBoundedText(response: Response, signal: AbortSignal): Promise<string | null> {
  const reader = response.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      signal.throwIfAborted();
      const piece = await reader.read();
      if (piece.done) break;
      bytes += piece.value.byteLength;
      if (bytes > MOST_BYTES) { await reader.cancel().catch(() => undefined); return null; }
      chunks.push(piece.value);
    }
  } catch { return null; } finally { reader.releaseLock(); }
  return Buffer.concat(chunks).toString('utf8');
}

function textPromptTokens(details: unknown, prompt: number): number | null {
  if (!Array.isArray(details) || details.length === 0) return null;
  let sum = 0, text = 0;
  for (const item of details) {
    if (!isRecord(item) || typeof item.modality !== 'string' || typeof item.tokenCount !== 'number' || !Number.isSafeInteger(item.tokenCount) || item.tokenCount < 0) return null;
    sum += item.tokenCount;
    if (item.modality === 'TEXT') text += item.tokenCount;
  }
  return sum === prompt ? text : null;
}

function parseUsage(value: unknown, model: GoogleKeyModel): { readonly usd: number; readonly prompt: number; readonly textPrompt: number | null; readonly tokens: AnswerTokens } | null {
  if (!isRecord(value)) return null;
  const prompt = value.promptTokenCount, cached = value.cachedContentTokenCount ?? 0, out = value.candidatesTokenCount ?? 0, thoughts = value.thoughtsTokenCount ?? 0, total = value.totalTokenCount;
  if (![prompt, cached, out, thoughts].every((n) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return null;
  if ((cached as number) > (prompt as number) || (prompt as number) + (out as number) + (thoughts as number) === 0) return null;
  if (total !== undefined && (typeof total !== 'number' || !Number.isSafeInteger(total) || total < (prompt as number) + (out as number) + (thoughts as number))) return null;
  const counts: GoogleTokens = { prompt: prompt as number, cached: cached as number, out: out as number, thoughts: thoughts as number };
  return {
    usd: googleUsdFor(model, counts),
    prompt: counts.prompt,
    textPrompt: textPromptTokens(value.promptTokensDetails, counts.prompt),
    tokens: { in: counts.prompt, out: counts.out + counts.thoughts, ...(counts.cached > 0 ? { cached: counts.cached } : {}), ...(counts.thoughts > 0 ? { thoughts: counts.thoughts } : {}) },
  };
}

interface ParsedReply {
  readonly text: string | null;
  readonly why: GoogleTrouble | null;
  readonly usd: number | null;
  readonly read: number | null;
  readonly textRead: number | null;
  readonly tokens?: AnswerTokens;
}

function parseReply(raw: string, model: GoogleKeyModel, key: string, outLimit: number): ParsedReply {
  let root: unknown;
  try { root = JSON.parse(raw) as unknown; } catch { return { text: null, why: 'failed', usd: null, read: null, textRead: null }; }
  if (!isRecord(root)) return { text: null, why: 'failed', usd: null, read: null, textRead: null };
  const usage = parseUsage(root.usageMetadata, model);
  const base = { usd: usage?.usd ?? null, read: usage?.prompt ?? null, textRead: usage?.textPrompt ?? null, ...(usage ? { tokens: usage.tokens } : {}) };
  if (isRecord(root.promptFeedback) && typeof root.promptFeedback.blockReason === 'string' && root.promptFeedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED') {
    return { ...base, text: null, why: 'safety' };
  }
  if (!Array.isArray(root.candidates) || root.candidates.length !== 1 || !isRecord(root.candidates[0])) {
    return { ...base, text: null, why: 'failed' };
  }
  const candidate = root.candidates[0];
  const reason = candidate.finishReason;
  if (reason === 'MAX_TOKENS' || reason === 'CONTINUATION' || candidate.continuationToken !== undefined || root.continuationToken !== undefined) {
    return { ...base, text: null, why: outLimit < MOST_OUT ? 'limit' : 'too-long' };
  }
  if ((typeof reason === 'string' && SAFETY_REASONS.has(reason)) || (Array.isArray(candidate.safetyRatings) && candidate.safetyRatings.some((rating) => isRecord(rating) && rating.blocked === true))) {
    return { ...base, text: null, why: 'safety' };
  }
  if (reason !== 'STOP') return { ...base, text: null, why: 'failed' };
  const content = isRecord(candidate.content) ? candidate.content : null;
  if (!content || !Array.isArray(content.parts) || content.parts.length === 0) return { ...base, text: null, why: 'failed' };
  const texts: string[] = [];
  for (const part of content.parts) {
    if (!isRecord(part) || 'functionCall' in part) return { ...base, text: null, why: 'failed' };
    if (typeof part.text === 'string' && part.thought !== true) texts.push(part.text);
  }
  const text = texts.join('');
  if (!text.trim() || text.includes(key)) return { ...base, text: null, why: 'failed' };
  return { ...base, text, why: null };
}

export async function askGoogleByKey({ address, fetch: send, lanes, wait }: KeyDeps, key: string, { content, model, system }: GoogleQuestion, purse: WishPurse, signal: AbortSignal, timeoutMs: number): Promise<GoogleAnswer> {
  if (!isGoogleKeyModel(model)) return none('failed');
  if (!isSendableKey(key)) return none('key-refused');
  const price = GOOGLE_KEY_PRICES[model]!;
  const late = AbortSignal.timeout(timeoutMs), stop = AbortSignal.any([signal, late]), ended = (usd = 0): GoogleAnswer => none(signal.aborted ? 'cancelled' : 'timeout', usd);
  const said = system + content.map((one) => (one.type === 'text' ? one.text : '')).join(''), images = content.flatMap((one) => (one.type === 'image' ? [one.source.data] : []));
  const words = purse.reckoned(said), pictures = images.length * GOOGLE_PICTURE_TOKENS;
  const utmost = Buffer.byteLength(said) + AROUND_A_QUESTION + pictures;
  const costs = (prompt: number, out: number): number => googleUsdFor(model, { prompt, cached: 0, out, thoughts: 0 });
  const room = (prompt: number): number => {
    let out = Math.min(MOST_OUT, Math.floor((purse.leftUsd - costs(prompt, 0)) * 1e6 / price.out));
    while (out > 0 && costs(prompt, out) > purse.leftUsd) out -= 1;
    return out;
  };
  const headers = { 'x-goog-api-key': key, 'content-type': 'application/json' };
  const parts = content.map((one) => (one.type === 'text' ? { text: one.text } : { inlineData: { mimeType: one.source.media_type, data: one.source.data } }));
  const baseBody = {
    contents: [{ role: 'user', parts }],
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
  };
  const encodedModel = encodeURIComponent(model);
  let counted: number | null | undefined = purse.isToTheByte ? null : undefined;
  const count = async (): Promise<number | null | GoogleTrouble> => {
    try {
      const response = await send(`${address}/v1/models/${encodedModel}:countTokens`, {
        method: 'POST', redirect: 'error', credentials: 'omit', headers,
        body: JSON.stringify({ generateContentRequest: { model: `models/${model}`, ...baseBody } }),
        signal: AbortSignal.any([stop, AbortSignal.timeout(COUNT_MS)]),
      });
      if ([400, 401, 402, 403].includes(response.status)) {
        const why = await whyNotGoogle(response);
        if (why === 'key-refused' || why === 'no-credit') return why;
        return null;
      }
      const parsed = (response.ok ? await response.json() : {}) as { readonly totalTokens?: unknown };
      return typeof parsed.totalTokens === 'number' && Number.isSafeInteger(parsed.totalTokens) && parsed.totalTokens > 0 ? parsed.totalTokens : null;
    } catch { return null; }
  };
  const setAside = async (): Promise<{ readonly most: number; readonly out: number; readonly settle: (real: number) => void } | GoogleTrouble> => {
    const held = (prompt: number, out: number) => { const most = costs(prompt, out); return { most, out, settle: purse.hold(most) }; };
    for (;;) {
      const usual = purse.most(words) + pictures, upper = Math.max(usual, utmost);
      // Google's own count goes before our guess and is never clamped down.
      const exact = counted === undefined ? null : counted === null ? upper : purse.mostOf(counted);
      const prompt = exact ?? usual, out = room(prompt);
      if (out < MOST_OUT && purse.isHeld) { await purse.changed(stop); continue; }
      if (exact !== null) return out < LEAST_OUT ? 'limit' : held(prompt, out);
      if (out >= LEAST_OUT && costs(upper, out) <= purse.leftUsd) return held(upper, out);
      if (room(0) < LEAST_OUT) return 'limit';
      const heardOf = await count();
      stop.throwIfAborted();
      if (typeof heardOf === 'string') return heardOf;
      counted = heardOf;
    }
  };
  const once = async (tries: number): Promise<GoogleAnswer & { readonly waitMs?: number }> => {
    let aside: Awaited<ReturnType<typeof setAside>>;
    try { aside = await setAside(); } catch { return ended(); }
    if (typeof aside === 'string') return none(aside);
    const { most, out, settle } = aside, sentAt = lanes.pace, waitMs = WAIT_MS * 2 ** (tries - 1);
    let real = most;
    try {
      const body = JSON.stringify({
        ...baseBody,
        generationConfig: { maxOutputTokens: out, thinkingConfig: { thinkingLevel: 'LOW', includeThoughts: false } },
        serviceTier: 'standard',
        store: false,
      });
      let response: Response;
      try {
        response = await send(`${address}/v1/models/${encodedModel}:generateContent`, { method: 'POST', redirect: 'error', credentials: 'omit', headers, body, signal: stop });
      } catch (error) {
        if (stop.aborted) return ended(most);
        if (!NEVER_LEFT.has(codeOf(error))) return none('offline', most);
        real = 0;
        return { ...none('offline'), waitMs };
      }
      if (response.ok) {
        const raw = await readBoundedText(response, stop);
        if (raw === null) return stop.aborted ? ended(real) : none('failed', real);
        const reply = parseReply(raw, model, key, out);
        if (reply.usd !== null) real = reply.usd;
        if (reply.read !== null) {
          const wordsRead = images.length === 0 ? reply.read : reply.textRead;
          if (wordsRead !== null) purse.heard(words, wordsRead);
          if (counted) purse.billed(counted, reply.read);
        }
        if (reply.text === null) return stop.aborted ? ended(real) : none(reply.why ?? 'failed', real);
        lanes.answered();
        return { is: 'answer', text: reply.text, usd: real, ...(reply.usd === null ? { isGuess: true } : {}), ...(reply.tokens ? { tokens: reply.tokens } : {}) };
      }
      const why = await whyNotGoogle(response), after = Number(response.headers.get('retry-after'));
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
      try { await wait(waitMs, stop); } catch { return ended(); }
    } finally { lanes.leave(); }
  }
}
