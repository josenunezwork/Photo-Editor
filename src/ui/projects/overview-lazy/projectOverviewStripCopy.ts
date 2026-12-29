import { countNoun, percentText } from '@/lib/shell/copyFormat';
import type { ProjectStage } from '@/ui/projects/overview/projectOverview';
import type { ProjectHealthIssue } from './projectHealth';
import type { SinceVisit } from './projectSinceVisit';

const n = (count: number) => count.toLocaleString('en-US');
const photos = (count: number) => countNoun(count, 'photo');
const isAre = (count: number) => count === 1 ? 'is' : 'are';

export const PROJECT_OVERVIEW_STRIP_COPY = {
  region: 'Project overview',
  added: 'Added',
  unknown: '–',
  /** What each number counts, in the button's tooltip. */
  meaning: {
    added: 'Every photo in this project',
    chosen: 'Every photo you have not rejected or left out',
    edited: 'Photos with a result you kept or an edit you saved; a draft counts once you keep it',
    checked: 'Photos you kept, fixed or chose to leave as they were',
    delivered: 'Photos exported from this device and not changed since',
    todo: 'Chosen photos not edited, checked or delivered yet',
  } as const satisfies Record<ProjectStage | 'added' | 'todo', string>,
  stageName: (label: string, count: string) => `${label}: ${count}`,
  todo: 'to do',
  todoName: (count: number) => `${n(count)} to do`,
  needAttention: (count: number) => count === 1 ? '1 thing in the way' : `${n(count)} things in the way`,
  notSaved: (count: number) => `${countNoun(count, 'photo')} not saved`,
  healthHeading: 'In the way of delivery',
  sinceHeading: (words: string) => words.charAt(0).toUpperCase() + words.slice(1),
  sinceLine: (words: string, parts: readonly string[]) => `${words.charAt(0).toUpperCase()}${words.slice(1)}: ${parts.join(', ')}`,
  showPhotos: 'Show Photos',
  exportPending: (count: number) => `Export ${countNoun(count, 'Photo')}…`,
  openRun: 'Open Run',
  save: 'Save',
} as const;

export function sinceVisitParts(since: SinceVisit): readonly string[] {
  return [
    since.added > 0 ? `${n(since.added)} added` : null,
    since.kept > 0 ? `${n(since.kept)} kept` : null,
    since.exported > 0 ? `${n(since.exported)} exported` : null,
    since.runsFinished > 0 ? `${countNoun(since.runsFinished, 'look run')} finished` : null,
    since.runsFailed > 0 ? `${countNoun(since.runsFailed, 'look run')} failed` : null,
  ].filter(part => part !== null);
}

export function projectHealthWords(issue: ProjectHealthIssue): string {
  switch (issue.kind) {
    case 'unreadable': return issue.count === 1 ? `The file for “${issue.firstTitle}” was moved or deleted.`
      : `The files for “${issue.firstTitle}” and ${n(issue.count - 1)} more were moved or deleted.`;
    case 'changed-outside': return issue.count === 1
      ? `The file for “${issue.firstTitle}” was changed after you added it. This page shows the earlier picture; opening and exporting use the file as it is now.`
      : `The files for “${issue.firstTitle}” and ${n(issue.count - 1)} more were changed after you added them. This page shows the earlier pictures; opening and exporting use the files as they are now.`;
    case 'not-here': return `${photos(issue.count)} ${isAre(issue.count)} not on this device and cannot be exported from here.`;
    case 'export-short': return `The last export missed ${n(issue.missed)} of ${photos(issue.total)}.`;
    case 'run-failed': return 'The last look run failed.';
    case 'results-full': return 'A look run is paused: there is no room left for its results.';
    case 'storage-low': return `Storage for this app is ${percentText(issue.usedShare)} full.`;
    case 'unsaved': return `${photos(issue.count)} ${issue.count === 1 ? 'has' : 'have'} unsaved changes open in the editor.`;
  }
}
