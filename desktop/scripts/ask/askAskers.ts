/** Who answers the questions of one run: the person's Claude plan or their API key. Neither ever takes the place of the other. */
import { readFileSync, rmSync } from 'node:fs';
import { totalmem } from 'node:os';
import { join } from 'node:path';

import { NoAnswer, NotSent, type ChainPorts, type ModelAsk, type Pixels } from '@/lib/automation/askChain/types';
import { asksAtOnce } from '@/lib/automation/askSet/sideBySide';
import { KEY_ASKS } from '@/lib/automation/askWay/askByKey';
import { ASK_WAY_COPY, KEY_TROUBLE_COPY, type KeyModel, type wishPrice } from '@/lib/automation/askWay/askWay';
import { SIGN_IN_COST, SIGN_IN_MAY_HAVE_COST, unlessPlan, type SignIn } from '@/lib/automation/askWay/signIn';
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { GEMINI_HELIUM_MODEL } from '@/lib/automation/provider/providerDefaults';

import { askByKey, inPlaces, WishPurse, type KeyContent, type KeyDeps } from '../../../scripts/claudeKey/claudeByKey';
import { AGY_HELIUM_MODEL, askHeliumByAgy, type AgyHeliumOptions, type AgyHeliumTrouble } from '../../../scripts/claudeKey/geminiByAgy';
import { askGoogleByKey, type GoogleTrouble } from '../../../scripts/claudeKey/geminiByKey';
import { diagnoseClaudeFailureStream } from '../../../scripts/generalImageWorker/claudeCliProtocol';
import { saveHandImage } from '../../../scripts/hand/io';
import { askClaude } from '../askHarness/chainPorts';
import { Purse } from '../askHarness/purse';
import { GOOGLE_KEY_PLACES, KEY_PLACE } from './askKey';

export type Trouble = GoogleTrouble | AgyHeliumTrouble | 'plan-used-up' | 'not-signed-in' | 'no-command' | 'plan-failed';
export interface Asker {
  readonly ask: ChainPorts['ask'];
  /** Questions at once. */
  readonly asks: number;
  /** Why a question had no answer, unless a later one had. */
  readonly trouble: () => Trouble | null;
  /** What the run has cost so far, in a sentence. */
  readonly cost: () => string;
  /** The same in dollars: at most that much. */
  readonly usd: () => number;
  /** Of a plan: what its answers would have cost by key, as the command counts it. */
  readonly planUsd?: () => number;
}

const ASK_MS = 240_000, MODELS = { small: 'claude-haiku-5-5', large: 'claude-sonnet-5-6' } as const satisfies Record<string, KeyModel>, STRONGEST = 'claude-opus-5-6';
/** With a key only models with a price are asked. */
const modelOf = (model: ModelAsk['model']): KeyModel => { if (model === 'lead') throw new NoAnswer('This model is only asked on a Claude plan.'); return MODELS[model]; };
/** After these nothing more is sent: every other question would end the same way. */
const LASTING: ReadonlySet<Trouble> = new Set<Trouble>(['plan-used-up', 'not-signed-in', 'no-command', 'no-sandbox', 'no-key', 'key-refused', 'no-credit', 'safety', 'tool-attempted', 'wrong-model', 'no-model']);

function kept(send: ChainPorts['ask']): { readonly ask: ChainPorts['ask']; readonly trouble: () => Trouble | null; readonly fail: (why: Trouble) => void } {
  let trouble: Trouble | null = null;
  return {
    trouble: () => trouble, fail: (why) => { if (trouble === null || !LASTING.has(trouble)) trouble = why; },
    ask: async (one, signal) => {
      signal.throwIfAborted();
      if (trouble && LASTING.has(trouble)) throw new NoAnswer('Nobody can be asked any more.');
      const got = await send(one, signal);
      // What the limit kept back stays untold otherwise.
      if (trouble && trouble !== 'limit' && !LASTING.has(trouble)) trouble = null;
      return got;
    },
  };
}

/** How much the large model thinks before it answers. `medium` is for one that writes whole programs. */
export type WriterEffort = 'low' | 'medium';

/** After these Claude has worked on nothing: the command did not start, or the question was refused. */
const COST_NOTHING: ReadonlySet<Trouble> = new Set<Trouble>(['no-command', 'not-signed-in', 'plan-used-up']);
export const NO_MONEY = 'It cost no money.';
/** What several askers over one sign-in cost: an answer to one of them says more than a question without one. */
export const costTogether = (askers: readonly Pick<Asker, 'cost'>[]): string => { const said = askers.map(({ cost }) => cost()); return Object.values<string>(SIGN_IN_COST).find((one) => said.includes(one)) ?? said.find((one) => one !== NO_MONEY) ?? NO_MONEY; };
/** The signed-in `claude` command. `desk`: a folder of this run alone. */
export function planAsker(desk: string, paidBy: SignIn | null = null, effort: WriterEffort = 'low'): Asker {
  const by = (how: WriterEffort): ChainPorts['ask'] => askClaude({ asker: null, env: {}, desk: join(desk, how), effort: how, purse: new Purse(join(desk, 'none.jsonl'), { claude: 0, pictures: 0 }) }), sends = { small: by('low'), large: by(effort), lead: by(effort) };
  const who = paidBy === 'plan' ? paidBy : unlessPlan(paidBy);
  let hasAnswered = false, mayHaveCost = false, planUsd = 0;
  const { ask, fail, trouble } = kept(async (one, signal) => {
    const late = AbortSignal.timeout(ASK_MS), model = one.model === 'lead' && paidBy === 'plan' ? STRONGEST : modelOf(one.model);
    try { const { ms, text, usd } = await sends[one.model](one, AbortSignal.any([signal, late])); hasAnswered = true; planUsd += usd; return { text, ms, usd: 0, by: one.model, model }; } catch (error) {
      const why = late.aborted ? 'timeout' : planTrouble(error, model);
      if (!COST_NOTHING.has(why)) mayHaveCost = true;
      if (signal.aborted) throw error;
      // A plan may have none of the strongest model left and enough of the others: whoever asked for it goes on with those, and only their trouble ends the run.
      if (one.model !== 'lead') fail(why);
      throw Object.assign(error instanceof NoAnswer ? error : new NoAnswer('The claude command gave no answer.'), { why });
    }
  });
  return { ask, trouble, asks: asksAtOnce(totalmem()), cost: () => (hasAnswered ? SIGN_IN_COST[who] : mayHaveCost ? SIGN_IN_MAY_HAVE_COST[who] : NO_MONEY), usd: () => 0, planUsd: () => planUsd };
}
function planTrouble(error: unknown, model: string): Trouble {
  const { code, heard } = error as { readonly code?: unknown; readonly heard?: unknown };
  if (code === 'ENOENT' || code === 'EACCES') return 'no-command';
  const why = typeof heard === 'string' ? diagnoseClaudeFailureStream(new TextEncoder().encode(heard), model) : null;
  return why?.usageLimit ? 'plan-used-up' : why?.cliCause === 'not-signed-in' ? 'not-signed-in' : 'plan-failed';
}

/** The key, with one purse for the writer and for all who look. */
export function keyAsker(key: string, mostUsd: number, deps: KeyDeps, desk: string, effort: WriterEffort = 'low', purse = new WishPurse(mostUsd)): Asker {
  let count = 0, isGuess = false, ownUsd = 0;
  const jpeg = async ({ data, height, width }: Pixels): Promise<KeyContent> => {
    const path = join(desk, `k-${(count += 1).toString()}.jpg`);
    await saveHandImage(path, width, height, data, { quality: 90 });
    const bytes = readFileSync(path);
    rmSync(path);
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: bytes.toString('base64') } };
  };
  const { ask, fail, trouble } = kept(async ({ model, page, pictures, words }, signal) => {
    const from = Date.now(), content = inPlaces(words, await Promise.all(pictures.map(jpeg)));
    const got = await askByKey(deps, key, { model: modelOf(model), effort: model === 'large' ? effort : 'low', system: page, content }, purse, signal, ASK_MS);
    ownUsd += got.usd;
    if (got.is === 'answer') return { text: got.text, usd: got.usd, ms: Date.now() - from, by: model, model: modelOf(model), ...(got.tokens ? { tokens: got.tokens } : {}) };
    if (got.usd > 0) isGuess = true;
    // Broken off on the way, it may have been paid all the same: whoever keeps the record hears how much.
    if (signal.aborted) throw Object.assign(new DOMException('The question was broken off.', 'AbortError'), { usd: got.usd });
    fail(got.why);
    throw Object.assign(got.why === 'busy' ? new NotSent(KEY_TROUBLE_COPY.busy) : new NoAnswer(KEY_TROUBLE_COPY[got.why]), { usd: got.usd, ...(got.why === 'too-long' ? { isCut: true } : ['failed', 'timeout'].includes(got.why) ? { isPassing: true } : {}) });
  });
  return { ask, trouble, asks: KEY_ASKS, cost: () => `It cost ${isGuess ? 'at most ' : ''}${moneyText(ownUsd)} on your API key.`, usd: () => ownUsd };
}

export const GOOGLE_TROUBLE_COPY: Readonly<Record<GoogleTrouble, string>> = {
  'no-key': `There is no Google API key. Put it into ${GOOGLE_KEY_PLACES}.`,
  'not-chosen': 'Google is not chosen for this run, so nothing was sent with your Google API key.',
  'key-refused': `Google did not accept the key in ${GOOGLE_KEY_PLACES}. Put another one there.`,
  'no-credit': `The key in ${GOOGLE_KEY_PLACES} has no credit left. Add credit in Google AI Studio.`,
  busy: 'Google is busy right now. Try again in a minute.',
  offline: 'Google cannot be reached. Look at your connection, then try again.',
  safety: 'Google stopped the answer for safety.',
  timeout: 'No answer came in time.',
  limit: 'This would have cost more than was said, so it was stopped.',
  'too-long': 'The answer was too long and was cut off.',
  cancelled: 'Stopped.',
  failed: 'Google gave no usable answer.',
};

/** Gemini Helium over Google's API, sharing the same WishPurse as Haiku on the ladder. */
export function googleKeyAsker(key: string, mostUsd: number, deps: KeyDeps, desk: string, purse = new WishPurse(mostUsd)): Asker {
  let count = 0, isGuess = false, ownUsd = 0;
  const jpeg = async ({ data, height, width }: Pixels): Promise<KeyContent> => {
    const path = join(desk, `g-${(count += 1).toString()}.jpg`);
    await saveHandImage(path, width, height, data, { quality: 90 });
    const bytes = readFileSync(path);
    rmSync(path);
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: bytes.toString('base64') } };
  };
  const { ask, fail, trouble } = kept(async ({ model, page, pictures, words }, signal) => {
    const from = Date.now(), content = inPlaces(words, await Promise.all(pictures.map(jpeg)));
    const got = await askGoogleByKey(deps, key, { model: GEMINI_HELIUM_MODEL, system: page, content }, purse, signal, ASK_MS);
    ownUsd += got.usd;
    if (got.is === 'answer') {
      if (got.isGuess) isGuess = true;
      return { text: got.text, usd: got.usd, ms: Date.now() - from, by: model, model: GEMINI_HELIUM_MODEL, ...(got.tokens ? { tokens: got.tokens } : {}) };
    }
    if (got.usd > 0) isGuess = true;
    if (signal.aborted) throw Object.assign(new DOMException('The question was broken off.', 'AbortError'), { usd: got.usd });
    fail(got.why);
    throw Object.assign(
      got.why === 'busy' ? new NotSent(GOOGLE_TROUBLE_COPY.busy) : new NoAnswer(GOOGLE_TROUBLE_COPY[got.why]),
      { usd: got.usd, why: got.why, ...(got.why === 'too-long' ? { isCut: true } : ['failed', 'timeout'].includes(got.why) ? { isPassing: true } : {}) },
    );
  });
  return { ask, trouble, asks: KEY_ASKS, cost: () => `It cost ${isGuess ? 'at most ' : ''}${moneyText(ownUsd)} on your Google API key.`, usd: () => ownUsd };
}

export const AGY_TROUBLE_COPY: Readonly<Record<AgyHeliumTrouble, string>> = {
  'no-command': 'The agy command is not on this Mac. Install agy and sign in.',
  'no-sandbox': 'This Mac is missing sandbox-exec, so Helium cannot run through agy safely.',
  'not-signed-in': 'The agy command is not signed in. Run agy and sign in.',
  'plan-used-up': 'Your Gemini plan is used up for now.',
  'tool-attempted': 'Helium tried to use a tool, so it was stopped and its answer was thrown away; no other model takes its place.',
  'wrong-model': `The agy command did not answer with ${AGY_HELIUM_MODEL} (thinking low).`,
  'no-model': 'The agy command did not say which model answered.',
  timeout: 'No answer came from agy in time.',
  'too-long': 'The answer from agy was too large and was stopped.',
  cancelled: 'Stopped.',
  failed: 'The agy command gave no usable answer.',
};

const AGY_COST_NOTHING: ReadonlySet<AgyHeliumTrouble> = new Set<AgyHeliumTrouble>(['no-command', 'no-sandbox', 'not-signed-in', 'plan-used-up']);
const AGY_LASTING: ReadonlySet<AgyHeliumTrouble> = new Set<AgyHeliumTrouble>(['no-command', 'no-sandbox', 'not-signed-in', 'plan-used-up', 'tool-attempted', 'wrong-model', 'no-model', 'timeout', 'too-long', 'failed']);

/** Gemini Helium over the person's Gemini plan via `agy` (ACP over stdio), only when explicitly asked for (`--helium agy`). */
export function agyHeliumAsker(desk: string, options: AgyHeliumOptions = {}): Asker {
  let count = 0, hasAnswered = false, mayHaveUsedPlan = false, trouble: AgyHeliumTrouble | null = null, lastReportedModel: string | undefined;
  const taint = new AbortController();
  const jpeg = async ({ data, height, width }: Pixels): Promise<KeyContent> => {
    const path = join(desk, `a-${(count += 1).toString()}.jpg`);
    await saveHandImage(path, width, height, data, { quality: 90 });
    const bytes = readFileSync(path);
    rmSync(path);
    return { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: bytes.toString('base64') } };
  };
  const ask: ChainPorts['ask'] = async ({ model, page, pictures, words }, signal) => {
    signal.throwIfAborted();
    if (trouble && AGY_LASTING.has(trouble)) {
      throw Object.assign(new NoAnswer(AGY_TROUBLE_COPY[trouble]), { usd: 0, why: trouble, ...(lastReportedModel ? { reportedModel: lastReportedModel } : {}) });
    }
    const from = Date.now(), content = inPlaces(words, await Promise.all(pictures.map(jpeg)));
    const got = await askHeliumByAgy({ system: page, content }, AbortSignal.any([signal, taint.signal]), options);
    if (got.is === 'answer') {
      if (taint.signal.aborted) {
        throw Object.assign(new NoAnswer(AGY_TROUBLE_COPY['tool-attempted']), { usd: 0, why: 'tool-attempted' as const });
      }
      hasAnswered = true;
      return { text: got.text, usd: 0, ms: Date.now() - from, by: model, ...(got.tokens ? { tokens: got.tokens } : {}) };
    }
    if (!AGY_COST_NOTHING.has(got.why)) mayHaveUsedPlan = true;
    if (got.why === 'tool-attempted') {
      trouble = 'tool-attempted';
      if (!taint.signal.aborted) taint.abort(new Error(AGY_TROUBLE_COPY['tool-attempted']));
    } else if (signal.aborted) {
      throw Object.assign(new DOMException('The question was broken off.', 'AbortError'), { usd: 0 });
    } else if (trouble === null || !AGY_LASTING.has(trouble)) {
      trouble = got.why;
      if (got.reportedModel) lastReportedModel = got.reportedModel;
    }
    const effective = trouble ?? got.why;
    const reported = got.reportedModel ?? lastReportedModel;
    const message = effective === 'wrong-model' && reported
      ? `The agy command answered with ${reported} instead of ${AGY_HELIUM_MODEL} (thinking low).`
      : AGY_TROUBLE_COPY[effective];
    throw Object.assign(new NoAnswer(message), { usd: 0, why: effective, ...(reported ? { reportedModel: reported } : {}) });
  };
  return {
    ask,
    trouble: () => trouble,
    asks: KEY_ASKS,
    cost: () => (hasAnswered ? 'Helium used your Gemini plan through the agy command.' : mayHaveUsedPlan ? 'Helium may still have used your Gemini plan through the agy command.' : NO_MONEY),
    usd: () => 0,
  };
}

export const TO_THE_PLAN = 'Or use your Claude plan: add --with plan.';
/** For the person at the command line, with the one step that helps. */
export function troubleText(trouble: Trouble, price: ReturnType<typeof wishPrice>): string {
  const toTheKey = `add --with key. ${ASK_WAY_COPY.usesKey(price)}`;
  switch (trouble) {
    case 'plan-used-up': return `Your Claude plan is used up for now. Wait until it starts again, or run this with your API key: ${toTheKey}`;
    case 'not-signed-in': return `The claude command is not signed in. Run claude and sign in, or run this with your API key: ${toTheKey}`;
    case 'no-command': return `The claude command is not on this Mac. Install Claude Code and sign in, or run this with your API key: ${toTheKey}`;
    case 'no-key': return `Put your API key into ${KEY_PLACE}: the one in the Mac app never leaves the app. ${TO_THE_PLAN}`;
    case 'key-refused': return `Claude did not accept the key in ${KEY_PLACE}. Put another one there. ${TO_THE_PLAN}`;
    case 'no-credit': return `The key in ${KEY_PLACE} has no credit left. Add credit in the Claude Console. ${TO_THE_PLAN}`;
    case 'safety': return GOOGLE_TROUBLE_COPY.safety;
    case 'tool-attempted': return AGY_TROUBLE_COPY['tool-attempted'];
    case 'no-sandbox': return AGY_TROUBLE_COPY['no-sandbox'];
    case 'wrong-model': return AGY_TROUBLE_COPY['wrong-model'];
    case 'no-model': return AGY_TROUBLE_COPY['no-model'];
    case 'limit': return `${KEY_TROUBLE_COPY.limit} Ask for less at once, then run it again.`;
    case 'plan-failed': case 'failed': case 'timeout': case 'too-long': return `${KEY_TROUBLE_COPY[trouble === 'plan-failed' ? 'failed' : trouble]} Run it again.`;
    default: return KEY_TROUBLE_COPY[trouble];
  }
}
