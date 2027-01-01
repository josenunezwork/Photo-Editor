/**
 * The one yes before a run sends anything or spends anything. On a terminal the person is asked once. Where nobody sits at one, it goes on only
 * when the command itself carries `--yes` together with `--most DOLLARS`; and whatever is typed, never more than `--most`. Where the app cannot keep
 * to an amount, it never takes one: an account of the `claude` command that is billed by use, or that the app cannot tell from a plan.
 */
import type { Terminal, Told } from './askHands';
import { Sentence, type Paying } from './askWords';

/** The most a run may cost: what it would take by itself, lowered by what the person typed. */
export const ceilingOf = (mostUsd: number, { mostUsd: typed }: Pick<Paying, 'mostUsd'>): number => (typed === null ? mostUsd : Math.min(mostUsd, typed));

/** Over the signed-in command, whatever pays for it: no switch of that command stops it. */
export const COMMAND_ADDS = 'Claude’s own command adds the e-mail address of your account and the kind of system.';

/** `isHeld`: the app can keep to the amount, or none is spent on what it sends. `said`: what goes to whom, and what it costs at most. Throws where nobody said yes: nothing may be built or sent before this returns. */
export async function agreed(said: string, { mostUsd, yes }: Pick<Paying, 'mostUsd' | 'yes'>, terminal: Terminal | null, { say }: Told, isHeld = true): Promise<void> {
  if (!isHeld && (mostUsd !== null || terminal === null)) throw new Sentence(`${said} ${mostUsd === null ? 'Nobody sits at a terminal to say yes to that' : 'So the amount after --most could not be kept'}, and nothing was sent. Run it with your API key, which keeps to an amount: --with key --most 0.50. Or sign the claude command in with a Claude plan${mostUsd !== null && terminal !== null ? ', or leave out --most' : ''}.`);
  if (terminal === null) {
    if (!yes || mostUsd === null) throw new Sentence(`${said} Nobody sits at a terminal to say yes to that, so nothing was sent. It goes on by itself only with --yes together with --most DOLLARS, like --yes --most 0.50.`);
    say(said);
  } else if (yes) say(said);
  else if (!/^\s*y(?:es)?\s*$/iu.test(await terminal.ask(`${said} Go on? (y/n) `))) throw new Sentence('Nothing was sent, and nothing was spent.');
}
