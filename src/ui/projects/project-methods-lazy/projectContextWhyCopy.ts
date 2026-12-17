/**
 * The line under a held photo that shows what the project's own earlier choices point to. Shadow wording: it says
 * what the person chose before and that nothing was done, never that something happened to this photo.
 */
import type { ContextNoteV1, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';

/** The person's own names for the choices a note can point to; any other outcome shows no line. */
const CHOICE_NAME: Readonly<Partial<Record<ContextOutcomeKind, string>>> = {
  'keep-size': 'Keep Size',
  'smaller-result': 'Smaller Result',
  'margin-text-leave-out': 'Leave Out',
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const PROJECT_CONTEXT_WHY_COPY = {
  /** The one secondary line, or null when the note points to nothing worth showing. */
  line(note: Pick<ContextNoteV1, 'wouldApply' | 'why'>): string | null {
    if (note.wouldApply === 'none') return null;
    const choice = CHOICE_NAME[note.wouldApply];
    if (!choice) return null;
    const { photos, runs } = note.why.evidence;
    return `Your earlier choices: ${choice} (${plural(photos, 'photo', 'photos')}, ${plural(runs, 'run', 'runs')}). Not applied.`;
  },
} as const;
