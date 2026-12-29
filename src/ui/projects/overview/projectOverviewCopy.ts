import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectNextStep, ProjectStage } from './projectOverview';

const n = (count: number) => count.toLocaleString('en-US');

export const PROJECT_STAGE_LABELS = { chosen: 'Chosen', edited: 'Edited', checked: 'Checked', delivered: 'Delivered' } as const satisfies Record<ProjectStage, string>;

export const PROJECT_OVERVIEW_COPY = {
  progress: (done: number, of: number) => `${n(done)} of ${n(of)} delivered`,
  /** The tile bar's accessible name: every number the bar draws. */
  bar: (counts: Readonly<Record<ProjectStage, number>>) =>
    `${n(counts.chosen)} chosen, ${n(counts.edited)} edited, ${n(counts.checked)} checked, ${n(counts.delivered)} delivered`,
} as const;

/** The next step in words. Null for `done`: the full bar and “Exported” already say it. */
export function projectNextStepWords(step: ProjectNextStep): string | null {
  switch (step.kind) {
    case 'add': return 'Add photos to start';
    case 'done': return null;
    case 'work':
    case 'sort': return step.waiting.label;
    case 'look': return `${countNoun(step.count, 'photo')} ${step.count === 1 ? 'has' : 'have'} no look yet`;
    case 'export': return `${countNoun(step.count, 'photo')} ready to export`;
    case 'export-changed': return `${countNoun(step.count, 'photo')} changed since export`;
    case 'finish-export': return step.count === null ? 'Export interrupted' : `Export cut short · ${n(step.count)} left`;
    case 'todo': return step.edited > 0 ? `${n(step.edited)} edited · ${n(step.todo)} to do` : `${countNoun(step.todo, 'photo')} still to do`;
  }
}
