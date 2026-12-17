/**
 * Words for the one-click suggestion strip above Need a Check and its More-menu switch. Plain words; the counts come
 * from the person's own earlier decisions on this project.
 */
import {
  PRESELECT_MIN_DECIDED, PRESELECT_MIN_JOBS, PRESELECT_MIN_PRECISION, type PreselectOverride,
} from '@/lib/automation/project/context/contextPreselect';

const CHOICE: Readonly<Record<PreselectOverride, string>> = {
  'keep-size': 'Keep Own Size',
  'smaller-result': 'Try Smaller Results',
};

const photos = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/**
 * The whole bar in plain words, every number from the `PRESELECT_MIN_*` constants. Read at call time, never at module
 * evaluation: in the production chunk order this module can evaluate before `contextPreselect` (TDZ).
 */
const bar = (alike: string) => `${plural(PRESELECT_MIN_DECIDED, 'choice', 'choices')}, `
  + `${Math.round(PRESELECT_MIN_PRECISION * 10)} in 10 ${alike}, across ${plural(PRESELECT_MIN_JOBS, 'run', 'runs')}`;

export const PROJECT_METHOD_CONTEXT_SUGGESTIONS_COPY = {
  label: 'Suggestions from your past choices',
  line: (override: PreselectOverride, count: number, agreed: number, decided: number) =>
    `From your past choices: ${CHOICE[override]} for ${photos(count)} held for size · you chose it ${agreed} of ${decided} times`,
  apply: (override: PreselectOverride, count: number) => `${CHOICE[override]} (${count})`,
  /** Shown with the switch on when the earlier runs do not pass the bar yet: how close they are, and the bar. */
  status: (override: PreselectOverride, agreed: number, decided: number, jobs: number) => decided === 0
    ? 'No one-click suggestion yet: no earlier run has a choice for photos held for size.'
    : `No one-click suggestion yet: you chose ${CHOICE[override]} ${agreed} of ${decided} times across `
      + `${plural(jobs, 'earlier run', 'earlier runs')}. It offers one after ${bar('the same')}.`,
  notNow: 'Not Now',
  menuItem: 'Suggest From My Past Choices',
  menuHelp: () => `Offers one click once your earlier runs chose the same for photos held for size: ${bar('alike')}.`,
} as const;
