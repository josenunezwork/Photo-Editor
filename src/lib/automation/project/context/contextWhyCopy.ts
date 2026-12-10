/**
 * The sentences behind a context adjustment, in plain words. Counts come from the evidence, never from a guess;
 * no internal names appear here.
 */
import type { ContextHoldReason, ContextOutcomeKind } from './contextTypes';

/** What a hold reason is called to a person. Only reasons an adjustment can name are listed. */
const REASON_PHRASE: Readonly<Partial<Record<ContextHoldReason, string>>> = {
  'source-enlargement-required': 'size',
  'margin-text': 'margin text',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
const lastRuns = (runs: number) => (runs === 1 ? 'the last run' : `the last ${runs} runs`);

/** The person-facing name of a hold reason; a neutral phrase when the reason has no special wording. */
export function reasonPhrase(reason: ContextHoldReason): string {
  return REASON_PHRASE[reason] ?? 'a check';
}

/** The sentence for a relaxed (default) or tightened (check first) adjustment. */
export function contextWhySentence(input: {
  readonly outcome: ContextOutcomeKind;
  readonly reason: ContextHoldReason;
  readonly photos: number;
  readonly runs: number;
  readonly tighten: boolean;
}): string {
  const photos = plural(input.photos, 'photo', 'photos');
  const phrase = reasonPhrase(input.reason);
  const runs = lastRuns(input.runs);
  if (input.tighten) {
    return `Checking these first: ${photos} held for ${phrase} were fixed by hand or in Ask after they were released, in ${runs}.`;
  }
  switch (input.outcome) {
    case 'keep-size':
      return `Kept their size: you chose Keep Size for ${photos} held for ${phrase} in ${runs}.`;
    case 'smaller-result':
      return `Made the result smaller: you chose Smaller Result for ${photos} held for ${phrase} in ${runs}.`;
    case 'margin-text-leave-out':
      return `Left the margin text out: you chose Leave Out for ${photos} held for ${phrase} in ${runs}.`;
    default:
      return `Followed your choice for ${photos} held for ${phrase} in ${runs}.`;
  }
}
