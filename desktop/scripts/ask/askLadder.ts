/**
 * Who is asked on the ladder of `npm run ask -- python --ladder`: Haiku with the person's Anthropic API key (or at a relay on this computer),
 * Helium over Google's API with their Google API key (thinking low, no tools), and Opus over their Claude plan. Without a Google key Helium is
 * left out and the ladder goes from Haiku to Opus. None takes the place of another. Haiku and Helium share one purse, with one ceiling for all steps.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { moneyText } from '@/lib/automation/askFace/moneyText';
import { NoAnswer, type ModelAsk } from '@/lib/automation/askChain/types';
import { hardOrEasy, hardOrEasyByWords } from '@/lib/automation/askDesk/hardOrEasy';
import { SIGN_IN_COPY, unlessPlan, type SignIn } from '@/lib/automation/askWay/signIn';

import { WishPurse } from '../../../scripts/claudeKey/claudeByKey';
import { AGY_HELIUM_MODEL } from '../../../scripts/claudeKey/geminiByAgy';
import { climbLadder, type LadderAsk, type LadderRan, type Looker, type Rung, type RungAsker } from '../pydesk/ladder';
import { hasMacSandbox } from '../pydesk/macSandbox';
import type { AskModel } from '../pydesk/resultEye';
import { AGY_TROUBLE_COPY, GOOGLE_TROUBLE_COPY, NO_MONEY, type Asker, type Trouble } from './askAskers';
import type { Hands } from './askHands';
import { GOOGLE_KEY_PLACES, KEY_PLACE } from './askKey';

/** Haiku writes a program for about a cent, and its two looks cost less than that. */
const ABOUT_USD = 0.02;
/** After these the way itself is gone. Any other failure is one of the answer, and a larger model may do better. */
const GONE: Partial<Record<Trouble, string>> = {
  'no-key': 'there is no API key', 'key-refused': 'the API key was not accepted', 'no-credit': 'the API key has no credit left', limit: 'it would have cost more than was said', busy: 'Claude is busy', offline: 'Claude cannot be reached',
  'plan-used-up': 'the Claude plan is used up for now', 'not-signed-in': 'the claude command is not signed in', 'no-command': 'the claude command is not on this Mac',
};
const GOOGLE_GONE: Partial<Record<Trouble, string>> = {
  'no-key': 'there is no Google API key', 'key-refused': 'the Google API key was not accepted', 'no-credit': 'the Google API key has no credit left', limit: 'it would have cost more than was said', busy: 'Google is busy', offline: 'Google cannot be reached',
};
const AGY_GONE: Partial<Record<Trouble, string>> = {
  'no-command': 'the agy command is not on this Mac',
  'no-sandbox': 'sandbox-exec is not on this Mac',
  'not-signed-in': 'the agy command is not signed in',
  'plan-used-up': 'your Gemini plan is used up for now',
  timeout: 'no answer came in time',
  'too-long': 'the answer was too large and was stopped',
  'no-model': 'agy did not say which model answered',
  failed: 'the agy command gave no usable answer',
};
const AGY_CONSENT = 'Helium is asked over your Gemini plan with the agy command; it goes to Google. macOS locks agy with default-deny: no disk writes, listening on this Mac alone, no starting other programs, and no reading of your home folder, past conversations, settings, Keychains, other users, volumes, or temp folders, leaving only its own empty folder, its program file, and read-only sign-in files. Even so, it has outbound network access and its built-in tools cannot be switched off for certain, so use it only for pictures and files that you trust.';
/** Opus has no other way here, so a ladder without a plan does not begin. */
const LACKS_PLAN = { billed: 'your claude command is signed in with an account that is billed by use', unknown: 'this app cannot tell whether your claude command is signed in with one' } as const;
const MODELS: Readonly<Record<Rung, ModelAsk['model']>> = { haiku: 'small', helium: 'large', opus: 'lead' }, NAMES: Readonly<Record<Rung, string>> = { haiku: 'Haiku', helium: 'Helium', opus: 'Opus' };

export interface Climb extends Pick<Asker, 'cost' | 'usd' | 'trouble'> { readonly go: (run: Omit<LadderAsk, 'start' | 'looker' | 'writerOf' | 'lookerOf' | 'planUsd' | 'skip'>) => Promise<LadderRan> }
export interface OpenLadder {
  /** Why it cannot begin, or null. */
  readonly trouble: string | null;
  /** For the one yes: to whom it goes, and what it costs at most. */
  readonly to: string;
  readonly cost: (mostUsd: number) => string;
  /** After the yes. `desk`: a folder of this run alone. `over`: the desk's questions, asked of an asker. Where no first model is named, Haiku is asked at once whether the wish is hard, while the tools of the desk are still being opened. */
  readonly open: (mostUsd: number, desk: string, over: (asker: Pick<Asker, 'ask'>, writer: ModelAsk['model'], looker: ModelAsk['model']) => AskModel, run: { readonly photos: number; readonly signal: AbortSignal; readonly purse?: WishPurse }) => Climb;
}

export function ladderOf(
  { helium, looker: givenLooker, signIn, start, wish }: { /** What pays for the `claude` command; null where it does not say. */ readonly signIn: SignIn | null; readonly start: Rung | null; readonly looker: Looker | null; readonly helium?: 'agy' | null; readonly wish: string },
  relay: string | null,
  { agyAsker, askerFor, googleAsker, hasAgyCommand = () => false, hasAgySandbox = hasMacSandbox, hasGoogleKey = () => false, relayAsker, wayTrouble }: Pick<Hands, 'agyAsker' | 'askerFor' | 'googleAsker' | 'hasAgyCommand' | 'hasAgySandbox' | 'hasGoogleKey' | 'relayAsker' | 'wayTrouble'>,
): OpenLadder {
  const isAgy = helium === 'agy', canAsk = relay !== null || wayTrouble('key') === null;
  const hasAgy = isAgy && hasAgyCommand() && Boolean(agyAsker);
  const hasGoogle = !isAgy && hasGoogleKey() && Boolean(googleAsker);
  const looker: Looker = givenLooker ?? (isAgy || hasGoogle ? 'helium' : 'haiku');
  // Without a key words decide, and only a wish that they take for hard can begin: no step of it needs Haiku.
  const first = start ?? (!canAsk && hardOrEasyByWords(wish) === 'hard' ? 'opus' : null);
  const isKeyed = first === null || first === 'haiku' || looker === 'haiku';
  const usesHelium = first !== 'opus' || looker === 'helium';
  const usesAgy = isAgy && usesHelium, usesGoogleKey = hasGoogle && usesHelium, usesGoogle = usesAgy || usesGoogleKey;
  const heliumLeftOut = !isAgy && !hasGoogle && first !== 'opus', place = relay ? `the relay at ${relay}` : 'your API key';
  const lacksKey = isKeyed && !canAsk, lacksPlan = wayTrouble('plan') !== null, lacksAgySandbox = usesAgy && !hasAgySandbox(), lacksAgy = usesAgy && !hasAgy;
  const lacksGoogleStart = !isAgy && start === 'helium' && !hasGoogle, lacksGoogleLooker = !isAgy && givenLooker === 'helium' && !hasGoogle;
  const to = relay && isKeyed ? (usesGoogle ? `${place}, Claude and Google` : `${place} and to Claude`) : usesGoogle ? 'Claude and Google' : 'Claude';
  return {
    trouble: lacksPlan ? 'The ladder asks Opus over your Claude plan, and the claude command is not on this Mac. Install Claude Code and sign in. No key takes its place.'
      : signIn !== 'plan' ? `The ladder asks Opus only on a Claude plan, and ${LACKS_PLAN[unlessPlan(signIn)]}. So nobody was asked. Sign it in with a Claude plan, or run this without the ladder.`
      : lacksAgySandbox ? 'The ladder asks Helium over your Gemini plan with the agy command, and sandbox-exec is not on this Mac to lock it in. No other model takes its place.'
      : lacksAgy ? 'The ladder asks Helium over your Gemini plan with the agy command, and the agy command is not on this Mac. Install agy and sign in. No other model takes its place.'
      : lacksGoogleStart ? `The ladder asks Helium with your Google API key: put it into ${GOOGLE_KEY_PLACES}. No other model takes its place; without a Google key leave out --start helium.`
      : lacksGoogleLooker ? `The ladder asks Helium with your Google API key: put it into ${GOOGLE_KEY_PLACES}. No other model takes its place; without a Google key use --looker haiku.`
      : lacksKey ? `The ladder asks Haiku with your API key: put it into ${KEY_PLACE}. Your plan does not take its place${hasGoogle || hasAgy ? '; without an Anthropic key begin with --start helium or --start opus.' : '.'}` : null,
    to,
    cost: (mostUsd) => {
      const opening = first === null
        ? `Haiku says whether the wish is easy or hard; it begins an easy one itself, and Opus a hard one. ${usesGoogle ? 'Where Haiku cannot say, Helium is asked first: your words and small pictures then go to Google.' : 'Where Haiku cannot say, Opus begins.'} A larger model goes on where that is not enough.`
        : first === 'opus' ? 'Opus begins.' : `${NAMES[first]} begins, and a larger model goes on where that is not enough.`;
      const leftOut = heliumLeftOut ? `Without a Google API key (${GOOGLE_KEY_PLACES}), Helium — the step between Haiku and Opus — is left out, and no other model takes its place.` : '';
      const money = isKeyed && usesGoogleKey
        ? `${relay ? 'Haiku is asked at the relay' : 'Haiku is asked with your Anthropic API key'} and Helium with your Google API key, held together to ${moneyText(mostUsd)} for all steps.`
        : isKeyed && usesAgy
          ? `${relay ? 'Haiku is asked at the relay' : 'Haiku is asked with your Anthropic API key'}: about ${moneyText(Math.min(ABOUT_USD, mostUsd))}, held to ${moneyText(mostUsd)} for all steps together. ${AGY_CONSENT}`
          : isKeyed
            ? `${relay ? 'Haiku is asked at the relay' : 'Haiku is asked with your API key'}: about ${moneyText(Math.min(ABOUT_USD, mostUsd))}, held to ${moneyText(mostUsd)} for all steps together.`
            : usesAgy
              ? AGY_CONSENT
              : usesGoogleKey
                ? `Helium is asked with your Google API key, held to ${moneyText(mostUsd)} for all steps together.`
                : '';
      return [opening, leftOut, money, `Opus uses your Claude plan, and more of it. ${SIGN_IN_COPY.pastPlan}`].filter(Boolean).join(' ');
    },
    open: (mostUsd, desk, over, { photos, purse: sharedPurse, signal }) => {
      const folderFor = (name: string): string => { const path = join(desk, name); mkdirSync(path, { recursive: true }); return path; };
      const purse = sharedPurse ?? new WishPurse(mostUsd);
      const key = isKeyed ? (relay ? relayAsker(relay, mostUsd, desk, 'medium', purse) : askerFor('key', mostUsd, desk, null, 'medium', purse)) : null;
      const heliumAsker = usesAgy ? agyAsker!(folderFor('agy')) : usesGoogleKey ? googleAsker!(mostUsd, folderFor('google'), purse) : null;
      const writes = askerFor('plan', mostUsd, folderFor('writers'), signIn, 'medium');
      const rungAskers = new Map<Rung, RungAsker>();
      const askerOf = (model: Rung): RungAsker => {
        const cached = rungAskers.get(model);
        if (cached) return cached;
        const asker = model === 'haiku' ? key! : model === 'helium' ? heliumAsker! : writes, by = MODELS[model], gone = model === 'helium' ? (usesAgy ? AGY_GONE : GOOGLE_GONE) : GONE, ask = over(asker, by, by);
        // That the strongest model is used up ends no run by itself (askAskers.ts): only its own error says so.
        let own: Trouble | null = null, ownReported: string | null = null;
        const entry: RungAsker = {
          ask: async (...question) => {
            try { const answer = await ask(...question); own = null; ownReported = null; return answer; } catch (error) {
              if (error instanceof NoAnswer && 'why' in error) {
                own = error.why as Trouble;
                if ('reportedModel' in error && typeof error.reportedModel === 'string') ownReported = error.reportedModel;
              }
              throw error;
            }
          },
          isTainted: () => model === 'helium' && usesAgy && (asker.trouble() === 'tool-attempted' || own === 'tool-attempted'),
          lost: () => {
            const trouble = asker.trouble() ?? own;
            if (trouble === 'safety') return GOOGLE_TROUBLE_COPY.safety;
            if (trouble === 'tool-attempted') return AGY_TROUBLE_COPY['tool-attempted'];
            if (trouble === 'wrong-model') {
              const detail = ownReported
                ? `agy answered with ${ownReported} instead of ${AGY_HELIUM_MODEL} (thinking low)`
                : `agy did not accept ${AGY_HELIUM_MODEL} (thinking low)`;
              return `Helium could not be asked: ${detail}. No other model takes its place.`;
            }
            const why = trouble && gone[trouble];
            return why ? `${NAMES[model]} could not be asked: ${why}. No other model takes its place.` : null;
          },
        };
        rungAskers.set(model, entry);
        return entry;
      };
      const begins = start ?? hardOrEasy(wish, photos, key && first === null ? key.ask : null, signal);
      // A run that breaks off before it waits for this answer tells its own reason.
      if (typeof begins !== 'string') begins.catch(() => undefined);
      const usd = (): number => (key?.usd() ?? 0) + (usesGoogleKey ? (heliumAsker?.usd() ?? 0) : 0);
      return {
        usd, trouble: () => null,
        cost: () => {
          const onPlan = writes.cost();
          const parts: string[] = [];
          if (key && (key.usd() > 0 || key.trouble() !== null || !heliumAsker)) parts.push(relay ? `The relay's answers would have cost ${moneyText(key.usd())}.` : key.cost());
          if (usesGoogleKey && heliumAsker && (heliumAsker.usd() > 0 || heliumAsker.trouble() !== null || !key)) parts.push(heliumAsker.cost());
          if (usesAgy && heliumAsker && heliumAsker.cost() !== NO_MONEY) parts.push(heliumAsker.cost());
          if (onPlan !== NO_MONEY) parts.push(onPlan);
          return parts.length ? parts.join(' ') : onPlan;
        },
        go: (run) => climbLadder({ ...run, start: begins, looker, ...(heliumLeftOut ? { skip: ['helium'] as const } : {}), ...(usesAgy ? { heliumWay: 'plan' as const } : {}), writerOf: askerOf, lookerOf: askerOf, planUsd: () => writes.planUsd?.() ?? 0 }),
      };
    },
  };
}
