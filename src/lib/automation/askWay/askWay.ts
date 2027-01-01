/**
 * How Ask reaches Claude: by the person's own Claude plan (their signed-in `claude` command) or by their own API key, which is
 * paid for each request. One choice for the app and the command line. Nothing goes from the plan to the key by itself: a way
 * that is missing or used up says so.
 */
import { moneyText } from '@/lib/automation/askFace/moneyText';
import type { Pays } from '@/lib/automation/askWay/signIn';

export const ASK_WAYS = ['plan', 'key'] as const;
export type AskWay = (typeof ASK_WAYS)[number];
export const isAskWay = (value: unknown): value is AskWay => value === 'plan' || value === 'key';

/** Nobody has chosen: the plan. A key is only ever used once somebody chose it, or saved one where there was no plan. */
export const wayOf = (chosen: AskWay | null): AskWay => chosen ?? 'plan';

/** Dollars for a million tokens: new ones, those kept for the next question (for five minutes), kept ones read again, and those of the answer. */
interface Prices { readonly in: number; readonly keep: number; readonly read: number; readonly out: number }
/**
 * The only table of what Claude costs, for the app, the key and the test runner; read off Anthropic's own page on 30 December 2026. `long`: a question
 * of more tokens than `past`, the kept ones too, costs this for all of it. A model that is not here is never asked with a key: nobody could say what it costs.
 */
export const KEY_PRICES = {
  'claude-haiku-5-5': { in: 0.1, keep: 0.125, read: 0.01, out: 0.5, long: { past: 100_000, in: 0.5, keep: 0.625, read: 0.05, out: 2.5 } },
  'claude-sonnet-5-6': { in: 2, keep: 2.5, read: 0.1, out: 10 },
} as const satisfies Readonly<Record<string, Prices & { readonly long?: Prices & { readonly past: number } }>>;
export type KeyModel = keyof typeof KEY_PRICES;
export const isKeyModel = (value: unknown): value is KeyModel => typeof value === 'string' && Object.hasOwn(KEY_PRICES, value);
/** What a question of so many tokens costs, whichever of them are kept. */
export const pricesFor = (model: KeyModel, tokens: number): Prices => { const all: Prices & { readonly long?: Prices & { readonly past: number } } = KEY_PRICES[model]; return all.long && tokens > all.long.past ? all.long : all; };

export interface KeyTokens { readonly fresh: number; readonly written: number; readonly read: number; readonly out: number }
export const usdFor = (model: KeyModel, { fresh, out, read, written }: KeyTokens): number => { const price = pricesFor(model, fresh + read + written); return (fresh * price.in + written * price.keep + read * price.read + out * price.out) / 1e6; };

export const PICTURE_TOKENS = 3000;
export const pictureTokens = ({ height, width }: { readonly width: number; readonly height: number }): number => Math.ceil(((width + 28) * (height + 28)) / 700);
/** Plain letters for each token. Of 991 recorded questions Claude counted up to 1.27 times as many tokens as three letters for each give; two give 1.5 times. */
const LETTERS = 2;
/**
 * Rather too many than too few, for money is set aside by it. Words have a token for two letters; each digit and each sign of code has its own; and a letter of another script has as many as it
 * has bytes, for no token is smaller than one; those of China, Japan and Korea, which Claude knows well, two and not three. `pictures` are the tokens of each.
 */
export function mostTokensIn(text: string, pictures: readonly number[]): number {
  let plain = 0, dense = 0;
  for (let at = 0; at < text.length; at += 1) {
    const code = text.charCodeAt(at);
    // Above those of East Asia come the halves of what takes four bytes.
    if (code > 126) dense += code < 0x800 || code >= 0x3000 ? 2 : 3;
    else if (code <= 32 || (code >= 65 && code <= 90) || (code >= 97 && code <= 122)) plain += 1;
    else dense += 1;
  }
  return Math.ceil(plain / LETTERS) + dense + pictures.reduce((sum, tokens) => sum + tokens, 0);
}

/** Measured in the Mac app: simple work 1 to 4 cents, hard work 7 to 44; since the large model looks over the whole picture, a look costs 2 cents and not 1. */
const ABOUT_A_PROGRAM = 0.03, ABOUT_THE_LOOKS = 0.02, MOST_A_PROGRAM = 0.08, MOST_THE_LOOKS = 0.05;
/** `programs`: answers the card allows. */
export const wishPrice = (programs: number, hasEyes: boolean): { readonly aboutUsd: number; readonly mostUsd: number } => ({
  aboutUsd: ABOUT_A_PROGRAM + (hasEyes ? ABOUT_THE_LOOKS : 0), mostUsd: programs * MOST_A_PROGRAM + (hasEyes ? MOST_THE_LOOKS : 0),
});

/**
 * Of a wish at the Python desk, where Sonnet writes and looks. From 32 runs on 31 December 2026, by what the command counted for them: 15 to 64 cents, 25 in the middle; an answer with a program
 * is about 6 cents and a look 2.4. With a key no larger model goes on, so Sonnet mends its own work twice at most, which is some 25 cents more; and no question leaves for which its most is not there any more.
 */
export const DESK_PRICE = { aboutUsd: 0.3, mostUsd: 1 };

export const ASK_WAY_COPY = {
  /** First on the card before Send: the way and its price, nothing else. */
  planFirst: 'Claude plan',
  keyFirst: ({ aboutUsd, mostUsd }: { readonly aboutUsd: number; readonly mostUsd: number }) => `API key · about ${moneyText(aboutUsd)}, up to ${moneyText(mostUsd)} for hard work`,
  /** The most it can cost, as a sentence, by what pays. No amount where nobody can hold it to one. */
  most: {
    key: `About ${moneyText(DESK_PRICE.aboutUsd)}, up to ${moneyText(DESK_PRICE.mostUsd)}, on your API key.`, plan: 'Uses your Claude plan; past its limit it may cost money.',
    billed: 'Costs money on your Claude account, and this app cannot hold it to an amount.', unknown: 'May cost money on your Claude sign-in, and this app cannot hold it to an amount.',
  } satisfies Readonly<Record<Pays, string>>,
  /** For what is said after the first press: it draws on the same sum. Rounded down, so that all of it never comes to more than was said first. */
  keyLeft: (leftUsd: number) => `API key · up to ${moneyText(Math.floor(leftUsd * 100 + 1e-6) / 100)} more for this wish`,
  keyAsks: 'API key · you see a new price before anything is sent',
  usesPlan: 'Uses your Claude plan.',
  usesKey: ({ aboutUsd, mostUsd }: { readonly aboutUsd: number; readonly mostUsd: number }) => `About ${moneyText(aboutUsd)} on your API key. Hard work, such as a new color or taking something away, takes more. It is held to ${moneyText(mostUsd)}.`,
} as const;

/** Why a question by key has no answer. */
export const KEY_TROUBLES = ['no-key', 'not-chosen', 'key-refused', 'no-credit', 'busy', 'offline', 'timeout', 'limit', 'too-long', 'cancelled', 'failed'] as const;
export type KeyTrouble = (typeof KEY_TROUBLES)[number];
export const KEY_TROUBLE_COPY: Readonly<Record<KeyTrouble, string>> = {
  'no-key': 'There is no API key. Add one under Power in Preferences, or choose your Claude plan there.',
  'not-chosen': 'Ask is set to your Claude plan now, so nothing was sent with your API key. Ask again.',
  'key-refused': 'Claude did not accept your API key. Add another one under Power in Preferences.',
  'no-credit': 'Your API key has no credit left. Add credit in the Claude Console, or choose your Claude plan under Power in Preferences.',
  busy: 'Claude is busy right now. Try again in a minute.',
  offline: 'Claude cannot be reached. Look at your connection, then try again.',
  timeout: 'No answer came in time.',
  limit: 'This would have cost more than was said, so it was stopped.',
  'too-long': 'The answer was too long and was cut off.',
  cancelled: 'Stopped.',
  failed: 'Claude gave no usable answer.',
};
