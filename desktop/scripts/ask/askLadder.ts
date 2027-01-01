/**
 * Who is asked on the ladder of `npm run ask -- python --ladder`: Haiku with the person's API key (or at a relay on this computer), Sonnet and Opus over
 * their Claude plan. None takes the place of another. All that costs money goes through one purse, whatever the step.
 */
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

import { moneyText } from '@/lib/automation/askFace/moneyText';
import type { ModelAsk } from '@/lib/automation/askChain/types';
import { hardOrEasy, hardOrEasyByWords } from '@/lib/automation/askDesk/hardOrEasy';

import { climbLadder, type LadderAsk, type LadderRan, type Looker, type Rung, type RungAsker } from '../pydesk/ladder';
import type { AskModel } from '../pydesk/resultEye';
import type { Asker, Trouble } from './askAskers';
import type { Hands } from './askHands';
import { KEY_PLACE } from './askKey';

/** Haiku writes a program for about a cent, and its two looks cost less than that. */
const ABOUT_USD = 0.02;
/** After these the way itself is gone. Any other failure is one of the answer, and a larger model may do better. */
const GONE: Partial<Record<Trouble, string>> = {
  'no-key': 'there is no API key', 'key-refused': 'the API key was not accepted', 'no-credit': 'the API key has no credit left', limit: 'it would have cost more than was said', busy: 'Claude is busy', offline: 'Claude cannot be reached',
  'plan-used-up': 'the Claude plan is used up for now', 'not-signed-in': 'the claude command is not signed in', 'no-command': 'the claude command is not on this Mac',
};
const MODELS: Readonly<Record<Rung, ModelAsk['model']>> = { haiku: 'small', sonnet: 'large', opus: 'lead' }, NAMES: Readonly<Record<Rung, string>> = { haiku: 'Haiku', sonnet: 'Sonnet', opus: 'Opus' };

export interface Climb extends Pick<Asker, 'cost' | 'usd' | 'trouble'> { readonly go: (run: Omit<LadderAsk, 'start' | 'looker' | 'writerOf' | 'lookerOf' | 'planUsd'>) => Promise<LadderRan> }
export interface OpenLadder {
  /** Why it cannot begin, or null. */
  readonly trouble: string | null;
  /** For the one yes: to whom it goes, and what it costs at most. */
  readonly to: string;
  readonly cost: (mostUsd: number) => string;
  /** After the yes. `desk`: a folder of this run alone. `over`: the desk's questions, asked of an asker. Where no first model is named, Haiku is asked at once whether the wish is hard, while the tools of the desk are still being opened. */
  readonly open: (mostUsd: number, desk: string, over: (asker: Pick<Asker, 'ask'>, writer: ModelAsk['model'], looker: ModelAsk['model']) => AskModel, run: { readonly photos: number; readonly signal: AbortSignal }) => Climb;
}

export function ladderOf({ looker, start, wish }: { readonly start: Rung | null; readonly looker: Looker; readonly wish: string }, relay: string | null, { askerFor, relayAsker, wayTrouble }: Pick<Hands, 'askerFor' | 'relayAsker' | 'wayTrouble'>): OpenLadder {
  // Without a key words decide, and only a wish that they take for hard can begin: no step of it needs Haiku.
  const canAsk = relay !== null || wayTrouble('key') === null, first = start ?? (!canAsk && hardOrEasyByWords(wish) === 'hard' ? 'opus' : null), isKeyed = first === null || first === 'haiku' || looker === 'haiku', place = relay ? `the relay at ${relay}` : 'your API key';
  const lacksKey = isKeyed && !canAsk, lacksPlan = wayTrouble('plan') !== null;
  return {
    trouble: lacksPlan ? 'The ladder asks Sonnet and Opus over your Claude plan, and the claude command is not on this Mac. Install Claude Code and sign in. No key takes its place.'
      : lacksKey ? `The ladder asks Haiku with your API key: put it into ${KEY_PLACE}. Your plan does not take its place; without a key begin with --start sonnet --looker sonnet.` : null,
    to: relay && isKeyed ? `${place} and to Claude` : 'Claude',
    cost: (mostUsd) => `${first === null ? 'Haiku says whether the wish is easy or hard; it begins an easy one itself, and Opus a hard one. A' : `${NAMES[first]} begins, and a`} larger model goes on where that is not enough. ${isKeyed ? `${relay ? 'Haiku is asked at the relay' : 'Haiku is asked with your API key'}: about ${moneyText(Math.min(ABOUT_USD, mostUsd))}, and never more than ${moneyText(mostUsd)} for all steps together. ` : ''}Sonnet and Opus use your Claude plan and cost no money.`,
    open: (mostUsd, desk, over, { photos, signal }) => {
      const folderFor = (name: string): string => { const path = join(desk, name); mkdirSync(path, { recursive: true }); return path; };
      const key = isKeyed ? (relay ? relayAsker(relay, mostUsd, desk, 'medium') : askerFor('key', mostUsd, desk, 'medium')) : null;
      // Each has files of its own, by number.
      const writes = askerFor('plan', mostUsd, folderFor('writers'), 'medium'), looks = askerFor('plan', mostUsd, folderFor('looks'), 'low');
      const askerOf = (model: Rung, onPlan: Asker): RungAsker => {
        const asker = model === 'haiku' ? key! : onPlan, by = MODELS[model];
        return { ask: over(asker, by, by), lost: () => { const trouble = asker.trouble(), why = trouble && GONE[trouble]; return why ? `${NAMES[model]} could not be asked: ${why}. No other model takes its place.` : null; } };
      };
      const begins = start ?? hardOrEasy(wish, photos, key && first === null ? key.ask : null, signal);
      // A run that breaks off before it waits for this answer tells its own reason.
      if (typeof begins !== 'string') begins.catch(() => undefined);
      const usd = (): number => key?.usd() ?? 0;
      return {
        usd, trouble: () => null, cost: () => [key ? (relay ? `The relay's answers would have cost ${moneyText(usd())}.` : key.cost()) : '', 'Sonnet and Opus go over your Claude plan and cost no money.'].filter(Boolean).join(' '),
        go: (run) => climbLadder({ ...run, start: begins, looker, writerOf: (model) => askerOf(model, writes), lookerOf: (model) => askerOf(model, looks), planUsd: () => (writes.planUsd?.() ?? 0) + (looks.planUsd?.() ?? 0) }),
      };
    },
  };
}
