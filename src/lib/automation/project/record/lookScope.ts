/**
 * Which photos the person left out of a look (ADR 0300). The `left-alone-decided` events are the truth:
 * one row per photo, and the newest row for a photo and look decides. Nothing here sorts or guesses photos; every row
 * is a person's choice from the grid.
 */
import type { ProjectRecordDb } from './projectRecordDb';
import type { NewRecordEvent, RecordEventV1 } from './recordEvents';
import type { ProjectKeyV1 } from './recordPrimitives';

type LeftAloneEvent = Extract<RecordEventV1, { type: 'left-alone-decided' }>;
export type LeftAloneDecision = 'leave' | 'use-the-look';

/** The decoder's own limit on `count`; a larger choice still writes every photo's row, with the count held at this. */
const MAX_DECISION_COUNT = 5_000;
/** Rows sent per `appendEvents` call so each batch is one atomic transaction and any fallback never duplicates rows. */
const APPEND_BATCH_SIZE = 250;
/** Pages of a truncated read followed before giving up as incomplete; each page is up to the reader's own limit. */
const MAX_READ_PAGES = 1_000;

/** Newest decision per look and photo. A row with no photo (an app-named group) answers for no photo. */
function latestByLook(events: readonly RecordEventV1[]): Map<string, Map<string, LeftAloneEvent>> {
  const byLook = new Map<string, Map<string, LeftAloneEvent>>();
  for (const event of events) {
    if (event.type !== 'left-alone-decided' || event.refId === null || event.decision === 'suggest-a-look') continue;
    let photos = byLook.get(event.lookMethodId);
    if (!photos) byLook.set(event.lookMethodId, photos = new Map());
    const held = photos.get(event.refId);
    if (!held || held.seq < event.seq) photos.set(event.refId, event);
  }
  return byLook;
}

function leftAloneOf(photos: ReadonlyMap<string, LeftAloneEvent> | undefined): Set<string> {
  const out = new Set<string>();
  for (const [refId, event] of photos ?? []) if (event.decision === 'leave') out.add(refId);
  return out;
}

/** Photos left alone under one look: those whose newest decision for that look is `leave`. */
export function leftAloneFrom(events: readonly RecordEventV1[], lookMethodId: string): ReadonlySet<string> {
  return leftAloneOf(latestByLook(events).get(lookMethodId));
}

export interface LeftAloneRead {
  readonly byLook: ReadonlyMap<string, ReadonlySet<string>>;
  /** False when a row was unreadable or the read stopped early: a photo may then show as waiting that is not. */
  readonly complete: boolean;
}

/** Every look's left-alone photos in one project. Never throws: a failed read returns what was read, incomplete. */
export async function readLeftAlone(db: Pick<ProjectRecordDb, 'readEventsOfType'>, project: ProjectKeyV1): Promise<LeftAloneRead> {
  const events: RecordEventV1[] = [];
  let complete = true;
  try {
    let afterSeq = 0;
    for (let page = 0; ; page += 1) {
      const read = await db.readEventsOfType(project, 'left-alone-decided', { afterSeq });
      events.push(...read.rows);
      if (read.unreadable > 0) complete = false;
      if (!read.truncated) break;
      const last = read.rows.reduce((max, row) => Math.max(max, row.seq), afterSeq);
      // A page that moved nothing forward would be read again forever.
      if (last <= afterSeq || page + 1 >= MAX_READ_PAGES) { complete = false; break; }
      afterSeq = last;
    }
  } catch {
    complete = false;
  }
  const byLook = new Map<string, ReadonlySet<string>>();
  for (const [look, photos] of latestByLook(events)) {
    const left = leftAloneOf(photos);
    if (left.size) byLook.set(look, left);
  }
  return { byLook, complete };
}

/** One event per distinct photo. Never throws; a refused or failed append is counted in `refused`. */
export async function writeLeftAlone(
  db: Pick<ProjectRecordDb, 'appendEvent'> & Partial<Pick<ProjectRecordDb, 'appendEvents'>>,
  project: ProjectKeyV1,
  lookMethodId: string,
  refIds: readonly string[],
  decision: LeftAloneDecision,
): Promise<{ readonly written: number; readonly refused: number }> {
  const photos = [...new Set(refIds)];
  if (photos.length === 0) return { written: 0, refused: 0 };
  const count = Math.min(photos.length, MAX_DECISION_COUNT);
  const events: NewRecordEvent[] = photos.map(refId => ({
    projectId: project.projectId, projectCreatedAt: project.projectCreatedAt, actor: 'person', refId, jobId: null,
    type: 'left-alone-decided', lookMethodId, count, decision,
  }));
  let written = 0, refused = 0;
  const appendOneByOne = async (slice: readonly NewRecordEvent[]) => {
    for (const event of slice) {
      try {
        const result = await db.appendEvent(event);
        if (result.ok) written += 1;
        else refused += 1;
      } catch {
        refused += 1;
      }
    }
  };
  if (!db.appendEvents) {
    await appendOneByOne(events);
    return { written, refused };
  }
  for (let offset = 0; offset < events.length; offset += APPEND_BATCH_SIZE) {
    const chunk = events.slice(offset, offset + APPEND_BATCH_SIZE);
    try {
      const result = await db.appendEvents(chunk);
      if (result.ok) {
        written += result.value.length;
        continue;
      }
    } catch {
      // A refused or failed batch transaction wrote nothing; retry per row so valid rows land and refusals are counted.
    }
    await appendOneByOne(chunk);
  }
  return { written, refused };
}
