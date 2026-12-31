/**
 * Who leads a wish on a Claude plan: what is hard the strongest model from its first program on, all else the usual one, which also goes on
 * when the strongest cannot be had. With an API key nobody asks this: only models with a price are asked there (askWay.ts).
 */
import { withoutLettering } from '@/lib/automation/askRoad/lettering';
import type { RoadJob } from '@/lib/automation/askRoad/road';
import { USED_UP, usedUpWords } from '@/lib/automation/askWay/usedUp';
import { gearOf } from '@/lib/automation/program/writerGears';
import { WriterError, type WriterTrouble } from '@/lib/automation/program/writeProgram';

import { hardKind } from './whoGoes';

export const isHardWish = (wish: string): boolean => hardKind(withoutLettering(wish)) !== null;

/** Of one wish: once the strongest model gave no answer it is not asked again, on the short road or at the desk. */
export interface Strongest { readonly isGone: () => boolean; readonly onGone: (error: unknown) => void }
/** `tell` hears once that the usual model goes on, and why. */
export function openStrongest(tell: (words: string) => void): Strongest {
  let isGone = false;
  return { isGone: () => isGone, onGone: (error) => { if (isGone) return; isGone = true; tell(goesOnWords(error)); } };
}

/** The engine's door hands on only a sentence (chainClient.ts), and it is this one. */
const usedUpIn = (error: unknown): string | null => (error instanceof WriterError ? (error.code === 'plan-used-up' ? usedUpWords(error.until) : null) : error instanceof Error && error.message.startsWith(USED_UP) ? error.message : null);
function goesOnWords(error: unknown): string {
  const { name, next } = gearOf('claude'), usedUp = usedUpIn(error);
  return usedUp ? `Your Claude plan has no ${next!.name!} left for now. ${usedUp.slice(usedUp.indexOf('. ') + 2)} ${name!} went on with this.` : `${next!.name!} gave no answer, so ${name!} went on with this.`;
}

const NO_ANSWER: ReadonlySet<WriterTrouble> = new Set<WriterTrouble>(['failed', 'plan-used-up', 'timeout']);
/** The writer of a hard wish. */
export const strongestFirst = (write: RoadJob['write'], { isGone, onGone }: Strongest): RoadJob['write'] => async (prompt, pictures, _who, signal) => {
  if (!isGone()) try { return await write(prompt, pictures, 'large', signal); } catch (error) {
    if (signal.aborted || !(error instanceof WriterError) || !NO_ANSWER.has(error.code)) throw error;
    onGone(error);
  }
  return write(prompt, pictures, 'small', signal);
};
