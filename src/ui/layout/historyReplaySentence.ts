import type { HistoryDirection, HistoryReplayNotice } from '@/state/historyReplayQueue';

const SHOWN_STEP_LIMIT = 3;

function joinStepNames(labels: readonly string[]): string {
  const clean = labels.map((label) => label.trim().replace(/\.+$/u, '')).filter(Boolean);
  const rest = clean.length - SHOWN_STEP_LIMIT;
  const shown = rest > 0 ? [...clean.slice(0, SHOWN_STEP_LIMIT), `${rest} more ${rest === 1 ? 'step' : 'steps'}`] : clean;
  if (shown.length < 2) return shown[0] ?? '';
  return `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`;
}

/** Plain sentence shared by the visible quiet line and the screen-reader live region. */
export function formatHistoryReplayNotice(notice: HistoryReplayNotice): string {
  if (notice.kind === 'waiting') {
    return notice.direction === 'undo' ? 'Undoing…' : 'Redoing…';
  }
  const groups: Array<{ direction: HistoryDirection; labels: string[] }> = [];
  for (const step of notice.steps) {
    const previous = groups.at(-1);
    if (previous && previous.direction === step.direction) previous.labels.push(step.label);
    else groups.push({ direction: step.direction, labels: [step.label] });
  }
  const clauses = groups.map((group, index) => {
    const verb = index === 0
      ? (group.direction === 'undo' ? 'Undid' : 'Redid')
      : (group.direction === 'undo' ? 'undid' : 'redid');
    return `${verb} ${joinStepNames(group.labels)}`;
  });
  return clauses.length > 0 ? `${clauses.join(', then ')}.` : '';
}
