import type { ContextHoldReason, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';

export interface PersonChoiceRow { readonly ordinal: number; readonly refId: string; readonly reason: ContextHoldReason; readonly outcome: ContextOutcomeKind }

type RecordModule = Pick<typeof import('@/lib/automation/project/record'), 'projectRecord'>;

/**
 * Appends one 'choice-made' event per row, actor 'person'. Never throws; returns how many were written. Pass only
 * photos that got a draft from the choice. The record is its own on-demand chunk, so it is imported here on use: a
 * static import from this folder would pull it into the chunk that shows the buttons. A refused or failed write is
 * counted out and swallowed, because a record write must never block the person's action.
 */
export async function recordPersonChoices(
  project: { readonly id: string; readonly createdAt: number },
  jobId: string,
  rows: readonly PersonChoiceRow[],
  load: () => Promise<RecordModule> = () => import('@/lib/automation/project/record'),
): Promise<number> {
  if (rows.length === 0) return 0;
  let record;
  try { record = (await load()).projectRecord(); } catch { return 0; }
  let written = 0;
  for (const row of rows) {
    try {
      const write = await record.appendEvent({
        projectId: project.id, projectCreatedAt: project.createdAt, actor: 'person', refId: row.refId, jobId,
        type: 'choice-made', ordinal: row.ordinal, reason: row.reason, outcome: row.outcome,
      });
      if (write.ok) written++;
    } catch { /* counted out: the person's action already happened */ }
  }
  return written;
}
