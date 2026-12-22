/**
 * "Since Tuesday: 3 added, 1 look finished": what the project's own records say happened between leaving this project
 * and coming back (`away/since.ts` keeps the leaving time). Nothing here is stored.
 */
import type { ProjectRecordDb } from '@/lib/automation/project/record/projectRecordDb';
import type { RecordEventV1 } from '@/lib/automation/project/record/recordEvents';
import type { LibraryProject } from '@/lib/library/types';
import { newSince, type Away } from '@/ui/projects/away/since';

export interface SinceVisit {
  readonly added: number;
  /** Different photos kept and not undone again before the return. */
  readonly kept: number;
  /** Different photos an export wrote. */
  readonly exported: number;
  readonly runsFinished: number;
  readonly runsFailed: number;
}

const READ_TYPES = ['result-kept', 'result-undone', 'exported', 'run-ended'] as const;
/** Pages of one row type before the read gives up; the store pages by its own size. */
const MAX_PAGES = 50;

/** Counts the rows that fall inside the stretch away; rows may come in any order. */
export function sinceVisit(project: Pick<LibraryProject, 'documents'>, events: readonly RecordEventV1[], away: Away): SinceVisit {
  const here = new Set(project.documents.map(ref => ref.id));
  const kept = new Map<string, string>();
  const exported = new Set<string>();
  let runsFinished = 0, runsFailed = 0;
  const inside = events.filter(event => event.at > away.since && event.at <= away.back).sort((a, b) => a.seq - b.seq);
  for (const event of inside) {
    if (event.type === 'run-ended') {
      if (event.status === 'succeeded') runsFinished += 1;
      else if (event.status === 'failed') runsFailed += 1;
    }
    // A photo removed since is not on this page any more, so it is not counted.
    if (event.refId === null || !here.has(event.refId)) continue;
    if (event.type === 'result-kept') kept.set(event.refId, event.operationId);
    else if (event.type === 'result-undone') { if (kept.get(event.refId) === event.operationId) kept.delete(event.refId); }
    else if (event.type === 'exported') exported.add(event.refId);
  }
  return { added: newSince(project.documents, away.since, away.back).length, kept: kept.size, exported: exported.size, runsFinished, runsFailed };
}

export const sinceVisitEmpty = (since: SinceVisit): boolean => Object.values(since).every(count => count === 0);

/** Null when any row could not be read or the end was not reached: a part of the story would be a wrong number. */
export async function readSinceEvents(db: Pick<ProjectRecordDb, 'readEventsOfType'>, project: Pick<LibraryProject, 'id' | 'createdAt'>,
  signal?: AbortSignal): Promise<readonly RecordEventV1[] | null> {
  const key = { projectId: project.id, projectCreatedAt: project.createdAt };
  const rows: RecordEventV1[] = [];
  for (const type of READ_TYPES) {
    let afterSeq = 0;
    for (let page = 0; ; page += 1) {
      if (page === MAX_PAGES || signal?.aborted) return null;
      const read = await db.readEventsOfType(key, type, { afterSeq });
      if (read.unreadable > 0) return null;
      rows.push(...read.rows);
      if (!read.truncated) break;
      const last = read.rows.at(-1);
      if (!last) return null;
      afterSeq = last.seq;
    }
  }
  return rows;
}
