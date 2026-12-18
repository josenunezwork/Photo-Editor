/**
 * Words for What It Has Learned under the saved Looks: what the project now does on its own from the person's
 * repeated choices, and the Forget button that undoes one. Plain words; counts come from the person's own choices.
 */
import { countNoun } from '@/lib/shell/copyFormat';
import { MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX } from '@/lib/automation/project/context/projectInference';

export const PROJECT_CONTEXT_LEARNED_COPY = {
  title: 'What It Has Learned',
  reading: 'Reading your earlier choices…',
  empty: `Nothing learned yet. When you make the same choice for ${countNoun(MIN_PHOTOS_TO_RELAX, 'photo')} across ${countNoun(MIN_RUNS_TO_RELAX, 'run')}, it shows here.`,
  failed: 'Could not read what it has learned.',
  forget: 'Forget',
  forgetFailed: 'Could not forget that. Try again.',
  /** Shown after Forget. Notes already written for past runs stay as they were, so this says "from the next run". */
  forgotten: (reasonPhrase: string) =>
    `Forgotten. Your earlier choices for ${reasonPhrase} no longer count from the next run.`,
  forgetLabel: (lookName: string, reasonPhrase: string) => `Forget what ${lookName} learned about ${reasonPhrase}`,
} as const;
