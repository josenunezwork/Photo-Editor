import type { GeneralImageTaskView } from '@/lib/automation/generalImage/types';

/** Journal boundaries describe approximate stages, including local work and waiting between entries. */
export function generalImageStageTiming(view: Pick<GeneralImageTaskView, 'taskId' | 'phase' | 'startedAt' | 'journal'> & { readonly tasks: readonly Pick<GeneralImageTaskView['tasks'][number], 'taskId' | 'outcome' | 'endedAt'>[] }): Readonly<{ preparation: number; checking: number; waiting: number }> | null {
  const task = view.tasks.find(item => item.taskId === view.taskId && item.outcome === view.phase);
  if (!task || view.startedAt === null || task.endedAt < view.startedAt) return null;
  const entries = view.journal.filter(entry => entry.taskId === view.taskId);
  if (!entries.length || entries[0]!.sequence !== 1) return null;
  const reviewEnd = view.phase === 'published' ? [...entries].reverse().find(entry => entry.stage === 'review')?.at : undefined;
  const endedAt = reviewEnd ?? task.endedAt;
  const totals = { preparation: 0, checking: 0, waiting: 0 };
  let stage: keyof typeof totals | null = 'preparation';
  let at = view.startedAt;
  let sawEdit = false, sawReview = false;
  for (const entry of entries) {
    if (entry.at < at || entry.at > task.endedAt) return null;
    if (entry.at > endedAt) break;
    if (stage) totals[stage] += entry.at - at;
    at = entry.at;
    if (entry.event === 'hold' || entry.stage === 'question' || entry.stage === 'publish') stage = entry.stage === 'publish' ? null : 'waiting';
    else if (entry.stage === 'failure') stage = 'preparation';
    else if (entry.stage === 'experiment' && entry.candidateId && entry.measurement) { stage = 'checking'; sawEdit = true; }
    else if (entry.stage === 'review') { stage = 'preparation'; sawReview = true; }
    else if (entry.stage === 'plan' && stage !== 'checking') stage = 'preparation';
  }
  if (stage) totals[stage] += endedAt - at;
  return sawEdit && sawReview ? totals : null;
}
