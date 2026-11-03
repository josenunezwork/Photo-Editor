import type { GeneralImageModelRoute, GeneralImageTaskView } from '@/lib/automation/generalImage/types';

const RECORDED_OUTCOMES = new Set(['ready', 'partial', 'unsupported', 'published', 'stopped', 'expired', 'failed']);
const ROUTES: readonly GeneralImageModelRoute[] = ['routine', 'repair', 'critic', 'expert-critic'];

/** Journal spans measure recorded activity boundaries, never provider request latency. */
export function generalImagePerformance(view: GeneralImageTaskView, now: number) {
  const summary = view.tasks.find(task => task.taskId === view.taskId);
  // A result boundary freezes this span; a new active phase resumes elapsed time.
  const end = RECORDED_OUTCOMES.has(view.phase)
    ? summary?.outcome === view.phase ? summary.endedAt : null
    : now;
  const elapsedMs = view.startedAt !== null && end !== null && end >= view.startedAt ? end - view.startedAt : null;
  const entries = view.journal.filter(entry => entry.taskId === view.taskId);
  const stages = (['plan', 'experiment', 'review', 'question', 'failure', 'publish'] as const).map(stage => ({ stage, count: entries.filter(entry => entry.stage === stage).length })).filter(stage => stage.count > 0);
  let holdAt: number | null = null;
  let heldMs = 0;
  let completedHolds = 0;
  for (const entry of entries) {
    if (entry.event === 'hold' && holdAt === null) holdAt = entry.at;
    if (entry.event === 'resume' && holdAt !== null) {
      if (entry.at >= holdAt) { heldMs += entry.at - holdAt; completedHolds += 1; }
      holdAt = null;
    }
  }
  const routes = ROUTES.map(route => {
    const receipts = view.modelReceipts.filter(receipt => receipt.route === route);
    const observed = receipts.filter(receipt => receipt.usage !== null);
    return { route, count: receipts.length, observedCount: observed.length, estimatedMicros: observed.reduce((sum, receipt) => sum + (receipt.usage?.estimatedCostMicros ?? 0), 0), unknownCount: receipts.length - observed.length, unknownReservedMicros: receipts.filter(receipt => receipt.usage === null).reduce((sum, receipt) => sum + receipt.reservedMicros, 0) };
  }).filter(route => route.count > 0);
  return { elapsedMs, stages, heldMs, completedHolds, openHold: holdAt !== null, routes };
}
