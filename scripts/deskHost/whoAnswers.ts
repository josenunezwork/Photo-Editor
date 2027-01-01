/**
 * Who answers a question of the Python desk, and what the person reads where nobody does. The order is the one of the ladder (desktop/scripts/pydesk/ladder.ts) as it
 * goes with `--start sonnet --looker sonnet`: Sonnet writes and looks, and Opus answers only a question that the step of Opus asks, and only where the app knows
 * that a Claude plan pays. None takes the place of another. With a key Sonnet writes and looks as well, so that nobody gets less for how they pay, and
 * Opus stays out: it has no price (askWay/askWay.ts).
 */
import { moneyText } from '@/lib/automation/askFace/moneyText';
import { DESK_PRICE, isKeyModel, KEY_TROUBLE_COPY, type KeyModel } from '@/lib/automation/askWay/askWay';
import { OTHER_SIGN_IN, OTHER_SIGN_IN_LATER, SIGN_IN_COPY, SIGN_IN_MAY_HAVE_COST, unlessPlan, type SignIn } from '@/lib/automation/askWay/signIn';
import { usedUpWords } from '@/lib/automation/askWay/usedUp';
import { nextOf, WriterError, type WriterTrouble } from '@/lib/automation/program/writeProgram';
import { gearOf } from '@/lib/automation/program/writerGears';
import type { DeskJob, DeskWishJob, DesktopAccountCli, DesktopAskWayAnswer, DesktopErrorCode } from '@/lib/platform/host/desktopBridgeContract';

import { QUESTIONS_A_WISH } from '../../desktop/scripts/pydesk/deskLimits';
import type { ModelAnswer, SentQuestion } from './hostWire';
import { TOO_MANY_QUESTIONS } from './questionCount';

/** No answer, in words for the person. `usd`: what it may have cost all the same, where that is known. `isAtCap`: it did not go, for with it the wish could have cost more than its most. */
export class NoDeskAnswer extends Error { constructor(says: string, readonly usd = 0, readonly isAtCap = false) { super(says); this.name = 'NoDeskAnswer'; } }

export interface AskedOf<Model extends string = string> { readonly model: Model; readonly effort: 'low' | 'medium' }
const LOOK_EFFORT = 'low', /** It writes whole programs. */ WRITER_EFFORT = 'medium';

const COPY = {
  none: (nothing: string) => `The claude command is not on this Mac, so ${nothing} was sent. Install Claude Code and sign in, or add an API key under Power in Preferences.`,
  out: (nothing: string) => `The claude command is not signed in, so ${nothing} was sent. Run claude and sign in, or add an API key under Power in Preferences.`,
  notHeld: (pays: string, nothing: string) => `${pays} So the amount that was agreed to could not be kept, and ${nothing} was sent.`,
  topOnPlan: 'Claude Opus is asked only where a Claude plan pays, so this question was not sent.',
  upTo: (usd: number) => `It may still have cost up to ${moneyText(usd)} on your API key.`,
} as const;

/** What one wish knows from question to question. `sent`: how many of its questions went to Claude. */
export interface WishSoFar { asked: number; sent: number }
export const openWish = (): WishSoFar => ({ asked: 0, sent: 0 });

type Account = Pick<DesktopAccountCli, 'installed' | 'paidBy' | 'signedIn'>;
export const isAsSaid = ({ pays }: Pick<DeskWishJob, 'pays'>, { paidBy }: Account): boolean => pays === (paidBy === 'plan' ? paidBy : unlessPlan(paidBy));
/** Throws where nothing may go over the signed-in command: what pays is not what the card named, or an amount could not be kept. */
export function checkSignIn(job: Pick<DeskWishJob, 'mostUsd' | 'pays'>, { sent }: Pick<WishSoFar, 'sent'>, account: Account): void {
  const { installed, paidBy, signedIn } = account, nothing = sent > 0 ? 'nothing more' : 'nothing';
  if (!installed) throw new NoDeskAnswer(COPY.none(nothing));
  if (signedIn === 'no') throw new NoDeskAnswer(COPY.out(nothing));
  if (!isAsSaid(job, account)) throw new NoDeskAnswer(`${sent > 0 ? OTHER_SIGN_IN_LATER : OTHER_SIGN_IN}.`);
  if (paidBy !== 'plan' && job.mostUsd > 0) throw new NoDeskAnswer(COPY.notHeld(SIGN_IN_COPY.pays[unlessPlan(paidBy)], nothing));
}
/** Throws where Claude was asked too often. The host counts as well and says it sooner; here a host that counts wrong ends. */
export function countQuestion(so: WishSoFar): void {
  if (so.asked >= QUESTIONS_A_WISH.most) throw new NoDeskAnswer(`${TOO_MANY_QUESTIONS}.`);
  so.asked += 1;
}

/** Who writes on that step, as a result names it. */
export const modelOf = ({ step, way }: { readonly step: NonNullable<SentQuestion['step']>; readonly way: DeskWishJob['way'] }): string | null => (step === 'opus' ? nextOf({ id: 'claude', paidBy: 'plan' }) : gearOf(way === 'key' ? 'claude-key' : 'claude'))?.model ?? null;

const effortFor = (to: SentQuestion['to']): AskedOf['effort'] => (to === 'eye' ? LOOK_EFFORT : WRITER_EFFORT);
/** `send` throws an error with a code of the bridge. */
export async function answerBySignIn({ paidBy, step = 'sonnet', to }: Pick<SentQuestion, 'step' | 'to'> & { readonly paidBy: SignIn | undefined }, send: (asked: AskedOf, signal: AbortSignal) => Promise<string>, signal: AbortSignal): Promise<ModelAnswer> {
  const isTop = step === 'opus', model = isTop ? nextOf({ id: 'claude', ...(paidBy ? { paidBy } : {}) })?.model : gearOf('claude').model;
  if (!model) throw new NoDeskAnswer(COPY.topOnPlan);
  try {
    return { text: await send({ model, effort: effortFor(to) }, signal), usd: 0, by: isTop ? 'lead' : 'large' };
  } catch (error) {
    signal.throwIfAborted();
    throw error instanceof NoDeskAnswer ? error : new NoDeskAnswer(signInTrouble(asWriterError(error), paidBy));
  }
}
/** What the command's own section says, as the words for the person know it. */
const CODES: { readonly [C in DesktopErrorCode]?: WriterTrouble } = { timeout: 'timeout', offline: 'offline', 'plan-used-up': 'plan-used-up', 'too-large': 'too-long' };
function asWriterError(error: unknown): WriterError { const { desktopCode, until } = error as { readonly desktopCode?: DesktopErrorCode; readonly until?: number }; return new WriterError((desktopCode && CODES[desktopCode]) ?? 'failed', undefined, until); }
function signInTrouble(error: unknown, paidBy: SignIn | undefined): string {
  const { code, until } = error instanceof WriterError ? error : new WriterError('failed'), mayHaveCost = SIGN_IN_MAY_HAVE_COST[paidBy === 'plan' ? paidBy : unlessPlan(paidBy)];
  return code === 'plan-used-up' ? usedUpWords(until) : code === 'offline' || code === 'too-long' ? `${KEY_TROUBLE_COPY[code]} ${mayHaveCost}` : mayHaveCost;
}

/** Whatever amount a window asks for, a wish by key has no more than the card names. */
export const heldToMost = (job: DeskJob): DeskJob => (job.is === 'wish' && job.way === 'key' ? { ...job, mostUsd: Math.min(job.mostUsd, DESK_PRICE.mostUsd) } : job);

/**
 * So much of its amount a wish by key may set aside. What a question costs is known only when it is answered, and what a program prints can be denser than
 * reckoned: the densest that may go costs up to six cents more, and the sum still is no more than the card said.
 */
const HELD_OF_MOST = 0.94;
export const heldUsd = (mostUsd: number): number => mostUsd * HELD_OF_MOST;
/** `ask` holds the wish to its amount (desktop/src/askWayByKey.ts). */
export async function answerByKey({ step, to }: Pick<SentQuestion, 'step' | 'to'>, ask: (asked: AskedOf<KeyModel>) => Promise<DesktopAskWayAnswer>): Promise<ModelAnswer> {
  const { model } = gearOf('claude-key');
  if (step === 'opus') throw new NoDeskAnswer(COPY.topOnPlan);
  if (!isKeyModel(model)) throw new NoDeskAnswer(KEY_TROUBLE_COPY.failed);
  const said = await ask({ model, effort: effortFor(to) });
  if ('text' in said) return { text: said.text, usd: said.usd, by: 'large' };
  throw new NoDeskAnswer([KEY_TROUBLE_COPY[said.why], ...(said.usd > 0 ? [COPY.upTo(said.usd)] : [])].join(' '), said.usd, said.why === 'limit');
}

export { OTHER_SIGN_IN, OTHER_SIGN_IN_LATER };
