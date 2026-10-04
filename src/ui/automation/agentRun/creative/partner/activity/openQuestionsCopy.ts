import { countNoun } from '@/lib/shell/copyFormat';
import type { OpenQuestionRefusal } from './openQuestionTypes';

export const OPEN_QUESTIONS_COPY = {
  title: 'Saved Open Questions',
  meaning: 'Questions saved for later in the project selected in Context.',
  noProject: 'Choose a Context project to find its saved open questions.',
  chooseProject: 'Choose a Context Project',
  loading: 'Reading this project’s saved questions…',
  unavailable: 'Saved questions could not be made ready. Open Context to review its status and refresh it.',
  empty: 'No available open questions are saved in this project.',
  saved: 'Saved · Open',
  review: 'Review Question',
  reviewMeaning: 'Review opens the saved question in Context. Use as Draft and Mark Resolved are separate choices.',
  count: (count: number) => countNoun(count, 'open question'),
  refusal: {
    changed: 'This saved question changed or is no longer available. Review the current questions before continuing.',
    busy: 'A context change is being confirmed. Review this question after it finishes.',
    form: 'Finish or cancel the open Context form before reviewing another question. Your input is retained.',
    unavailable: 'This Context destination is no longer available. Activity remains open.',
    composing: 'Finish composing your request before opening a saved question.',
  } satisfies Record<OpenQuestionRefusal, string>,
} as const;
