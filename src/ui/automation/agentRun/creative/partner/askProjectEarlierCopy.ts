/**
 * Ask's one muted line about the project's earlier choices for photos that need you for the same reason. Plain words, the
 * person's own names for the choices; it says what they chose, never that anything was applied.
 */
import type { ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import { countNoun } from '@/lib/shell/copyFormat';

/** The person's names for the choices this line can name; any other outcome shows no line. */
const CHOICE_NAME: Readonly<Partial<Record<ContextOutcomeKind, string>>> = {
  'keep-size': 'Keep Size',
  'smaller-result': 'Smaller Result',
  'margin-text-leave-out': 'Leave Out',
  original: 'Use the Original',
  omit: 'Leave It Out',
};

export const ASK_PROJECT_EARLIER_COPY = {
  /** The choice's name, or null when the outcome is not one this line names. */
  choice(outcome: ContextOutcomeKind): string | null {
    return CHOICE_NAME[outcome] ?? null;
  },
  /** `chosen` of `decisions` count decisions (events), never distinct photos.  */
  line(choice: string, chosen: number, decisions: number, reasonPhrase: string): string {
    return `Earlier in this project you chose ${choice} for ${chosen} of ${countNoun(decisions, 'photo')} that needed you for ${reasonPhrase}.`;
  },
} as const;
