/**
 * Words for the one-click suggestion strip above Need a Check and its More-menu switch. Plain words; the counts come
 * from the person's own earlier decisions on this project.
 */
import type { PreselectOverride } from '@/lib/automation/project/context/contextPreselect';

const CHOICE: Readonly<Record<PreselectOverride, string>> = {
  'keep-size': 'Keep Own Size',
  'smaller-result': 'Try Smaller Results',
};

const photos = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

export const PROJECT_METHOD_CONTEXT_SUGGESTIONS_COPY = {
  label: 'Suggestions from your past choices',
  line: (override: PreselectOverride, count: number, agreed: number, decided: number) =>
    `From your past choices: ${CHOICE[override]} for ${photos(count)} held for size · you chose it ${agreed} of ${decided} times`,
  apply: (override: PreselectOverride, count: number) => `${CHOICE[override]} (${count})`,
  notNow: 'Not Now',
  menuItem: 'Suggest From My Past Choices',
  menuHelp: 'Offer one click for photos held the way you usually decide.',
} as const;
