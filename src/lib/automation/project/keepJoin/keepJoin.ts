/**
 * Which of a run's results "Keep N" may sweep up, read from the project record (ADR draft-ps-contracts). Every class
 * decision is `mayJoinSetKeep`'s; this file only gathers its facts: the run's evidence rows, the counted spot checks
 * of each engine-written part, and what the person set aside. It only reads. The page loads it with `import()`; the
 * record-free half the page and Ask import directly is `keepJoinPick.ts`.
 */
import {
  MIN_COUNTED_LOOK_MS, mayJoinSetKeep,
  type ProjectKeyV1, type ProjectRecordDb, type RecordEventType, type RecordEventV1, type RecordRead, type ResultEvidenceV1,
} from '@/lib/automation/project/record/index';
import { joinable, NO_KEEP_JOIN_RECORD, type KeepJoin, type KeepJoinRead } from './keepJoinPick';

export { askTileMayJoinKeepAll, joinable, type KeepJoin, type KeepJoinRead } from './keepJoinPick';

/** At most this many runs, the newest looked at first and the asked run always among them, are read for looks. */
export const KEEP_JOIN_MAX_JOBS = 16;
/** Pages of events read per type; with the reader's page size this covers the record's event cap. */
const MAX_EVENT_PAGES = 50;

export type SampleLooksByStep = ReadonlyMap<string, { readonly looked: number; readonly changed: number }>;

type LookedEvent = Extract<RecordEventV1, { type: 'result-looked' }>;

/** The row a result id stands for: the one whose picture was looked at, else the full-size row, else the draft. */
function rowsByResult(evidence: readonly ResultEvidenceV1[]): ReadonlyMap<string, readonly ResultEvidenceV1[]> {
  const out = new Map<string, ResultEvidenceV1[]>();
  for (const row of evidence) out.set(row.resultId, [...out.get(row.resultId) ?? [], row]);
  return out;
}
const pick = (rows: readonly ResultEvidenceV1[], outputDigest: string | null): ResultEvidenceV1 | undefined =>
  rows.find(row => outputDigest !== null && row.outputDigest === outputDigest)
  ?? rows.find(row => row.stage === 'full-size') ?? rows.find(row => row.stage === 'draft');

/**
 * Counted spot checks per acted part: newest look per result picture, sampled, full size, shown at least
 * MIN_COUNTED_LOOK_MS; a 'taste' change is not a change. A look at a result with no evidence row counts for nothing.
 */
export function sampleLooksByStep(evidence: readonly ResultEvidenceV1[], looked: readonly RecordEventV1[]): SampleLooksByStep {
  // As `lookCounts`: the newest long-enough full-size look at each picture stands, sampled or not; then only sampled ones count.
  const latest = new Map<string, LookedEvent>();
  for (const event of looked) {
    if (event.type !== 'result-looked' || event.view !== 'full-size' || event.shownMs < MIN_COUNTED_LOOK_MS) continue;
    const key = `${event.resultId}\n${event.outputDigest}`;
    const held = latest.get(key);
    if (!held || held.seq < event.seq) latest.set(key, event);
  }
  const rows = rowsByResult(evidence);
  const out = new Map<string, { looked: number; changed: number }>();
  for (const look of latest.values()) {
    if (!look.sampled) continue;
    const row = pick(rows.get(look.resultId) ?? [], look.outputDigest);
    if (!row) continue;
    const changed = look.verdict === 'changed' && look.changedWhy !== 'taste';
    const keys = new Set(row.actedSteps.flatMap(step => (step.stepDigest === null ? [] : [`${step.stepId}:${step.stepDigest}`])));
    for (const key of keys) {
      const tally = out.get(key) ?? { looked: 0, changed: 0 };
      out.set(key, { looked: tally.looked + 1, changed: tally.changed + (changed ? 1 : 0) });
    }
  }
  return out;
}

/** Results set aside and not put back since, by the record's order. */
export function setAsideResultIds(events: readonly RecordEventV1[]): ReadonlySet<string> {
  const out = new Set<string>();
  for (const event of [...events].sort((a, b) => a.seq - b.seq)) {
    if (event.type === 'result-set-aside') out.add(event.resultId);
    else if (event.type === 'result-put-back') out.delete(event.resultId);
  }
  return out;
}

/** What an ordinal's stored item holds now, read from its result receipt (`currentResults`). */
export interface CurrentResult {
  /** The receipt's picture digest; the record's draft row carries the same digest for the same result. */
  readonly outputDigest: string;
  readonly failed: boolean;
  /** The receipt names an engine-written part that acted. */
  readonly acted: boolean;
}

/**
 * For one run. Uses the full-size row of an ordinal when there is one, else the draft row. An ordinal with no readable row is in neither set.
 * `current`, when given, is what each stored item holds now. Rows are written once, so a result a person's choice made
 * again (Keep Own Size, Smaller Result) still has the rows of the check it failed; an ordinal whose draft row names
 * another picture than its item holds is decided from the item's receipt instead: an engine-written part waits to be
 * opened, a failed check is held, anything else is a computed result and joins unless set aside.
 */
export function keepJoinOf(jobId: string, evidence: readonly ResultEvidenceV1[], looks: SampleLooksByStep, setAside: ReadonlySet<string>,
  current?: ReadonlyMap<number, CurrentResult>): KeepJoin {
  const byOrdinal = new Map<number, ResultEvidenceV1>();
  const drafts = new Map<number, ResultEvidenceV1>();
  for (const row of evidence) {
    if (row.jobId !== jobId || row.ordinal === null) continue;
    if (row.stage === 'draft') drafts.set(row.ordinal, row);
    const held = byOrdinal.get(row.ordinal);
    if (!held || (held.stage === 'draft' && row.stage === 'full-size')) byOrdinal.set(row.ordinal, row);
  }
  const join = new Set<number>();
  const openEach = new Set<number>();
  const held = new Set<number>();
  for (const [ordinal, row] of byOrdinal) {
    const now = current?.get(ordinal);
    const draft = drafts.get(ordinal);
    if (now && draft && draft.outputDigest !== now.outputDigest) {
      if (setAside.has(row.resultId) || now.failed) held.add(ordinal);
      else if (now.acted) openEach.add(ordinal);
      else join.add(ordinal);
      continue;
    }
    if (mayJoinSetKeep(row, { setAside: setAside.has(row.resultId), stale: null, sampleLooksByStep: looks })) join.add(ordinal);
    else if (row.resultClass !== 'computed') openEach.add(ordinal);
    else held.add(ordinal);
  }
  return { join, openEach, held };
}

/** The part of a stored run item this file reads: its result's receipt, which names the engine-written parts that acted. */
export interface KeepJoinItemLike {
  readonly ordinal: number;
  readonly methodResult?: { readonly executionJson: string };
}

type ReceiptLike = { readonly appliedCapabilities?: unknown; readonly outputPixelDigest?: unknown; readonly failures?: unknown };

function receiptOf(item: KeepJoinItemLike): ReceiptLike | null {
  const json = item.methodResult?.executionJson;
  if (!json) return null;
  try {
    const receipt: unknown = JSON.parse(json);
    return receipt && typeof receipt === 'object' ? receipt as ReceiptLike : null;
  } catch { return null; /* An unreadable receipt names nothing. */ }
}

const namesEnginePart = (receipt: ReceiptLike) => Array.isArray(receipt.appliedCapabilities) && receipt.appliedCapabilities.some(entry =>
  entry && typeof entry === 'object' && typeof (entry as { capabilityId?: unknown }).capabilityId === 'string');

/** Ordinals whose stored receipt names an engine-written part that acted (`appliedCapabilities`). Unparseable receipts name none. */
export function engineWrittenOrdinals(items: readonly KeepJoinItemLike[]): ReadonlySet<number> {
  const out = new Set<number>();
  for (const item of items) {
    const receipt = receiptOf(item);
    if (receipt && namesEnginePart(receipt)) out.add(item.ordinal);
  }
  return out;
}

/** What each stored item holds now, for items whose receipt names its picture by a digest; the rest are left to the record. */
export function currentResults(items: readonly KeepJoinItemLike[]): ReadonlyMap<number, CurrentResult> {
  const out = new Map<number, CurrentResult>();
  for (const item of items) {
    const receipt = receiptOf(item);
    const digest = receipt?.outputPixelDigest;
    if (!receipt || typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) continue;
    out.set(item.ordinal, { outputDigest: digest, failed: Array.isArray(receipt.failures) && receipt.failures.length > 0, acted: namesEnginePart(receipt) });
  }
  return out;
}

/** Every event of one type, page by page; a page that cannot advance ends the read with what was read. */
async function readAllOfType(db: Pick<ProjectRecordDb, 'readEventsOfType'>, project: ProjectKeyV1, type: RecordEventType): Promise<RecordEventV1[]> {
  const out: RecordEventV1[] = [];
  let afterSeq = 0;
  for (let page = 0; page < MAX_EVENT_PAGES; page++) {
    const read: RecordRead<RecordEventV1> = await db.readEventsOfType(project, type, afterSeq > 0 ? { afterSeq } : undefined);
    out.push(...read.rows);
    const last = read.rows.at(-1);
    if (!read.truncated || !last || last.seq <= afterSeq) break;
    afterSeq = last.seq;
  }
  return out;
}

/** `method:<jobId>:<ordinal>` back to its job id; null for any other result id. */
function jobOfResultId(resultId: string): string | null {
  if (!resultId.startsWith('method:')) return null;
  const end = resultId.lastIndexOf(':');
  return end > 'method:'.length && /^\d+$/.test(resultId.slice(end + 1)) ? resultId.slice('method:'.length, end) : null;
}

const ofProject = (project: ProjectKeyV1) => (row: ResultEvidenceV1) =>
  row.projectId === project.projectId && row.projectCreatedAt === project.projectCreatedAt;

/**
 * The record's answer for one run. A run with no readable evidence, or one the record cannot read whole, is
 * 'no-record'. `listItems`, when given, reads the run's stored items: an ordinal with no evidence row whose receipt
 * names an engine-written part is then put in `openEach`, in either answer.
 */
export async function readKeepJoin(
  db: Pick<ProjectRecordDb, 'readResultEvidenceOfJob' | 'readEventsOfType'>, project: ProjectKeyV1, jobId: string,
  listItems?: () => Promise<readonly KeepJoinItemLike[]>,
): Promise<KeepJoinRead> {
  let items: readonly KeepJoinItemLike[] = [];
  try { items = listItems ? await listItems() : []; } catch { items = []; }
  let answer: KeepJoin | null = null;
  try {
    answer = await readFromRecord(db, project, jobId, currentResults(items));
  } catch { answer = null; }
  const engineWritten = engineWrittenOrdinals(items);
  if (!answer) return engineWritten.size > 0 ? { status: 'no-record', openEach: engineWritten } : { status: 'no-record' };
  const known = new Set([...answer.join, ...answer.openEach, ...answer.held]);
  const openEach = new Set([...answer.openEach, ...[...engineWritten].filter(ordinal => !known.has(ordinal))]);
  return { status: 'ready', join: answer.join, openEach, held: answer.held };
}

async function readFromRecord(db: Pick<ProjectRecordDb, 'readResultEvidenceOfJob' | 'readEventsOfType'>, project: ProjectKeyV1,
  jobId: string, current: ReadonlyMap<number, CurrentResult>): Promise<KeepJoin | null> {
  const own = await db.readResultEvidenceOfJob(jobId);
  const rows = own.rows.filter(ofProject(project));
  if (rows.length === 0 || own.truncated || own.unreadable > 0) return null;
  const [looked, setAside, putBack] = await Promise.all([
    readAllOfType(db, project, 'result-looked'), readAllOfType(db, project, 'result-set-aside'), readAllOfType(db, project, 'result-put-back'),
  ]);
  // The runs the looks name, newest look first; the asked run is already read and takes one of the places.
  const newest = new Map<string, number>();
  for (const event of looked) {
    if (event.type !== 'result-looked') continue;
    const run = jobOfResultId(event.resultId);
    if (run !== null && run !== jobId) newest.set(run, Math.max(newest.get(run) ?? 0, event.seq));
  }
  const others = [...newest].sort((a, b) => b[1] - a[1]).slice(0, KEEP_JOIN_MAX_JOBS - 1).map(([run]) => run);
  const otherRows = await Promise.all(others.map(run => db.readResultEvidenceOfJob(run)
    .then(read => read.rows.filter(ofProject(project)), () => [] as ResultEvidenceV1[])));
  const looks = sampleLooksByStep([...rows, ...otherRows.flat()], looked);
  return keepJoinOf(jobId, rows, looks, setAsideResultIds([...setAside, ...putBack]), current);
}

/** Where `keepJoinOrdinals` reads from; the defaults are the device's project record and stored run items. */
export interface KeepJoinSources {
  readonly record: () => Pick<ProjectRecordDb, 'readResultEvidenceOfJob' | 'readEventsOfType'>;
  readonly listItems: (jobId: string) => Promise<readonly KeepJoinItemLike[]>;
}

async function deviceSources(): Promise<KeepJoinSources> {
  const [handle, jobs] = await Promise.all([
    import('@/lib/automation/project/record/projectRecordHandle'),
    import('@/lib/automation/project/jobs/database'),
  ]);
  return { record: () => handle.projectRecord(), listItems: async jobId => (await jobs.automationJobsDatabase.listItems(jobId)).items };
}

/**
 * The same rule for every other bulk keep, read at the press: Review's Keep Passing, and the band's Keep for a run
 * that is not the one on the grid. Returns the given ordinals that may join, in order. A failed load or read
 * answers as 'no-record' does; an opened single result never comes through here.
 */
export async function keepJoinOrdinals(project: { readonly id: string; readonly createdAt: number }, jobId: string,
  ordinals: readonly number[], sources?: KeepJoinSources): Promise<readonly number[]> {
  let read: KeepJoinRead = NO_KEEP_JOIN_RECORD;
  try {
    const from = sources ?? await deviceSources();
    read = await readKeepJoin(from.record(), { projectId: project.id, projectCreatedAt: project.createdAt }, jobId, () => from.listItems(jobId));
  } catch { read = NO_KEEP_JOIN_RECORD; }
  return joinable(ordinals, read);
}
