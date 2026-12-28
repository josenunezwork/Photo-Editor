import { countNoun } from '@/lib/shell/copyFormat';
import type { ProjectOpenSessionTarget } from './projectOpenSessionModel';

export const PROJECT_OPEN_SESSION_COPY = {
  continue: 'Continue Editing',
  choose: 'Choose an Editing Session',
  current: 'Current tab',
  unsaved: 'Unsaved changes',
  saved: 'No unsaved changes',
  savedInProject: 'Saved in project',
  unsavedInProject: 'Unsaved in project',
  savedFileOnly: 'Saved to file · Unsaved in project',
  origin: 'This session is linked to this photo. Its edits may differ from the saved source.',
  savedSource: 'Open in Editor',
  savedSourceTooltip: 'Open this photo in the editor',
  savedVersion: 'Open Saved Version',
  savedVersionTooltip: 'Open the saved version in a new tab',
  busy: 'Another document action is in progress. Wait for it to finish before continuing.',
  unavailable: 'This editing session or its project photo changed. Choose another session to continue.',
  refused: 'Could not switch to that tab. Check your open tabs before trying again.',
  uncertain: 'Could not confirm the switch to that tab. Check your open tabs before trying again.',
  cleanup: 'Switched to that tab, but some cleanup didn’t finish. Projects is still open.',
  closeRefused: 'Switched to that tab, but Projects could not close. Close Projects to continue editing.',
  dismiss: 'Dismiss',
  pending: (title: string) => `Continuing “${title}”…`,
  chooserLabel: (title: string) => `Choose an editing session for “${title}”`,
  continueLabel: (title: string) => `Continue editing “${title}”`,
  savedSourceLabel: (title: string) => `Open “${title}” in editor`,
  savedVersionLabel: (title: string) => `Open saved version for “${title}”`,
  sessionCount: (count: number) => countNoun(count, 'linked session'),
  currentIncluded: 'Current tab included',
  unsavedSessions: (count: number) => `${countNoun(count, 'session')} with unsaved changes`,
  tabPosition: (position: number) => `Tab ${position}`,
};

export function projectOpenSessionState(target: ProjectOpenSessionTarget): string {
  const stateLabel = target.savedInProject === true
    ? PROJECT_OPEN_SESSION_COPY.savedInProject
    : target.savedInProject === false
      ? (target.dirty ? PROJECT_OPEN_SESSION_COPY.unsavedInProject : PROJECT_OPEN_SESSION_COPY.savedFileOnly)
      : (target.dirty ? PROJECT_OPEN_SESSION_COPY.unsaved : PROJECT_OPEN_SESSION_COPY.saved);
  return [target.current ? PROJECT_OPEN_SESSION_COPY.current : null, stateLabel].filter(Boolean).join(' · ');
}

export function projectOpenSessionChoice(target: ProjectOpenSessionTarget): string {
  return `${PROJECT_OPEN_SESSION_COPY.tabPosition(target.position)} · “${target.title}” · ${projectOpenSessionState(target)}`;
}

export function projectOpenSessionSummary(targets: readonly ProjectOpenSessionTarget[]): string {
  if (targets.length === 1) return projectOpenSessionState(targets[0]);
  const dirty = targets.filter(target => target.dirty).length;
  return [PROJECT_OPEN_SESSION_COPY.sessionCount(targets.length),
    targets.some(target => target.current) ? PROJECT_OPEN_SESSION_COPY.currentIncluded : null,
    dirty > 0 ? PROJECT_OPEN_SESSION_COPY.unsavedSessions(dirty) : PROJECT_OPEN_SESSION_COPY.saved].filter(Boolean).join(' · ');
}

export function projectOpenSessionContinueLabel(title: string, targets: readonly ProjectOpenSessionTarget[], blocked: boolean): string {
  const action = targets.length > 1 ? PROJECT_OPEN_SESSION_COPY.chooserLabel(title) : PROJECT_OPEN_SESSION_COPY.continueLabel(title);
  return `${action} · ${projectOpenSessionSummary(targets)}${blocked ? ` · ${PROJECT_OPEN_SESSION_COPY.busy}` : ''}`;
}
