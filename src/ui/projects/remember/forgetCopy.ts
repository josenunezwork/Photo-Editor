/**
 * Every sentence of Forget (ADR draft-ps-m4-forget). The export list keeps one time per project, not per photo, so no
 * sentence here carries a date; the list's own name stays off the screen.
 */
import type { ForgetOutcome, PutBackRefusal } from '@/lib/automation/project/record/forgetRememberedFix';
import { countNoun } from '@/lib/shell/copyFormat';

export type ForgetChoice = 'keep-size' | 'smaller-result';

const CHOICE_NAMES: Record<ForgetChoice, string> = {
  'keep-size': 'small photos keep their own size',
  'smaller-result': 'small photos get a smaller result',
};

/** How many exported names the dialog shows before "and 4 more". */
export const FORGET_EXPORTED_NAMES_SHOWN = 3;

const BECAUSE: Record<PutBackRefusal, readonly [one: string, many: string]> = {
  edited: ['it was edited since', 'they were edited since'],
  'editor-open': ['its editor is open', 'their editors are open'],
  'not-saved': ['this device could not save it', 'this device could not save them'],
};

export const FORGET_COPY = {
  cancel: 'Cancel',
  forgetOnly: 'Forget Only',
  /** A choice that changed nothing is forgotten at once, with this line. */
  forgottenNow: 'Forgotten. It is not used from now on.',
  /** Forget Only, or a choice that changed nothing, when the choice itself could not be turned off. */
  notForgotten: 'This choice could not be forgotten. Press Forget again.',
  /** Some or all photos went back, but the choice could not be turned off afterwards. Counts only those that went. */
  putBackNotForgotten: (count: number) =>
    `${countNoun(count, 'photo')} ${count === 1 ? 'was' : 'were'} put back, but this choice could not be forgotten. Press Forget again.`,
  title: (choice: ForgetChoice) => `Forget “${CHOICE_NAMES[choice]}”?`,
  changed: (count: number) => `It changed ${countNoun(count, 'photo')}.`,
  /** Null for none: a line with a count of 0 is left out. */
  drafts: (count: number): string | null => count <= 0 ? null
    : count === 1 ? '1 is a draft. It goes back to “need you”.'
      : `${count} are drafts. They go back to “need you”.`,
  kept: (count: number): string | null => count <= 0 ? null
    : count === 1 ? '1 is kept. It goes back to how it was, as Undo does.'
      : `${count} are kept. They go back to how they were, as Undo does.`,
  exported: (names: readonly string[]): string | null => {
    if (!names.length) return null;
    const shown = names.slice(0, FORGET_EXPORTED_NAMES_SHOWN).join(', ');
    const more = names.length - FORGET_EXPORTED_NAMES_SHOWN;
    const list = more > 0 ? `${shown} and ${more} more` : shown;
    return names.length === 1
      ? `1 of those was exported: ${list}. That file is not touched.`
      : `${names.length} of those were exported: ${list}. Those files are not touched.`;
  },
  putBack: (count: number) => `Forget and Put Back ${count}`,
  working: (done: number, total: number) => `Putting back ${done} of ${total}…`,
} as const;

/** One sentence per reason a photo stayed as it is, kept ones before drafts. */
function stayedSentences(notPutBack: ForgetOutcome['notPutBack']): string[] {
  const sentences: string[] = [];
  for (const now of ['kept', 'draft'] as const) {
    for (const why of ['edited', 'editor-open', 'not-saved'] as const) {
      const count = notPutBack.filter(row => row.now === now && row.why === why).length;
      if (!count) continue;
      const one = count === 1;
      const counted = now === 'kept' ? countNoun(count, 'kept photo') : countNoun(count, 'draft');
      sentences.push(`${counted} could not go back because ${BECAUSE[why][one ? 0 : 1]}. ${one ? 'It stays as it is.' : 'They stay as they are.'}`);
    }
  }
  return sentences;
}

/** The line the page shows after Forget and Put Back or Forget Only. */
export function forgetResultSentence(outcome: ForgetOutcome, putBackAsked: boolean): string {
  if (!outcome.forgotten) return putBackAsked && outcome.putBack > 0 ? FORGET_COPY.putBackNotForgotten(outcome.putBack) : FORGET_COPY.notForgotten;
  if (!putBackAsked) return FORGET_COPY.forgottenNow;
  const went = outcome.putBack === 0 ? 'No photo was put back.'
    : `${countNoun(outcome.putBack, 'photo')} ${outcome.putBack === 1 ? 'was' : 'were'} put back.`;
  return ['Forgotten.', went, ...stayedSentences(outcome.notPutBack)].join(' ');
}
