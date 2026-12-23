import type { ContextHoldReason, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import { announceChoices } from '@/ui/projects/choiceNews';

export interface PersonChoiceRow { readonly ordinal: number; readonly refId: string; readonly reason: ContextHoldReason; readonly outcome: ContextOutcomeKind }

type ProjectKey = { readonly id: string; readonly createdAt: number };
type RecordModule = Pick<typeof import('@/lib/automation/project/record'), 'projectRecord' | 'standingPersonChoices' | 'choicePhotoKey' | 'MAX_APPEND_EVENTS_BATCH'>;
type RecordDb = ReturnType<RecordModule['projectRecord']>;
type RowsToAppend = Parameters<RecordDb['appendEvents']>[0];
type RecordEvent = Awaited<ReturnType<RecordDb['readEventsOfType']>>['rows'][number];

/**
 * The record is its own on-demand chunk, so it is imported here on use: a static import from this folder would pull it
 * into the chunk that shows the buttons.
 */
const loadRecord = (): Promise<RecordModule> => import('@/lib/automation/project/record');

/** The last write asked for, by project. */
const queue = new Map<string, Promise<number>>();

/**
 * Runs a project's choice writes one at a time in the order the person made them, so a choice is always in the record
 * before the Undo that takes it back looks for it. Never throws, because a record write must never block the person's
 * action; a failed one is shown (`useChoicesFailed`). Returns how many rows were written.
 */
function inOrder(project: ProjectKey, load: () => Promise<RecordModule>, rowsOf: (module: RecordModule) => Promise<RowsToAppend>): Promise<number> {
  const key = JSON.stringify([project.id, project.createdAt]);
  const turn = (queue.get(key) ?? Promise.resolve(0)).then(async () => {
    let written = 0;
    try {
      const module = await load();
      const rows = await rowsOf(module);
      if (rows.length === 0) return 0;
      for (let from = 0; from < rows.length; from += module.MAX_APPEND_EVENTS_BATCH) {
        const write = await module.projectRecord().appendEvents(rows.slice(from, from + module.MAX_APPEND_EVENTS_BATCH));
        if (!write.ok) throw new Error(write.refusal);
        written += write.value.length;
      }
      announceChoices(project, true);
    } catch {
      announceChoices(project, false);
    }
    return written;
  });
  queue.set(key, turn);
  void turn.then(() => { if (queue.get(key) === turn) queue.delete(key); });
  return turn;
}
const choiceRow = (project: ProjectKey, jobId: string, { ordinal, refId, reason, outcome }: PersonChoiceRow): RowsToAppend[number] => ({
  projectId: project.id, projectCreatedAt: project.createdAt, actor: 'person', refId, jobId, type: 'choice-made', ordinal, reason, outcome,
});

/** Adds one 'choice-made' row for each photo, as the person's. Pass only photos the choice was carried out on. */
export function recordPersonChoices(project: ProjectKey, jobId: string, rows: readonly PersonChoiceRow[], load = loadRecord): Promise<number> {
  return rows.length === 0 ? Promise.resolve(0) : inOrder(project, load, async () => rows.map(row => choiceRow(project, jobId, row)));
}

/**
 * Takes choices back, by one more row for each photo whose standing choice is still the one given here: nothing is
 * learned from an answer the person took back. A photo with no such choice in the record gets no row.
 */
export function takeBackPersonChoices(
  project: ProjectKey, jobId: string, choices: readonly Omit<PersonChoiceRow, 'reason'>[], load = loadRecord,
): Promise<number> {
  return choices.length === 0 ? Promise.resolve(0) : inOrder(project, load, async module => {
    const key = { projectId: project.id, projectCreatedAt: project.createdAt };
    const standing = module.standingPersonChoices(await eventsOf(module.projectRecord(), key, 'choice-made'));
    return choices.flatMap(({ ordinal, refId, outcome }) => {
      const made = standing.get(module.choicePhotoKey(jobId, ordinal));
      return made?.outcome === outcome && made.refId === refId ? [choiceRow(project, jobId, { ordinal, refId, reason: made.reason, outcome: 'undone' })] : [];
    });
  });
}

/** Every row of one type in the project's record, a page at a time. */
export async function eventsOf(
  db: Pick<RecordDb, 'readEventsOfType'>, project: Parameters<RecordDb['readEventsOfType']>[0], type: Parameters<RecordDb['readEventsOfType']>[1],
): Promise<RecordEvent[]> {
  const out: RecordEvent[] = [];
  for (let afterSeq = 0; ;) {
    const read = await db.readEventsOfType(project, type, { afterSeq });
    out.push(...read.rows);
    const last = read.rows[read.rows.length - 1];
    if (!read.truncated || !last || last.seq <= afterSeq) return out;
    afterSeq = last.seq;
  }
}
