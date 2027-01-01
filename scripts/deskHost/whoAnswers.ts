/**
 * Who answers a question of the Python desk, and what the person reads where nobody does. The rules are the app's own, those of every other wish: the strongest
 * model only for what is hard, and only where the app knows that a Claude plan pays (askDesk/whoLeads.ts, program/writeProgram.ts); with a key only a model
 * that has a price (askWay/askWay.ts).
 */
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { isHardWish, openStrongest, strongestFirst, type Strongest } from '@/lib/automation/askDesk/whoLeads';
import { isKeyModel, KEY_TROUBLE_COPY, type KeyModel } from '@/lib/automation/askWay/askWay';
import { OTHER_SIGN_IN, OTHER_SIGN_IN_LATER, SIGN_IN_COPY, SIGN_IN_MAY_HAVE_COST, unlessPlan, type SignIn } from '@/lib/automation/askWay/signIn';
import { usedUpWords } from '@/lib/automation/askWay/usedUp';
import { nextOf, WriterError, type WriterTrouble } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import type { DeskWishJob, DesktopAccountCli, DesktopAskWayAnswer, DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';

import { QUESTIONS_A_WISH } from '../../desktop/scripts/pydesk/deskLimits';
import type { ModelAnswer } from './hostWire';
import { TOO_MANY_QUESTIONS } from './questionCount';

/** No answer, in words for the person. `usd`: what it may have cost all the same, where that is known. */
export class NoDeskAnswer extends Error { constructor(says: string, readonly usd = 0) { super(says); this.name = 'NoDeskAnswer'; } }

export interface AskedOf<Model extends string = string> { readonly model: Model; readonly effort: 'low' | 'medium' }
const EYE = { model: 'claude-haiku-5-5', effort: 'low' } as const satisfies AskedOf<KeyModel>, /** It writes whole programs. */ WRITER_EFFORT = 'medium';

const COPY = {
  none: 'The claude command is not on this Mac, so nothing was sent. Install Claude Code and sign in, or add an API key under Power in Preferences.',
  out: 'The claude command is not signed in, so nothing was sent. Run claude and sign in, or add an API key under Power in Preferences.',
  notHeld: (pays: string) => `${pays} So the amount that was agreed to could not be kept, and nothing was sent.`,
  upTo: (usd: number) => `It may still have cost up to ${moneyText(usd)} on your API key.`,
} as const;

/** What one wish knows from question to question. `sent`: how often something of it went to Claude, which is twice for a question that the strongest model left open. */
export interface WishSoFar { readonly strongest: Strongest; asked: number; sent: number }
export const openWish = (): WishSoFar => ({ strongest: openStrongest(() => undefined), asked: 0, sent: 0 });

type Account = Pick<DesktopAccountCli, 'installed' | 'paidBy' | 'signedIn'>;
export const isAsSaid = ({ pays }: Pick<DeskWishJob, 'pays'>, { paidBy }: Account): boolean => pays === (paidBy === 'plan' ? paidBy : unlessPlan(paidBy));
/** Throws where nothing may go over the signed-in command: what pays is not what the card named, or an amount could not be kept. */
export function checkSignIn(job: Pick<DeskWishJob, 'mostUsd' | 'pays'>, { sent }: Pick<WishSoFar, 'sent'>, account: Account): void {
  const { installed, paidBy, signedIn } = account;
  if (!installed) throw new NoDeskAnswer(COPY.none);
  if (signedIn === 'no') throw new NoDeskAnswer(COPY.out);
  if (!isAsSaid(job, account)) throw new NoDeskAnswer(`${sent > 0 ? OTHER_SIGN_IN_LATER : OTHER_SIGN_IN}.`);
  if (paidBy !== 'plan' && job.mostUsd > 0) throw new NoDeskAnswer(COPY.notHeld(SIGN_IN_COPY.pays[unlessPlan(paidBy)]));
}
/** Throws where Claude was asked too often. The host counts as well and says it sooner; here a host that counts wrong ends. */
export function countQuestion(so: WishSoFar): void {
  if (so.asked >= QUESTIONS_A_WISH.most) throw new NoDeskAnswer(`${TOO_MANY_QUESTIONS}.`);
  so.asked += 1;
}

/** `send` throws an error with a code of the bridge. */
export async function answerBySignIn({ paidBy, so, to, wish }: { readonly to: 'writer' | 'eye'; readonly wish: string; readonly paidBy: SignIn | undefined; readonly so: WishSoFar }, send: (asked: AskedOf, signal: AbortSignal) => Promise<string>, signal: AbortSignal): Promise<ModelAnswer> {
  const sent = (asked: AskedOf): Promise<string> => send(asked, signal).catch((error: unknown) => { throw error instanceof NoDeskAnswer ? error : asWriterError(error); });
  try {
    if (to === 'eye') return { text: await sent(EYE), usd: 0, by: 'small' };
    const usual = gearOf('claude').model!, strongest = nextOf({ id: 'claude', ...(paidBy ? { paidBy } : {}) })?.model;
    let by: ModelAnswer['by'] = 'large';
    const write: Parameters<typeof strongestFirst>[0] = async (_prompt, _pictures, who) => { const isLed = who === 'large' && strongest !== undefined, text = await sent({ model: isLed ? strongest : usual, effort: WRITER_EFFORT }); by = isLed ? 'lead' : 'large'; return text; };
    const text = await (strongest !== undefined && isHardWish(wish) ? strongestFirst(write, so.strongest)('', [], 'large', signal) : write('', [], 'small', signal));
    return { text, usd: 0, by };
  } catch (error) {
    signal.throwIfAborted();
    if (error instanceof NoDeskAnswer) throw error;
    throw new NoDeskAnswer(signInTrouble(error, paidBy));
  }
}
/** What the command's own section says, in the words in which the rule for the strongest model knows it. */
const CODES: { readonly [C in DesktopErrorCode]?: WriterTrouble } = { timeout: 'timeout', offline: 'offline', 'plan-used-up': 'plan-used-up', 'too-large': 'too-long' };
function asWriterError(error: unknown): WriterError { const { desktopCode, until } = error as { readonly desktopCode?: DesktopErrorCode; readonly until?: number }; return new WriterError((desktopCode && CODES[desktopCode]) ?? 'failed', undefined, until); }
function signInTrouble(error: unknown, paidBy: SignIn | undefined): string {
  const { code, until } = error instanceof WriterError ? error : new WriterError('failed'), mayHaveCost = SIGN_IN_MAY_HAVE_COST[paidBy === 'plan' ? paidBy : unlessPlan(paidBy)];
  return code === 'plan-used-up' ? usedUpWords(until) : code === 'offline' || code === 'too-long' ? `${KEY_TROUBLE_COPY[code]} ${mayHaveCost}` : mayHaveCost;
}

/** `ask` holds the wish to its amount (desktop/src/askWayByKey.ts). */
export async function answerByKey(to: 'writer' | 'eye', ask: (asked: AskedOf<KeyModel>) => Promise<DesktopAskWayAnswer>): Promise<ModelAnswer> {
  const { model } = gearOf('claude-key');
  if (!isKeyModel(model)) throw new NoDeskAnswer(KEY_TROUBLE_COPY.failed);
  const said = await ask(to === 'eye' ? EYE : { model, effort: WRITER_EFFORT });
  if ('text' in said) return { text: said.text, usd: said.usd, by: to === 'eye' ? 'small' : 'large' };
  throw new NoDeskAnswer([KEY_TROUBLE_COPY[said.why], ...(said.usd > 0 ? [COPY.upTo(said.usd)] : [])].join(' '), said.usd);
}

export { OTHER_SIGN_IN, OTHER_SIGN_IN_LATER };
